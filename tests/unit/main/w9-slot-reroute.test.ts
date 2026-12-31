/**
 * W9⑦ 拖放重排合约（矩阵⑦行·M 件往返面——复合项）。真实迁移 SQLite＋生产
 * lineage adapter＋W1 协调器，逐项核 w9-impl-plan §4 提交⑦（main 面）：
 * 1) 全月多个 slot 一次提交：有效 slot delta 写（同值不写）、实际受影响的 manual via
 *    同步修复（月内边+直连边）、穿框/集外边与无 via 边不涉；undo 恢复冻结的原
 *    slot/via，redo 按原组操作（不跑 UI 清线启发式）；回读每个 slot/via；
 * 2) deps=graph、涉及 node/paper、edge/pair 和端点两侧；结算 forward=实际端态
 *    （touched 服务器行——echo 判读单源）；
 * 3) 漏一个 slot/新增一条手调边/冻结后旁路改行→整组拒绝零写、栈/版本不动
 *    （集合与每行均对才可写；不接收任意最终图）；
 * 4) 第二个 SQL 失败（正向 upsertNode 注入／undo putNodeExact 注入）→failed
 *    全行无半提交、栈/版本不动，解除注入后同载荷成功；
 * 5) A→B→C 同卡连续两个已接纳的不同落位=两项按真实提交顺序分别撤/重；
 * 6) 正向/undo/redo 各只一次外层事务（嵌套 unit()=savepoint——A 相探针
 *    probe-s7-run.log 实证外层单 COMMIT）；strict 未知键/workspace/scope 拒。
 * 渲染器隔离面（冻结/乐观接纳/重复 finish/等前驱/定位）见 R 件（分件申报）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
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
let breakNodeFwd: boolean // 正向 upsertNode 注入（第 2 次调用抛错）
let breakNodeUndo: boolean // 逆向 putNodeExact 注入（第 2 次调用抛错）

const WS = 'default'
const FOLDER = 'f-w9s'
const FOLDER_B = 'f-w9s-b'

function node(id: string, paperId: string, title: string, slot: number, year: number, month: number, folderId = FOLDER): void {
  realRepos.lineage.upsertNode({ id, paperId, title, year, month, slot, folderId, x: null, y: null })
}

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  realRepos = made.repos
  breakNodeFwd = false
  breakNodeUndo = false
  outerTxCount = 0
  txDepth = 0
  seedFolder(db, FOLDER, '重排图')
  seedFolder(db, FOLDER_B, '另一重排图')
  for (const p of ['p0', 'p1', 'p2', 'p3', 'p4', 'p5']) seedPaper(db, p, FOLDER)
  seedPaper(db, 'pB', FOLDER_B)
  node('n0', 'p0', '卡零', 0, 2026, 1)
  node('n1', 'p1', '卡一', 1, 2026, 1)
  node('n2', 'p2', '卡二', 2, 2026, 1)
  node('n3', 'p3', '卡三', 3, 2026, 1)
  node('n4', 'p4', '次月卡', 0, 2026, 2)
  node('n5', 'p5', '次月伴卡', 1, 2026, 2)
  node('nB', 'pB', '乙图卡', 0, 2026, 1, FOLDER_B)
  repos = {
    ...realRepos,
    lineage: {
      ...realRepos.lineage,
      upsertNode(input: Parameters<typeof realRepos.lineage.upsertNode>[0]) {
        if (breakNodeFwd) {
          realRepos.lineage.upsertNode(input) // 第 1 写照常落（随后第 2 写抛错前先记账）
          breakNodeFwd = false
          throw new Error('第二节点写注入失败')
        }
        return realRepos.lineage.upsertNode(input)
      }
    },
    lineageHistory: {
      ...realRepos.lineageHistory,
      putNodeExact(input: Parameters<typeof realRepos.lineageHistory.putNodeExact>[0]) {
        if (breakNodeUndo) {
          breakNodeUndo = false
          throw new Error('undo 恢复注入失败')
        }
        return realRepos.lineageHistory.putNodeExact(input)
      }
    }
  } as unknown as Repos
  const adapter = createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })
  coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => source),
    domainAdapters: new Map([['lineage', adapter]]),
    withTransaction: <T>(fn: () => T): T => {
      if (txDepth === 0) outerTxCount += 1 // 只计协调器外层（嵌套 unit() 直走 repos.withTransaction 不计）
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

function submitParsed(request: TopicHistoryRequest) {
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((response) => topicHistoryResponseSchema.parse(response))
}

function rerouteRequest(forward: TopicHistoryUnit['forward'], unitId: string, requestId = nextRequestId++, scopeId = FOLDER): TopicHistoryRequest {
  return {
    requestId, originInstance: String(generation), source,
    unit: { unitId, domain: 'lineage', command: 'slot-reroute', scopeId: [scopeId], forward, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } satisfies TopicHistoryUnit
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
const nodeSlot = (id: string): number | null => repos.lineageHistory.getNode(id)!.slot
const edgeRow = (id: string): LineageEdge => {
  const row = repos.lineageHistory.getEdge(id)
  if (row === null) throw new Error('边行缺失')
  return row
}
const frozenSlots = () =>
  ['n0', 'n1', 'n2', 'n3'].map((id) => ({ nodeId: id, slot: repos.lineageHistory.getNode(id)!.slot, slotWidth: repos.lineageHistory.getNode(id)!.slotWidth ?? null }))

let S0: ReturnType<typeof frozenSlots>
const inside = [{ x: 114, y: 208 }, { x: 514, y: 208 }]
const direct = [{ x: 314, y: 260 }, { x: 114, y: 260 }]
const outside = [{ x: 214, y: 436 }]
const manualEdges = () => ['e-in', 'e-direct', 'e-out'].map((id) => lineageEdgeStateOf(edgeRow(id))).filter((e) => e.via !== null)
let E_IN: LineageEdgeState

beforeEach(() => {
  realRepos.lineage.upsertEdge({ id: 'e-in', fromNode: 'n0', toNode: 'n2', label: '月内边' })
  realRepos.lineage.upsertEdge({ id: 'e-direct', fromNode: 'n1', toNode: 'n4', label: '直连边' })
  realRepos.lineage.upsertEdge({ id: 'e-out', fromNode: 'n4', toNode: 'n5', label: '集外边' })
  realRepos.lineage.upsertEdge({ id: 'e-novia', fromNode: 'n0', toNode: 'n1', label: '无拐点' })
  const vias: Record<string, LineageEdge['via']> = { 'e-in': inside, 'e-direct': direct, 'e-out': outside }
  for (const id of ['e-in', 'e-direct', 'e-out']) {
    const side = id === 'e-out' ? 'right' : 'bottom'
    const to = id === 'e-in' ? 'bottom' : id === 'e-out' ? 'left' : 'top'
    realRepos.lineageHistory.putEdgeExact({ ...edgeRow(id), via: vias[id], fromAnchor: { side, slot: 1 }, toAnchor: { side: to, slot: 1 } })
  }
  S0 = frozenSlots()
  E_IN = lineageEdgeStateOf(edgeRow('e-in'))
})

// 四卡同排。首拖 n3 从 3 到 0，连拖同一卡从 0 到 2。次月卡位置不动。
const reroutePayload = (order: string[], dragId = 'drag-1', expectedSlots = S0, viaEdges = manualEdges()) => {
  const cards = [
    ...expectedSlots.map((n) => ({ id: n.nodeId, x: 50 + 200 * n.slot!, y: 100, w: 128, h: 72 })),
    { id: 'n4', x: 50, y: 400, w: 128, h: 72 }, { id: 'n5', x: 250, y: 400, w: 128, h: 72 }
  ]
  const nodeId = order.includes('n3') ? 'n3' : order[0]!
  return {
    kind: 'slot-reroute', workspaceId: WS, folderId: FOLDER, dragId, nodeId, frame: { year: 2026, month: 1 },
    landing: { width: 728, slot: order.indexOf(nodeId), scene: { cards, labels: [], yearHeads: [], frames: [{ x: 36, y: 60, w: 760, h: 152 }, { x: 36, y: 360, w: 760, h: 152 }], contentH: 560 } },
    expectedSlots, order, expectedViaEdges: viaEdges
  }
}

async function commitReroute(order: string[], unitId: string, dragId = 'drag-1',
  expectedSlots = S0, viaEdges = manualEdges()): Promise<void> {
  const response = await submitParsed(rerouteRequest(reroutePayload(order, dragId, expectedSlots, viaEdges), unitId))
  if (response.status !== 'committed') throw new Error(`重排提交失败：${response.status}`)
}

function keyText(keys: readonly TopicEntityKey[]): string[] {
  return keys.map((key) => key.kind === 'edge-pair' ? `edge-pair:${key.fromNode}>${key.toNode}` : `${key.kind}:${(key as { id: string }).id}`)
}

describe('W9⑦ 拖放重排合约（复合项往返面）', () => {
  it('全月多 slot 一次提交：有效 delta 写/实际受阻折点修复（穿框集外与无 via 不涉）；deps 全键；撤/重恢复原 slot/via', async () => {
    const before = { eIn: edgeRow('e-in'), eDir: edgeRow('e-direct') }
    await commitReroute(['n3', 'n0', 'n1', 'n2'], 'u-s7-1')
    // 回读每个 slot：本例为连续占位，另核对首次固化的容量基准
    expect(['n3', 'n0', 'n1', 'n2'].map((id) => nodeSlot(id))).toEqual([0, 1, 2, 3])
    expect(frozenSlots().map((n) => n.slotWidth)).toEqual([728, 728, 728, 728])
    // 首月的两条链发生端接变化；未受影响的次月边与无 via 边不写。
    expect(edgeRow('e-in').via).toEqual([{ x: 314, y: 208 }, { x: 714, y: 208 }])
    const repaired = edgeRow('e-direct').via
    expect(repaired).not.toEqual(direct)
    expect(repaired ?? []).toContainEqual(direct[1])
    expect(edgeRow('e-out').via).toEqual(outside)
    expect(edgeRow('e-novia').via).toBeUndefined()
    expect(edgeRow('e-in')).toMatchObject({ label: '月内边', fromNode: 'n0', toNode: 'n2', createdAt: before.eIn.createdAt })
    expect(edgeRow('e-in').updatedAt >= before.eIn.updatedAt).toBe(true)
    expect(nodeSlot('n4')).toBe(0) // 次月组不涉
    const unit = topUnit()
    expect(unit.command).toBe('slot-reroute')
    // 结算 forward=本方向实际端态（touched 服务器行按冻结成员序；拖卡身份随载荷）
    expect(unit.forward).toMatchObject({ kind: 'slot-reroute-result', dragId: 'drag-1', nodeId: 'n3' })
    expect((unit.forward as { nodes: LineageNode[] }).nodes.map((n) => `${n.id}:${n.slot}`)).toEqual(['n0:1', 'n1:2', 'n2:3', 'n3:0'])
    expect((unit.forward as { edges: LineageEdge[] }).edges.map((e) => e.id)).toEqual(['e-in', 'e-direct'])
    // deps=graph＋涉及 node/paper（冻结成员序=n0..n3）＋edge/pair＋端点两侧（边载荷序）
    expect(keyText(unit.entityDeps!.forward)).toEqual([
      `graph:${FOLDER}`, 'node:n0', 'paper:p0', 'node:n1', 'paper:p1', 'node:n2', 'paper:p2', 'node:n3', 'paper:p3',
      'edge:e-in', 'edge-pair:n0>n2', 'edge:e-direct', 'edge-pair:n1>n4', 'node:n4', 'paper:p4'
    ])
    expect(keyText(unit.entityDeps!.inverse)).toEqual(keyText(unit.entityDeps!.forward))
    // 逆向可执行=slot-reroute-apply（规范 delta 数组——4 节点+2 边）
    const undoPayload = unit.inverse.undo as { kind: string; changes: unknown[] }
    expect(undoPayload.kind).toBe('slot-reroute-apply')
    expect(undoPayload.changes).toHaveLength(6)
    expect((unit.inverse.redo as { kind: string }).kind).toBe('slot-reroute-apply')
    // undo 恢复冻结的原 slot/via（不跑 UI 清线启发式）
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(frozenSlots()).toEqual(S0)
    expect(edgeRow('e-in').via).toEqual(inside)
    expect(edgeRow('e-direct').via).toEqual(direct)
    // redo 按原组操作
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(['n3', 'n0', 'n1', 'n2'].map((id) => nodeSlot(id))).toEqual([0, 1, 2, 3])
    expect(edgeRow('e-in').via).toEqual([{ x: 314, y: 208 }, { x: 714, y: 208 }])
    expect(edgeRow('e-direct').via).toEqual(repaired)
    expect(coordinator.getSnapshot(generation).future).toHaveLength(0)
  })

  it('漏一个 slot/新增一条手调边/冻结后旁路改行→整组拒绝零写、栈/版本不动', async () => {
    const base = version()
    // 漏一个 slot（成员集不完整——完整性见证缺失）
    const missing = reroutePayload(['n2', 'n0', 'n1'], 'drag-m', S0.filter((m) => m.nodeId !== 'n3'))
    expect((await submitParsed(rerouteRequest(missing, 'u-miss'))).status).toBe('rejected')
    // 新增一条手调边（集合不符——e-novia 实际无 via）
    const extra = reroutePayload(['n3', 'n0', 'n1', 'n2'], 'drag-x', S0, [...manualEdges(), { ...lineageEdgeStateOf(edgeRow('e-novia')), via: [{ x: 9, y: 9 }] }])
    expect((await submitParsed(rerouteRequest(extra, 'u-extra'))).status).toBe('rejected')
    // 每行不符：冻结后旁路改 n1.slot（repo 精确写直改库——不经被测执行体）
    const bypass = (id: string, slot: number): void => { realRepos.lineageHistory.putNodeExact({ ...realRepos.lineageHistory.getNode(id)!, slot }) }
    bypass('n1', 9)
    expect((await submitParsed(rerouteRequest(reroutePayload(['n3', 'n0', 'n1', 'n2'], 'drag-b'), 'u-stale'))).status).toBe('rejected')
    bypass('n1', 1)
    // 全行和日志无半提交：slot/via 全部原值、版本/栈不动
    expect(frozenSlots()).toEqual(S0)
    expect(edgeRow('e-in').via).toEqual(inside)
    expect(edgeRow('e-direct').via).toEqual(direct)
    expect(edgeRow('e-out').via).toEqual(outside)
    expect(version()).toBe(base)
    expect(pastIds()).toEqual([])
  })

  it('第二条折点写失败：已经写入的四张卡和第一条线一起回滚，不移栈', async () => {
    const original = manualEdges()
    db.prepare(`CREATE TEMP TRIGGER reject_direct BEFORE UPDATE ON lineage_edges
      WHEN OLD.id = 'e-direct' BEGIN SELECT RAISE(ABORT, 'second edge'); END`).run()
    const payload = reroutePayload(['n3', 'n0', 'n1', 'n2'])
    expect((await submitParsed(rerouteRequest(payload, 'u-route-fail'))).status).toBe('failed')
    expect(frozenSlots()).toEqual(S0)
    expect(manualEdges()).toEqual(original)
    expect(version()).toBe(0)
    expect(pastIds()).toEqual([])
  })

  it('主进程原格不固化，越行、冒充全序和漏报异月手调线整项拒绝', async () => {
    const payload = reroutePayload(['n0', 'n1', 'n2', 'n3'])
    expect((await submitParsed(rerouteRequest(payload, 'u-stay'))).status).toBe('no_change')
    for (const [i, invalid] of [
      { ...payload, landing: { ...payload.landing, slot: 7 } },
      { ...payload, order: ['n1', 'n0', 'n2', 'n3'] },
      { ...payload, expectedViaEdges: payload.expectedViaEdges.slice(0, 2) }
    ].entries()) {
      expect((await submitParsed(rerouteRequest(invalid, `u-wrong-${i}`))).status).toBe('rejected')
    }
    expect(frozenSlots()).toEqual(S0)
    expect(version()).toBe(0)
    expect(pastIds()).toEqual([])
  })

  it('第二个 SQL 失败=failed：全行无半提交、栈/版本不动；undo 注入失败同型；解除后同载荷成功', async () => {
    const fwdPayload = reroutePayload(['n3', 'n0', 'n1', 'n2'], 'drag-f')
    breakNodeFwd = true // 第 2 个节点写抛错（第 1 写已落随即回滚）
    expect((await submitParsed(rerouteRequest(fwdPayload, 'u-fail'))).status).toBe('failed')
    expect(frozenSlots()).toEqual(S0)
    expect(edgeRow('e-in').via).toEqual(inside)
    expect(version()).toBe(0)
    expect(pastIds()).toEqual([])
    breakNodeFwd = false
    const okUnit = rerouteRequest(fwdPayload, 'u-fail2')
    expect((await submitParsed(okUnit)).status).toBe('committed')
    const unitId = topUnit().unitId
    breakNodeUndo = true // undo 恢复序第 2 写（putNodeExact）抛错
    expect((await submitReverse('undo', unitId)).status).toBe('failed')
    expect(['n3', 'n0', 'n1', 'n2'].map((id) => nodeSlot(id))).toEqual([0, 1, 2, 3])
    expect(version()).toBe(1)
    breakNodeUndo = false
    expect((await submitReverse('undo', unitId)).status).toBe('committed')
    expect(frozenSlots()).toEqual(S0)
    expect(edgeRow('e-in').via).toEqual(inside)
  })

  it('A→B→C 同卡连续两个已接纳的不同落位=两项按真实提交顺序分别撤/重（不吞成一次）', async () => {
    await commitReroute(['n3', 'n0', 'n1', 'n2'], 'u-drag-a', 'drag-a')
    const slotsAfterA = frozenSlots()
    // B→C：冻结基=拖一后现值（B 落位已被接纳为冻结前提），第二笔需重新冻结真实折点
    await commitReroute(['n0', 'n1', 'n3', 'n2'], 'u-drag-b', 'drag-b', slotsAfterA)
    expect(pastIds()).toEqual(['u-drag-a', 'u-drag-b'])
    expect(['n0', 'n1', 'n3', 'n2'].map((id) => nodeSlot(id))).toEqual([0, 1, 2, 3])
    // 按真实提交顺序分别撤：先撤 C（回 B）、再撤 B（回 A）
    expect((await submitReverse('undo', 'u-drag-b')).status).toBe('committed')
    expect(frozenSlots()).toEqual(slotsAfterA)
    expect((await submitReverse('undo', 'u-drag-a')).status).toBe('committed')
    expect(frozenSlots()).toEqual(S0)
    // 重做对称
    expect((await submitReverse('redo', 'u-drag-a')).status).toBe('committed')
    expect(frozenSlots()).toEqual(slotsAfterA)
    expect((await submitReverse('redo', 'u-drag-b')).status).toBe('committed')
    expect(['n0', 'n1', 'n3', 'n2'].map((id) => nodeSlot(id))).toEqual([0, 1, 2, 3])
    // 拖二载荷重放：冻结基已是旧终态→严格拒（不吞成 no-op 第二项）
    const base = version()
    expect((await submitParsed(rerouteRequest(reroutePayload(['n0', 'n1', 'n3', 'n2'], 'drag-b', slotsAfterA), 'u-drag-b-replay'))).status).toBe('rejected')
    expect(version()).toBe(base)
  })

  it('正向/undo/redo 各只一次外层事务；strict 未知键/order 越集 schema 拒；workspace/scope 终检拒', async () => {
    await commitReroute(['n3', 'n0', 'n1', 'n2'], 'u-tx-1')
    expect(outerTxCount).toBe(1) // 正向一次外层事务
    const unitId = topUnit().unitId
    expect((await submitReverse('undo', unitId)).status).toBe('committed')
    expect((await submitReverse('redo', unitId)).status).toBe('committed')
    expect(outerTxCount).toBe(3) // undo/redo 各一次外层事务（嵌套 unit()=savepoint 不另开外层）
    const base = version()
    // strict 未知键（非本片字段不可改）
    expect(() => topicHistoryRequestSchema.parse(rerouteRequest({ ...reroutePayload(['n3', 'n0', 'n1', 'n2']), dashed: true }, 'u-x1'))).toThrow()
    // order 越集（次月成员混入——不接收任意最终图）
    expect(() => topicHistoryRequestSchema.parse(rerouteRequest(reroutePayload(['n2', 'n0', 'n4', 'n1']), 'u-x2'))).toThrow()
    const expectBoth = lineageDenials({ db, repos, source, snapshot: () => coordinator.getSnapshot(generation), submitParsed })
    // workspace 终检
    const foreign = rerouteRequest({ ...reroutePayload(['n3', 'n0', 'n1', 'n2']), workspaceId: 'other' }, 'u-x3')
    expect((await expectBoth(foreign, 'workspace-stale')).status).toBe('rejected')
    // scope 终检（scopeId≠载荷 folderId）
    expect((await expectBoth(rerouteRequest(reroutePayload(['n3', 'n0', 'n1', 'n2']), 'u-x4', nextRequestId++, FOLDER_B), 'scope-conflict')).status).toBe('rejected')
    expect(version()).toBe(base)
    expect(repos.lineageHistory.getNode('nB')).not.toBeNull()
  })

  it('W1 返工：expectedViaEdges 重复边 ID=schema 拒零 SQL（畸形载荷不经集合核对重复写/delta）', async () => {
    // 载荷含全部实际手调边＋额外重复某条（长度检查曾可穿过——Map.size 对比集合、
    // 原数组生成 deltas——同一边被写多次并进逆向 changes）
    const duplicated = [...manualEdges(), E_IN]
    const dupRequest = rerouteRequest(reroutePayload(['n3', 'n0', 'n1', 'n2'], 'drag-dup', S0, duplicated), 'u-dup')
    expect(() => topicHistoryRequestSchema.parse(dupRequest)).toThrow() // schema 唯一性拒（⑧同型守卫）
    // 零 SQL：拒绝面不落任何写（原手调边 via 原样、slots 不动、栈/版本不动）
    expect(edgeRow('e-in').via).toEqual(inside)
    expect(edgeRow('e-direct').via).toEqual(direct)
    expect(frozenSlots()).toEqual(S0)
    expect(version()).toBe(0)
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  })
})
