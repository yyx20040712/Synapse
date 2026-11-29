/**
 * W2 reader 批注新增领域适配器。只在隔离课题历史构建中装配；条件写检查与
 * repo 写体由 reader-write-guard 单源提供，事务边界由 W1 协调器持有。
 */
import {
  readerAnnotationCreateChangeSchema,
  readerAnnotationCreateEchoSchema,
  readerAnnotationCreateDraftSchema,
  readerAnnotationDeleteChangeSchema
} from '../../../shared/history/reader-topic-contract'
import type {
  TopicHistoryChange,
  TopicHistoryDomainAdapter,
  TopicHistoryDomainInput,
  TopicHistoryDomainResult,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import type { Repos } from '../../db/repos'
import {
  ReaderExpectationError,
  annotationCreateInTransaction,
  annotationDeleteInTransaction,
  type ReaderConditionalWriteDeps
} from '../reader-write-guard'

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

/** 只改写同篇 annotation-reference 的类型化 ID 字段，保留每个单元的其余业务值。 */
function dependencyUnits(
  relatedUnits: readonly TopicHistoryUnit[],
  paperId: string,
  fromId: string,
  toId: string
): TopicHistoryUnit[] {
  return relatedUnits
    .filter((unit) =>
      unit.domain === 'reader' &&
      unit.scopeId[0] === paperId &&
      unit.command === 'annotation-reference' &&
      (referenceId(unit.forward) === fromId ||
        referenceId(unit.inverse.undo) === fromId ||
        referenceId(unit.inverse.redo) === fromId)
    )
    .map((unit) => ({
      ...unit,
      forward: mapReference(unit.forward, fromId, toId),
      inverse: {
        undo: mapReference(unit.inverse.undo, fromId, toId),
        redo: mapReference(unit.inverse.redo, fromId, toId)
      }
    }))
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
        selected.command !== 'annotation-create' ||
        (input.direction !== 'forward' && input.command !== input.direction)
      ) {
        return { kind: 'rejected', reason: 'domain-scope-conflict' }
      }
      const paperId = selected.scopeId[0]
      if (typeof paperId !== 'string' || paperId === '') {
        return { kind: 'rejected', reason: 'scope-conflict' }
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
            dependencyUnits: dependencyUnits(input.relatedUnits, change.paperId, change.annotation.id, echo.id)
          }
        }
      } catch (error) {
        if (!(error instanceof ReaderExpectationError)) throw error
        return { kind: 'rejected', reason: 'conditional-write-conflict' }
      }
    }
  }
}
