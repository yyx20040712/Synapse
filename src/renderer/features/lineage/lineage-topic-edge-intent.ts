/**
 * [W9④ 边和样式手势] 按手势冻结本图意图，提交与失败归属统一在 lineage-topic-forward。
 * - freeze/gesture→payload：lineage-edit-commands 传手势原参，本件按手势捕获
 *   会话身份（workspace/folder/代/epoch）并构造 strict 载荷（expected=冻结业务
 *   形状，null 归一；draw 的 UUID 已由命令层捕获一次）。
 */
import type { LineageAnchor, LineageEdge, LineageViaPoint } from '@shared/models/lineage'
import type { LineageEdgeStylePayload } from '@shared/history/lineage-style-contract'
import {
  lineageEdgeStateOf,
  type LineageEdgeIntentPayload,
  type LineageEdgeState
} from '@shared/history/lineage-edge-contract'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { FolderContext } from '@shared/history/folder-context'
import type { TopicHistoryClientState } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { currentRendererHistorySource } from '../../shared/history/renderer-history-source'
import type { LineageSession } from './lineage-session-registry'

/** 命令层手势原参（lineage-edit-commands 薄传——冻结在 lane.edge 薄壳完成）。
 *  [W9⑤] style 臂=既有边线形/颜色应用（applyEdgeLineStyle——dashed/color 成对
 *  置，冻结行随手势捕获；载荷 strict 子型在 lineage-style-contract） */
export type TopicEdgeGesture =
  | { command: 'draw'; edgeId: string; from: string; to: string; payload: { dashed: boolean; color: string; label: string; fromAnchor: LineageAnchor | null; toAnchor: LineageAnchor | null } }
  | { command: 'label'; edgeId: string; row: LineageEdge; label: string }
  | { command: 'style'; edgeId: string; row: LineageEdge; dashed: boolean; color: string }
  | { command: 'via'; edgeId: string; row: LineageEdge; via: LineageViaPoint[] | null }
  | { command: 'reconnect'; edgeId: string; row: LineageEdge; next: { end: 'from' | 'to'; anchor: LineageAnchor; node: string } }
  | { command: 'delete'; edgeId: string; row: LineageEdge }

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代）。
 *  [W9⑤] 载荷并集扩入 edge-style（lineage-style-contract 子型——④五子型行为零变）
 *  [T6.3-B] source=意图同步接纳刻冻结的已核实活动夹上下文（submit 信封顶层
 *  同源发送；null=冻结刻无已核实活动夹——提交面在占号前拒绝，不默认主图）。 */
export interface FrozenTopicEdgeIntent {
  payload: LineageEdgeIntentPayload | LineageEdgeStylePayload
  epochAtFreeze: number
  generation: number
  folderId: string
  /** [T6.3-B] 接纳刻冻结的已核实活动夹上下文；null=未核实（提交面取号前拒绝）。 */
  source: FolderContext | null
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

const expectedOf = (row: LineageEdge): LineageEdgeState => lineageEdgeStateOf(row)

export function freezeTopicEdgeIntent(gesture: TopicEdgeGesture, session: LineageSession): FrozenTopicEdgeIntent {
  const folderId = session.folderId
  const generation = session.sessionGeneration
  const common = { workspaceId: currentReaderHistoryWorkspaceId(), folderId, edgeId: gesture.edgeId }
  const payload: LineageEdgeIntentPayload | LineageEdgeStylePayload =
    gesture.command === 'draw'
      ? { kind: 'edge-draw', ...common, fromNode: gesture.from, toNode: gesture.to, label: gesture.payload.label, dashed: gesture.payload.dashed, color: gesture.payload.color, fromAnchor: gesture.payload.fromAnchor, toAnchor: gesture.payload.toAnchor }
      : gesture.command === 'label'
        ? { kind: 'edge-label', ...common, expected: expectedOf(gesture.row), label: gesture.label }
        : gesture.command === 'style'
          ? { kind: 'edge-style', ...common, expected: expectedOf(gesture.row), dashed: gesture.dashed, color: gesture.color }
          : gesture.command === 'via'
          ? { kind: 'edge-via', ...common, expected: expectedOf(gesture.row), via: gesture.via }
          : gesture.command === 'reconnect'
            ? { kind: 'edge-reconnect', ...common, expected: expectedOf(gesture.row), end: gesture.next.end, node: gesture.next.node, anchor: gesture.next.anchor }
            : { kind: 'edge-delete', ...common, expected: expectedOf(gesture.row) }
  return { payload, epochAtFreeze: session.invalidationEpoch, generation, folderId, source: currentRendererHistorySource(), session: null }
}

export { prepareForward as prepareTopicEdgeIntent, submitForward as submitPreparedTopicEdgeIntent } from './lineage-forward-request'
