/**
 * [W9⑧] 删节点级联隔离执行体（lane.removeNode——复用 lineage-topic-isolation-
 * lane 既有链位与 per-graph owner：owner 槽经 owner 门面注入，本件不另造一套；
 * 链序=lineage-topic-edge-intent 同构）。
 * - 接纳段（owner 检查已过即接纳确定，同步段内）：乐观图投影——节点移除＋级
 *   联边移除＋存留边 via 清（editRevision 随接纳段前进，提交回执不再加一同一
 *   修订〔w9-impl-plan §3.1〕）；冻结值只取自 intent 载荷（不回读活动会话补
 *   值）。失败后由原图写链重读权威图，不重演删除手势。
 * - 意图键=nodeId（同一节点重复手势：节点经乐观移除后菜单不可再达；已派发未
 *   知时仅显式按原号原载荷核账）；owner 在途占用=busy 拒（同④
 *   菜单手势——接纳反馈不冒称落库成功）。
 * - 用户手势 pageVisible 门在 lane 薄壳先判（同 edge/names）；准入（存活∧同图
 *   ∧同代）、drain、epoch 拦从未派发者同图族。提交成功回显（lineage-topic-
 *   remove-node-echo，正向不加修订）。
 */
import type { LineageEdge, LineageNode } from '@shared/models/lineage'
import { lineageOrder } from '@shared/models/lineage'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { FrozenTopicRemoveNodeIntent } from './lineage-topic-remove-node-intent'
import type { LineageTopicIsolationDeps } from './lineage-topic-isolation-lane'

/** 意图键=nodeId（lane 短路闩与执行体共用一份派生） */
export function removeNodeIntentKey(intent: FrozenTopicRemoveNodeIntent, s: { folderId: string; sessionGeneration: number }): string {
  return JSON.stringify([currentReaderHistoryWorkspaceId(), s.folderId, s.sessionGeneration, 'remove-node', intent.payload.nodeId])
}

/** 接纳段乐观投影（节点移除＋级联边移除＋存留边 via 清——冻结三集合端态） */
export function applyOptimisticRemove(deps: LineageTopicIsolationDeps, intent: FrozenTopicRemoveNodeIntent): void {
  const payload = intent.payload
  const cascade = new Set(payload.expectedCascadeEdges.map((e) => e.id))
  const clearVia = new Set(payload.expectedSurvivingViaEdges.map((e) => e.id))
  deps.write((st) => {
    const nodes = st.nodes.filter((n: LineageNode) => n.id !== payload.nodeId)
    const edges = st.edges
      .filter((e: LineageEdge) => !cascade.has(e.id))
      .map((e) => (clearVia.has(e.id) && e.via !== undefined && e.via.length > 0 ? { ...e, via: undefined } : e))
    const changed = nodes.some((n, i) => n !== st.nodes[i]) || edges.some((e, i) => e !== st.edges[i])
    return changed || nodes.length !== st.nodes.length ? { nodes: lineageOrder(nodes), edges, unfinalized: true, editRevision: st.editRevision + 1 } : {}
  })
}
