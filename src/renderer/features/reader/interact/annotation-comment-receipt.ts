/**
 * Task 5 / BR1 存活批注双传无响应的原件核实域件（同域新增件）。本件是登记与
 * 核账的门面与核心表：待核实原件表、跨叶共享类型、等价取消终态结算原语与接
 * 线查询面。核实引擎在 annotation-comment-receipt-verify，仅核销队列在
 * annotation-comment-receipt-writeoff，业务面（回显应用、结算关联、当前稿新
 * 写）在 annotation-comment-receipt-write、annotation-comment-raw 与
 * annotation-comment-isolation；核实引擎与仅核销队列在 annotation-comment-
 * receipt-verify/-writeoff 叶件——本件不反向依赖任何叶件（无运行期环），既有
 * 消费方按需直指真实叶件。
 *
 * ── 待核实原件（同一目标至多一份）──
 * 目标=绑定工作区＋会话代＋篇＋打开实例＋annotationId。comment 保存两次传输都
 * 无响应且目标存活时，冻结的原始请求（信封＋冻结前后行＋冻结刻批注写代际与修
 * 订票据）登记为待核实原件：只持纯数据，不留组件、可执行回调或第二份可编辑稿。
 * 下次有资格的本目标操作先以原号 cancel 查实，再按真实终态处置（引擎细则与验
 * 证项见 verify 叶件头注）。
 *
 *
 * ── 换代边界 ──
 * 权威会话换代才弃旧代本地记录（读面惰性 purge），不因切 tab、重挂、结构代前
 * 进或删除清同代意图；弃件一律身份比较（同号被并发重登记时不误删新件）；跨
 * 代/错号响应不结算、不确认、不回显。
 */
import { ANNOTATION_SAVE_UNKNOWN } from '../reader-write-copy'
import {
  observeAndRefresh,
  acknowledgeReady,
  peekTopicHistorySession
} from '../../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { verifyEchoRow } from '../../../shared/history/topic-echo-row-verify'
import { readerAnnotationCommentSaveChangeSchema } from '@shared/history/reader-topic-contract'
import type { TopicHistoryCancelResponse } from '@shared/history/topic-isolation-surface'
import { topicHistoryResponseSchema } from '@shared/history/topic-isolation-surface'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import type { PreparedTopicAnnotationCommentSave } from '../../../shared/history/topic-comment-client'
import type { Annotation } from '@shared/models/annotation'
import { useReaderStore } from '../state/reader.store'
import { textGeneration, type TextTargetKey } from '../state/reader-text-history'
import { isAnnotationWriteLive } from './annotation-draft-registry'
import type { DraftWriteAttempt } from './annotation-draft-retry'
import { notifyDraftIo } from './draft-io-state'

/** 双传无响应、原件待核实的用户可见文案（区别于确定失败文案）。 */
export const COMMENT_SAVE_PENDING = ANNOTATION_SAVE_UNKNOWN

/** 核实模式：write=可复领可回显；write-off=仅核销（判废/换代，不复领不回显）；
 *  probe=删除前只核实（按会话与实例复领取证，不按批注写代际拦截）。 */
export type ReceiptVerifyMode = 'write' | 'write-off' | 'probe'

export type ReceiptCoreOutcome =
  | { kind: 'committed'; row: Annotation; committedVersion: number; unit: TopicHistoryUnit }
  | { kind: 'no-change' }
  | { kind: 'closed-cancelled' }
  | { kind: 'explicit-failure'; reason: string | null }
  | { kind: 'protocol-only' }
  | { kind: 'unconcluded' }
  | { kind: 'dropped' }

/**
 * 待核实原件（纯数据）：原信封与冻结前后行是复领/回显的唯一凭据；frozenGen=
 * 冻结刻批注写代际（复领前三检）；frozenRevision/frozenTextGen=修订票据（新修
 * 订判据——重输同值也是新修订；revision 为随写身份携带的可选只读修订，缺证时
 * 用文本代际兜底）。未决表只存业务未知原件：任何已取得并验证的终态只在原路
 * 径应用一次，应用后按引用摘除；确认通信失败不经本表保留——该号由仅核销队列
 * 以 ackOnly 方式只补确认水位（不提供业务成功、不重领、不重写）。
 */
export interface PendingCommentReceipt {
  annotationId: string
  paperId: string
  workspaceId: string
  originInstance: string
  generation: string
  gen: number
  requestId: number
  unitId: string
  prepared: PreparedTopicAnnotationCommentSave
  frozenBefore: Annotation
  frozenAfter: Annotation
  frozenValue: string
  frozenRevision: number | null
  frozenTextGen: number
  verifyFlight: Promise<ReceiptCoreOutcome> | null
}

const pendingReceipts = new Map<string, PendingCommentReceipt>()

function targetKeyOf(receipt: PendingCommentReceipt): TextTargetKey {
  return { paperId: receipt.paperId, kind: 'annotation-comment', annotationId: receipt.annotationId }
}

function instanceMatches(receipt: PendingCommentReceipt): boolean {
  return useReaderStore.getState().tabs[receipt.paperId]?.instanceId === receipt.originInstance
}

/** 来源实例三检单源（核实引擎复领门与业务面回显门共用）。 */
export function receiptInstanceMatches(receipt: PendingCommentReceipt): boolean {
  return instanceMatches(receipt)
}

/** 权威会话换代或解绑后才弃旧代本地记录（读面惰性 purge；同代记录不清）。 */
function purgeStaleReceipts(): void {
  const session = peekTopicHistorySession()
  for (const [id, receipt] of [...pendingReceipts.entries()]) {
    if (session === null || receipt.generation !== session.generation || receipt.prepared.session !== session) {
      pendingReceipts.delete(id)
      notifyDraftIo(receipt.paperId)
    }
  }
}

/**
 * 双传无响应且目标存活时登记待核实原件（冻结面在 bookkeeping 共用体——普通写
 * 与裸写共用）。信封载荷解析失败（不可能形状）不登记，调用面按未结处理。
 * frozenRevision 取随写身份的可选只读修订（主控接线面字段）。
 */
export function registerCommentReceipt(prepared: PreparedTopicAnnotationCommentSave, gen: number, attempt?: DraftWriteAttempt): boolean {
  const request = prepared.request.request
  if (!('unit' in request) || request.unit.command !== 'annotation-comment-save') return false
  if (typeof request.originInstance !== 'string') return false
  const change = readerAnnotationCommentSaveChangeSchema.safeParse(request.unit.forward)
  if (!change.success) return false
  const existing = pendingReceipts.get(change.data.annotationId)
  if (existing !== undefined) {
    // 单目标至多一份可续核原件：保留链首（更早请求号）；后来信封返回未登记，
    // 由调用面对自己的信封登记取消让位（不吞号；取消通信不可信转仅核销队列）。
    return false
  }
  pendingReceipts.set(change.data.annotationId, {
    annotationId: change.data.annotationId,
    paperId: change.data.paperId,
    workspaceId: change.data.workspaceId,
    originInstance: request.originInstance,
    generation: prepared.session.generation,
    gen,
    requestId: request.requestId,
    unitId: request.unit.unitId,
    prepared,
    frozenBefore: change.data.before,
    frozenAfter: change.data.after,
    frozenValue: change.data.after.comment,
    frozenRevision: attempt?.revision ?? null,
    frozenTextGen: textGeneration({
      paperId: change.data.paperId,
      kind: 'annotation-comment',
      annotationId: change.data.annotationId
    }),
    verifyFlight: null
  })
  // [Task 8 / A] 原件登记即「保存结果待确认」事实成立——发布只读通知
  notifyDraftIo(change.data.paperId)
  return true
}

/** 读面（惰性 purge 后取）：null=无待核实原件。 */
export function peekCommentReceipt(annotationId: string): PendingCommentReceipt | null {
  purgeStaleReceipts()
  return pendingReceipts.get(annotationId) ?? null
}

/** 前驱查（§2.3 链首必须再查前驱）：比本号更早且未结的原件才拦；已核准业务
 *  终态的确认债（已知成功）不拦链——仅缺确认水位，由仅核销面补齐。 */
export function peekBlockingCommentReceipt(annotationId: string, requestId: number): PendingCommentReceipt | null {
  const receipt = peekCommentReceipt(annotationId)
  if (receipt === null || receipt.requestId >= requestId) return null
  return receipt
}

/**
 * 弃件（身份比较）：只摘表中仍是本件的条目——同号被并发重登记时不误删新件；
 * 无 receipt 引用的换代 purge 面按 annotationId 直接摘。
 */
export function dropCommentReceipt(annotationId: string, receipt?: PendingCommentReceipt): void {
  if (receipt === undefined) {
    const current = pendingReceipts.get(annotationId)
    pendingReceipts.delete(annotationId)
    if (current !== undefined) notifyDraftIo(current.paperId)
    return
  }
  if (pendingReceipts.get(annotationId) === receipt) {
    pendingReceipts.delete(annotationId)
    // [Task 8 / A] 原件了结——发布只读通知（文件夹写投影不再报未确认）
    notifyDraftIo(receipt.paperId)
  }
}

/** 本篇待核实原件清单（仅核销快照面消费；同工作区＋篇，实例可选过滤）。 */
export function listPaperCommentReceipts(input: {
  workspaceId: string
  paperId: string
  tabInstanceId?: string | undefined
}): PendingCommentReceipt[] {
  purgeStaleReceipts()
  const out: PendingCommentReceipt[] = []
  for (const receipt of pendingReceipts.values()) {
    if (receipt.workspaceId !== input.workspaceId || receipt.paperId !== input.paperId) continue
    if (input.tabInstanceId !== undefined && receipt.originInstance !== input.tabInstanceId) continue
    out.push(receipt)
  }
  return out
}

/**
 * 接线查询面（主控对接）：该目标是否存在仍未核准业务终态的 comment 保存原件。
 * 已核准业务终态的确认债（ack-debt，已知业务成功）不算未决——不挡撤销、不触
 * 发业务写。逐项校验当前会话绑定与冻结代一致、工作区一致、篇一致；instanceId
 * 非 undefined 时再校验与冻结来源实例一致（undefined 只按会话/篇/目标判）。
 */
export function hasPendingCommentSave(paperId: string, annotationId: string, instanceId: string | undefined): boolean {
  const receipt = peekCommentReceipt(annotationId)
  if (receipt === null) return false
  if (receipt.paperId !== paperId) return false
  const session = peekTopicHistorySession()
  if (session === null || session.generation !== receipt.generation || receipt.prepared.session !== session) return false
  if (receipt.workspaceId !== currentReaderHistoryWorkspaceId()) return false
  if (instanceId !== undefined && receipt.originInstance !== instanceId) return false
  return true
}

/** 修订票据判据：revision 两侧都在场时严格相等；任一侧缺席回退文本代际。 */
export function receiptRevisionUnchanged(receipt: PendingCommentReceipt, currentRevision: number | null | undefined): boolean {
  if (receipt.frozenRevision !== null && currentRevision !== null && currentRevision !== undefined) {
    return receipt.frozenRevision === currentRevision
  }
  return textGeneration(targetKeyOf(receipt)) === receipt.frozenTextGen
}

/** 目标存活＋来源实例三检（复领前/回显前/当前稿派发前共用）。 */
export function receiptTargetLive(receipt: PendingCommentReceipt): boolean {
  return isAnnotationWriteLive(receipt.annotationId, receipt.gen) && instanceMatches(receipt)
}

/** no_change 回显行核读：found=真实在场且同目标同值；superseded=行在但正文已
 *  不同（前驱核准后异稿——需独立写）；missing=读失败/缺席/通道缺席（不报已
 *  存、不用新写复活）。 */
export type ReceiptNoChangeEcho =
  | { kind: 'found' | 'superseded'; row: Annotation }
  | { kind: 'missing' }

export async function verifyReceiptNoChangeEchoRow(receipt: PendingCommentReceipt): Promise<ReceiptNoChangeEcho> {
  const verification = await verifyEchoRow(receipt.paperId, receipt.annotationId)
  if (verification.kind !== 'found') return { kind: 'missing' }
  return verification.row.comment === receipt.frozenValue
    ? { kind: 'found', row: verification.row }
    : { kind: 'superseded', row: verification.row }
}

/**
 * 等价取消终态结算原语（核实引擎与仅核销面共用）：观察前复核当前会话绑定与
 * 响应代际——换代/跨代响应不观察不结算（不误释新代同号意图）；随后内联确认。
 * 返回确认是否补齐。
 */
export async function settleCancelTerminal(
  session: NonNullable<ReturnType<typeof peekTopicHistorySession>>,
  response: TopicHistoryCancelResponse
): Promise<boolean> {
  const sessionNow = peekTopicHistorySession()
  if (sessionNow !== session || sessionNow.generation !== session.generation) return false
  if (response.currentGeneration !== session.generation) return false
  const shaped = topicHistoryResponseSchema.safeParse(response)
  if (!shaped.success) return false
  await observeAndRefresh(session, shaped.data).catch(() => undefined)
  // observe 后核绑定：刷新投影等待窗内改绑→不 ack、不释放本号。
  if (!sessionStillBound(session)) return false
  return acknowledgeReady(session).catch(() => false)
}

/** 会话绑定复核（observe 前后、ack 前后共用）：换代即失联。 */
export function sessionStillBound(session: NonNullable<ReturnType<typeof peekTopicHistorySession>>): boolean {
  const sessionNow = peekTopicHistorySession()
  return sessionNow === session && sessionNow.generation === session.generation
}

/** 测试隔离锚（生产代码不调用——resetCommentIsolationForTests 委托）。 */
export function resetCommentReceiptsForTests(): void {
  pendingReceipts.clear()
}
