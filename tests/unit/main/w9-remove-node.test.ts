/**
 * W9⑧ 删节点级联合约（矩阵⑧行·M 件往返面——复合项）。真实迁移 SQLite＋生产
 * lineage adapter＋W1 协调器，逐项核 w9-impl-plan §4 提交⑧（main 面）：
 * 1) 多条入/出边＋同帧存留 via＋另一图同年月＋无关边＋有 paper 的 N：一次提交
 *    整组删除（存留边 E→E′ via 清→级联边 E→∅ 显式删＋删后核缺席→N→∅）；
 *    deps 全键；undo 反序恢复（原 id/createdAt＋恢复时戳>tombstone）→redo 再
 *    删；文献行/批注全程原样（删点不触 papers/annotations）；
 * 2) 漏列级联/多列/漏列存留 via；移夹（paper→folder 改变）/永久删 paper（FK
 *    级联后节点缺席=拒复活）/冻结后新加相关边/新加存留 via→整组拒绝零写、
 *    栈/版本不动（不擅自丢顶不跳过）；
 * 3) 正/逆/重第二写失败（含恢复节点后恢复边抛错）→failed 全行无半提交、时戳
 *    /删除日志与事务前一致；解除后同载荷成功；
 * 4) 同篇已有另一节点→undo 恢复被一文献一节点守卫拒绝（INV-88，整组回滚）；
 *    同号重复=登记终态重放无第二次级联；新号重放旧载荷=幽灵拒绝；
 * 5) 正向/undo/redo 各只一次外层事务（嵌套 unit()=savepoint）；strict 未知键/
 *    集合重叠/workspace/scope 拒。
 * 渲染器隔离面（冻结/接纳/owner/键盘撤重/定位）见 R 件（分件申报）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, tombstonesOf, type Db, type Repos } from '../../utils/lineage-history-db'
import { lineageDenials } from './lineage-rejection-fixture'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema, topicHistoryResponseSchema, topicHistorySubmitReqSchema } from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf, type LineageEdgeState } from '../../../src/shared/history/lineage-edge-contract'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'

let db: Db
let realRepos: Repos
let repos: Repos
let generation: string
let source: ReturnType<typeof fixtureSource>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number
let outerTxCount: number
let txDepth: number
let removeEdgeCalls = 0
let failRemoveEdgeAt: number | null = null // lineage.removeEdge 第 N 次调用抛错（正向写序）
let putEdgeCalls = 0
let failPutEdgeAt: number | null = null // lineageHistory.putEdgeExact 第 N 次调用抛错（恢复序）
let histRemoveEdgeCalls = 0
let failHistRemoveEdgeAt: number | null = null // lineageHistory.removeEdge 第 N 次调用抛错（redo 删除序）

const WS = 'default'
const FOLDER = 'f-w9r'
const FOLDER_B = 'f-w9r-b'
const CASCADE = ['e-casc-out', 'e-casc-in', 'e-casc-x'] as const

function node(id: string, paperId: string, title: string, slot: number, year: number, month: number | null, folderId = FOLDER): void {
  realRepos.lineage.upsertNode({ id, paperId, title, year, month, slot, folderId, x: null, y: null })
}

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  realRepos = made.repos
  removeEdgeCalls = 0; failRemoveEdgeAt = null
  putEdgeCalls = 0; failPutEdgeAt = null
  histRemoveEdgeCalls = 0; failHistRemoveEdgeAt = null
  outerTxCount = 0; txDepth = 0
  seedFolder(db, FOLDER, '删点图')
  seedFolder(db, FOLDER_B, '另一删点图')
  for (const p of ['p0', 'p1', 'p2', 'p3', 'p4', 'p5']) seedPaper(db, p, FOLDER)
  seedPaper(db, 'pB', FOLDER_B)
  node('n1', 'p0', '删点卡', 0, 2026, 1)
  node('n2', 'p1', '帧内乙', 1, 2026, 1)
  node('n3', 'p2', '帧内丙', 2, 2026, 1)
  node('n4', 'p3', '次月丁', 0, 2026, 2)
  node('n6', 'p4', '帧内己', 3, 2026, 1)
  node('nB', 'p5', '乙图卡', 0, 2026, 1, FOLDER_B)
  seedPaper(db, 'pB2', FOLDER_B)
  node('nB2', 'pB2', '乙图伴卡', 1, 2026, 1, FOLDER_B)
  realRepos.lineage.upsertEdge({ id: 'e-surv', fromNode: 'n2', toNode: 'n3', label: '存留边' })
  realRepos.lineageHistory.putEdgeExact({ ...edgeRow('e-surv'), via: [{ x: 7, y: 7 }] })
  realRepos.lineage.upsertEdge({ id: 'e-casc-out', fromNode: 'n1', toNode: 'n2', label: '级联出' })
  realRepos.lineage.upsertEdge({ id: 'e-casc-in', fromNode: 'n6', toNode: 'n1', label: '级联入' })
  realRepos.lineage.upsertEdge({ id: 'e-casc-x', fromNode: 'n1', toNode: 'n4', label: '级联穿框' })
  realRepos.lineage.upsertEdge({ id: 'e-unrel', fromNode: 'n2', toNode: 'n4', label: '无关边' })
  realRepos.lineage.upsertEdge({ id: 'e-B', fromNode: 'nB', toNode: 'nB2', label: '乙图边' })
  db.prepare(`INSERT INTO annotations (id, paper_id, page, kind, sort_key, created_at, updated_at)
    VALUES ('a-p0', 'p0', 0, 'highlight', '1:1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`).run()
  repos = {
    ...realRepos,
    lineage: {
      ...realRepos.lineage,
      removeEdge(id: string) {
        removeEdgeCalls += 1
        if (failRemoveEdgeAt === removeEdgeCalls) throw new Error('级联边写注入失败')
        return realRepos.lineage.removeEdge(id)
      }
    },
    lineageHistory: {
      ...realRepos.lineageHistory,
      putEdgeExact(input: Parameters<typeof realRepos.lineageHistory.putEdgeExact>[0]) {
        putEdgeCalls += 1
        if (failPutEdgeAt === putEdgeCalls) throw new Error('恢复边注入失败')
        return realRepos.lineageHistory.putEdgeExact(input)
      },
      removeEdge(id: string) {
        histRemoveEdgeCalls += 1
        if (failHistRemoveEdgeAt === histRemoveEdgeCalls) throw new Error('重做级联删除注入失败')
        return realRepos.lineageHistory.removeEdge(id)
      }
    }
  } as unknown as Repos
  const adapter = createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })
  coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => source),
    domainAdapters: new Map([['lineage', adapter]]),
    withTransaction: <T>(fn: () => T): T => {
      if (txDepth === 0) outerTxCount += 1 // 只计协调器外层（嵌套 unit()=savepoint 不计）
      txDepth += 1
      try {
        return repos.withTransaction(fn)
      } finally {
        txDepth -= 1
      }
    }
  })
  generation = coordinator.newSession(WS).sessionGeneration
  source = fixtureSource(WS, generation, FOLDER)
  nextRequestId = 1
})

afterEach(() => db.close())

function edgeRow(id: string): LineageEdge {
  const row = realRepos.lineageHistory.getEdge(id)
  if (row === null) throw new Error('边行缺失')
  return row
}

function submitParsed(request: TopicHistoryRequest) {
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((response) => topicHistoryResponseSchema.parse(response))
}

function removeRequest(forward: TopicHistoryUnit['forward'], unitId: string, requestId = nextRequestId++, scopeId = FOLDER): TopicHistoryRequest {
  return {
    requestId, originInstance: String(generation), source,
    unit: { unitId, domain: 'lineage', command: 'remove-node', scopeId: [scopeId], forward, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } satisfies TopicHistoryUnit
  }
}

async function submitReverse(direction: 'undo' | 'redo', unitId: string) {
  return submitParsed({
    requestId: nextRequestId++, direction, expectedUnitId: unitId,
    expectedHistoryVersion: coordinator.getSnapshot(generation).version, originInstance: String(generation), source
  })
}

const topUnit = (): TopicHistoryUnit => coordinator.getSnapshot(generation).past.at(-1)!
const version = (): number => coordinator.getSnapshot(generation).version
const pastIds = (): string[] => coordinator.getSnapshot(generation).past.map((u) => u.unitId)
const nodeRow = (id: string): LineageNode | null => repos.lineageHistory.getNode(id)
const frozen = (): { cascade: LineageEdgeState[]; surviving: LineageEdgeState[] } => ({
  cascade: CASCADE.map((id) => lineageEdgeStateOf(edgeRow(id))), surviving: [lineageEdgeStateOf(edgeRow('e-surv'))]
})
const removePayload = (over?: Partial<{ cascade: LineageEdgeState[]; surviving: LineageEdgeState[]; nodeId: string }>) => ({
  kind: 'remove-node', workspaceId: WS, folderId: FOLDER, nodeId: over?.nodeId ?? 'n1', frame: { year: 2026, month: 1 } as const,
  expectedCascadeEdges: over?.cascade ?? frozen().cascade, expectedSurvivingViaEdges: over?.surviving ?? frozen().surviving
})

/** 冻结集合须在首删前捕获——提交后级联行缺席，removePayload 不可再用 */
async function commitRemove(unitId: string): Promise<void> {
  const response = await submitParsed(removeRequest(removePayload(), unitId))
  if (response.status !== 'committed') throw new Error(`删点提交失败：${response.status}`)
}

function keyText(keys: readonly TopicEntityKey[]): string[] {
  return keys.map((key) => key.kind === 'edge-pair' ? `edge-pair:${key.fromNode}>${key.toNode}` : `${key.kind}:${(key as { id: string }).id}`)
}

const papersSnapshot = (): Array<Record<string, unknown>> =>
  db.prepare('SELECT * FROM papers ORDER BY id').all() as Array<Record<string, unknown>>
const annotationCount = (): number => (db.prepare('SELECT COUNT(*) AS c FROM annotations').get() as { c: number }).c

describe('W9⑧ 删节点级联合约（复合项往返面）', () => {
  it('多入/出边＋同帧存留 via 整组一次删除：deps 全键；undo 原样恢复→redo 再删；文献/批注全程原样', async () => {
    const nodeBefore = nodeRow('n1')!
    const survBefore = edgeRow('e-surv')
    const papersBefore = papersSnapshot()
    await commitRemove('u-rm-1')
    // 回读整组：节点/级联边缺席、存留边 via 清（其余字段原样）、无关边/乙图/批注不涉
    expect(nodeRow('n1')).toBeNull()
    for (const id of CASCADE) expect(repos.lineageHistory.getEdge(id)).toBeNull()
    expect(tombstonesOf(db, 'lineage_edges', 'e-casc-out')).toHaveLength(1) // 显式删各恰一条
    expect(tombstonesOf(db, 'lineage_nodes', 'n1')).toHaveLength(1)
    expect(repos.lineageHistory.getEdge('e-surv')).toMatchObject({ id: 'e-surv', fromNode: 'n2', toNode: 'n3', label: '存留边', createdAt: survBefore.createdAt })
    expect(repos.lineageHistory.getEdge('e-surv')!.via).toBeUndefined()
    expect(repos.lineageHistory.getEdge('e-unrel')).toMatchObject({ id: 'e-unrel', fromNode: 'n2', toNode: 'n4' })
    expect(nodeRow('nB')).not.toBeNull() // 另一图同年月不动
    expect(repos.lineageHistory.getEdge('e-B')).not.toBeNull()
    expect(nodeRow('n4')!.slot).toBe(0) // 次月组不涉
    expect(papersSnapshot()).toEqual(papersBefore) // 文献行原样
    expect(annotationCount()).toBe(1) // 批注原样
    // 结算 forward=实际端态（removedEdges=级联全集；edges=存留边服务器行）
    const unit = topUnit()
    expect(unit.command).toBe('remove-node')
    expect(unit.forward).toMatchObject({ kind: 'remove-node-result', nodeId: 'n1', removedEdges: [...CASCADE] })
    expect((unit.forward as { nodes: LineageNode[] }).nodes).toEqual([])
    expect((unit.forward as { edges: LineageEdge[] }).edges.map((e) => e.id)).toEqual(['e-surv'])
    // deps=两端 graph/节点/绑定 paper/边/有向 pair（存留在前、级联随载荷序）
    expect(keyText(unit.entityDeps!.forward)).toEqual([
      `graph:${FOLDER}`, 'node:n1', 'paper:p0',
      'edge:e-surv', 'edge-pair:n2>n3', 'node:n2', 'paper:p1', 'node:n3', 'paper:p2',
      'edge:e-casc-out', 'edge-pair:n1>n2', 'edge:e-casc-in', 'edge-pair:n6>n1', 'node:n6', 'paper:p4',
      'edge:e-casc-x', 'edge-pair:n1>n4', 'node:n4', 'paper:p3'
    ])
    expect(keyText(unit.entityDeps!.inverse)).toEqual(keyText(unit.entityDeps!.forward))
    // 逆向可执行=remove-node-apply（规范 delta 组：存留→级联→节点）
    const undoPayload = unit.inverse.undo as { kind: string; changes: Array<{ kind: string; id: string }> }
    expect(undoPayload.kind).toBe('remove-node-apply')
    expect(undoPayload.changes.map((d) => `${d.kind}:${d.id}`)).toEqual(['edge:e-surv', 'edge:e-casc-out', 'edge:e-casc-in', 'edge:e-casc-x', 'node:n1'])
    expect((unit.inverse.redo as { kind: string }).kind).toBe('remove-node-apply')
    // undo 反序恢复：节点原 id/createdAt＋恢复时戳>tombstone；级联边精确恢复；存留边原 via
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    const restored = nodeRow('n1')!
    expect(restored).toMatchObject({ id: 'n1', paperId: 'p0', title: '删点卡', slot: 0, folderId: FOLDER, createdAt: nodeBefore.createdAt })
    expect(restored.updatedAt > tombstonesOf(db, 'lineage_nodes', 'n1').at(-1)!).toBe(true)
    expect(tombstonesOf(db, 'lineage_nodes', 'n1')).toHaveLength(1) // 恢复不新增删事件
    for (const id of CASCADE) expect(repos.lineageHistory.getEdge(id)).not.toBeNull()
    expect(repos.lineageHistory.getEdge('e-surv')!.via).toEqual([{ x: 7, y: 7 }])
    expect(papersSnapshot()).toEqual(papersBefore)
    // redo 再删对称
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(nodeRow('n1')).toBeNull()
    for (const id of CASCADE) expect(repos.lineageHistory.getEdge(id)).toBeNull()
    expect(repos.lineageHistory.getEdge('e-surv')!.via).toBeUndefined()
    expect(coordinator.getSnapshot(generation).future).toHaveLength(0)
    expect(papersSnapshot()).toEqual(papersBefore)
  })

  it('漏列级联/多列/漏列存留；移夹/永久删 paper/冻结后新加相关边或存留 via→整组拒绝零写零移栈', async () => {
    const base = version()
    const papersBefore = papersSnapshot()
    // 冻结集合一次捕获（破坏性 bypass 与提交后行缺席不影响后续提交的冻结值）
    const F = frozen()
    const P = removePayload()
    // 漏列级联（集合成员少）
    expect((await submitParsed(removeRequest({ ...P, expectedCascadeEdges: F.cascade.slice(1) }, 'u-miss'))).status).toBe('rejected')
    // 多列级联（不存在的边）
    expect((await submitParsed(removeRequest({ ...P, expectedCascadeEdges: [...F.cascade, { ...F.cascade[0]!, id: 'e-ghost' }] }, 'u-extra'))).status).toBe('rejected')
    // 漏列存留 via（完整性见证缺失）
    expect((await submitParsed(removeRequest({ ...P, expectedSurvivingViaEdges: [] }, 'u-miss-s'))).status).toBe('rejected')
    // 冻结后新加相关边（bypass 直写库——集合成员多；n3→n1 触 N 入级联集）
    realRepos.lineage.upsertEdge({ id: 'e-new', fromNode: 'n3', toNode: 'n1', label: '冻结后新边' })
    expect((await submitParsed(removeRequest(P, 'u-new'))).status).toBe('rejected')
    // 冻结后新加存留 via（无关边 n2→n4 获 via——n2 在帧内→落入存留集）
    realRepos.lineageHistory.putEdgeExact({ ...edgeRow('e-unrel'), via: [{ x: 1, y: 1 }] })
    expect((await submitParsed(removeRequest(P, 'u-via'))).status).toBe('rejected')
    // 移夹：p0 归属图改乙图（当前 paper→folder 不符——INV-88 面向正向删除）
    db.prepare('UPDATE papers SET folder_id = ? WHERE id = ?').run(FOLDER_B, 'p0')
    expect((await submitParsed(removeRequest(P, 'u-move'))).status).toBe('rejected')
    db.prepare('UPDATE papers SET folder_id = ? WHERE id = ?').run(FOLDER, 'p0')
    expect(papersSnapshot()).toEqual(papersBefore) // 拒绝面不触文献行
    // 永久删 paper：FK 级联撤走节点行→目标缺席=拒复活（不造行不造项）
    db.prepare('DELETE FROM papers WHERE id = ?').run('p0')
    expect(nodeRow('n1')).toBeNull() // FK CASCADE 已级联节点与其触边
    expect(repos.lineageHistory.getEdge('e-casc-out')).toBeNull()
    expect((await submitParsed(removeRequest(P, 'u-del'))).status).toBe('rejected')
    // 拒绝面零写：栈/版本全原样（不擅自丢顶不跳过）
    expect(nodeRow('nB')).not.toBeNull()
    expect(repos.lineageHistory.getEdge('e-unrel')).toMatchObject({ fromNode: 'n2', toNode: 'n4', via: [{ x: 1, y: 1 }] })
    expect(pastIds()).toEqual([])
    expect(version()).toBe(base)
  })

  it('正/逆/重第二写失败=failed 零半提交（含恢复节点后恢复边抛错）；解除后同载荷成功', async () => {
    const P = removePayload() // 冻结集合一次捕获（提交后行缺席不影响重试载荷）
    // 正向：第二写（首个级联边删除）抛错
    removeEdgeCalls = 0; failRemoveEdgeAt = 1
    expect((await submitParsed(removeRequest(P, 'u-fail'))).status).toBe('failed')
    expect(nodeRow('n1')).not.toBeNull() // 第一写（存留边 via 清）已随整组回滚
    expect(repos.lineageHistory.getEdge('e-surv')!.via).toEqual([{ x: 7, y: 7 }])
    for (const id of CASCADE) expect(repos.lineageHistory.getEdge(id)).not.toBeNull()
    expect(tombstonesOf(db, 'lineage_nodes', 'n1')).toHaveLength(0) // 删除日志与事务前一致
    expect(version()).toBe(0)
    expect(pastIds()).toEqual([])
    removeEdgeCalls = 0; failRemoveEdgeAt = null
    expect((await submitParsed(removeRequest(P, 'u-fail2'))).status).toBe('committed')
    const unitId = topUnit().unitId
    // undo：恢复节点后恢复边抛错（putEdgeExact 第 2 次）——已恢复节点同滚
    putEdgeCalls = 0; failPutEdgeAt = 2
    expect((await submitReverse('undo', unitId)).status).toBe('failed')
    expect(nodeRow('n1')).toBeNull()
    for (const id of CASCADE) expect(repos.lineageHistory.getEdge(id)).toBeNull()
    expect(repos.lineageHistory.getEdge('e-surv')!.via).toBeUndefined() // 已清端态保持
    expect(tombstonesOf(db, 'lineage_nodes', 'n1')).toHaveLength(1) // 无新增删事件
    expect(version()).toBe(1)
    putEdgeCalls = 0; failPutEdgeAt = null
    expect((await submitReverse('undo', unitId)).status).toBe('committed')
    expect(nodeRow('n1')).not.toBeNull()
    expect(repos.lineageHistory.getEdge('e-surv')!.via).toEqual([{ x: 7, y: 7 }])
    // redo：第二写（history 仓储首个级联边删除）抛错同型
    histRemoveEdgeCalls = 0; failHistRemoveEdgeAt = 1
    expect((await submitReverse('redo', unitId)).status).toBe('failed')
    expect(nodeRow('n1')).not.toBeNull()
    expect(repos.lineageHistory.getEdge('e-casc-out')).not.toBeNull()
    histRemoveEdgeCalls = 0; failHistRemoveEdgeAt = null
    expect((await submitReverse('redo', unitId)).status).toBe('committed')
    expect(nodeRow('n1')).toBeNull()
    expect(coordinator.getSnapshot(generation).future).toHaveLength(0)
  })

  it('同篇已有另一节点→undo 恢复被 INV-88 守卫拒（整组回滚）；同号重复无第二次级联', async () => {
    const P = removePayload()
    await commitRemove('u-rm-inv')
    const unitId = topUnit().unitId
    // 同篇（p0）已有另一节点（bypass 直插——模拟导入/移回）→undo 恢复触一文献一节点
    realRepos.lineage.upsertNode({ id: 'n7', paperId: 'p0', title: '同篇新卡', year: 2026, month: 1, slot: 4, folderId: FOLDER, x: null, y: null })
    expect((await submitReverse('undo', unitId)).status).toBe('rejected')
    expect(nodeRow('n1')).toBeNull() // 整组回滚：节点未复活、级联边未恢复
    for (const id of CASCADE) expect(repos.lineageHistory.getEdge(id)).toBeNull()
    expect(nodeRow('n7')).not.toBeNull()
    // 同号重复（同 requestId 同载荷）=登记终态重放，无第二次级联执行
    const replaysBefore = CASCADE.map((id) => tombstonesOf(db, 'lineage_edges', id).length)
    const replay = removeRequest(P, 'u-rm-inv', 1) // ①号=首次提交号
    expect((await submitParsed(replay)).status).toBe('committed')
    expect(CASCADE.map((id) => tombstonesOf(db, 'lineage_edges', id).length)).toEqual(replaysBefore) // 删事件不增
    expect(nodeRow('n1')).toBeNull()
    // 新号重放旧载荷=节点缺席幽灵拒绝（不吞成 no-op 第二项）
    expect((await submitParsed(removeRequest(P, 'u-replay-2'))).status).toBe('rejected')
    expect(nodeRow('n1')).toBeNull()
    expect(CASCADE.map((id) => tombstonesOf(db, 'lineage_edges', id).length)).toEqual(replaysBefore)
  })

  it('D3 双向同顶重复拒绝：同连接 total_changes/完整行/删除事件/版本双侧均不动；修复后原顶到旧项依次成功', async () => {
    seedPaper(db, 'p-d3-x', FOLDER)
    seedPaper(db, 'p-d3-y', FOLDER)
    node('n-d3-x', 'p-d3-x', '双向拒绝甲', 0, 2030, 1)
    node('n-d3-y', 'p-d3-y', '双向拒绝乙', 1, 2030, 1)
    const originalX = nodeRow('n-d3-x')!
    const originalY = nodeRow('n-d3-y')!
    const removeSimple = async (nodeId: string, unitId: string): Promise<void> => {
      const response = await submitParsed(removeRequest({
        kind: 'remove-node', workspaceId: WS, folderId: FOLDER, nodeId,
        frame: { year: 2030, month: 1 }, expectedCascadeEdges: [], expectedSurvivingViaEdges: []
      }, unitId))
      expect(response.status).toBe('committed')
    }
    await removeSimple('n-d3-x', 'd3-x')
    await removeSimple('n-d3-y', 'd3-y')
    const sides = () => ({
      v: version(), p: pastIds(), f: coordinator.getSnapshot(generation).future.map((u) => u.unitId)
    })
    const witness = () => ({
      nodes: db.prepare('SELECT * FROM lineage_nodes WHERE id IN (?, ?) ORDER BY id').all('n-d3-x', 'n-d3-y'),
      events: db.prepare("SELECT * FROM deletion_events WHERE entity = 'lineage_nodes' AND id IN (?, ?) ORDER BY seq").all('n-d3-x', 'n-d3-y')
    })
    const changes = (): number => (db.prepare('SELECT total_changes() AS c').get() as { c: number }).c
    const expectRejected = async (direction: 'undo' | 'redo', unitId: string): Promise<void> => {
      const before = { sides: sides(), witness: witness(), changes: changes() }
      const response = await submitReverse(direction, unitId)
      expect(response).toMatchObject({ status: 'rejected', reason: 'conditional-write-conflict' })
      expect(changes(), `${direction} 同连接零业务写`).toBe(before.changes)
      expect(witness(), `${direction} 完整行与删除事件不变`).toEqual(before.witness)
      expect(sides(), `${direction} 版本与双侧不越顶`).toEqual(before.sides)
    }

    // 撤销顶=d3-y；测试层外部恢复乙制造 after=null 与实体在场的分叉。
    realRepos.lineageHistory.putNodeExact(originalY)
    const undoSides = sides()
    expect(undoSides).toEqual({ v: 2, p: ['d3-x', 'd3-y'], f: [] })
    await expectRejected('undo', 'd3-y')
    await expectRejected('undo', 'd3-y')
    // 显式夹具修复段：再删乙恢复逆向前提；此写自身追一条乙删除事件。
    expect(realRepos.lineageHistory.removeNode('n-d3-y')).toBe(1)
    const repairedUndoWitness = witness()
    expect((await submitReverse('undo', 'd3-y')).status).toBe('committed')
    expect((await submitReverse('undo', 'd3-x')).status).toBe('committed')
    expect(witness().events, '成功撤销不追加删除事件').toEqual(repairedUndoWitness.events)
    expect(nodeRow('n-d3-x')).toMatchObject({ id: originalX.id, paperId: originalX.paperId, title: originalX.title })
    expect(nodeRow('n-d3-y')).toMatchObject({ id: originalY.id, paperId: originalY.paperId, title: originalY.title })
    expect(sides()).toEqual({ v: 4, p: [], f: ['d3-x', 'd3-y'] })

    // 重做取首=d3-x；只外改甲标题，连续两次拒绝不得改分叉标题或越到乙。
    realRepos.lineageHistory.putNodeExact({ ...nodeRow('n-d3-x')!, title: '双向拒绝甲（外改）' })
    const redoSides = sides()
    await expectRejected('redo', 'd3-x')
    await expectRejected('redo', 'd3-x')
    expect(sides()).toEqual(redoSides)
    expect(nodeRow('n-d3-x')!.title).toBe('双向拒绝甲（外改）')
    expect(nodeRow('n-d3-y')).not.toBeNull()
    // 精确恢复甲原标题后，先重删甲再重删乙；成功段各新增一条对应删除事件。
    realRepos.lineageHistory.putNodeExact({ ...nodeRow('n-d3-x')!, title: originalX.title })
    expect((await submitReverse('redo', 'd3-x')).status).toBe('committed')
    expect(nodeRow('n-d3-x')).toBeNull()
    expect(nodeRow('n-d3-y')).not.toBeNull()
    expect(sides()).toEqual({ v: 5, p: ['d3-x'], f: ['d3-y'] })
    expect((await submitReverse('redo', 'd3-y')).status).toBe('committed')
    expect(nodeRow('n-d3-y')).toBeNull()
    expect(sides()).toEqual({ v: 6, p: ['d3-x', 'd3-y'], f: [] })
    expect(tombstonesOf(db, 'lineage_nodes', 'n-d3-x')).toHaveLength(2)
    expect(tombstonesOf(db, 'lineage_nodes', 'n-d3-y')).toHaveLength(3)
  })

  it('正向/undo/redo 各只一次外层事务（嵌套 unit()=savepoint）；strict 未知键/集合重叠/workspace/scope 拒', async () => {
    const P = removePayload()
    await commitRemove('u-tx-rm')
    expect(outerTxCount).toBe(1) // 正向一次外层事务
    const unitId = topUnit().unitId
    expect((await submitReverse('undo', unitId)).status).toBe('committed')
    expect((await submitReverse('redo', unitId)).status).toBe('committed')
    expect(outerTxCount).toBe(3) // 逆向各一次外层事务（unit()=savepoint 不另开外层）
    const base = version()
    // strict 未知键（非本片字段不可改）
    expect(() => topicHistoryRequestSchema.parse(removeRequest({ ...P, dashed: true }, 'u-x1'))).toThrow()
    // 集合重叠（级联边同时列入存留集——superRefine 拒）
    expect(() => topicHistoryRequestSchema.parse(removeRequest({ ...P, expectedSurvivingViaEdges: [P.expectedCascadeEdges[0]!] }, 'u-x2'))).toThrow()
    const expectBoth = lineageDenials({ db, repos, source, snapshot: () => coordinator.getSnapshot(generation), submitParsed })
    // workspace 终检
    expect((await expectBoth(removeRequest({ ...P, workspaceId: 'other' }, 'u-x3'), 'workspace-stale')).status).toBe('rejected')
    // scope 终检（scopeId≠载荷 folderId）
    expect((await expectBoth(removeRequest(P, 'u-x4', nextRequestId++, FOLDER_B), 'scope-conflict')).status).toBe('rejected')
    expect(version()).toBe(base)
  })
})
