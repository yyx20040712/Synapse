/**
 * W9⑦ 拖放重排执行体（lineage 域 adapter 分派件——同族分派不加新域；≤200——
 * 注释记录取舍，压缩靠代码紧凑）。
 * 正向：strict 载荷；W1 外层事务内重读实际 folder 同年月组和本图手调线，
 * 核对原值、预览全序与归属。UI02 落点是实格；只改本次手调造成的受阻部分，
 * 含不同月的穿框边。服务写守卫沿用 patchNode / upsertEdge；不接受 renderer
 * 指定的终态，按差异写入，原位零写。结算 forward 回读 touched 及拖卡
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
import { lineageOrder, type LineageEdge, type LineageNode } from '../../../shared/models/lineage'
import { slotRouteChanges } from '../../../shared/lineage/slot-route-changes'
import { projectMonthLanding } from '../../../shared/lineage/month-slots'
import type { Repos } from '../../db/repos'
import { DomainError } from '../shared/domain-error'
import { createLineageHistoryUnitService } from '../lineage/lineage-history-unit.service'
import { createLineageService } from '../lineage/lineage.service'
import { ownsGraphNodes, scopeRejection, type LineageEdgeExecutorDeps } from './lineage-topic-ownership'
import { settlementUnit } from './lineage-topic-settlement'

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
  const folder = graph.nodes.filter((n) => n.folderId === payload.folderId)
  const members = lineageOrder(folder.filter((n) => n.year === payload.frame.year && n.month === payload.frame.month))
  const expectedSlot = new Map(payload.expectedSlots.map((m) => [m.nodeId, m]))
  if (members.length !== payload.expectedSlots.length || members.some((n) => {
    const original = expectedSlot.get(n.id)
    return original === undefined || original.slot !== n.slot || original.slotWidth !== (n.slotWidth ?? null)
  })) return CONFLICT
  const plan = projectMonthLanding(members, payload.nodeId, payload.landing)
  if (plan === null || plan.order.some((id, i) => id !== payload.order[i])) return CONFLICT
  const folderIds = new Set(folder.map((n) => n.id))
  // ② 穿过该月的线可能两端都在别月。按原图核实手调线集合和每一行。
  // [W9 返工 W1] 同时核载荷原数组长度（schema 唯一性之外的防御纵深——长度核对
  // 与 deltas 生成同源同数组，重复 id 载荷在 Map.size 面不再可能穿透）
  const viaEdges = graph.edges.filter((e) => hasVia(e) && (folderIds.has(e.fromNode) || folderIds.has(e.toNode)))
  const expectedEdge = new Map<string, LineageEdgeState>(payload.expectedViaEdges.map((e) => [e.id, e]))
  if (viaEdges.length !== expectedEdge.size || viaEdges.length !== payload.expectedViaEdges.length ||
      viaEdges.some((e) => !lineageEdgeStateMatches(e, expectedEdge.get(e.id)!))) return CONFLICT
  // [T6-A] 涉及节点与 via 边两端判属（第一笔写前；成员筛选用展示投影——raw
  // NULL 假映主图的写穿在此封死；去重在 ownsGraphNodes 内）
  if (!ownsGraphNodes(repos, payload.folderId,
      [...payload.expectedSlots.map((m) => m.nodeId), ...viaEdges.flatMap((e) => [e.fromNode, e.toNode])])) {
    return CONFLICT
  }
  // ③ 先判实格变化，旧组原位不得固化。首笔手调连同未移动的成员一起记录容量。
  const { width: slotWidth, slots } = plan.after
  if (slots.every((slot, i) => slot === plan.before.slots[i])) return { kind: 'noop', reason: 'unchanged' }
  const nodeDeltas: Array<Extract<LineageEntityDelta, { kind: 'node' }>> = []
  for (const [i, n] of members.entries()) {
    const slot = slots[i]!
    if (n.slot === slot && n.slotWidth === slotWidth) continue
    nodeDeltas.push({ kind: 'node', id: n.id, before: n, after: { ...n, slot, slotWidth } })
  }
  const routes = slotRouteChanges(folder, members, plan, payload.expectedViaEdges, payload.landing.scene)
  if (routes === null) return CONFLICT
  const edgeDeltas: Array<Extract<LineageEntityDelta, { kind: 'edge' }>> = []
  for (const e of viaEdges) {
    const via = routes.get(e.id)
    if (via === undefined) continue
    edgeDeltas.push({ kind: 'edge', id: e.id, before: e, after: { ...e, via: via ?? undefined } })
  }
  // ④ 落笔（既有 service 写面）；域错误折叠 rejected 零写回滚
  try {
    const service = createLineageService({ repo: repos.lineage })
    const nodes = nodeDeltas.map((d) => service.patchNode(d.id, { slot: d.after!.slot, slotWidth }))
    const edges = edgeDeltas.map((d) => service.upsertEdge(d.after!))
    const result: SlotRerouteResult = { kind: 'slot-reroute-result', workspaceId: payload.workspaceId, folderId: payload.folderId, dragId: payload.dragId, nodeId: payload.nodeId, nodes, edges }
    const keys = slotRerouteEntityKeys(repos, payload.folderId, members.map((n) => n.id),
      edges.map((e) => ({ id: e.id, from: e.fromNode, to: e.toNode })))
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
