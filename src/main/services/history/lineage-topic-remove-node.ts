/**
 * W9⑧ 删节点级联执行体（lineage 域 adapter 分派件——同族分派不加新域；预算
 * ≤200——注释记录取舍，不得删减凑数，压缩靠代码紧凑）。
 * 正向：strict 载荷；W1 外层事务内**实读邻接闭包重验**（不信任 renderer 枚举、
 * 不接收任意最终图）：节点在场且属本图（[T6-A] 原始键判属——原始夹非空且等＋
 * INV-88 绑定文献夹一致，repo.nodeBelongsToFolder）、frame 与手势一致、级联集
 * （任一端点触 N）与存留集（同帧 via 边减级联——
 * B8 removeNodeCascadeSets 同一定义）**集合与每行**均对才可写，且写前按触及
 * 端点（节点+级联/存留边两端）判属（ownsGraphNodes）；期间新边/迁夹/
 * 换代/成员少多=rejected 零写。写序=「存留边 E→E′（via 清，既有 upsertEdge
 * 边守卫同源）→级联边 E→∅（**显式逐边删＋删后核缺席——禁只靠 FK CASCADE 判
 * 成功**〔探针 A 相实证：CASCADE 删除集调用方不可枚举〕）→N→∅（删后核缺
 * 席）」。漏列级联/漏列存留边=集合不符整组拒绝；第二步失败=抛错整组回滚
 * （runner 对非 committed 结果 abort 事务）。
 * 结算 forward=remove-node-result（nodes=本方向在场 touched 节点行、edges=存
 * 留边服务器行、removedEdges=级联 id——echo 判读单源；nodeId 随载荷供 W8 定
 * 位）。逆向：remove-node-apply 规范 delta 组（存留/级联/节点序）经既有
 * history-unit 同体（嵌套 unit()=savepoint——探针 graph-atomic-closure ⑧ A
 * 相实证外层单 COMMIT；undo 反序=节点先恢复→级联边→存留边原 via；恢复时戳/
 * 归属图/一文献一节点/无环守卫逐字同源）；结算 forward=本方向实际端态。
 * deps（事实实读合成，不信 renderer 指定值）=两端 graph/节点/绑定 paper/边/
 * 有向 pair；域错误折叠 rejected（不降级普通 IPC）。
 */
import { lineageEdgeStateMatches, type LineageEdgeState } from '../../../shared/history/lineage-edge-contract'
import {
  lineageRemoveNodeIntentSchema,
  removeNodeApplySchema,
  type LineageRemoveNodeIntent,
  type RemoveNodeApply,
  type RemoveNodeResult
} from '../../../shared/history/lineage-remove-node-contract'
import type { LineageEntityDelta } from '../../../shared/ipc/lineage-history.schemas'
import type { TopicHistoryDomainInput, TopicHistoryDomainResult, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import { edgePairKey, entityKeySetId, singleKindKey } from '../../../shared/history/topic-entity-deps'
import type { LineageEdge, LineageNode } from '../../../shared/models/lineage'
import { DomainError } from '../shared/domain-error'
import { createLineageHistoryUnitService } from '../lineage/lineage-history-unit.service'
import { createLineageService } from '../lineage/lineage.service'
import { ownsGraphNodes, scopeRejection, type LineageEdgeExecutorDeps } from './lineage-topic-ownership'
import { settlementUnit } from './lineage-topic-settlement'

const CONFLICT = { kind: 'rejected' as const, reason: 'conditional-write-conflict' }

const hasVia = (e: LineageEdge): boolean => e.via !== undefined && e.via.length > 0
const touches = (e: LineageEdge, nodeId: string): boolean => e.fromNode === nodeId || e.toNode === nodeId

/**
 * deps 键：graph＋被删节点/绑定 paper＋级联与存留边/有向 pair＋端点两侧节点/
 * 绑定 paper（papers=事务内实读映射；载荷行只供端点枚举，paper 归属从映射取
 * ——缺席端点无 paper 键）。
 */
function removeNodeEntityKeys(folderId: string, nodeId: string, nodePaperId: string | null,
  edges: ReadonlyArray<{ id: string; fromNode: string; toNode: string }>, papers: ReadonlyMap<string, string | null>): TopicEntityKey[] {
  const keys: TopicEntityKey[] = [singleKindKey('graph', folderId), singleKindKey('node', nodeId)]
  const seen = new Set([entityKeySetId(keys[0]!), entityKeySetId(keys[1]!)])
  const push = (key: TopicEntityKey): void => {
    const id = entityKeySetId(key)
    if (!seen.has(id)) { seen.add(id); keys.push(key) }
  }
  const ensureNode = (id: string): void => {
    push(singleKindKey('node', id))
    const paperId = papers.get(id)
    if (paperId !== undefined && paperId !== null) push(singleKindKey('paper', paperId))
  }
  if (nodePaperId !== null) push(singleKindKey('paper', nodePaperId))
  for (const e of edges) {
    push(singleKindKey('edge', e.id))
    push(edgePairKey(e.fromNode, e.toNode))
    ensureNode(e.fromNode)
    ensureNode(e.toNode)
  }
  return keys
}

/** 集合与每行核对（级联/存留共用）：实读集=冻结集（同 id 每行业务形状全等） */
function setMismatch(actual: LineageEdge[], expected: ReadonlyArray<LineageEdgeState>): boolean {
  if (actual.length !== expected.length) return true
  const byId = new Map(expected.map((e) => [e.id, e]))
  return actual.some((e) => {
    const frozen = byId.get(e.id)
    return frozen === undefined || !lineageEdgeStateMatches(e, frozen)
  })
}

export function executeLineageRemoveNodeCommand(deps: LineageEdgeExecutorDeps, input: TopicHistoryDomainInput, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  return input.direction === 'forward' ? executeForward(deps, selected) : executeReverse(deps, selected, input.direction)
}

/** 正向：实读邻接闭包重验→显式整组写（存留→级联→节点）→回读结算 */
function executeForward(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  const parsed = lineageRemoveNodeIntentSchema.safeParse(selected.forward)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload: LineageRemoveNodeIntent = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  // ① 节点终检：在场（缺席=幽灵——W7a 真删篇后拒复活）、[T6-A] 原始键判属
  //    （nodeBelongsToFolder：原始夹非空且等＋INV-88 绑定文献夹一致/文献在场
  //    ——替代旧投影夹与文献夹两查；raw NULL 假映主图在此封死）、frame 一致
  const node = repos.lineageHistory.getNode(payload.nodeId)
  if (node === null) return CONFLICT
  if (!repos.lineageHistory.nodeBelongsToFolder(payload.nodeId, payload.folderId) ||
      node.year !== payload.frame.year || (node.month ?? null) !== payload.frame.month) return CONFLICT
  // ② 邻接闭包实读重验（集合与每行）：级联=任一端点触 N；存留=同帧 manual via
  //    边减级联（B8 removeNodeCascadeSets 同一定义——renderer 枚举不作判据）
  const graph = repos.lineage.listGraph()
  const cascade = graph.edges.filter((e) => touches(e, payload.nodeId))
  if (setMismatch(cascade, payload.expectedCascadeEdges)) return CONFLICT
  const frameIds = new Set(graph.nodes
    .filter((n) => n.folderId === payload.folderId && n.year === payload.frame.year &&
      (n.month ?? null) === payload.frame.month && n.id !== payload.nodeId)
    .map((n) => n.id))
  const surviving = graph.edges
    .filter((e) => hasVia(e) && !touches(e, payload.nodeId) && (frameIds.has(e.fromNode) || frameIds.has(e.toNode)))
  if (setMismatch(surviving, payload.expectedSurvivingViaEdges)) return CONFLICT
  // [T6-A] 复合触及端点判属（第一笔写前——级联/存留边两端；被删节点已由 ①
  // 原始判据核实，从级联端点列表滤出不再二查；其余端点全验，去重在
  // ownsGraphNodes 内）
  if (!ownsGraphNodes(repos, payload.folderId,
      [...cascade, ...surviving].flatMap((e) => [e.fromNode, e.toNode]).filter((id) => id !== payload.nodeId))) {
    return CONFLICT
  }
  // ③ 规范 delta 组（存留 E→E′→级联 E→∅→N→∅ 载荷序——redo 顺向核对端）
  const changes: LineageEntityDelta[] = [
    ...surviving.map((e) => ({ kind: 'edge' as const, id: e.id, before: e, after: { ...e, via: undefined } })),
    ...cascade.map((e) => ({ kind: 'edge' as const, id: e.id, before: e, after: null })),
    { kind: 'node' as const, id: payload.nodeId, before: node, after: null }
  ]
  const papers = new Map(graph.nodes.map((n) => [n.id, n.paperId]))
  const keys = removeNodeEntityKeys(payload.folderId, payload.nodeId, node.paperId,
    [...surviving, ...cascade].map((e) => ({ id: e.id, fromNode: e.fromNode, toNode: e.toNode })), papers)
  // ④ 落笔（既有 service 写面）；域错误/计数异常=整组回滚（runner abort）
  try {
    const service = createLineageService({ repo: repos.lineage })
    const edges: LineageEdge[] = []
    for (const d of changes) {
      if (d.kind !== 'edge' || d.after === null) continue
      edges.push(service.upsertEdge(d.after as LineageEdge)) // 存留边 via 清（单边守卫同源）
    }
    for (const e of cascade) {
      if (service.removeEdge(e.id) === 0) throw new Error(`级联边删除未命中：${e.id}`)
    }
    if (service.removeNode(payload.nodeId) === 0) throw new Error(`节点删除未命中：${payload.nodeId}`)
    for (const e of cascade) {
      if (repos.lineageHistory.getEdge(e.id) !== null) throw new Error(`级联边删除后仍在场：${e.id}`) // 禁只靠 CASCADE 判成功
    }
    if (repos.lineageHistory.getNode(payload.nodeId) !== null) throw new Error(`节点删除后仍在场：${payload.nodeId}`)
    const result: RemoveNodeResult = { kind: 'remove-node-result', workspaceId: payload.workspaceId, folderId: payload.folderId,
      nodeId: payload.nodeId, nodes: [], edges, removedEdges: cascade.map((e) => e.id) }
    const apply: RemoveNodeApply = { kind: 'remove-node-apply', workspaceId: payload.workspaceId, folderId: payload.folderId,
      nodeId: payload.nodeId, changes }
    return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: result },
      settlementUnit: settlementUnit(selected, keys, result, { undo: apply, redo: apply }) } }
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return CONFLICT // 守卫拒绝（悬空/跨图/重复/成环/非法 via）零写回滚
  }
}

/** 逆向：规范 delta 组经既有 history-unit 同体（savepoint）；结算 forward=本方向实际端态 */
function executeReverse(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit, direction: 'undo' | 'redo'): TopicHistoryDomainResult {
  const source = direction === 'undo' ? selected.inverse.undo : selected.inverse.redo
  const parsed = removeNodeApplySchema.safeParse(source)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  const graph = repos.lineage.listGraph() // 写前实读（papers 映射与端点归属的事实源）
  const papers = new Map(graph.nodes.map((n) => [n.id, n.paperId]))
  for (const d of payload.changes) {
    // 恢复节点（undo 前缺席——图映射无该行）的绑定 paper 随载荷行（schema 禁 before/after 双 null）
    if (d.kind === 'node' && !papers.has(d.id)) papers.set(d.id, (d.before ?? d.after)!.paperId)
  }
  const cascadeIds = payload.changes
    .filter((d): d is Extract<LineageEntityDelta, { kind: 'edge' }> => d.kind === 'edge' && d.after === null)
    .map((d) => d.id)
  const edgeFacts = payload.changes
    .filter((d): d is Extract<LineageEntityDelta, { kind: 'edge' }> => d.kind === 'edge')
    .map((d) => { const row = d.before ?? d.after; return { id: d.id, fromNode: row!.fromNode, toNode: row!.toNode } })
  const nodeDelta = payload.changes.find((d): d is Extract<LineageEntityDelta, { kind: 'node' }> => d.kind === 'node')
  const keys = removeNodeEntityKeys(payload.folderId, payload.nodeId, nodeDelta ? (nodeDelta.before ?? nodeDelta.after)?.paperId ?? null : null,
    edgeFacts, papers)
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
    return CONFLICT // 指纹/归属不符、恢复守卫（一文献一节点/文献已删）、最终图守卫拒绝——零写回滚
  }
  const result: RemoveNodeResult = { kind: 'remove-node-result', workspaceId: payload.workspaceId, folderId: payload.folderId,
    nodeId: payload.nodeId, nodes: res.nodes, edges: res.edges, removedEdges: direction === 'undo' ? [] : cascadeIds }
  return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: result },
    settlementUnit: settlementUnit(selected, keys, result) } }
}
