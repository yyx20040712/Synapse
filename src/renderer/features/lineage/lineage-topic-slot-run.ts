/**
 * [W9⑦] 拖放重排隔离执行体（lane.reroute——复用 lineage-topic-isolation-lane
 * 既有链位与 per-graph owner：执行归属在 lineage-topic-forward，本件不另造
 * 一套；链序=lineage-topic-edge-intent 同构）。
 * - 接纳段（owner 检查已过即接纳确定，同步段内）：乐观图投影——冻结新序的
 *   有效 slot delta＋应清 via 边（editRevision 随接纳段前进，提交回执不再加一
 *   同一修订〔w9-impl-plan §3.1〕）；冻结值只取自 intent 载荷（dragEnd 后闭包
 *   不回读活动会话补值）。
 * - 意图键=手势身份 dragId（非 nodeId——同一手势重复 finish 不是第二项：在途
 *   sameFlight 共享、终态 markSettled 门闩零派发；连拖=不同 dragId=独立意图，
 *   在途等前驱重入派发——统一状态机「冻结意图→等前驱/入原 lane」）。
 * - 内部 settle 写（落位数据写）：免 pageVisible 与用户三闸（同 B8 settleEdit
 *   语义——quit/切图落位不丢）；准入（存活∧同图∧同代）、drain、epoch 拦从未
 *   派发者同图族。提交终态 markSettled（传输丢失不闩——保留意图原号核账重试
 *   沿 retained 路径）；成功回显（lineage-topic-slot-echo，正向不加修订）。
 */
import type { LineageNode } from '@shared/models/lineage'
import { lineageOrder } from '@shared/models/lineage'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { FrozenTopicSlotRerouteIntent } from './lineage-topic-slot-intent'
import type { LineageTopicIsolationDeps } from './lineage-topic-isolation-lane'

/** 意图键=手势身份 dragId（lane 短路闩与执行体共用一份派生） */
export function slotRerouteIntentKey(intent: FrozenTopicSlotRerouteIntent, s: { folderId: string; sessionGeneration: number }): string {
  return JSON.stringify([currentReaderHistoryWorkspaceId(), s.folderId, s.sessionGeneration, 'slot-reroute', intent.payload.dragId])
}

/** 接纳段乐观投影（冻结新序有效 slot delta＋应清 via 边；零有效 delta=零写） */
export function applyOptimisticReroute(deps: LineageTopicIsolationDeps, intent: FrozenTopicSlotRerouteIntent): void {
  const payload = intent.payload
  const afterSlot = new Map(payload.order.map((id, i) => [id, i] as const))
  const clearVia = new Set(payload.expectedViaEdges.map((e) => e.id))
  deps.write((st) => {
    const nodes = st.nodes.map((n: LineageNode) => {
      const slot = afterSlot.get(n.id)
      return slot === undefined || (n.slot ?? null) === slot ? n : { ...n, slot }
    })
    const edges = clearVia.size === 0
      ? st.edges
      : st.edges.map((e) => (clearVia.has(e.id) && e.via !== undefined && e.via.length > 0 ? { ...e, via: undefined } : e))
    const changed = nodes.some((n, i) => n !== st.nodes[i]) || edges.some((e, i) => e !== st.edges[i])
    return changed ? { nodes: lineageOrder(nodes), edges, unfinalized: true, editRevision: st.editRevision + 1 } : {}
  })
}
