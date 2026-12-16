/**
 * Task 5 / BR1 仅核销队列叶件（自 annotation-comment-receipt 拆件；门面
 * annotation-comment-receipt 再导出本件出口，save-coordinator/close-tab 经门
 * 面消费本篇仅核销面）。
 *
 * ── 仅核销队列 ──
 * 判废/换代/前驱未结拦截/登记冲突让位路径对已占号的原信封 cancel 通信不可信
 * （throw、unknown、result_unknown、unrecorded、绑定不符、确认单独失败）时按
 * 号登记仅核销队列：只可对原信封 cancel 或补确认，允许按号保留，不持有可调用
 * 写端；确认终态（含 committed）只结协议账，不给已弃目标复领回填、造关联或分
 * 配新号。条目只属登记时的原会话：入队、异步返回、出队都核对当前会话对象绑定
 * 与代际，换代条目随读面清除——不把旧代取消发给新会话；同号重新登记覆盖旧条
 * 目，出队删除限定当前快照条目引用（确认债等刚重登记的条目不遗失、不重提）。
 *
 * ── 本篇仅核销消费面 ──
 * 每轮收口决策起步同步调用一次（任何本轮写入与 await 之前）：第一个 await 前
 * 快照该篇队列与待确认原件集合，只消费快照——本轮新产生的条目留给下一轮真实
 * 收口；无待核销条目返回 null（不引入额外等待，普通关页保持原收口时序）。
 */
import { unwrap } from '../../../api/client'
import {
  acknowledgeReady,
  api,
  peekTopicHistorySession
} from '../../../shared/history/topic-history-client'
import { readerAnnotationCommentSaveChangeSchema } from '@shared/history/reader-topic-contract'
import {
  topicHistoryCancelReqSchema,
  topicHistoryCancelResSchema,
  type TopicHistoryCancelResponse
} from '@shared/history/topic-isolation-surface'
import type { PreparedTopicAnnotationCommentSave } from '../../../shared/history/topic-comment-client'
import { settleCancelTerminal } from './annotation-comment-receipt'

/** 仅核销队列条目：ackOnly=取消已确认登记、只缺确认水位（处理面不重发取消，
 *  只补确认）。 */
interface WriteOffEntry {
  requestId: number
  generation: string
  workspaceId: string
  paperId: string
  prepared: PreparedTopicAnnotationCommentSave
  ackOnly: boolean
}
const writeOffQueue = new Map<number, WriteOffEntry>()

/** 条目只属登记时的原会话：当前权威会话非登记会话即不入队（防新代同号误覆盖）。 */
function boundToPreparedSession(prepared: PreparedTopicAnnotationCommentSave): boolean {
  return peekTopicHistorySession() === prepared.session
}

/** 仅权威换代清旧：条目代际 ≠ 当前权威会话代际即出队（旧号不阻断新代同篇）。 */
function purgeStaleWriteOffs(): void {
  const session = peekTopicHistorySession()
  for (const [requestId, entry] of [...writeOffQueue.entries()]) {
    if (session === null || entry.generation !== session.generation) writeOffQueue.delete(requestId)
  }
}

/** 同步入队接口（核实引擎确认失败/判废取消回退共用）：只登记，不做任何业务处理。 */
export function registerWriteOff(prepared: PreparedTopicAnnotationCommentSave, ackOnly: boolean): void {
  const request = prepared.request.request
  if (!('unit' in request) || request.unit.command !== 'annotation-comment-save') return
  if (typeof request.originInstance !== 'string') return
  if (!boundToPreparedSession(prepared)) return
  const change = readerAnnotationCommentSaveChangeSchema.safeParse(request.unit.forward)
  if (!change.success) return
  writeOffQueue.set(request.requestId, {
    requestId: request.requestId,
    generation: prepared.session.generation,
    workspaceId: change.data.workspaceId,
    paperId: change.data.paperId,
    prepared,
    ackOnly
  })
}

/**
 * 判废/仅核销路径的原信封取消（REV7-1 口径：恰一次尝试）。确认真实终态（含
 * committed）只结协议账——等价取消终态观察＋内联确认＋单号释放，零回显零关联
 * 零新号；throw、unknown、result_unknown、unrecorded、绑定不符、确认单独失败
 * 转仅核销队列（确认单独失败转仅补确认条目）；stale 与换代无终态可结，停报不
 * 入账。返回是否取得可信登记终态。
 */
export async function cancelPreparedWithWriteOffFallback(prepared: PreparedTopicAnnotationCommentSave): Promise<boolean> {
  let response: TopicHistoryCancelResponse
  try {
    response = topicHistoryCancelResSchema.parse(
      await unwrap(api().cancel(topicHistoryCancelReqSchema.parse(prepared.request)))
    )
  } catch {
    if (boundToPreparedSession(prepared)) registerWriteOff(prepared, false)
    return false
  }
  if (
    response.requestId !== prepared.request.request.requestId ||
    response.generation !== prepared.request.generation ||
    response.currentGeneration !== prepared.session.generation
  ) {
    // 绑定不符：不结账——按原信封登记仅核销，下一轮收口再核销。
    if (boundToPreparedSession(prepared)) registerWriteOff(prepared, false)
    return false
  }
  if (
    response.unrecorded === true ||
    response.status === 'unknown' ||
    response.status === 'result_unknown'
  ) {
    if (boundToPreparedSession(prepared)) registerWriteOff(prepared, false)
    return false
  }
  if (response.status === 'stale') return false
  const ackOk = await settleCancelTerminal(prepared.session, response)
  if (!ackOk && boundToPreparedSession(prepared)) registerWriteOff(prepared, true)
  return true
}

/**
 * 本篇仅核销（每轮收口决策起步同步调用一次，任何本轮写入与 await 之前）：第
 * 一个 await 前一次性快照该篇的仅核销队列与待确认原件集合，只消费快照——本轮
 * 新产生的条目（含同轮确认失败重登记的仅补确认条目）留给下一轮真实收口，不当
 * 场重试。仅核销号逐个对原信封 cancel（确认终态只结协议账；通信再断/未登记按
 * 号保留）；确认债只补确认水位（不重发取消、不重复业务结算）。全部结清返回
 * true；无待核销条目返回 null。
 */
export function writeOffPaperCommentReceipts(input: {
  workspaceId: string
  paperId: string
}): Promise<boolean> | null {
  // 同步段先清换代旧号（第一个 await 之前），再取该篇快照。
  purgeStaleWriteOffs()
  const queueSnapshot = [...writeOffQueue.values()].filter(
    (entry) => entry.workspaceId === input.workspaceId && entry.paperId === input.paperId
  )
  if (queueSnapshot.length === 0) return null
  return settleWriteOffSnapshot(queueSnapshot)
}

async function settleWriteOffSnapshot(queueSnapshot: WriteOffEntry[]): Promise<boolean> {
  let allSettled = true
  for (const entry of queueSnapshot) {
    if (entry.ackOnly) {
      const ok = await settleAckDebtWatermark(entry.generation)
      // 出队限定当前快照条目引用：处理期间重登记的条目（如刚转仅补确认）不遗失。
      if (ok && writeOffQueue.get(entry.requestId) === entry) writeOffQueue.delete(entry.requestId)
      else allSettled = false
      continue
    }
    const confirmed = await cancelPreparedWithWriteOffFallback(entry.prepared)
    // 确认成功才出队，且限定当前快照条目引用——处理期间重登记的仅补确认条目
    // （取消已登记但 ack 单断）留给下一轮只补确认，不被吞掉。
    if (confirmed && writeOffQueue.get(entry.requestId) === entry) writeOffQueue.delete(entry.requestId)
    else allSettled = false
  }
  return allSettled
}

async function settleAckDebtWatermark(generation: string): Promise<boolean> {
  const session = peekTopicHistorySession()
  if (session === null || session.generation !== generation) return true
  return acknowledgeReady(session).catch(() => false)
}

/** 测试隔离锚（生产代码不调用——resetCommentIsolationForTests 委托）。 */
export function resetCommentWriteOffsForTests(): void {
  writeOffQueue.clear()
}
