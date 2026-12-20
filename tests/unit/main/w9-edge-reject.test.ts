/**
 * W9④ 独立边编辑合约（矩阵④行·M 件拒绝面）。接 w9-edge.test.ts（往返面分件
 * ——测试件 ≤300 行预算，断言不挪松）：
 * 1) 守卫拒绝零写：自环/重复（UNIQUE 方向对）/成环/跨图/幽灵端点/同 UUID 重画；
 * 2) 冻结后旁路：端点移夹（跨图拒绝）、端点删除（级联缺行拒绝——missing 不得变
 *    upsert 新建）；
 * 3) 非本片字段：strict 未知键（label/via 载荷携带 dashed/fromNode 等他片或他
 *    子型字段）schema 拒绝——dashed/color 只属⑤，任何④子型载荷不得改；
 * 4) 同值：via 同值 no_change（label 同值在往返面）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { evictTargetKeepingPeerSettled } from './w9-peer-history-fixture'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema, topicHistoryResponseSchema, topicHistorySubmitReqSchema } from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { LineageEdge } from '../../../src/shared/models/lineage'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let db: Db
let repos: Repos
let generation: string
let source: ReturnType<typeof fixtureSource>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const WS = 'default'
const FOLDER = 'f-w9e'

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedFolder(db, FOLDER, '边拒绝面')
  seedPaper(db, 'p1', FOLDER)
  seedPaper(db, 'p2', FOLDER)
  seedPaper(db, 'p0', FOLDER)
  seedFolder(db, 'f-other', '另一图')
  seedPaper(db, 'p9', 'f-other')
  for (const [id, paperId] of [['n0', 'p0'], ['n1', 'p1'], ['n2', 'p2']] as const) {
    repos.lineage.upsertNode({ id, paperId, title: `节点${id}`, year: 2026, month: 1, slot: 0, folderId: FOLDER, x: null, y: null })
  }
  repos.lineage.upsertNode({ id: 'n9', paperId: 'p9', title: '另图节点', year: 2026, month: 1, slot: 0, folderId: 'f-other', x: null, y: null })
  coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => source),
    domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn)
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

function edgeRequest(command: string, forward: TopicHistoryUnit['forward'], unitId: string): TopicHistoryRequest {
  return {
    requestId: nextRequestId++, originInstance: String(generation), source,
    unit: { unitId, domain: 'lineage', command, scopeId: [FOLDER], forward, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } satisfies TopicHistoryUnit
  }
}

const drawPayload = (edgeId: string, from: string, to: string, overrides: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ kind: 'edge-draw', workspaceId: WS, folderId: FOLDER, edgeId, fromNode: from, toNode: to, label: '初始名', dashed: false, color: '#c07a2a', fromAnchor: null, toAnchor: null, ...overrides })

const rowOf = (id: string): LineageEdge | null => repos.lineageHistory.getEdge(id)
const version = (): number => coordinator.getSnapshot(generation).version

describe('W9④ 独立边编辑合约（拒绝面）', () => {
  it('守卫拒绝零写：自环/重复/成环/跨图/幽灵端点/同 UUID 重画', async () => {
    expect((await submitParsed(edgeRequest('edge-draw', drawPayload('e-s', 'n1', 'n1'), 'u-self'))).status).toBe('rejected')
    expect(rowOf('e-s')).toBeNull()
    repos.lineage.upsertEdge({ id: 'e-exist', fromNode: 'n1', toNode: 'n2', label: '既有' })
    expect((await submitParsed(edgeRequest('edge-draw', drawPayload('e-dup', 'n1', 'n2'), 'u-dup'))).status).toBe('rejected')
    expect(rowOf('e-dup')).toBeNull()
    expect((await submitParsed(edgeRequest('edge-draw', drawPayload('e-cycle', 'n2', 'n1'), 'u-cycle'))).status).toBe('rejected') // UNIQUE 方向对不同→成环拒
    expect(rowOf('e-cycle')).toBeNull()
    expect((await submitParsed(edgeRequest('edge-draw', drawPayload('e-cross', 'n1', 'n9'), 'u-cross'))).status).toBe('rejected') // 跨图
    expect(rowOf('e-cross')).toBeNull()
    expect((await submitParsed(edgeRequest('edge-draw', drawPayload('e-ghost', 'n1', 'n-ghost'), 'u-ghost'))).status).toBe('rejected')
    expect(rowOf('e-ghost')).toBeNull()
    expect((await submitParsed(edgeRequest('edge-draw', drawPayload('e-exist', 'n0', 'n1'), 'u-reuse'))).status).toBe('rejected') // 同 UUID 重画=在场即拒
    expect(rowOf('e-exist')).toMatchObject({ fromNode: 'n1', toNode: 'n2' })
    expect(version()).toBe(0)
  })

  it('冻结后旁路：端点移夹=跨图拒绝；端点删除=级联缺行拒绝（不 upsert 新建）', async () => {
    repos.lineage.upsertEdge({ id: 'e-b', fromNode: 'n1', toNode: 'n2', label: '移夹前' })
    const frozen = rowOf('e-b')!
    const nodeRow = repos.lineage.listGraph().nodes.find((n) => n.id === 'n2')!
    // 端点移夹（旁路 repo 直写——模拟另一会话已提交的移夹）
    repos.lineage.upsertNode({ ...nodeRow, folderId: 'f-other' })
    expect((await submitParsed(edgeRequest('edge-label', { kind: 'edge-label', workspaceId: WS, folderId: FOLDER, edgeId: 'e-b', expected: lineageEdgeStateOf(frozen), label: '移夹改名' }, 'u-moved'))).status).toBe('rejected')
    expect(rowOf('e-b')!.label).toBe('移夹前')
    // 端点删除：边随 DDL CASCADE 消失——missing 拒绝，不得 upsert 新建
    repos.lineage.removeNode('n2')
    expect(rowOf('e-b')).toBeNull()
    expect((await submitParsed(edgeRequest('edge-label', { kind: 'edge-label', workspaceId: WS, folderId: FOLDER, edgeId: 'e-b', expected: lineageEdgeStateOf(frozen), label: '删端改名' }, 'u-deleted'))).status).toBe('rejected')
    expect(rowOf('e-b')).toBeNull()
    expect((await submitParsed(edgeRequest('edge-delete', { kind: 'edge-delete', workspaceId: WS, folderId: FOLDER, edgeId: 'e-b', expected: lineageEdgeStateOf(frozen) }, 'u-deleted2'))).status).toBe('rejected')
    expect(rowOf('e-b')).toBeNull()
    expect(version()).toBe(0)
  })

  it('非本片字段 strict 拒绝：label/via 载荷携带他片或他子型字段=未知键', () => {
    const frozen: LineageEdge = { id: 'e-x', fromNode: 'n1', toNode: 'n2', label: 'x', dashed: false, color: '#c07a2a', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
    // ⑤ 的 dashed/color 不属④任何子型——edge-label 载荷携带即 strict 拒
    expect(() =>
      topicHistoryRequestSchema.parse(edgeRequest('edge-label', { ...{ kind: 'edge-label', workspaceId: WS, folderId: FOLDER, edgeId: 'e-x', expected: lineageEdgeStateOf(frozen), label: 'y' }, dashed: true }, 'u-extra'))
    ).toThrow()
    // 他子型字段互斥——edge-via 载荷携带 label/fromNode 即 strict 拒
    expect(() =>
      topicHistoryRequestSchema.parse(edgeRequest('edge-via', { ...{ kind: 'edge-via', workspaceId: WS, folderId: FOLDER, edgeId: 'e-x', expected: lineageEdgeStateOf(frozen), via: null }, label: 'y' }, 'u-extra2'))
    ).toThrow()
    expect(() =>
      topicHistoryRequestSchema.parse(edgeRequest('edge-via', { ...{ kind: 'edge-via', workspaceId: WS, folderId: FOLDER, edgeId: 'e-x', expected: lineageEdgeStateOf(frozen), via: null }, fromNode: 'n0' }, 'u-extra3'))
    ).toThrow()
    // 换端载荷不得携带固定端字段（固定端由 main 从实际行保持）
    expect(() =>
      topicHistoryRequestSchema.parse(edgeRequest('edge-reconnect', { ...{ kind: 'edge-reconnect', workspaceId: WS, folderId: FOLDER, edgeId: 'e-x', expected: lineageEdgeStateOf(frozen), end: 'from', node: 'n0', anchor: { side: 'top', slot: 0 } }, toAnchor: { side: 'left', slot: 1 } }, 'u-extra4'))
    ).toThrow()
  })

  it('同值 no_change：via 同值零写不移栈；冻结比对 via null/缺省等价', async () => {
    repos.lineage.upsertEdge({ id: 'e-sv', fromNode: 'n1', toNode: 'n2', label: '同值边' })
    const withVia = { ...rowOf('e-sv')!, via: [{ x: 2, y: 2 }] }
    repos.lineageHistory.putEdgeExact(withVia)
    const base = version()
    expect((await submitParsed(edgeRequest('edge-via', { kind: 'edge-via', workspaceId: WS, folderId: FOLDER, edgeId: 'e-sv', expected: lineageEdgeStateOf(rowOf('e-sv')!), via: [{ x: 2, y: 2 }] }, 'u-same-via'))).status).toBe('no_change')
    expect(version()).toBe(base)
    expect(rowOf('e-sv')!.via).toEqual([{ x: 2, y: 2 }])
    // 冻结 expected 携带 via=null 而实际为缺省（undefined，另一边）——同义归一后放行改 label；
    // 非空 via≠null（上面同值例已证）不属同义
    repos.lineage.upsertEdge({ id: 'e-ns', fromNode: 'n0', toNode: 'n2', label: '缺省边' })
    expect((await submitParsed(edgeRequest('edge-label', { kind: 'edge-label', workspaceId: WS, folderId: FOLDER, edgeId: 'e-ns', expected: { ...lineageEdgeStateOf(rowOf('e-ns')!), via: null }, label: '改新名' }, 'u-equiv'))).status).toBe('committed')
    expect(rowOf('e-ns')!.label).toBe('改新名')
  })

  it('W7a：永久删键（paper/节点）下边单元整项清除仍失效；旁夹真实结算项不受累', async () => {
    // 图 A：画边（deps 含 paper:p1/p2+两节点键），目标真实提交在先
    expect((await submitParsed(edgeRequest('edge-draw', drawPayload('e-w7', 'n1', 'n2'), 'u-w7'))).status).toBe('committed')
    const drawUnitId = coordinator.getSnapshot(generation).past.at(-1)!.unitId
    repos.lineage.upsertNode({ id: 'n-b2', paperId: null, title: '另图主题节点', year: 2026, month: 1, slot: 0, folderId: 'f-other', x: null, y: null })
    // [批二 C6] 异图对照成员保留 edge-label（f-other scope）；[V02b 单夹分层]
    // 改由旁夹独立来源真实结算（不再要求旁夹单元经主夹来源成功跨夹写）
    const otherEdge = repos.lineage.upsertEdge({ id: 'e-other', fromNode: 'n9', toNode: 'n-b2', label: '另图边' })
    const labelUnit: TopicHistoryUnit = {
      unitId: 'u-label-other', domain: 'lineage', command: 'edge-label', scopeId: ['f-other'],
      forward: { kind: 'edge-label', workspaceId: WS, folderId: 'f-other', edgeId: 'e-other', expected: lineageEdgeStateOf(otherEdge), label: '另图改名' },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    // 旁夹独立来源真实结算并置底插入，随后按本题删除依赖（paper:p1）真实淘汰；
    // 精确移除、版本只增一、旁夹原行不动与旧号拒因在共用助手核对
    await evictTargetKeepingPeerSettled({
      repos, target: coordinator, generation, workspaceId: WS, peerFolderId: 'f-other',
      unit: labelUnit, targetUnitId: drawUnitId, getPeerRow: () => rowOf('e-other'),
      evict: () => coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', 'p1')] }),
      submitOldIdUndo: () => submitParsed({
        requestId: nextRequestId++, direction: 'undo', expectedUnitId: drawUnitId,
        expectedHistoryVersion: version(), originInstance: String(generation), source
      })
    })
    expect(rowOf('e-other')).toMatchObject({ label: '另图改名' }) // 旁夹实写生效且原行幸存
    expect(rowOf('e-w7')).not.toBeNull() // 库行不被清除语义误删/伪造复活
    expect(rowOf('e-w7')).toMatchObject({ fromNode: 'n1', toNode: 'n2' })
    expect(repos.lineage.listGraph().nodes.some((n) => n.id === 'n-b2')).toBe(true)
  })
})