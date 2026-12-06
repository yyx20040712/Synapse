/**
 * reader 操作层共享 run 适配（F-UNDOHIST-02 第二批）。
 * 复用 shared/history/run-history 和 per-tab lane；reader 档反向写一律携带
 * strict expected，冲突不退回无条件写。
 */
import { ApiClientError, api } from '../../../api/client'
import { makeRunHistory } from '../../../shared/history/run-history'
import type { HistoryOutcome, HistoryRunPort, HistoryUnit } from '../../../shared/history/history-types'
import type { ReaderHistoryConflictReason } from '@shared/ipc/reader-write-expectation.schemas'
import { currentReaderAuthorityEpoch, currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { bumpTextGeneration } from './reader-text-history'
import { allDraftRawPreflushes } from '../interact/annotation-draft-registry'
import type { Annotation } from '@shared/models/annotation'
import { remapAnnotationIds, toOperationInput, type ReaderOperationEntry } from './annotation-undo'
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { tabWriteBlocked } from './tab-closing-gate'
import { draftRawPreflushBlocked, type OpChainStartSnapshot } from '../interact/annotation-draft-registry'
import {
  readerOpHistoryRegistry,
  lookupReaderOpHistory
  , reanchorSharedAnnotationEcho
  , endSharedCommentEditSession
} from './reader-op-history-registry'
import { normalizeTextRawWriteResult } from '../../../shared/history/text-history-command-context'

export type SharedOpOutcome =
  | { done: false; reason: 'empty' | 'busy' | 'write-failed' | 'api-failed' }
  | { done: true; apply: { type: 'remove'; id: string } | { type: 'upsert'; annotation: Annotation } }

type OpEcho = Annotation | { ok: true }

function conflictOutcome(error: ApiClientError): HistoryOutcome<OpEcho> {
  const domainReason: ReaderHistoryConflictReason =
    error.reason === 'HISTORY_PAPER_MISSING' || error.reason === 'HISTORY_MISSING'
      ? 'HISTORY_MISSING'
      : error.reason === 'HISTORY_INVALID' ? 'HISTORY_INVALID' : 'HISTORY_STALE'
  const reason: 'missing' | 'invalid' | 'stale' =
    domainReason === 'HISTORY_MISSING'
      ? 'missing'
      : domainReason === 'HISTORY_INVALID' ? 'invalid' : 'stale'
  return {
    status: 'conflict',
    reason,
    domainReason,
    message: error.message
  }
}

function annotationExpected(
  paperId: string,
  annotationId: string,
  row: Annotation | null
) {
  return {
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId,
    annotationId,
    row
  }
}

async function executeEntry(
  paperId: string,
  entry: ReaderOperationEntry,
  direction: 'undo' | 'redo'
): Promise<HistoryOutcome<OpEcho>> {
  const failure = (e: unknown): HistoryOutcome<OpEcho> => {
    if (e instanceof ApiClientError) return conflictOutcome(e)
    return { status: 'failed', reason: 'write-failed', message: e instanceof Error ? e.message : '写失败' }
  }
  try {
    if (entry.kind === 'comment-edit') {
      const annotation = direction === 'undo' ? entry.before : entry.after
      const expectedRow = direction === 'undo' ? entry.after : entry.before
      const r = await api.reader.updateAnnotation({
        annotation,
        expected: annotationExpected(paperId, annotation.id, expectedRow)
      })
      return r.ok ? { status: 'applied', echo: r.data } : conflictOutcome(new ApiClientError(r.error.code, r.error.message, r.error.reason))
    }
    const annotation = entry.annotation
    if (
      (entry.kind === 'create' && direction === 'undo') ||
      (entry.kind === 'delete' && direction === 'redo')
    ) {
      const r = await api.reader.deleteAnnotation({
        annotationId: annotation.id,
        expected: annotationExpected(paperId, annotation.id, annotation)
      })
      return r.ok ? { status: 'applied', echo: r.data } : conflictOutcome(new ApiClientError(r.error.code, r.error.message, r.error.reason))
    }
    const r = await api.reader.saveAnnotation({
      paperId,
      annotation: toOperationInput(annotation),
      expected: annotationExpected(paperId, annotation.id, null)
    })
    return r.ok ? { status: 'applied', echo: r.data } : conflictOutcome(new ApiClientError(r.error.code, r.error.message, r.error.reason))
  } catch (e) {
    return failure(e)
  }
}

function notifyTextGeneration(paperId: string, apply: SharedOpOutcome): void {
  if (!apply.done) return
  const operation = apply.apply
  const annotationId = operation.type === 'upsert' ? operation.annotation.id : operation.id
  bumpTextGeneration(
    { paperId, kind: 'annotation-comment', annotationId },
    operation.type === 'upsert' ? operation.annotation.comment : undefined
  )
}

function applyOf(entry: ReaderOperationEntry, direction: 'undo' | 'redo', echo: OpEcho): SharedOpOutcome {
  if ('paperId' in echo) {
    return { done: true, apply: { type: 'upsert', annotation: echo } }
  }
  const target = entry.kind === 'comment-edit'
    ? (direction === 'undo' ? entry.before : entry.after)
    : entry.annotation
  return { done: true, apply: { type: 'remove', id: target.id } }
}

export async function runSharedOpHistory(
  paperId: string,
  direction: 'undo' | 'redo',
  applyToStore?: (outcome: SharedOpOutcome) => void,
  atEnqueue?: OpChainStartSnapshot
): Promise<SharedOpOutcome> {
  const scope = lookupReaderOpHistory(paperId)?.scope
  if (scope === undefined) return { done: false, reason: 'empty' }
  // [回炉 B1] 命令代际=入队刻捕获（排队期换代→admitCommand 判废，旧命令不归新 G）
  const authorityEpochAtStart = atEnqueue?.epoch ?? currentReaderAuthorityEpoch()
  // [F-NOTESRAW-01] 排队项起步复核：本篇挂载总评有待写而宿主未就绪——不提交打开
  // 单元、不建复合任务、不逆写（零 api；入队前查在 reader-history-commands.chainOp）
  if (draftRawPreflushBlocked(paperId)) return { done: false, reason: 'busy' }
  const preflushes = allDraftRawPreflushes(paperId).map((handler) => handler.prepare(atEnqueue?.starts.get(handler) ?? undefined))
  const execution: { unit?: HistoryUnit<ReaderOperationEntry> } = {}
  const runHistory = makeRunHistory(readerOpHistoryRegistry)
  try {
    const outcome = await runHistory<ReaderOperationEntry, OpEcho>(scope, direction, {
      admitCommand: () =>
        currentReaderAuthorityEpoch() === authorityEpochAtStart &&
        !quitWriteBlocked() &&
        !tabWriteBlocked(paperId),
      inLane: (task) => enqueueTabTask(paperId, task),
      selectAt: 'afterPrepare',
      async prepare() {
        for (const pre of preflushes) {
          if (!normalizeTextRawWriteResult(await pre.run()).ok) return { status: 'blocked', reason: 'gate' }
        }
        return { status: 'applied', echo: undefined }
      },
      execute: (unit: HistoryUnit<ReaderOperationEntry>, commandDirection) => {
        execution.unit = unit
        endSharedCommentEditSession(paperId)
        return executeEntry(paperId, unit.changes, commandDirection)
      },
      settlement(unit) {
        return { opposite: unit, pending: [], missingPolicy: 'keepApplied' }
      },
      rewrite(unit, echo) {
        const target = unit.changes.kind === 'comment-edit'
          ? (direction === 'undo' ? unit.changes.before : unit.changes.after)
          : unit.changes.annotation
        if ('id' in echo && echo.id !== target.id) remapAnnotationIds(paperId, target.id, echo.id)
        if ('createdAt' in echo) reanchorSharedAnnotationEcho(paperId, echo.id, echo)
      },
      apply(unit, echo) {
        const result = applyOf(unit.changes, direction, echo)
        applyToStore?.(result)
        notifyTextGeneration(paperId, result)
      }
    } satisfies HistoryRunPort<ReaderOperationEntry, OpEcho>)
    if (outcome.status === 'applied') {
      const executed = execution.unit
      if (executed === undefined) return { done: false, reason: 'api-failed' }
      const result = applyOf(executed.changes, direction, outcome.echo)
      return result
    }
    if (outcome.status === 'noop') return { done: false, reason: 'empty' }
    if (outcome.status === 'superseded') return { done: false, reason: 'busy' }
    if (outcome.status === 'blocked') return { done: false, reason: 'write-failed' }
    if (outcome.status === 'failed') return { done: false, reason: outcome.reason === 'write-failed' ? 'write-failed' : 'api-failed' }
    return { done: false, reason: 'api-failed' }
  } finally {
    for (const pre of preflushes) pre.release()
  }
}

