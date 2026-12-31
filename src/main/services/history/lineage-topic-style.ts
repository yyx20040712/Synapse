/**
 * W9⑤ 颜色/行名执行体（lineage 域 adapter 分派件——同族分派不加新域；预算
 * ≤200——注释记录取舍，不得删减凑数，压缩靠代码紧凑）。
 *
 * 正向（W1 外层事务内实读再验）：
 * - edge-style：实读实际行（lineageHistory.getEdge）——missing 拒绝（不得变
 *   upsert 新建）、语义比对冻结业务形状（lineageEdgeStateMatches——时间戳不
 *   入判据）不符即拒；同值 noop（no_change 零写不移栈）；从实际行合成只改
 *   dashed/color 的全行变更（label/via/双锚/端点由实际行保持），落笔复用④既有
 *   service 守卫（upsertEdge——自环/悬空/跨图/重复/成环/via/锚逐字同源）；结算
 *   与逆向复用④ edge-update 全行时序形（executeLineageEdgeReverse 同体——指
 *   纹/归属图/最终图守卫/恢复时戳在既有 history-unit；不复制该路径）。旧边已
 *   保存的 label 不追改（色行名快照只继承进新画边，不改既有边）。
 * - line-type-names：实读本夹配置（getLineTypeNames——缺配置=该夹默认六行），
 *   按归一业务值比较（normalizeLineTypeNamesPayload 单源）expected 不符即拒、
 *   names 同值 noop；写面复用 lineage.service.upsertLineTypeNames（恰六校验+
 *   空名归一+整批替换），after=写后实读；不是普通 folders.rename。逆向比本夹
 *   当前整组六行→写另一端（undo 核 after 写 before、redo 核 before 写 after）。
 * deps（事实重建，不信 renderer 指定值）：edge-style=graph+实际 edge+有向
 * pair+两侧节点+其绑定 paper（同④族键）；line-type-names=graph(folderId)+
 * graph-meta 实键（lineTypeNamesKey(folderId)）。域错误折叠 rejected（不降级
 * 普通 IPC）。[T6-A] scopeRejection/deps 迁驻 lineage-topic-ownership（增声明
 * 夹存活——行名正逆向经它核真夹，不存在夹在此拒绝）；edge-style 正向写前
 * （同值早退前）按实读旧双端判属（ownsGraphNodes）。
 */
import { lineageEdgeStateMatches } from '../../../shared/history/lineage-edge-contract'
import {
  lineageEdgeStyleSchema,
  lineTypeNamesApplySchema,
  lineTypeNamesIntentSchema,
  lineTypeNamesMatch,
  type LineTypeNamesApply,
  type LineTypeNamesIntentPayload
} from '../../../shared/history/lineage-style-contract'
import type { TopicHistoryDomainInput, TopicHistoryDomainResult, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { singleKindKey, type TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import { lineTypeNamesKey } from '../../db/repos/lineage.repo'
import { DomainError } from '../shared/domain-error'
import { createLineageService } from '../lineage/lineage.service'
import {
  EDGE_CONFLICT,
  edgeEntityKeys,
  executeLineageEdgeReverse
} from './lineage-topic-edge'
import { ownsGraphNodes, scopeRejection, type LineageEdgeExecutorDeps } from './lineage-topic-ownership'
import { settlementUnit } from './lineage-topic-settlement'

export function executeLineageStyleCommand(deps: LineageEdgeExecutorDeps, input: TopicHistoryDomainInput, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  if (input.direction !== 'forward') {
    return selected.command === 'line-type-names'
      ? lineNamesReverse(deps, selected, input.direction)
      : executeLineageEdgeReverse(deps, selected, input.direction) // edge-style 逆向=④ edge-update 同体
  }
  return selected.command === 'line-type-names' ? lineNamesForward(deps, selected) : edgeStyleForward(deps, selected)
}

/** 既有边线形/颜色正向：只允 dashed/color 变动，其余字段从实际行保持 */
function edgeStyleForward(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  const parsed = lineageEdgeStyleSchema.safeParse(selected.forward)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  const current = repos.lineageHistory.getEdge(payload.edgeId)
  if (current === null || !lineageEdgeStateMatches(current, payload.expected)) return EDGE_CONFLICT
  // [T6-A] 实读旧双端判属（写前且同值早退前）
  if (!ownsGraphNodes(repos, payload.folderId, [current.fromNode, current.toNode])) return EDGE_CONFLICT
  if (current.dashed === payload.dashed && current.color === payload.color) return { kind: 'noop', reason: 'unchanged' }
  try {
    const echo = createLineageService({ repo: repos.lineage }).upsertEdge({ ...current, dashed: payload.dashed, color: payload.color })
    const keys = edgeEntityKeys(repos, payload.folderId, payload.edgeId, [{ from: current.fromNode, to: current.toNode }])
    const update = { kind: 'edge-update', workspaceId: payload.workspaceId, folderId: payload.folderId,
      edgeId: payload.edgeId, before: current, after: echo } as const
    return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: update },
      settlementUnit: settlementUnit(selected, keys, update, { undo: update, redo: update }) } }
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return EDGE_CONFLICT // 守卫拒绝（边行旁路变异等）零写
  }
}

/** 色行名 deps 键：graph(folderId)+graph-meta 实键（删除足迹按同键命中整项） */
function lineNamesEntityKeys(folderId: string): TopicEntityKey[] {
  return [singleKindKey('graph', folderId), singleKindKey('graph-meta', lineTypeNamesKey(folderId))]
}

/** 色行名正向：缺配置=该夹默认六行起步；归一业务值比较；写后实读结算 */
function lineNamesForward(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  const parsed = lineTypeNamesIntentSchema.safeParse(selected.forward)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload: LineTypeNamesIntentPayload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const current = deps.repos.lineage.getLineTypeNames(payload.folderId)
  if (!lineTypeNamesMatch(current, payload.expected)) return EDGE_CONFLICT
  if (lineTypeNamesMatch(current, payload.names)) return { kind: 'noop', reason: 'unchanged' }
  let after: string[]
  try {
    after = createLineageService({ repo: deps.repos.lineage }).upsertLineTypeNames(payload.folderId, payload.names)
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return EDGE_CONFLICT
  }
  const keys = lineNamesEntityKeys(payload.folderId)
  const settled: LineTypeNamesApply = { kind: 'line-type-names', workspaceId: payload.workspaceId, folderId: payload.folderId, before: current, after }
  return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: settled },
    settlementUnit: settlementUnit(selected, keys, settled, { undo: settled, redo: settled }) } }
}

/**
 * 色行名逆向：undo 核当前整组=after 写 before、redo 核当前整组=before 写
 * after（写面同正向=service 归一写+实读回显）；写后端态入结算 forward。
 */
function lineNamesReverse(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit, direction: 'undo' | 'redo'): TopicHistoryDomainResult {
  const source = direction === 'undo' ? selected.inverse.undo : selected.inverse.redo
  const parsed = lineTypeNamesApplySchema.safeParse(source)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const current = deps.repos.lineage.getLineTypeNames(payload.folderId)
  const expectedEnd = direction === 'undo' ? payload.after : payload.before
  const target = direction === 'undo' ? payload.before : payload.after
  if (!lineTypeNamesMatch(current, expectedEnd)) return EDGE_CONFLICT
  if (lineTypeNamesMatch(current, target)) return { kind: 'noop', reason: 'unchanged' }
  let after: string[]
  try {
    after = createLineageService({ repo: deps.repos.lineage }).upsertLineTypeNames(payload.folderId, target)
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return EDGE_CONFLICT
  }
  const settled: LineTypeNamesApply = { kind: 'line-type-names', workspaceId: payload.workspaceId, folderId: payload.folderId, before: expectedEnd, after }
  return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: settled },
    settlementUnit: settlementUnit(selected, lineNamesEntityKeys(payload.folderId), settled) } }
}
