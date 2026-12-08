/**
 * W9⑦ 拖放重排意图件（renderer 冻结→W1 正向；执行体在 lineage-topic-slot-run，
 * 回显判读在 lineage-topic-slot-echo——分件申报：intent/run/echo 各≤190）。
 * - freeze：store.reorderMonthSlots 在落位准入已核、registry.dragEnd 唤醒等待者
 *   **之前**同步调用——从原 entry 数据冻结（不读执行时的活动图）：frame=变化帧
 *   （被拖卡年/月）、expectedSlots=月组全体成员冻结原 slot（含未变成员——完整
 *   性见证）、order=新序（月组全序透写）、expectedViaEdges=应清 via 边两端完整
 *   值（月域语义=端点卡落在变化帧的 manual via 边——frameViaClearEdges 同一
 *   纯函数，main 侧独立重算集合与每行）。dragId=手势身份（非 nodeId——连拖=
 *   独立意图）；nodeId=实际被拖卡（W8 逆向定位）。冻结形状不符（status 非
 *   ready/被拖卡缺席/order≠成员集）=null——落回既有 B8 settleEdit 路径。
 * - prepare：分配请求号即冻结载荷（同图族 prepare 形态；originInstance=图会话
 *   身份字符串形）；同号同载荷重试复用原冻结请求（structuredClone 深冻结）。
 * - submit：pending 逆side（main 结算面从实际行合成规范 delta 组）。
 * gates 在 lane 薄壳先判（内部 settle 写免用户闸——落位数据写同 B8 settleEdit
 * 语义）；本件只构造载荷与提交。
 */
import type { LineageEdgeState } from '@shared/history/lineage-edge-contract'
import { lineageEdgeStateOf } from '@shared/history/lineage-edge-contract'
import type { LineageSlotRerouteIntent } from '@shared/history/lineage-slot-reroute-contract'
import type { TopicHistoryRequest, TopicHistoryUnit } from '@shared/history/topic-contract'
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api,
  ensureTopicHistorySession,
  observeAndRefresh,
  type TopicHistoryClientState,
  type TopicHistoryUnitOutcome
} from '../../shared/history/topic-history-client'
import { unwrap } from '../../api/client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { frameViaClearEdges } from './lineage-history-commands'
import type { LineageSession } from './lineage-session-registry'

/** 命令层手势原参（store.reorderMonthSlots 薄传——冻结在本件完成） */
export interface SlotRerouteGesture {
  nodeIds: string[]
  draggedNodeId: string
  dragId: string
}

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代） */
export interface FrozenTopicSlotRerouteIntent {
  payload: LineageSlotRerouteIntent
  epochAtFreeze: number
  generation: number
  folderId: string
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

/** 冻结（原 entry 数据——见本件头注）。null=冻结形状不符（落回既有 B8 路径） */
export function freezeTopicSlotRerouteIntent(gesture: SlotRerouteGesture, session: LineageSession): FrozenTopicSlotRerouteIntent | null {
  if (session.status !== 'ready') return null
  const dragged = session.nodes.find((n) => n.id === gesture.draggedNodeId)
  if (dragged === undefined) return null
  const members = session.nodes.filter((n) => n.folderId === session.folderId && n.year === dragged.year && n.month === dragged.month)
  const memberIds = new Set(members.map((n) => n.id))
  // order 必须恰为月组成员全集的重排（不符=冻结形状不成立——不造意图）
  if (gesture.nodeIds.length !== members.length || gesture.nodeIds.some((id) => !memberIds.has(id))) return null
  const expectedViaEdges: LineageEdgeState[] = frameViaClearEdges(session.edges, memberIds).map((e) => lineageEdgeStateOf(e))
  const payload: LineageSlotRerouteIntent = {
    kind: 'slot-reroute',
    workspaceId: currentReaderHistoryWorkspaceId(),
    folderId: session.folderId,
    dragId: gesture.dragId,
    nodeId: gesture.draggedNodeId,
    frame: { year: dragged.year, month: dragged.month },
    expectedSlots: members.map((n) => ({ nodeId: n.id, slot: n.slot ?? null })),
    order: [...gesture.nodeIds],
    expectedViaEdges
  }
  return { payload, epochAtFreeze: session.invalidationEpoch, generation: session.sessionGeneration, folderId: session.folderId, session: null }
}

export type PreparedTopicSlotRerouteIntent = { done: true; prepared: FrozenTopicSlotRerouteIntent } | { done: false }

export async function prepareTopicSlotRerouteIntent(intent: FrozenTopicSlotRerouteIntent): Promise<PreparedTopicSlotRerouteIntent> {
  const frozen: FrozenTopicSlotRerouteIntent = { ...intent, payload: structuredClone(intent.payload) }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.payload.workspaceId) return { done: false }
  return { done: true, prepared: { ...frozen, session } }
}

export async function submitPreparedTopicSlotRerouteIntent(prepared: FrozenTopicSlotRerouteIntent): Promise<TopicHistoryUnitOutcome> {
  const session = prepared.session!
  const request = prepared.request ?? {
    generation: session.generation,
    request: {
      requestId: allocateTopicHistoryRequestId(session),
      originInstance: String(prepared.generation),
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
  const response = await unwrap(api().submit(request))
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) return { done: false, reason: 'stale' }
  const confirmationOk = await acknowledgeReady(session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed' || response.status === 'no_change') return { done: true, response }
  return {
    done: false,
    reason: response.status === 'stale' || response.status === 'cancelled' ? 'stale' : response.status === 'rejected' ? 'rejected' : 'failed',
    ...(response.reason === undefined ? {} : { detail: response.reason })
  }
}
