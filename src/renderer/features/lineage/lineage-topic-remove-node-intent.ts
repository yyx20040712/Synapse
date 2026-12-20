/**
 * [W9⑧ 删节点级联] 按手势冻结本图意图，提交与失败归属统一在 lineage-topic-forward。
 * - freeze：commands.removeNode 传手势原参（nodeId+冻结行），本件按手势捕获
 *   会话身份（workspace/folder/代/epoch）并构造 strict 载荷——三集合与 B8
 *   removeNodeWatches 同一纯函数单源（removeNodeCascadeSets）：related=触 N
 *   全部边（级联删除集）、surviving=同帧存留 via 边（via 清除集）、节点本身。
 *   冻结形状不符（status 非 ready/被删节点缺席）=null——终止零写。
 */
import { lineageEdgeStateOf } from '@shared/history/lineage-edge-contract'
import type { LineageRemoveNodeIntent } from '@shared/history/lineage-remove-node-contract'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { FolderContext } from '@shared/history/folder-context'
import type { TopicHistoryClientState } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { currentRendererHistorySource } from '../../shared/history/renderer-history-source'
import { removeNodeCascadeSets } from './lineage-history-commands'
import type { LineageNode } from '@shared/models/lineage'
import type { LineageSession } from './lineage-session-registry'

/** 命令层手势原参（lineage-edit-commands 薄传——冻结在本件完成；row=冻结行） */
export interface TopicRemoveNodeGesture {
  nodeId: string
  row: LineageNode
}

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代；
 *  [T6.3-B] source=手势冻结刻的已核实活动夹上下文，null=未核实——提交面
 *  占号前拒绝） */
export interface FrozenTopicRemoveNodeIntent {
  payload: LineageRemoveNodeIntent
  epochAtFreeze: number
  generation: number
  folderId: string
  /** [T6.3-B] 接纳刻冻结的已核实活动夹上下文；null=未核实（提交面取号前拒绝）。 */
  source: FolderContext | null
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

/**
 * 冻结（原 entry 数据——见本件头注；三集合=removeNodeCascadeSets 同源）。null=
 * 冻结形状不符（拒绝提交）。expectedCascadeEdges/expectedSurvivingViaEdges
 * 携两端完整冻结值（捕获面非执行面——main 实读邻接闭包独立重算集合与每行）。
 */
export function freezeTopicRemoveNodeIntent(gesture: TopicRemoveNodeGesture, session: LineageSession): FrozenTopicRemoveNodeIntent | null {
  if (session.status !== 'ready') return null
  const n = session.nodes.find((x) => x.id === gesture.nodeId)
  if (n === undefined) return null
  const sets = removeNodeCascadeSets(session.nodes, session.edges, n.id)
  const payload: LineageRemoveNodeIntent = {
    kind: 'remove-node',
    workspaceId: currentReaderHistoryWorkspaceId(),
    folderId: session.folderId,
    nodeId: n.id,
    frame: { year: n.year, month: n.month ?? null },
    expectedCascadeEdges: sets.related.map((e) => lineageEdgeStateOf(e)),
    expectedSurvivingViaEdges: sets.surviving.map((e) => lineageEdgeStateOf(e))
  }
  return { payload, epochAtFreeze: session.invalidationEpoch, generation: session.sessionGeneration, folderId: session.folderId, source: currentRendererHistorySource(), session: null }
}
