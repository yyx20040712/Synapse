/**
 * [W9⑦ / UI02] 落位准入后、dragEnd 唤醒等待者之前，从被拖卡原会话冻结。
 * dragId 标识手势（连拖独立），nodeId 供 W8 定位。月组全体的原槽和基准是
 * 完整性见证，不能在排队后从活动图补取。跨月手调线也可能经过这次空出的格。
 */
import { lineageEdgeStateOf } from '@shared/history/lineage-edge-contract'
import type { LineageSlotRerouteIntent, SlotLanding } from '@shared/history/lineage-slot-reroute-contract'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { FolderContext } from '@shared/history/folder-context'
import { slotRouteChanges } from '@shared/lineage/slot-route-changes'
import { projectMonthLanding } from '@shared/lineage/month-slots'
import type { TopicHistoryClientState } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { currentRendererHistorySource } from '../../shared/history/renderer-history-source'
import type { LineageSession } from './lineage-session-registry'

export interface SlotRerouteGesture {
  nodeIds: string[]
  draggedNodeId: string
  dragId: string
  landing: SlotLanding
}

export interface FrozenTopicSlotRerouteIntent {
  payload: LineageSlotRerouteIntent
  /** 仅用于接纳段投影；main 不接受此映射，按实际行重算。 */
  slots: Map<string, number>
  routes: NonNullable<ReturnType<typeof slotRouteChanges>>
  epochAtFreeze: number
  generation: number
  folderId: string
  /** [T6.3-B] 接纳刻冻结的已核实活动夹上下文；null=未核实（提交面取号前拒绝）。 */
  source: FolderContext | null
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

export function freezeTopicSlotRerouteIntent(gesture: SlotRerouteGesture, session: LineageSession): FrozenTopicSlotRerouteIntent | null {
  if (session.status !== 'ready') return null
  const dragged = session.nodes.find((n) => n.id === gesture.draggedNodeId)
  if (dragged === undefined) return null
  const members = session.nodes.filter((n) => n.folderId === session.folderId && n.year === dragged.year && n.month === dragged.month)
  const plan = projectMonthLanding(members, dragged.id, gesture.landing)
  if (plan === null || plan.order.length !== gesture.nodeIds.length || plan.order.some((id, i) => id !== gesture.nodeIds[i])) return null
  if (plan.before.slots[members.indexOf(dragged)] === gesture.landing.slot) return null
  const expectedViaEdges = session.edges.filter((e) => e.via?.length).map(lineageEdgeStateOf)
  const { width, slot } = gesture.landing
  const payload: LineageSlotRerouteIntent = {
    kind: 'slot-reroute',
    workspaceId: currentReaderHistoryWorkspaceId(),
    folderId: session.folderId,
    dragId: gesture.dragId,
    nodeId: dragged.id,
    frame: { year: dragged.year, month: dragged.month },
    landing: expectedViaEdges.length === 0 ? { width, slot } : structuredClone(gesture.landing),
    expectedSlots: members.map((n) => ({ nodeId: n.id, slot: n.slot ?? null, slotWidth: n.slotWidth ?? null })),
    order: plan.order,
    expectedViaEdges
  }
  const slots = new Map(members.map((n, i) => [n.id, plan.after.slots[i]!]))
  const routes = slotRouteChanges(session.nodes, members, plan, payload.expectedViaEdges, payload.landing.scene)
  if (routes === null) return null
  return { payload, slots, routes, epochAtFreeze: session.invalidationEpoch, generation: session.sessionGeneration, folderId: session.folderId, source: currentRendererHistorySource(), session: null }
}
