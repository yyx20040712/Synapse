/**
 * [W9⑦ 拖放重排] 按手势冻结本图意图，提交与失败归属统一在 lineage-topic-forward。
 * - freeze：store.reorderMonthSlots 在落位准入已核、registry.dragEnd 唤醒等待者
 *   **之前**同步调用——从原 entry 数据冻结（不读执行时的活动图）：frame=变化帧
 *   （被拖卡年/月）、expectedSlots=月组全体成员冻结原 slot（含未变成员——完整
 *   性见证）、order=新序（月组全序透写）、expectedViaEdges=应清 via 边两端完整
 *   值（月域语义=端点卡落在变化帧的 manual via 边——frameViaClearEdges 同一
 *   纯函数，main 侧独立重算集合与每行）。dragId=手势身份（非 nodeId——连拖=
 *   独立意图）；nodeId=实际被拖卡（W8 逆向定位）。冻结形状不符（status 非
 *   ready/被拖卡缺席/order≠成员集）=null——终止零写。
 */
import type { LineageEdgeState } from '@shared/history/lineage-edge-contract'
import { lineageEdgeStateOf } from '@shared/history/lineage-edge-contract'
import type { LineageSlotRerouteIntent } from '@shared/history/lineage-slot-reroute-contract'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { FolderContext } from '@shared/history/folder-context'
import type { TopicHistoryClientState } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { currentRendererHistorySource } from '../../shared/history/renderer-history-source'
import { frameViaClearEdges } from './lineage-history-commands'
import type { LineageSession } from './lineage-session-registry'

/** 命令层手势原参（store.reorderMonthSlots 薄传——冻结在本件完成） */
export interface SlotRerouteGesture {
  nodeIds: string[]
  draggedNodeId: string
  dragId: string
}

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代；
 *  [T6.3-B] source=dragEnd 冻结刻的已核实活动夹上下文，null=未核实——提交
 *  面占号前拒绝） */
export interface FrozenTopicSlotRerouteIntent {
  payload: LineageSlotRerouteIntent
  epochAtFreeze: number
  generation: number
  folderId: string
  /** [T6.3-B] 接纳刻冻结的已核实活动夹上下文；null=未核实（提交面取号前拒绝）。 */
  source: FolderContext | null
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

/** 冻结（原 entry 数据——见本件头注）。null=冻结形状不符（拒绝提交） */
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
  return { payload, epochAtFreeze: session.invalidationEpoch, generation: session.sessionGeneration, folderId: session.folderId, source: currentRendererHistorySource(), session: null }
}
