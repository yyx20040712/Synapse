/** W9④–⑧ 图正向命令的唯一派发点。准备不取号；真正提交才冻结请求号、
 * 单元和来源实例。未知结果保留原请求，已确认回滚后的新动作只复用业务前提。
 * [T6.3-B] 信封顶层的已核实活动夹上下文=意图冻结刻（各 freeze 件）捕获值
 * ——提交照冻结值发送，等待/入链不改签；运行期缺失=占号前拒绝（零意图零
 * 占号零提交，不默认主图）；未知结果的原件重发按原冻结请求（同号同载荷
 * 核账）。 */
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import { unwrap } from '../../api/client'
import {
  acknowledgeReady, allocateTopicHistoryRequestId, api, ensureTopicHistorySession,
  observeAndRefresh, type TopicHistoryUnitOutcome
} from '../../shared/history/topic-history-client'
import type { FrozenTopicEdgeIntent } from './lineage-topic-edge-intent'
import type { FrozenTopicLineNamesIntent } from './lineage-topic-line-names-intent'
import type { FrozenTopicNoteIntent } from './lineage-topic-note-intent'
import type { FrozenTopicRemoveNodeIntent } from './lineage-topic-remove-node-intent'
import type { FrozenTopicSlotRerouteIntent } from './lineage-topic-slot-intent'

export type ForwardIntent = FrozenTopicEdgeIntent | FrozenTopicLineNamesIntent | FrozenTopicNoteIntent
  | FrozenTopicRemoveNodeIntent | FrozenTopicSlotRerouteIntent

export async function prepareForward<T extends ForwardIntent>(intent: T): Promise<{ done: true; prepared: T } | { done: false }> {
  const frozen = { ...intent, payload: structuredClone(intent.payload) }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.payload.workspaceId) return { done: false }
  return { done: true, prepared: { ...frozen, session } }
}

export async function submitForward(prepared: ForwardIntent): Promise<TopicHistoryUnitOutcome> {
  const session = prepared.session!
  // [T6.3-B] 未派发的新意图缺冻结来源=占号前拒绝；已派发原件照原冻结请求重发
  let request = prepared.request
  if (request === undefined) {
    const source = prepared.source
    if (source === undefined || source === null) {
      return { done: false, reason: 'stale', detail: 'history-source-missing' }
    }
    request = {
      generation: session.generation,
      request: {
        requestId: allocateTopicHistoryRequestId(session),
        originInstance: String(prepared.generation),
        source,
        unit: {
          unitId: crypto.randomUUID(),
          domain: 'lineage',
          command: prepared.payload.kind,
          scopeId: [prepared.folderId],
          forward: prepared.payload,
          inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
        } satisfies TopicHistoryUnit
      }
    }
    prepared.request = request
  }
  const response = await unwrap(api().submit(request))
  // 投影刷新和连续确认失败都不能把已取得的业务终态改报为传输未知。
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) return { done: false, reason: 'stale' }
  await acknowledgeReady(session).catch(() => false)
  if (response.status === 'committed' || response.status === 'no_change') return { done: true, response }
  return {
    done: false,
    reason: response.status === 'stale' || response.status === 'cancelled' ? 'stale' : response.status === 'rejected' ? 'rejected' : 'failed',
    ...(response.reason === undefined ? {} : { detail: response.reason })
  }
}
