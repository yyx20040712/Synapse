/**
 * W4 comment 保存与逆写的领域执行体（W9① 自 reader-topic-adapter 迁出——主件
 * 只分派；函数与注释随代码迁移，行为逐位一致）。正向补写端态门=事务内实读行；
 * 撤销/重做写回前值/重写新值均带严格整行 expected；同一实读行同时充当结算
 * before/after。
 */
import {
  readerAnnotationCommentRestoreSchema,
  readerAnnotationCommentSaveDraftSchema,
  type ReaderAnnotationCommentSaveChange
} from '../../../shared/history/reader-topic-contract'
import type {
  TopicHistoryDomainInput,
  TopicHistoryDomainResult,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import type { Annotation } from '../../../shared/models/annotation'
import { singleKindKey } from '../../../shared/history/topic-entity-deps'
import {
  ReaderExpectationError,
  classifyAnnotationRestoreInTransaction,
  annotationCommentRestoreInTransaction,
  annotationCommentSaveInTransaction,
  type ReaderConditionalWriteDeps
} from '../reader-write-guard'
import type { ZeroWriteCommittedResult } from './topic-history-write-fact'

/** W4 comment 保存提交结算（裁决 4）：undo/redo 均携带严格整行 expected——
 *  undo 期望当前端态=提交后行、写回提交前实读行；redo 对称。 */
function commentSaveSettlement(
  selected: TopicHistoryUnit,
  workspaceId: string,
  paperId: string,
  annotationId: string,
  before: Annotation,
  after: Annotation
): TopicHistoryUnit {
  const forward: ReaderAnnotationCommentSaveChange = {
    kind: 'annotation-comment-save',
    workspaceId,
    paperId,
    annotationId,
    before,
    after
  }
  return {
    ...selected,
    entityDeps: {
      forward: [
        singleKindKey('paper', paperId),
        singleKindKey('annotation', annotationId),
        singleKindKey('comment', annotationId)
      ],
      inverse: [
        singleKindKey('paper', paperId),
        singleKindKey('annotation', annotationId),
        singleKindKey('comment', annotationId)
      ]
    },
    forward,
    inverse: {
      undo: { ...forward, before: after, after: before },
      redo: forward
    }
  }
}

function parseCommentSaveChange(value: unknown): ReaderAnnotationCommentSaveChange | null {
  const parsed = readerAnnotationCommentRestoreSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export function executeCommentSave(
  deps: ReaderConditionalWriteDeps,
  repos: ReaderConditionalWriteDeps['repos'],
  input: TopicHistoryDomainInput,
  selected: TopicHistoryUnit,
  paperId: string
): TopicHistoryDomainResult {
  /** comment 等于目标值时零写返回 noop（无业务变化零单元）。 */
  const writeComment = (current: Annotation, comment: string): { noop: boolean; row: Annotation } => {
    if (current.comment === comment) return { noop: true, row: current }
    const saved = repos.annotations.update({ ...current, comment, updatedAt: new Date().toISOString() })
    if (saved === null) throw new ReaderExpectationError('CONFLICT', 'comment 写回缺失', 'HISTORY_MISSING')
    return { noop: false, row: saved }
  }

  if (input.direction === 'forward') {
    const parsed = readerAnnotationCommentSaveDraftSchema.safeParse(selected.forward)
    if (!parsed.success || parsed.data.paperId !== paperId) {
      return { kind: 'rejected', reason: 'unit-payload-conflict' }
    }
    const change = parsed.data
    if (deps.currentWorkspaceId === undefined || deps.currentWorkspaceId() !== change.workspaceId) {
      return { kind: 'rejected', reason: 'workspace-stale' }
    }
    try {
      const outcome = annotationCommentSaveInTransaction(
        deps,
        {
          workspaceId: change.workspaceId,
          paperId: change.paperId,
          annotationId: change.annotationId,
          comment: change.after.comment
        },
        (current) => writeComment(current, change.after.comment)
      )
      if (outcome.result.noop) return { kind: 'noop', reason: 'unchanged' }
      return {
        kind: 'committed',
        committedWrite: {
          actualWrite: {
            unitId: selected.unitId,
            domain: 'reader',
            change: { annotationId: change.annotationId, comment: outcome.result.row.comment }
          },
          settlementUnit: commentSaveSettlement(
            selected,
            change.workspaceId,
            paperId,
            change.annotationId,
            outcome.current,
            outcome.result.row
          )
        }
      }
    } catch (error) {
      if (!(error instanceof ReaderExpectationError)) throw error
      return { kind: 'rejected', reason: 'conditional-write-conflict' }
    }
  }

  const change = parseCommentSaveChange(input.direction === 'undo' ? selected.inverse.undo : selected.inverse.redo)
  if (change === null || change.paperId !== paperId) {
    return { kind: 'rejected', reason: 'unit-payload-conflict' }
  }
  if (deps.currentWorkspaceId === undefined || deps.currentWorkspaceId() !== change.workspaceId) {
    return { kind: 'rejected', reason: 'workspace-stale' }
  }
  try {
    // 主控裁决（重叠端态）：执行前先分类——当前端态已等于该方向写目标行时零写
    // 结算并移栈，不留陈旧可执行项
    const classified = classifyAnnotationRestoreInTransaction(
      deps,
      {
        workspaceId: change.workspaceId,
        paperId: change.paperId,
        annotationId: change.annotationId,
        row: change.before
      },
      change.after,
      change.annotationId
    )
    if (classified.kind === 'settle') {
      // [W8/R11 主控裁决] 已达端态零写移栈：带 zeroWrite 标记返回（main 内部事实——
      // runner 据此以共享常量登记 reason；真写分支维持缺省）。移栈/版本/载荷行为
      // 不变（w4-comment-isolation-rework 既有合约不动）。
      const settled: ZeroWriteCommittedResult = {
        kind: 'committed',
        committedWrite: {
          actualWrite: {
            unitId: selected.unitId,
            domain: 'reader',
            change: { annotationId: change.annotationId, comment: classified.current.comment }
          },
          settlementUnit: selected
        },
        zeroWrite: true
      }
      return settled
    }
    const result = annotationCommentRestoreInTransaction(
      deps,
      {
        workspaceId: change.workspaceId,
        paperId: change.paperId,
        annotationId: change.annotationId,
        row: change.before
      },
      change.annotationId,
      (current) => writeComment(current, change.after.comment)
    )
    if (result.noop) return { kind: 'noop', reason: 'unchanged' }
    return {
      kind: 'committed',
      committedWrite: {
        actualWrite: {
          unitId: selected.unitId,
          domain: 'reader',
          change: { annotationId: change.annotationId, comment: result.row.comment }
        },
        settlementUnit: selected
      }
    }
  } catch (error) {
    if (!(error instanceof ReaderExpectationError)) throw error
    return { kind: 'rejected', reason: 'conditional-write-conflict' }
  }
}
