/**
 * [W9⑧] 删节点级联的类型化回显判读件（正向提交与 W8 双向逆向共用单源；结构门
 * 复用 lineage-topic-node-echo 的三道门单源 topicEchoAdmitted——不复制 per-graph
 * owner）。判读单源=结算单元 forward（remove-node-result——main 恒携带本方向
 * 实际端态）：
 * - nodes=本方向在场的 touched 节点行（undo=恢复的 N——整行替换/插入并按
 *   lineageOrder 重排〔INV-75〕；正向/redo=∅）；nodeId 不在 nodes=该方向缺席
 *   →按 id 移除（删除后不选替代物——同④ remove 端态缺席语义）；
 * - edges=本方向在场的 touched 边行（存留边恒在；undo 另含恢复的级联边）——
 *   在场整行替换/缺席追加/其余原样（行集=main 回读的 touched）；
 * - removedEdges=本方向缺席的级联边 id（正向/redo=级联全集、undo=∅）——按 id
 *   移除。
 * 门序与 node/edge 回显一致：本图同代准入 → 结构失效 epoch 未推进（旧回执跳过
 * 旧 UI 上下文，权威值随图和解重读）→ 定稿边界前且投影已推进的提交回执不回
 * 写。非本图/非本代/过期=零回显不反改业务。
 * bumpRevision：正向提交=false（接纳段已随乐观应用推进 editRevision——同一编辑
 * 修订不随 DB 回执再加一）；W8 逆向=true（权威外部变化，node 回显同语义）。
 */
import { removeNodeResultSchema, type RemoveNodeResult } from '@shared/history/lineage-remove-node-contract'
import type { LineageEdge, LineageNode } from '@shared/models/lineage'
import { lineageOrder } from '@shared/models/lineage'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import { topicEchoAdmitted, type TopicNodeEchoDeps } from './lineage-topic-node-echo'

/** 结算单元→删节点端态载荷（非本族单元=null——边族等由各自判读件消费） */
export function removeNodeEchoOf(unit: TopicHistoryUnit | undefined): RemoveNodeResult | null {
  if (unit === undefined) return null
  const parsed = removeNodeResultSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

/** touched 行合并（在场整行替换/缺席追加/其余原样——行集=main 回读的 touched） */
function mergeTouched<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const byId = new Map(incoming.map((x) => [x.id, x]))
  const kept = existing.map((x) => byId.get(x.id) ?? x)
  for (const row of incoming) if (!existing.some((x) => x.id === row.id)) kept.push(row)
  return kept
}

/**
 * 删节点单元回显（lane 正向提交成功与 runReverse 成功共用）。返回 true=已应用；
 * 门任一不过=false（调用方照常结算，不定位不重试——节点缺席定位由 locate 件
 * 按在场判读：恢复的原节点在场才定位，不存在不假选邻居）。
 */
export function applyTopicRemoveNodeEcho(
  deps: TopicNodeEchoDeps,
  unit: TopicHistoryUnit | undefined,
  folderId: string,
  generation: number,
  committedVersion: number | undefined,
  /** 意图冻结时的目标图 invalidationEpoch；已推进=冻结前旧回执跳过目标图回显。 */
  epochAtFreeze: number | undefined,
  /** 正向提交=false（接纳段已推进修订）；W8 逆向=true（权威外部变化）。 */
  bumpRevision: boolean
): boolean {
  const echo = removeNodeEchoOf(unit)
  if (echo === null) return false
  // 族判定=schema 解析单源（removeNodeEchoOf——非本族单元=null）；三集合全空的
  // 端态是合法家族成员：remove-node-result 契约（lineage-remove-node-contract）
  // 明载 redo 方向 nodes=∅、removedEdges=级联全集——无级联边的节点 redo 端态
  // 恒全空，节点删除本身由 nodeId+nodes=∅ 传达。[E2 回炉 r1 申报10] 旧全空早退
  // 把该合法端态按「非本族」拒绝→store 漏删与 DB 发散（undo 恒携恢复行故未暴露；
  // 探针实测：redo 提交 DB 已删、回显拒绝、store 仍存 A）——早退删除，门序不变。
  if (!topicEchoAdmitted(deps, folderId, generation, committedVersion, epochAtFreeze)) return false
  const restoredNode = echo.nodes.find((n) => n.id === echo.nodeId)
  const removedEdge = new Set(echo.removedEdges)
  deps.write((s) => ({
    nodes: restoredNode !== undefined
      ? lineageOrder(mergeTouched(s.nodes, [restoredNode as LineageNode]))
      : s.nodes.filter((n) => n.id !== echo.nodeId),
    edges: mergeTouched(
      s.edges.filter((e) => !removedEdge.has(e.id)),
      echo.edges as LineageEdge[]
    ),
    unfinalized: true,
    ...(bumpRevision ? { editRevision: s.editRevision + 1 } : {})
  }))
  return true
}
