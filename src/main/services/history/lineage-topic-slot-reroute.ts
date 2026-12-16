/**
 * W9⑦ 拖放重排执行体（lineage 域 adapter 分派件——同族分派不加新域；≤200——
 * 注释记录取舍，压缩靠代码紧凑）。
 * 正向：strict 载荷；W1 外层事务内重算/核对本 folder 同年月成员、顺序、变化帧
 * 受影响的全部 manual via 边——**集合与每行**均对才可写（不信任 renderer 枚举，
 * 不接收任意最终图）；按有效 slot delta 写（同值不写——未变成员=完整性见证）、
 * via 按帧清除（月域语义：端点卡落在变化帧的 manual via 边——月内边+直连边；
 * 穿框边/集外月保留）；落笔=既有 service 写面（patchNode slot 主权透写/
 * upsertEdge 边守卫——与普通写逐字同源）；同值+零清=noop（no_change 零写）。
 * 结算 forward=写后回读 touched（nodes=有效 delta 成员、edges=已清边）+拖卡
 * 身份（echo 判读单源）。逆向：slot-reroute-apply 规范 delta 组经既有
 * history-unit 同体（嵌套 unit()=savepoint——A 相探针实证外层单 COMMIT；
 * undo 恢复冻结原 slot/via、redo 按原组操作，**不再跑 UI 清线启发式**）；结算
 * forward=本方向实际端态（回读行）。deps（事实重建，不信 renderer 指定值）=
 * graph、涉及 node/paper、edge/pair 和端点两侧；域错误折叠 rejected（不降级
 * 普通 IPC）。
 */
import { lineageEdgeStateMatches, type LineageEdgeState } from '../../../shared/history/lineage-edge-contract'
import {
  lineageSlotRerouteIntentSchema,
  slotRerouteApplySchema,
  type LineageSlotRerouteIntent,
  type SlotRerouteApply,
  type SlotRerouteResult
} from '../../../shared/history/lineage-slot-reroute-contract'
import type { LineageEntityDelta } from '../../../shared/ipc/lineage-history.schemas'
import type { TopicHistoryDomainInput, TopicHistoryDomainResult, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import { edgePairKey, entityKeySetId, singleKindKey } from '../../../shared/history/topic-entity-deps'
import type { LineageEdge, LineageNode } from '../../../shared/models/lineage'
import type { Repos } from '../../db/repos'
import { DomainError } from '../shared/domain-error'
import { createLineageHistoryUnitService } from '../lineage/lineage-history-unit.service'
import { createLineageService } from '../lineage/lineage.service'
import { settlementUnit } from './lineage-topic-edge'
import { ownsGraphNodes, scopeRejection, type LineageEdgeExecutorDeps } from './lineage-topic-ownership'

const CONFLICT = { kind: 'rejected' as const, reason: 'conditional-write-conflict' }

const hasVia = (e: LineageEdge): boolean => e.via !== undefined && e.via.length > 0

/** deps 键：graph＋涉及 node/paper（冻结成员序）＋edge/pair＋端点两侧（边载荷序） */
function slotRerouteEntityKeys(repos: Repos, folderId: string, nodeIds: readonly string[],
  edges: ReadonlyArray<{ id: string; from: string; to: string }>): TopicEntityKey[] {
  const keys: TopicEntityKey[] = [singleKindKey('graph', folderId)]
  const seen = new Set([entityKeySetId(keys[0]!)])
  const push = (key: TopicEntityKey): void => {
    const id = entityKeySetId(key)
    if (!seen.has(id)) { seen.add(id); keys.push(key) }
  }
  const papers = new Map(repos.lineage.listGraph().nodes.map((n) => [n.id, n.paperId]))
  const ensureNode = (id: string): void => {
    push(singleKindKey('node', id))
    const paperId = papers.get(id)
    if (paperId !== undefined && paperId !== null) push(singleKindKey('paper', paperId))
  }
  for (const id of nodeIds) ensureNode(id)
  for (const e of edges) { push(singleKindKey('edge', e.id)); push(edgePairKey(e.from, e.to)); ensureNode(e.from); ensureNode(e.to) }
  return keys
}

export function executeLineageSlotRerouteCommand(deps: LineageEdgeExecutorDeps, input: TopicHistoryDomainInput, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  return input.direction === 'forward' ? executeForward(deps, selected) : executeReverse(deps, selected, input.direction)
}

/** 正向：集合与每行核对→有效 delta→既有 service 写面→回读 touched 结算 */
function executeForward(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  const parsed = lineageSlotRerouteIntentSchema.safeParse(selected.forward)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload: LineageSlotRerouteIntent = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  const graph = repos.lineage.listGraph()
  // ① 本夹同年月成员：集合与每行（冻结原 slot=完整性见证；任一不符整组拒绝零写）
  const members = graph.nodes.filter((n) => n.folderId === payload.folderId && n.year === payload.frame.year && (n.month ?? null) === payload.frame.month)
  const expectedSlot = new Map(payload.expectedSlots.map((m) => [m.nodeId, m.slot]))
  if (members.length !== payload.expectedSlots.length ||
      members.some((n) => !expectedSlot.has(n.id) || (n.slot ?? null) !== expectedSlot.get(n.id))) return CONFLICT
  if (!members.some((n) => n.id === payload.nodeId)) return CONFLICT // 被拖卡须在帧内（schema 已拒——防御再核）
  const frameIds = new Set(members.map((n) => n.id))
  // ② 变化帧 manual via 边：集合与每行（两端完整值——冻结业务形状比对）。
  // [W9 返工 W1] 同时核载荷原数组长度（schema 唯一性之外的防御纵深——长度核对
  // 与 deltas 生成同源同数组，重复 id 载荷在 Map.size 面不再可能穿透）
  const viaEdges = graph.edges.filter((e) => hasVia(e) && (frameIds.has(e.fromNode) || frameIds.has(e.toNode)))
  const expectedEdge = new Map<string, LineageEdgeState>(payload.expectedViaEdges.map((e) => [e.id, e]))
  if (viaEdges.length !== expectedEdge.size || viaEdges.length !== payload.expectedViaEdges.length ||
      viaEdges.some((e) => !lineageEdgeStateMatches(e, expectedEdge.get(e.id)!))) return CONFLICT
  // [T6-A] 涉及节点与 via 边两端判属（第一笔写前；成员筛选用展示投影——raw
  // NULL 假映主图的写穿在此封死；去重在 ownsGraphNodes 内）
  if (!ownsGraphNodes(repos, payload.folderId,
      [...payload.expectedSlots.map((m) => m.nodeId), ...viaEdges.flatMap((e) => [e.fromNode, e.toNode])])) {
    return CONFLICT
  }
  // ③ 有效 delta：slot 按新序（同值不写）；via 全帧清除——载荷序输出（确定性结算形）
  const byId = new Map(members.map((n) => [n.id, n]))
  const orderSlot = new Map(payload.order.map((id, i) => [id, i] as const))
  const nodeDeltas: Array<Extract<LineageEntityDelta, { kind: 'node' }>> = []
  for (const m of payload.expectedSlots) {
    const n = byId.get(m.nodeId)!
    const afterSlot = orderSlot.get(n.id)!
    if ((n.slot ?? null) === afterSlot) continue
    nodeDeltas.push({ kind: 'node', id: n.id, before: n, after: { ...n, slot: afterSlot } })
  }
  const actualVia = new Map(viaEdges.map((e) => [e.id, e]))
  const edgeDeltas: Array<Extract<LineageEntityDelta, { kind: 'edge' }>> = payload.expectedViaEdges.map((e) => {
    const row = actualVia.get(e.id)!
    return { kind: 'edge', id: e.id, before: row, after: { ...row, via: undefined } }
  })
  if (nodeDeltas.length === 0 && edgeDeltas.length === 0) return { kind: 'noop', reason: 'unchanged' }
  // ④ 落笔（既有 service 写面）；域错误折叠 rejected 零写回滚
  try {
    const service = createLineageService({ repo: repos.lineage })
    const nodes = nodeDeltas.map((d) => service.patchNode(d.id, { slot: (d.after as LineageNode).slot }))
    const edges = edgeDeltas.map((d) => service.upsertEdge(d.after as LineageEdge))
    const result: SlotRerouteResult = { kind: 'slot-reroute-result', workspaceId: payload.workspaceId, folderId: payload.folderId, dragId: payload.dragId, nodeId: payload.nodeId, nodes, edges }
    const keys = slotRerouteEntityKeys(repos, payload.folderId,
      payload.expectedSlots.map((m) => m.nodeId),
      payload.expectedViaEdges.map((e) => ({ id: e.id, from: e.fromNode, to: e.toNode })))
    const apply: SlotRerouteApply = { kind: 'slot-reroute-apply', workspaceId: payload.workspaceId, folderId: payload.folderId, dragId: payload.dragId, nodeId: payload.nodeId, changes: [...nodeDeltas, ...edgeDeltas] }
    return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: result },
      settlementUnit: settlementUnit(selected, keys, result, { undo: apply, redo: apply }) } }
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return CONFLICT // 守卫拒绝（幽灵/跨图/重复/成环/via 或锚非法）零写
  }
}

/** 逆向：规范 delta 组经既有 history-unit 同体（savepoint）；结算 forward=本方向实际端态 */
function executeReverse(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit, direction: 'undo' | 'redo'): TopicHistoryDomainResult {
  const source = direction === 'undo' ? selected.inverse.undo : selected.inverse.redo
  const parsed = slotRerouteApplySchema.safeParse(source)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  let res: { nodes: LineageNode[]; edges: LineageEdge[] }
  try {
    res = createLineageHistoryUnitService({
      historyRepo: repos.lineageHistory,
      meta: repos.lineage,
      listGraph: () => repos.lineage.listGraph(),
      folderExists: (id) => repos.folders.findById(id) !== null,
      paperExists: (id) => repos.papers.findById(id) !== null,
      paperFolderIdOf: (id) => repos.papers.folderIdOf(id),
      withTransaction: repos.withTransaction
    }).unit({ folderId: payload.folderId, unitId: selected.unitId, direction, changes: payload.changes })
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return CONFLICT // 指纹/归属不符或最终图守卫拒绝——零写回滚
  }
  const result: SlotRerouteResult = { kind: 'slot-reroute-result', workspaceId: payload.workspaceId, folderId: payload.folderId, dragId: payload.dragId, nodeId: payload.nodeId, nodes: res.nodes, edges: res.edges }
  const nodeIds: string[] = []
  const edges: Array<{ id: string; from: string; to: string }> = []
  for (const d of payload.changes) {
    if (d.kind === 'node') nodeIds.push(d.id)
    else if (d.kind === 'edge') edges.push({ id: d.id, from: (d.before ?? d.after)!.fromNode, to: (d.before ?? d.after)!.toNode })
  }
  const keys = slotRerouteEntityKeys(repos, payload.folderId, nodeIds, edges)
  return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: result },
    settlementUnit: settlementUnit(selected, keys, result) } }
}
