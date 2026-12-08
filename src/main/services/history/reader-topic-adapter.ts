/**
 * W2 reader 批注新增领域适配器。只在隔离课题历史构建中装配；条件写检查与
 * repo 写体由 reader-write-guard 单源提供，事务边界由 W1 协调器持有。
 * W9①：主件只分派——W4 comment 执行体迁 reader-topic-annotation-save，总评
 * paper-note-save 执行体驻 reader-topic-note。
 */
import {
  readerAnnotationCreateChangeSchema,
  readerAnnotationCreateEchoSchema,
  readerAnnotationCreateDraftSchema,
  readerAnnotationDeleteChangeSchema,
  readerAnnotationCommentRestoreSchema
} from '../../../shared/history/reader-topic-contract'
import type {
  TopicHistoryChange,
  TopicHistoryDomainAdapter,
  TopicHistoryDomainInput,
  TopicHistoryDomainResult,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import {
  repointAnnotationDeps,
  singleKindKey,
  type TopicEntityKey
} from '../../../shared/history/topic-entity-deps'
import type { Annotation } from '../../../shared/models/annotation'
import type { Repos } from '../../db/repos'
import {
  ReaderExpectationError,
  annotationCreateInTransaction,
  annotationDeleteInTransaction,
  type ReaderConditionalWriteDeps
} from '../reader-write-guard'
import { executeCommentSave } from './reader-topic-annotation-save'
import { executeNoteSave } from './reader-topic-note'

function parseCreate(value: unknown) {
  const parsed = readerAnnotationCreateDraftSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function parseDelete(value: unknown) {
  const parsed = readerAnnotationDeleteChangeSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function referenceId(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as { kind?: unknown; annotationId?: unknown }
  return record.kind === 'annotation-reference' && typeof record.annotationId === 'string'
    ? record.annotationId
    : null
}

function mapReference(value: unknown, fromId: string, toId: string): TopicHistoryChange {
  if (referenceId(value) !== fromId) return value as TopicHistoryChange
  const record = value as { kind: 'annotation-reference'; annotationId: string } & Record<string, unknown>
  return { ...record, annotationId: toId }
}

/** W4 comment 保存载荷的重建身份重映射（沿 W2 依赖重映射语义）：annotationId
 *  与内嵌整行改指新 UUID；重建再生字段（createdAt 等指纹保护字段）取重建回显
 *  行，comment/updatedAt 保留原载荷语义——撤销/重做严格整行门按重建行通过。 */
function remapCommentSaveUnit(unit: TopicHistoryUnit, fromId: string, toId: string, rebuilt: Annotation): TopicHistoryUnit {
  const remapRow = (row: Annotation): Annotation =>
    row.id === fromId ? { ...rebuilt, comment: row.comment, updatedAt: row.updatedAt } : row
  const remapChange = (value: unknown): TopicHistoryChange => {
    const parsed = readerAnnotationCommentRestoreSchema.safeParse(value)
    if (!parsed.success || parsed.data.annotationId !== fromId) return value as TopicHistoryChange
    const change = parsed.data
    return {
      ...change,
      annotationId: toId,
      before: remapRow(change.before),
      after: remapRow(change.after)
    }
  }
  return {
    ...unit,
    forward: remapChange(unit.forward),
    inverse: { undo: remapChange(unit.inverse.undo), redo: remapChange(unit.inverse.redo) }
  }
}

function referencesAnnotation(value: unknown, fromId: string): boolean {
  if (referenceId(value) === fromId) return true
  const parsed = readerAnnotationCommentRestoreSchema.safeParse(value)
  return parsed.success && parsed.data.annotationId === fromId
}

/** 重建批注时改写同篇关联单元：annotation-reference 类型化 ID 与 W4 comment
 *  保存单元的完整载荷（annotationId+内嵌整行）一律改指新 UUID；rebuilt=重建
 *  回显行（comment 单元的再生字段单源）。 */
/** W2/W4 依赖键改指：重建批注时相关单元的 entityDeps 与载荷同步替换两侧
 *  （annotation/comment 键改指新 UUID；paper/复合键语义不变）。 */
function withRepointedDeps(unit: TopicHistoryUnit, fromId: string, toId: string): TopicHistoryUnit {
  if (unit.entityDeps === undefined) return unit
  return { ...unit, entityDeps: repointAnnotationDeps(unit.entityDeps, fromId, toId) }
}

function dependencyUnits(
  relatedUnits: readonly TopicHistoryUnit[],
  paperId: string,
  fromId: string,
  toId: string,
  rebuilt?: Annotation
): TopicHistoryUnit[] {
  return relatedUnits
    .filter((unit) =>
      unit.domain === 'reader' &&
      unit.scopeId[0] === paperId &&
      (unit.command === 'annotation-reference' || unit.command === 'annotation-comment-save') &&
      (referencesAnnotation(unit.forward, fromId) ||
        referencesAnnotation(unit.inverse.undo, fromId) ||
        referencesAnnotation(unit.inverse.redo, fromId))
    )
    .map((unit) =>
      unit.command === 'annotation-comment-save' && rebuilt !== undefined
        ? withRepointedDeps(remapCommentSaveUnit(unit, fromId, toId, rebuilt), fromId, toId)
        : withRepointedDeps({
            ...unit,
            forward: mapReference(unit.forward, fromId, toId),
            inverse: {
              undo: mapReference(unit.inverse.undo, fromId, toId),
              redo: mapReference(unit.inverse.redo, fromId, toId)
            }
          }, fromId, toId)
    )
}

/** W2/W4 结算单元的实体依赖键（G/R1）：事务内实读/回显身份重建，不信任
 *  renderer 指定值。inverse=undo/redo 两端引用并集——W2 两端=paper+实际
 *  annotation id（重建后两端改指新 UUID）；W4 两端=paper+annotation+comment
 *  （comment 是批注行字段，键用 annotationId）。 */
function ownEntityDeps(keys: readonly TopicEntityKey[]): TopicHistoryUnit['entityDeps'] {
  return { forward: keys, inverse: keys }
}

function committedCreate(
  selected: TopicHistoryUnit,
  echo: Awaited<ReturnType<Repos['annotations']['insert']>>
): TopicHistoryUnit {
  const draftParsed = readerAnnotationCreateDraftSchema.safeParse(selected.forward)
  const fullParsed = readerAnnotationCreateChangeSchema.safeParse(selected.forward)
  const parsed = draftParsed.success ? draftParsed : fullParsed
  if (!parsed.success) throw new Error('unit-payload-conflict')
  const { workspaceId, paperId, input } = parsed.data
  const committed = { kind: 'annotation-create', workspaceId, paperId, input, annotation: echo } as const
  return {
    ...selected,
    entityDeps: ownEntityDeps([singleKindKey('paper', paperId), singleKindKey('annotation', echo.id)]),
    forward: committed,
    inverse: {
      undo: { kind: 'annotation-delete', workspaceId, paperId, annotationId: echo.id, annotation: echo },
      redo: committed
    }
  }
}

export function createReaderTopicAdapter(deps: ReaderConditionalWriteDeps): TopicHistoryDomainAdapter {
  const { repos, currentWorkspaceId } = deps
  return {
    admit: async () => undefined,

    execute(input: TopicHistoryDomainInput): TopicHistoryDomainResult {
      const selected = input.selectedUnit
      if (
        selected === null ||
        selected.domain !== 'reader' ||
        (selected.command !== 'annotation-create' &&
          selected.command !== 'annotation-comment-save' &&
          selected.command !== 'paper-note-save') ||
        (input.direction !== 'forward' && input.command !== input.direction)
      ) {
        return { kind: 'rejected', reason: 'domain-scope-conflict' }
      }
      const paperId = selected.scopeId[0]
      if (typeof paperId !== 'string' || paperId === '') {
        return { kind: 'rejected', reason: 'scope-conflict' }
      }
      if (selected.command === 'annotation-comment-save') {
        return executeCommentSave(deps, repos, input, selected, paperId)
      }
      if (selected.command === 'paper-note-save') {
        return executeNoteSave(deps, repos, input, selected, paperId)
      }

      if (input.direction === 'forward') {
        const change = parseCreate(selected.forward)
        if (change === null || change.paperId !== paperId) {
          return { kind: 'rejected', reason: 'unit-payload-conflict' }
        }
        if (currentWorkspaceId === undefined || currentWorkspaceId() !== change.workspaceId) {
          return { kind: 'rejected', reason: 'workspace-stale' }
        }
        try {
          const expected = {
            workspaceId: change.workspaceId,
            paperId: change.paperId,
            annotationId: selected.unitId,
            row: null
          }
          const echo = annotationCreateInTransaction(
            deps,
            expected,
            change.paperId,
            () => repos.annotations.insert(change.paperId, change.input)
          )
          return {
            kind: 'committed',
            committedWrite: {
              actualWrite: { unitId: selected.unitId, domain: 'reader', change: { annotationId: echo.id } },
              settlementUnit: committedCreate(selected, echo),
              dependencyUnits: []
            }
          }
        } catch (error) {
        if (!(error instanceof ReaderExpectationError)) throw error
          return { kind: 'rejected', reason: 'conditional-write-conflict' }
        }
      }

      if (input.direction === 'undo') {
        const change = parseDelete(selected.inverse.undo)
        if (change === null || change.paperId !== paperId) {
          return { kind: 'rejected', reason: 'unit-payload-conflict' }
        }
        if (currentWorkspaceId === undefined || currentWorkspaceId() !== change.workspaceId) {
          return { kind: 'rejected', reason: 'workspace-stale' }
        }
        try {
          const deleted = annotationDeleteInTransaction(
            deps,
            {
              workspaceId: change.workspaceId,
              paperId: change.paperId,
              annotationId: change.annotationId,
              row: change.annotation
            },
            change.annotationId,
            () => repos.annotations.delete(change.annotationId)
          )
          if (!deleted) return { kind: 'rejected', reason: 'write-missed' }
          return {
            kind: 'committed',
            committedWrite: {
              actualWrite: { unitId: selected.unitId, domain: 'reader', change },
              settlementUnit: selected
            }
          }
        } catch (error) {
        if (!(error instanceof ReaderExpectationError)) throw error
          return { kind: 'rejected', reason: 'conditional-write-conflict' }
        }
      }

      const parsedRedo = readerAnnotationCreateEchoSchema.safeParse(selected.inverse.redo)
      if (!parsedRedo.success || parsedRedo.data.paperId !== paperId) {
        return { kind: 'rejected', reason: 'unit-payload-conflict' }
      }
      const change = parsedRedo.data
      if (currentWorkspaceId === undefined || currentWorkspaceId() !== change.workspaceId) {
        return { kind: 'rejected', reason: 'workspace-stale' }
      }
      try {
        const echo = annotationCreateInTransaction(
          deps,
          {
            workspaceId: change.workspaceId,
            paperId: change.paperId,
            annotationId: change.annotation.id,
            row: null
          },
          change.paperId,
          () => repos.annotations.insert(change.paperId, change.input)
        )
        return {
          kind: 'committed',
          committedWrite: {
            actualWrite: { unitId: selected.unitId, domain: 'reader', change: { annotationId: echo.id } },
            settlementUnit: committedCreate(selected, echo),
            dependencyUnits: dependencyUnits(input.relatedUnits, change.paperId, change.annotation.id, echo.id, echo)
          }
        }
      } catch (error) {
        if (!(error instanceof ReaderExpectationError)) throw error
        return { kind: 'rejected', reason: 'conditional-write-conflict' }
      }
    }
  }
}
