/**
 * Task 5 / BR1 批注 comment 裸写体叶件（自 annotation-comment-receipt-write 拆
 * 件——该件触 500 物理行硬限；裸写函数与注释随代码迁移，isolation 薄接再导出
 * 保持 annotation-popups-actions 的 import 零改动）。
 *
 * ── 裸写体（history 命令预 flush 链任务体内直调——不自行入链，单层入链契约由
 * 调用方的链任务承载）──
 * - 判废在请求号分配前完成（防缺号）；无实例身份 fail-closed；意图绑定=第一次
 *   异步等待前。
 * - [Task5/BR1-S2 ③] 已知未决原件先核（协议面共用）：裸写预写双断落 pending
 *   权威记录挡收口等待面；核实成功/独立写成功按 ok 升级解除同一目标 verdict
 *   （无回显不假清、判废零凭据、pending 不降级覆写已落账面）；仅确认债补齐不
 *   重复业务结算（同值同修订直接成功、异稿按结算行独立写）。
 * - 核准后需要独立写当前稿时按现有 prepare 直接构造提交（before=真实结算行或
 *   现读行基线）；无未决原件按调用刻取号（时点不变）。
 */
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { prepareTopicAnnotationCommentSave } from '../../../shared/history/topic-comment-client'
import {
  normalizeTextRawWriteResult,
  type TextRawWriteResult
} from '../../../shared/history/text-history-command-context'
import type { Annotation } from '@shared/models/annotation'
import { useReaderStore } from '../state/reader.store'
import { annotationWriteGen, isAnnotationWriteLive } from './annotation-draft-registry'
import type { CommentIsolationWriteArgs } from './annotation-comment-isolation'
import {
  applyReceiptCoreOutcome,
  freezeCommentRows,
  resolveEntryReceipt,
  setAnnotationVerdict,
  submitWithBookkeeping,
  waitTableKey,
  type CommentBookkeepingOutcome,
  type ReceiptAwareVerdict
} from './annotation-comment-receipt-write'

/**
 * 隔离档 comment 裸写体（history 命令预 flush 链任务体内直调——不自行入链，
 * 单层入链契约由调用方的链任务承载）。已知未决原件先核（协议面共用）；裸写预
 * 写双断落 pending 权威记录挡收口等待面，核实成功/独立写成功按 ok 升级解除同
 * 一目标 verdict（无回显不假清、判废零凭据）；核准后需要独立写当前稿时按现有
 * prepare 直接构造提交。
 */
export async function submitCommentSaveRaw(args: CommentIsolationWriteArgs): Promise<TextRawWriteResult> {
  const gen = annotationWriteGen(args.annotation.id)
  if (!isAnnotationWriteLive(args.annotation.id, gen)) return { ok: false, row: null }
  // W7d/R3-补编：意图绑定=裸写体内的第一次异步等待前（无实例身份 fail-closed）。
  const originInstance = useReaderStore.getState().tabs[args.annotation.paperId]?.instanceId
  if (originInstance === undefined) return { ok: false, row: null }
  const workspaceId = currentReaderHistoryWorkspaceId()
  const key = waitTableKey(workspaceId, args.annotation.paperId, originInstance)
  let verdictRecorded = false
  const recordVerdict = (verdict: ReceiptAwareVerdict): void => {
    // 成功结果一律升级落账（解除同目标旧 pending）；非成功不降级覆写已落账面
    if (verdictRecorded && verdict !== 'ok') return
    verdictRecorded = true
    setAnnotationVerdict(key, args.annotation.id, verdict)
  }
  const tabRevisionAtEntry = useReaderStore.getState().tabs[args.annotation.paperId]?.editRevision ?? 0
  const rawRevisionAdvanced = (): boolean =>
    (useReaderStore.getState().tabs[args.annotation.paperId]?.editRevision ?? 0) !== tabRevisionAtEntry
  const plan = await resolveEntryReceipt(args.annotation.id)
  if (plan.action === 'verified') {
    if (!plan.applied) return { ok: false, row: null }
    const face = await applyReceiptCoreOutcome(plan.receipt, plan.outcome, {
      comment: args.comment,
      attempt: args.attempt,
      historyContext: args.historyContext,
      recordVerdict,
      revisionAdvanced: rawRevisionAdvanced()
    })
    if (face.action === 'stop') return { ok: false, row: null }
    if (face.action === 'done') return face.result
    return writeRawCurrentDraft(args, { beforeRow: face.beforeRow, workspaceId, originInstance, gen, recordVerdict })
  }
  // 无未决原件：裸预写按调用刻取号（时点不变），实读基线作 before。
  return writeRawCurrentDraft(args, { beforeRow: null, workspaceId, originInstance, gen, recordVerdict })
}

/** 裸写体的当前稿独立写（before=真实结算行或现读行基线；像裸预写一样直接提交）。 */
async function writeRawCurrentDraft(
  args: CommentIsolationWriteArgs,
  input: {
    beforeRow: Annotation | null
    workspaceId: string
    originInstance: string
    gen: number
    recordVerdict: (verdict: ReceiptAwareVerdict) => void
  }
): Promise<TextRawWriteResult> {
  const rows = input.beforeRow !== null
    ? { before: input.beforeRow, after: { ...input.beforeRow, comment: args.comment } }
    : freezeCommentRows(args.annotation, args.comment)
  const prepared = await prepareTopicAnnotationCommentSave({
    workspaceId: input.workspaceId,
    paperId: args.annotation.paperId,
    annotationId: args.annotation.id,
    before: rows.before,
    after: rows.after,
    originInstance: input.originInstance
  })
  if (!prepared.done) return { ok: false, row: null }
  const bookkeeping = await submitWithBookkeeping({
    annotation: args.annotation,
    comment: args.comment,
    historyContext: args.historyContext,
    attempt: args.attempt,
    prepared: prepared.prepared,
    gen: input.gen,
    recordVerdict: input.recordVerdict
  })
  return settleRawOutcome(bookkeeping, input.recordVerdict)
}

/** 裸写体结果落账：pending=未结挡等待面；结果按 ok 升级解除同目标旧 verdict。 */
function settleRawOutcome(bookkeeping: CommentBookkeepingOutcome, recordVerdict: (verdict: ReceiptAwareVerdict) => void): TextRawWriteResult {
  if (bookkeeping.kind === 'pending') recordVerdict('pending')
  if (bookkeeping.kind !== 'result') return { ok: false, row: null }
  const normalized = normalizeTextRawWriteResult(bookkeeping.result)
  recordVerdict(normalized.ok ? 'ok' : 'pending')
  return bookkeeping.result
}
