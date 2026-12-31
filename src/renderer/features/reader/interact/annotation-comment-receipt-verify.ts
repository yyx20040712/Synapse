/**
 * Task 5 / BR1 原件核实引擎叶件（自 annotation-comment-receipt 拆件——该件触
 * 500 物理行硬限；引擎函数与注释随代码迁移，门面再导出本件出口保持既有消费面
 * 零改动）。
 *
 * ── 原号核实（每次有界）──
 * 原号 cancel 查实（信封经取消契约 schema 解析后发送）：
 * - committed：暂不观察/ack，以原信封原样 submit 复领；严格验证通过才观察、
 *   内联确认、释放本号。验证项=两响应提交版本相等、同请求/代、当前会话未换、
 *   真实 settledUnit 的 unitId/域/命令/单篇/来源实例/变更 schema/课题、篇、
 *   标注与目标正文。observe 前后、ack 前后核会话绑定——刷新投影等待窗内换代
 *   即弃：旧号不释放新代同号、不 ack、不回显、不清 U；弃件用身份比较（同号被
 *   并发重登记时不误删新件），错号响应不结账、无权删除当前原件。
 * - no_change / 已登记 cancelled / 明确 rejected、failed：等价取消终态观察＋
 *   内联确认＋单号释放（结原账）；回显判读与业务应用由调用面负责。
 * - 传输再断、unknown、result_unknown、unrecorded、stale、复领不可信：仍待核
 *   实——不观察、不确认、不换号；每次核实有界，下一次独立操作再核。
 *
 * ── 确认失败与核后资格 ──
 * 内联确认单独失败→该号以 ackOnly 方式入仅核销队列（只补确认水位，不提供业务
 * 成功、不重领、不重写——绝不把原业务拒绝误签成功）；核实得出真实终态时按已
 * 核证据解除当前身份的未知粘滞（resolveDraftWriteUnknownByReceipt——仅核后证
 * 据可解除，普通回报不解除）。终态只在原路径应用一次，应用后按引用摘原件。
 */
import { unwrap } from '../../../api/client'
import {
  acknowledgeReady,
  api,
  observeAndRefresh,
  peekTopicHistorySession
} from '../../../shared/history/topic-history-client'
import { readerAnnotationCommentSaveChangeSchema } from '@shared/history/reader-topic-contract'
import {
  topicHistoryCancelReqSchema,
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  type TopicHistoryCancelResponse,
  type TopicHistorySubmitResponse
} from '@shared/history/topic-isolation-surface'
import type { Annotation } from '@shared/models/annotation'
import { resolveDraftWriteUnknownByReceipt } from './annotation-draft-retry'
import { isAnnotationWriteLive } from './annotation-draft-registry'
import { registerWriteOff } from './annotation-comment-receipt-writeoff'
import {
  dropCommentReceipt,
  peekCommentReceipt,
  receiptInstanceMatches,
  sessionStillBound,
  settleCancelTerminal,
  type PendingCommentReceipt,
  type ReceiptCoreOutcome,
  type ReceiptVerifyMode
} from './annotation-comment-receipt'

/** 核实单飞：并发调用共享同一在途核实，仅首次调用方应用业务面（applied=false
 *  只等待结果）。每次核实有界——无结论时原件与原意图保留，下一次独立操作再核。 */
export async function verifyReceiptOnce(
  receipt: PendingCommentReceipt,
  mode: ReceiptVerifyMode
): Promise<{ outcome: ReceiptCoreOutcome; applied: boolean }> {
  if (receipt.verifyFlight !== null) {
    const outcome = await receipt.verifyFlight
    return { outcome, applied: false }
  }
  const flight = verifyReceiptCore(receipt, mode)
  receipt.verifyFlight = flight
  const outcome = await flight
  receipt.verifyFlight = null
  return { outcome, applied: true }
}

async function verifyReceiptCore(receipt: PendingCommentReceipt, mode: ReceiptVerifyMode): Promise<ReceiptCoreOutcome> {
  const session = peekTopicHistorySession()
  if (session === null || receipt.prepared.session !== session || session.generation !== receipt.generation) {
    dropCommentReceipt(receipt.annotationId, receipt)
    return { kind: 'dropped' }
  }
  let cancelResponse: TopicHistoryCancelResponse
  try {
    cancelResponse = topicHistoryCancelResSchema.parse(
      await unwrap(api().cancel(topicHistoryCancelReqSchema.parse(receipt.prepared.request)))
    )
  } catch {
    return { kind: 'unconcluded' }
  }
  if (
    cancelResponse.generation !== receipt.generation ||
    cancelResponse.requestId !== receipt.requestId ||
    cancelResponse.currentGeneration !== session.generation
  ) {
    // 错号/错代回声：无权据此处置当前原件——原件与原意图保留，本轮无结论。
    return { kind: 'unconcluded' }
  }
  if (
    cancelResponse.unrecorded === true ||
    cancelResponse.status === 'unknown' ||
    cancelResponse.status === 'result_unknown' ||
    cancelResponse.status === 'stale'
  ) {
    return { kind: 'unconcluded' }
  }
  if (cancelResponse.status === 'committed') {
    const reclaimAllowed =
      mode !== 'write-off' &&
      receiptInstanceMatches(receipt) &&
      (mode !== 'write' || isAnnotationWriteLive(receipt.annotationId, receipt.gen))
    if (!reclaimAllowed) {
      // 目标判废/仅核销：只结协议账——不给已弃目标复领回填、造关联或分配新号。
      const ackOk = await settleCancelTerminal(session, cancelResponse)
      // 结算等待窗内改绑：不解除未知（旧结论不得触碰新代同身份记录）。
      if (!sessionStillBound(session)) {
        dropCommentReceipt(receipt.annotationId, receipt)
        return { kind: 'dropped' }
      }
      markConcluded(receipt, ackOk)
      return { kind: 'protocol-only' }
    }
    // 复领前核绑定：cancel 等待窗内改绑→旧号不向新会话重领。
    if (!sessionStillBound(session)) {
      dropCommentReceipt(receipt.annotationId, receipt)
      return { kind: 'dropped' }
    }
    let reclaimResponse: TopicHistorySubmitResponse
    try {
      reclaimResponse = topicHistoryResponseSchema.parse(await unwrap(api().submit(receipt.prepared.request)))
    } catch {
      // 复领无回执：cancel 响应继续不观察，原件与原意图保留待核实。
      return { kind: 'unconcluded' }
    }
    const verified = verifyReclaimEnvelope(receipt, cancelResponse, reclaimResponse, session.generation)
    if (verified === null) return { kind: 'unconcluded' }
    // observe 前核绑定：换代即弃——旧响应不观察不结算。
    if (!sessionStillBound(session)) {
      dropCommentReceipt(receipt.annotationId, receipt)
      return { kind: 'dropped' }
    }
    await observeAndRefresh(session, verified.response).catch(() => undefined)
    // observe 后、ack 前核绑定：快照等待窗内改绑→旧号不释放新代同号、不 ack。
    if (!sessionStillBound(session)) {
      dropCommentReceipt(receipt.annotationId, receipt)
      return { kind: 'dropped' }
    }
    const ackOk = await acknowledgeReady(session).catch(() => false)
    // ack 后核绑定：确认窗内改绑→不回显、不清 U、不交业务面结算。
    if (!sessionStillBound(session)) {
      dropCommentReceipt(receipt.annotationId, receipt)
      return { kind: 'dropped' }
    }
    markConcluded(receipt, ackOk)
    return { kind: 'committed', row: verified.row, committedVersion: verified.committedVersion, unit: verified.response.settledUnit! }
  }
  const ackOk = await settleCancelTerminal(session, cancelResponse)
  // 结原账后核绑定：确认窗内改绑→不交业务面（不回显不清 U）。
  if (!sessionStillBound(session)) {
    dropCommentReceipt(receipt.annotationId, receipt)
    return { kind: 'dropped' }
  }
  markConcluded(receipt, ackOk)
  if (cancelResponse.status === 'no_change') return { kind: 'no-change' }
  if (cancelResponse.status === 'cancelled') return { kind: 'closed-cancelled' }
  return { kind: 'explicit-failure', reason: cancelResponse.reason ?? null }
}

/** 复领响应严格验证（判定前不让投影观察该号——验证不过返回 null 不结算）。 */
function verifyReclaimEnvelope(
  receipt: PendingCommentReceipt,
  cancelResponse: TopicHistoryCancelResponse,
  reclaimResponse: TopicHistorySubmitResponse,
  currentGeneration: string
): { response: TopicHistorySubmitResponse; row: Annotation; committedVersion: number } | null {
  if (reclaimResponse.status !== 'committed') return null
  if (reclaimResponse.generation !== receipt.generation || reclaimResponse.requestId !== receipt.requestId) return null
  if (reclaimResponse.currentGeneration !== currentGeneration) return null
  if (typeof cancelResponse.committedVersion !== 'number' || typeof reclaimResponse.committedVersion !== 'number') return null
  if (reclaimResponse.committedVersion !== cancelResponse.committedVersion) return null
  const unit = reclaimResponse.settledUnit
  if (unit === undefined) return null
  if (unit.unitId !== receipt.unitId) return null
  if (unit.domain !== 'reader' || unit.command !== 'annotation-comment-save') return null
  if (unit.scopeId.length !== 1 || unit.scopeId[0] !== receipt.paperId) return null
  if (unit.sourceInstance !== receipt.originInstance) return null
  const change = readerAnnotationCommentSaveChangeSchema.safeParse(unit.forward)
  if (!change.success) return null
  if (
    change.data.workspaceId !== receipt.workspaceId ||
    change.data.paperId !== receipt.paperId ||
    change.data.annotationId !== receipt.annotationId ||
    change.data.after.comment !== receipt.frozenValue
  ) return null
  return { response: reclaimResponse, row: change.data.after, committedVersion: reclaimResponse.committedVersion }
}

/**
 * 真实终态结论收口：确认通信失败时该号 ackOnly 入仅核销队列（下一轮收口只补
 * 确认水位，不重发取消）；无论确认如何原件一律按引用摘除——不残留旧会话可触
 * 碰的条目，另一入口不能借残留原件越过已应用的业务处理。随后按已核证据解除当
 * 前身份的未知粘滞（普通回报不解除；不对所有 explicit 回报取消未知）。
 */
function markConcluded(receipt: PendingCommentReceipt, ackOk: boolean): void {
  if (!ackOk) registerWriteOff(receipt.prepared, true)
  dropCommentReceipt(receipt.annotationId, receipt)
  resolveDraftWriteUnknownByReceipt(receipt.annotationId)
}

/**
 * 删除核实（接线面——发起删除时已有存活未决：仅核实不补写，不改宽 expected）。
 * 返回结构：no-pending=无未决；uncommitted-cancelled=原号未达已取消（可按原判
 * 废推进，零补写）；committed=已提交（row=真实结算行、committedVersion=原提交
 * 版本——strict 删除前值支撑）；no-change=原请求零写终态；explicit-failure=
 * 原请求明确业务失败（reason=主端原因）；unknown=未结（传输再断/未登记/复领
 * 不可信）——待核不删，保留原稿并提示。
 */
export type CommentReceiptDeleteVerification =
  | { kind: 'no-pending' }
  | { kind: 'uncommitted-cancelled' }
  | { kind: 'committed'; row: Annotation; committedVersion: number }
  | { kind: 'no-change' }
  | { kind: 'explicit-failure'; reason: string | null }
  | { kind: 'unknown' }

export async function verifyCommentReceiptForDelete(annotationId: string): Promise<CommentReceiptDeleteVerification> {
  const receipt = peekCommentReceipt(annotationId)
  if (receipt === null) return { kind: 'no-pending' }
  const { outcome } = await verifyReceiptOnce(receipt, 'probe')
  switch (outcome.kind) {
    case 'committed':
      return { kind: 'committed', row: outcome.row, committedVersion: outcome.committedVersion }
    case 'no-change':
      return { kind: 'no-change' }
    case 'closed-cancelled':
      return { kind: 'uncommitted-cancelled' }
    case 'explicit-failure':
      return { kind: 'explicit-failure', reason: outcome.reason }
    default:
      return { kind: 'unknown' }
  }
}
