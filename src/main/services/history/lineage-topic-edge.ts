/**
 * W9④ 独立边编辑执行体（lineage 域 adapter 分派件；≤200 预算——注释记录取舍，
 * 不得删减凑数，压缩靠代码紧凑）。
 * W9⑤：edge-style 正向执行体与其逆向走查驻同族分件 lineage-topic-style（同族
 * 分派不加新域）——本件导出族共用面（EDGE_CONFLICT/edgeEntityKeys/
 * settlementUnit/executeLineageEdgeReverse）供其复用，五子型本体行为零变。
 * [T6-A] scopeRejection 与 deps 类型迁驻 lineage-topic-ownership（同族共用面，
 * 增声明夹存活）；正向各子型在写前（同值早退前）按实读触及端点判属
 * （ownsGraphNodes——原始键，见 ownership 件注）：画边双端、编辑/删除实际旧行
 * 双端、换端新旧并集——声明甲实际乙的写穿在此封死。
 *
 * 正向：五子型 strict 载荷，W1 外层事务内实读实际行/图再验（workspace/scope
 * 终检、语义比对冻结业务形状——排除时间戳，renderer 乐观时戳不入判据）；编辑/
 * 删除的 missing 拒绝（不得变 upsert 新建），draw 在场即拒（UUID 意图捕获一次）。
 * 从实际行合成合法变更：换端只改被抓端锚并清 via（固定端从实际行保持）；同值
 * noop（no_change 零写不移栈）；非本片字段=strict 未知键拒绝（dashed/color 只
 * 属⑤）。落笔复用既有 service 写面（upsertEdge 单边守卫：自环/悬空/跨图/重复/
 * 成环/via/锚——与普通写逐字同源）；删除=removeEdge。
 * 逆向：结算面合成的三可执行形状经既有 history-unit 同体执行（嵌套 unit()=同
 * 一连接 savepoint——探针 graph-atomic-closure A 相实证外层单 COMMIT）：指纹核
 * 对、归属图、最终图守卫（跨图/重复/悬空/成环）、恢复时戳单调、原 id/createdAt
 * 精确恢复。域错误折叠 rejected（不降级普通 IPC）。
 * 结算单源：forward/inverse 全由 main 从实际行合成；update 三槽同 delta（方向决
 * 定核对端）；结算 forward 恒携带本方向实际端态（echo 判读单源，图域各执行体同
 * 约定）。deps（事实图重建，不信 renderer 指定值）：graph、实际 edge、旧/新有向
 * edge-pair（换端含两侧）、两侧节点和其绑定 paper。
 */
import {
  lineageEdgeExecutableSchema,
  lineageEdgeIntentSchema,
  lineageEdgeStateMatches,
  lineageEdgeStateOf,
  type LineageEdgeIntentPayload
} from '../../../shared/history/lineage-edge-contract'
import type { LineageEntityDelta } from '../../../shared/ipc/lineage-history.schemas'
import type { TopicHistoryDomainInput, TopicHistoryDomainResult, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import { edgePairKey, singleKindKey } from '../../../shared/history/topic-entity-deps'
import type { LineageEdge, LineageViaPoint } from '../../../shared/models/lineage'
import type { Repos } from '../../db/repos'
import { DomainError } from '../shared/domain-error'
import { createLineageHistoryUnitService } from '../lineage/lineage-history-unit.service'
import { createLineageService } from '../lineage/lineage.service'
import { ownsGraphNodes, scopeRejection, type LineageEdgeExecutorDeps } from './lineage-topic-ownership'

const CONFLICT = { kind: 'rejected' as const, reason: 'conditional-write-conflict' }
/** [W9⑤] 同族分派导出：条件冲突折叠形状（style 执行体共用——同族不加新域） */
export { CONFLICT as EDGE_CONFLICT }
const normVia = (via: LineageViaPoint[] | null | undefined): string =>
  via === undefined || via === null || via.length === 0 ? 'null' : JSON.stringify(via.map((p) => [p.x, p.y]))

/** 依赖键：graph+实际 edge+有向 pair（换端含旧/新两对）+两侧节点+其绑定 paper（事实图实读）。
 *  [W9⑤] 同族分派导出（style 执行体 edge-style 正向共用） */
export function edgeEntityKeys(repos: Repos, folderId: string, edgeId: string, pairs: ReadonlyArray<{ from: string; to: string }>): TopicEntityKey[] {
  const keys: TopicEntityKey[] = [singleKindKey('graph', folderId), singleKindKey('edge', edgeId)]
  const seen = new Set<string>()
  const nodeIds = new Set<string>()
  for (const pair of pairs) {
    const tuple = `${pair.from}>${pair.to}`
    if (!seen.has(tuple)) { seen.add(tuple); keys.push(edgePairKey(pair.from, pair.to)) }
    nodeIds.add(pair.from); nodeIds.add(pair.to)
  }
  const nodes = repos.lineage.listGraph().nodes
  for (const id of nodeIds) {
    keys.push(singleKindKey('node', id))
    const paperId = nodes.find((n) => n.id === id)?.paperId
    if (paperId !== undefined && paperId !== null) keys.push(singleKindKey('paper', paperId))
  }
  return keys
}

/** [W9⑤] 同族分派导出：结算单元合成（entityDeps 两向同键＋可选三槽同载荷） */
export function settlementUnit(selected: TopicHistoryUnit, keys: TopicEntityKey[], forward: TopicHistoryUnit['forward'],
  inverse?: { undo: TopicHistoryUnit['forward']; redo: TopicHistoryUnit['forward'] }): TopicHistoryUnit {
  return { ...selected, entityDeps: { forward: keys, inverse: keys }, forward, ...(inverse === undefined ? {} : { inverse }) }
}

export function executeLineageEdgeCommand(deps: LineageEdgeExecutorDeps, input: TopicHistoryDomainInput, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  return input.direction === 'forward' ? executeForward(deps, selected) : executeLineageEdgeReverse(deps, selected, input.direction)
}

function executeForward(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  const parsed = lineageEdgeIntentSchema.safeParse(selected.forward)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload: LineageEdgeIntentPayload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  const service = createLineageService({ repo: repos.lineage })
  const current = repos.lineageHistory.getEdge(payload.edgeId)
  try {
    if (payload.kind === 'edge-draw') {
      if (current !== null) return CONFLICT
      // [T6-A] 双端实读判属（写前——声明甲实际乙在此拒绝）
      if (!ownsGraphNodes(repos, payload.folderId, [payload.fromNode, payload.toNode])) return CONFLICT
      const echo = service.upsertEdge({
        id: payload.edgeId, fromNode: payload.fromNode, toNode: payload.toNode, label: payload.label,
        dashed: payload.dashed, color: payload.color, via: null,
        fromAnchor: payload.fromAnchor ?? undefined, toAnchor: payload.toAnchor ?? undefined
      })
      const keys = edgeEntityKeys(repos, payload.folderId, payload.edgeId, [{ from: payload.fromNode, to: payload.toNode }])
      // 槽位=同一时序载荷（create 规范形 {before:∅, after:行}——undo/redo 由
      // history-unit 同体按方向走查，不按方向翻形）
      const create = { kind: 'edge-create', workspaceId: payload.workspaceId, folderId: payload.folderId, edge: echo } as const
      return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: create },
        settlementUnit: settlementUnit(selected, keys, create, { undo: create, redo: create }) } }
    }
    if (current === null || !lineageEdgeStateMatches(current, payload.expected)) return CONFLICT
    // [T6-A] 实际旧双端判属（写前且同值早退前——同值载荷不得绕过；换端另含
    // 新端并集）
    if (!ownsGraphNodes(repos, payload.folderId,
        payload.kind === 'edge-reconnect' ? [current.fromNode, current.toNode, payload.node] : [current.fromNode, current.toNode])) {
      return CONFLICT
    }
    if (payload.kind === 'edge-delete') {
      service.removeEdge(payload.edgeId)
      const keys = edgeEntityKeys(repos, payload.folderId, payload.edgeId, [{ from: current.fromNode, to: current.toNode }])
      const remove = { kind: 'edge-remove', workspaceId: payload.workspaceId, folderId: payload.folderId, edgeId: payload.edgeId, expected: current } as const
      return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: remove },
        settlementUnit: settlementUnit(selected, keys, remove, { undo: remove, redo: remove }) } }
    }
    const before: LineageEdge = current
    let after: LineageEdge
    if (payload.kind === 'edge-label') {
      if (before.label === payload.label) return { kind: 'noop', reason: 'unchanged' }
      after = { ...before, label: payload.label }
    } else if (payload.kind === 'edge-via') {
      if (normVia(before.via) === normVia(payload.via)) return { kind: 'noop', reason: 'unchanged' }
      after = { ...before, via: payload.via === null || payload.via.length === 0 ? undefined : payload.via }
    } else {
      // edge-reconnect：只改被抓端锚并清 via；固定端与固定端锚从实际行保持
      const next = payload.end === 'from'
        ? { ...before, fromNode: payload.node, fromAnchor: payload.anchor, via: undefined }
        : { ...before, toNode: payload.node, toAnchor: payload.anchor, via: undefined }
      if (JSON.stringify(lineageEdgeStateOf(next)) === JSON.stringify(lineageEdgeStateOf(before))) {
        return { kind: 'noop', reason: 'unchanged' } // 同端同锚且 via 已空=同值
      }
      after = next
    }
    const echo = service.upsertEdge(after) // 单边守卫（自环/悬空/跨图/重复/成环/via/锚）
    const keys = edgeEntityKeys(repos, payload.folderId, payload.edgeId,
      [{ from: before.fromNode, to: before.toNode }, { from: after.fromNode, to: after.toNode }])
    const update = { kind: 'edge-update', workspaceId: payload.workspaceId, folderId: payload.folderId,
      edgeId: payload.edgeId, before, after: echo } as const
    return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: update },
      settlementUnit: settlementUnit(selected, keys, update, { undo: update, redo: update }) } }
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return CONFLICT // 守卫拒绝（自环/重复/成环/跨图/幽灵端点/非法 via 或锚）零写
  }
}

/**
 * 逆向：三可执行形状经既有 history-unit 同体（savepoint 嵌套）；结算 forward=
 * 本方向实际端态。[W9⑤] 同族分派导出——edge-style 逆向与④共用同一 edge-update
 * 可执行体（全行时序形、指纹/守卫/恢复时戳在既有 history-unit；同族不加新域，
 * 不复制该路径）。
 */
export function executeLineageEdgeReverse(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit, direction: 'undo' | 'redo'): TopicHistoryDomainResult {
  const source = direction === 'undo' ? selected.inverse.undo : selected.inverse.redo
  const parsed = lineageEdgeExecutableSchema.safeParse(source)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  const edgeId = payload.kind === 'edge-create' ? payload.edge.id : payload.edgeId
  const pairs = payload.kind === 'edge-update'
    ? [{ from: payload.before.fromNode, to: payload.before.toNode }, { from: payload.after.fromNode, to: payload.after.toNode }]
    : payload.kind === 'edge-create'
      ? [{ from: payload.edge.fromNode, to: payload.edge.toNode }]
      : [{ from: payload.expected.fromNode, to: payload.expected.toNode }]
  const keys = edgeEntityKeys(repos, payload.folderId, edgeId, pairs)
  // delta=载荷的规范时序形（方向无关；undo/redo 由 history-unit 同体按方向走查：
  // undo 核对 after、写 before；redo 核对 before、写 after）：create={before:∅,
  // after:原行}=核对缺席后精确恢复；remove={before:期望行, after:∅}=核对该行后
  // 删除；update=全行时序形原样
  const delta: LineageEntityDelta = payload.kind === 'edge-create'
    ? { kind: 'edge', id: payload.edge.id, before: null, after: payload.edge }
    : payload.kind === 'edge-remove'
      ? { kind: 'edge', id: payload.edgeId, before: payload.expected, after: null }
      : { kind: 'edge', id: payload.edgeId, before: payload.before, after: payload.after }
  let written: LineageEdge | null
  try {
    const res = createLineageHistoryUnitService({
      historyRepo: repos.lineageHistory,
      meta: repos.lineage,
      listGraph: () => repos.lineage.listGraph(),
      folderExists: (id) => repos.folders.findById(id) !== null,
      paperExists: (id) => repos.papers.findById(id) !== null,
      paperFolderIdOf: (id) => repos.papers.folderIdOf(id),
      withTransaction: repos.withTransaction
    }).unit({ folderId: payload.folderId, unitId: selected.unitId, direction, changes: [delta] })
    written = res.edges[0] ?? null
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return CONFLICT // 指纹/归属不符或最终图守卫拒绝——零写回滚
  }
  const { workspaceId, folderId } = payload
  // 结算 forward=本方向实际端态（echo 判读单源；undo/redo 槽保持原规范载荷）
  const forward: TopicHistoryUnit['forward'] = payload.kind === 'edge-update'
    ? { kind: 'edge-update', workspaceId, folderId, edgeId,
        before: direction === 'undo' ? payload.after : payload.before,
        after: written ?? (direction === 'undo' ? payload.before : payload.after) }
    : payload.kind === 'edge-create'
      ? (direction === 'undo'
          ? { kind: 'edge-remove', workspaceId, folderId, edgeId, expected: payload.edge }
          : { kind: 'edge-create', workspaceId, folderId, edge: written ?? payload.edge })
      : (direction === 'undo'
          ? { kind: 'edge-create', workspaceId, folderId, edge: written ?? payload.expected }
          : { kind: 'edge-remove', workspaceId, folderId, edgeId, expected: written ?? payload.expected })
  return { kind: 'committed', committedWrite: {
    actualWrite: { unitId: selected.unitId, domain: 'lineage', change: { edgeId, edge: written } },
    settlementUnit: settlementUnit(selected, keys, forward)
  } }
}
