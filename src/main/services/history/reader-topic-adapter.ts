/**
 * W2 reader 批注新增领域适配器。只在隔离课题历史构建中装配；条件写检查与
 * repo 写体由 reader-write-guard 单源提供，事务边界由 W1 协调器持有。
 * W9①：主件只分派——W4 comment 执行体迁 reader-topic-annotation-save，总评
 * paper-note-save 执行体驻 reader-topic-note。
 * W9③：独立删除执行体驻 reader-topic-delete；类型化改指器（含 create/delete
 * 结算单元）迁 reader-topic-annotation-remap——主件只分派与 W2 create 往返。
 */
import {
  readerAnnotationCreateChangeSchema,
  readerAnnotationCreateDraftSchema,
  readerAnnotationCreateEchoSchema,
  readerAnnotationDeleteChangeSchema
} from '../../../shared/history/reader-topic-contract'
import type {
  TopicHistoryDomainAdapter,
  TopicHistoryDomainInput,
  TopicHistoryDomainResult,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { singleKindKey, type TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import type { Repos } from '../../db/repos'
import {
  ReaderExpectationError,
  annotationCreateInTransaction,
  annotationDeleteInTransaction,
  type ReaderConditionalWriteDeps
} from '../reader-write-guard'
import { executeCommentSave } from './reader-topic-annotation-save'
import { executeNoteSave } from './reader-topic-note'
import { executeAnnotationDelete } from './reader-topic-delete'
import { dependencyUnitsForRebuild } from './reader-topic-annotation-remap'

function parseCreate(value: unknown) {
  const parsed = readerAnnotationCreateDraftSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function parseDelete(value: unknown) {
  const parsed = readerAnnotationDeleteChangeSchema.safeParse(value)
  return parsed.success ? parsed.data : null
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
          selected.command !== 'paper-note-save' &&
          selected.command !== 'annotation-delete') ||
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
      if (selected.command === 'annotation-delete') {
        return executeAnnotationDelete(deps, repos, input, selected, paperId)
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
            dependencyUnits: dependencyUnitsForRebuild(input.relatedUnits, change.paperId, change.annotation.id, echo.id, echo)
          }
        }
      } catch (error) {
        if (!(error instanceof ReaderExpectationError)) throw error
        return { kind: 'rejected', reason: 'conditional-write-conflict' }
      }
    }
  }
}
