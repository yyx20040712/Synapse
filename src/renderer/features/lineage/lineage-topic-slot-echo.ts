/**
 * [W9⑦] 拖放重排的类型化回显判读件（正向提交与 W8 双向逆向共用单源；结构门
 * 复用 lineage-topic-node-echo 的三道门单源 topicEchoAdmitted——不复制 per-graph
 * owner）。判读单源=结算单元 forward（slot-reroute-result——main 恒携带本方向
 * 实际端态：nodes=有效 slot delta 成员服务器行、edges=折点已变的边服务器行）：
 * 回显**一次应用全部 touched**（服务器行整行替换、nodes 按 lineageOrder 重排
 * ——INV-75 store 数组序=渲染序单源），同图定位实际拖卡由 locate 件按载荷
 * nodeId 判读（非本族单元=null——边族等由各自判读件消费）。
 * 门序与 node/edge 回显一致：本图同代准入 → 结构失效 epoch 未推进（旧回执跳过
 * 旧 UI 上下文，权威值随图和解重读）→ 定稿边界前且投影已推进的提交回执不回
 * 写。非本图/非本代/过期=零回显不反改业务。
 * bumpRevision：正向提交=false（接纳段已随乐观应用推进 editRevision——同一编辑
 * 修订不随 DB 回执再加一）；W8 逆向=true（权威外部变化，node 回显同语义）。
 */
import { slotRerouteResultSchema, type SlotRerouteResult } from '@shared/history/lineage-slot-reroute-contract'
import type { LineageEdge, LineageNode } from '@shared/models/lineage'
import { lineageOrder } from '@shared/models/lineage'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import { topicEchoAdmitted, type TopicNodeEchoDeps } from './lineage-topic-node-echo'

/** 结算单元→重排端态载荷（非本族单元=null） */
export function slotRerouteEchoOf(unit: TopicHistoryUnit | undefined): SlotRerouteResult | null {
  if (unit === undefined) return null
  const parsed = slotRerouteResultSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

/** touched 合并（在场整行替换/缺席追加/其余原样——行集=main 回读的 touched） */
function mergeTouched<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const byId = new Map(incoming.map((x) => [x.id, x]))
  const kept = existing.map((x) => {
    const row = byId.get(x.id)
    if (row === undefined) return x
    // 星标来自文献投影，不在图节点的服务器行里。首次固化整月也不能覆盖当前星标。
    return 'isStarred' in x ? { ...row, isStarred: x.isStarred } : row
  })
  for (const row of incoming) if (!existing.some((x) => x.id === row.id)) kept.push(row)
  return kept
}

/**
 * 重排单元回显（lane 正向提交成功与 runReverse 成功共用）。返回 true=已应用；
 * 门任一不过/空 touched=false（调用方照常结算，不定位不重试）。
 */
export function applyTopicSlotRerouteEcho(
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
  const echo = slotRerouteEchoOf(unit)
  if (echo === null) return false
  if (echo.nodes.length === 0 && echo.edges.length === 0) return false
  if (!topicEchoAdmitted(deps, folderId, generation, committedVersion, epochAtFreeze)) return false
  deps.write((s) => ({
    nodes: lineageOrder(mergeTouched(s.nodes, echo.nodes as LineageNode[])),
    edges: mergeTouched(s.edges, echo.edges as LineageEdge[]),
    unfinalized: true,
    ...(bumpRevision ? { editRevision: s.editRevision + 1 } : {})
  }))
  return true
}
