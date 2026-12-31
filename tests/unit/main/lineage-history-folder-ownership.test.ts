/**
 * [T6-A] 图历史命令实读判属回归（声明夹≠实际归属——strict request→真实协调器
 * →生产 lineage adapter→strict response；迁移库真库，w9-edge-reject 同链路）。
 * 契约：
 * - 缺夹/实际归属不符在业务写与 no_change 同值早退前拒绝；业务条件失败沿用全
 *   域统一 conditional-write-conflict；[T6.3] 来源不符由协调器先拒，再用同一
 *   单元核适配器原拒因序 workspace-stale→scope-conflict→条件冲突。两层均验
 *   版本不动、双侧不进（含非空 future）、
 *   total_changes 零增、原行与时间戳不动、删事件零落；
 * - 判据=原始键实读 repo.nodeBelongsToFolder（原始节点夹非空且相等＋绑定文献
 *   papers.folder_id 一致＋无文献存量节点保留）；展示读投影（空 folder_id 映
 *   主图，lineage.repo.rows.ts toNode）不作授权证据——raw NULL 声明 '__main__'
 *   的复合写穿在本件封死。注释按事实区分新增保护层与既有守卫（红/绿判定层）；
 * - admit 等待只包生产件：进入/放行两个显式 Promise，等待后委托真实 admit 并
 *   传递错误，execute 委托原 adapter；逆向（lineage-history-unit.service 按当
 *   前图与模拟目标图核双端）既有守卫不动——撤销恢复缺席实体合法，复原后他夹
 *   以新身份冒认复原端不得写。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { lineageDenials } from './lineage-rejection-fixture'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createPapersService } from '../../../src/main/services/library.service'
import {
  topicHistoryRequestSchema, topicHistoryResponseSchema, topicHistorySubmitReqSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import { floatingNoteStateOf } from '../../../src/shared/history/lineage-floating-note-contract'
import { defaultLineTypeNames } from '../../../src/shared/models/lineage'
import { lineTypeNamesKey } from '../../../src/main/db/repos/lineage.repo'
import type { TopicHistoryDomainInput, TopicHistoryDomainResult, TopicHistoryRequest, TopicHistoryResponse, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let db: Db
let repos: Repos
let generation: string
let source: ReturnType<typeof fixtureSource>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const WS = 'default'
const A = 'f-a' // 声明夹（真实甲图）
const B = 'f-b' // 实际归属夹（乙图）
const MAIN = '__main__'
const NOW = '2026-01-01T00:00:00.000Z'

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedFolder(db, A, '甲图')
  seedFolder(db, B, '乙图')
  seedPaper(db, 'p0', A)
  for (const id of ['p1', 'p2', 'p3']) seedPaper(db, id, B)
  repos.lineage.upsertNode({ id: 'n0', paperId: 'p0', title: '甲文0', year: 2026, month: 1, slot: 0, folderId: A, x: null, y: null })
  repos.lineage.upsertNode({ id: 'n-theme', paperId: null, title: '甲主题', year: 2026, month: 1, slot: 1, folderId: A, x: null, y: null })
  for (const [i, id, paperId] of ([[0, 'n1', 'p1'], [1, 'n2', 'p2'], [2, 'n3', 'p3']] as const)) {
    repos.lineage.upsertNode({ id, paperId, title: `乙文${i}`, year: 2026, month: 1, slot: i, folderId: B, x: null, y: null })
  }
  // raw NULL 存量行（库外直插=测试预置条件——写边界已封 NULL，投影会假映主图）
  for (const [id, slot] of [['n-main', 0], ['n-main2', 1]] as const) {
    db.prepare(`INSERT INTO lineage_nodes (id, paper_id, title, year, month, slot, folder_id, created_at, updated_at)
      VALUES (?, NULL, ?, 2026, 1, ?, NULL, ?, ?)`).run(id, `库外主题${slot}`, slot, NOW, NOW)
  }
  coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => source),
    domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn)
  })
  generation = coordinator.newSession(WS).sessionGeneration
  source = fixtureSource(WS, generation, A)
  nextRequestId = 1
})

afterEach(() => db.close())

function submitParsed(request: TopicHistoryRequest): Promise<TopicHistoryResponse> {
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((r) => topicHistoryResponseSchema.parse(r))
}

// [T6.3] 只有空闲夹具可以更换来源。带历史的冒认负例仍提交原夹身份。
function selectEmpty(folderId: string): void {
  expect(coordinator.readFolderHistory(source)).toMatchObject({
    hasHistory: false, hasRecoverableRemount: false, hasInFlight: false
  })
  expect(repos.folders.findById(folderId)).not.toBeNull()
  source = fixtureSource(WS, generation, folderId, source.folderEpoch + 1)
}

function fwd(folderId: string, command: string, forward: Record<string, unknown>, unitId: string): TopicHistoryRequest {
  return {
    requestId: nextRequestId++, originInstance: String(generation), source,
    unit: { unitId, domain: 'lineage', command, scopeId: [folderId], forward, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } satisfies TopicHistoryUnit
  }
}

function rev(direction: 'undo' | 'redo', expectedUnitId: string): TopicHistoryRequest {
  return { requestId: nextRequestId++, direction, expectedUnitId, expectedHistoryVersion: coordinator.getSnapshot(generation).version, originInstance: String(generation), source }
}

const changes = (): number => (db.prepare('SELECT total_changes() AS c').get() as { c: number }).c
const ver = (): number => coordinator.getSnapshot(generation).version
const pastIds = (): string[] => coordinator.getSnapshot(generation).past.map((u) => u.unitId)
const futureIds = (): string[] => coordinator.getSnapshot(generation).future.map((u) => u.unitId)
const seedEdgeB = (): void => void repos.lineage.upsertEdge({ id: 'e', fromNode: 'n1', toNode: 'n2', label: '原文' })
const rawNodeFolder = (id: string): string => (db.prepare('SELECT folder_id FROM lineage_nodes WHERE id = ?').get(id) as { folder_id: string }).folder_id
const expectRejected = (r: TopicHistoryResponse, reason: string): void => {
  expect(r.status).toBe('rejected')
  expect(r.reason).toBe(reason)
}

/** 生产 adapter 只包 admit 等待（进入/放行两显式 Promise；等待后委托真实 admit
 *  并传递错误），execute 原样委托——无测试专用生产接口 */
function makeHeldCoordinator(): { held: ReturnType<typeof createTopicHistoryCoordinator>; heldGen: string; entered: Promise<void>; release: () => void; heldSubmit: (r: TopicHistoryRequest) => Promise<TopicHistoryResponse> } {
  const real = createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })
  let enterAdmit!: () => void
  const entered = new Promise<void>((resolve) => { enterAdmit = resolve })
  let releaseAdmit!: () => void
  const gate = new Promise<void>((resolve) => { releaseAdmit = resolve })
  const held = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => fixtureSource(WS, heldGen, A)),
    domainAdapters: new Map([['lineage', {
      admit: (request: TopicHistoryRequest): Promise<void> => {
        enterAdmit()
        return gate.then(() => real.admit(request))
      },
      execute: (input: TopicHistoryDomainInput): TopicHistoryDomainResult => real.execute(input)
    }]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn)
  })
  const heldGen = held.newSession(WS).sessionGeneration
  const heldSubmit = async (request: TopicHistoryRequest): Promise<TopicHistoryResponse> => {
    const parsed = topicHistoryRequestSchema.parse(request)
    topicHistorySubmitReqSchema.parse({ generation: heldGen, request: parsed })
    return topicHistoryResponseSchema.parse(await held.submit(heldGen, parsed))
  }
  return { held, heldGen, entered, release: releaseAdmit, heldSubmit }
}

describe('T6-A 边族：声明甲实际乙（写前且同值早退前拒绝）', () => {
  it('改标签/设式/设 via/删边按实读旧双端拒绝零写；同值不绕过 no_change；行与时间戳与删事件不动', async () => {
    seedEdgeB()
    const frozen = lineageEdgeStateOf(repos.lineageHistory.getEdge('e')!)
    const row0 = db.prepare('SELECT id, label, created_at, updated_at FROM lineage_edges WHERE id = ?').get('e')
    const c0 = changes()
    // 新增保护层：旧实现四子型同值与否均写穿（红证）
    expectRejected(await submitParsed(fwd(A, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e', expected: frozen, label: '改于乙' }, 'u-el')), 'conditional-write-conflict')
    expectRejected(await submitParsed(fwd(A, 'edge-style', { kind: 'edge-style', workspaceId: WS, folderId: A, edgeId: 'e', expected: frozen, dashed: true, color: '#c2447f' }, 'u-es')), 'conditional-write-conflict')
    expectRejected(await submitParsed(fwd(A, 'edge-via', { kind: 'edge-via', workspaceId: WS, folderId: A, edgeId: 'e', expected: frozen, via: [{ x: 1, y: 1 }] }, 'u-ev')), 'conditional-write-conflict')
    expectRejected(await submitParsed(fwd(A, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e', expected: frozen, label: '原文' }, 'u-el-same')), 'conditional-write-conflict') // 同值不绕过 no_change
    expectRejected(await submitParsed(fwd(A, 'edge-delete', { kind: 'edge-delete', workspaceId: WS, folderId: A, edgeId: 'e', expected: frozen }, 'u-ed')), 'conditional-write-conflict')
    expect(changes()).toBe(c0)
    expect(ver()).toBe(0)
    expect(db.prepare('SELECT id, label, created_at, updated_at FROM lineage_edges WHERE id = ?').get('e')).toEqual(row0)
    expect(repos.lineageHistory.getEdge('e')).not.toBeNull()
    expect((db.prepare("SELECT COUNT(*) AS n FROM deletion_events WHERE entity = 'lineage_edges' AND id = 'e'").get() as { n: number }).n).toBe(0)
  })

  it('画边双端实读乙→拒绝零写；甲内画边（无文献存量节点）真写为对照', async () => {
    const c0 = changes()
    expectRejected(await submitParsed(fwd(A, 'edge-draw', { kind: 'edge-draw', workspaceId: WS, folderId: A, edgeId: 'e-x', fromNode: 'n1', toNode: 'n2', label: '伪甲', dashed: false, color: '#c07a2a', fromAnchor: null, toAnchor: null }, 'u-draw-x')), 'conditional-write-conflict') // 新增保护层（旧实现画进乙）
    expect(repos.lineageHistory.getEdge('e-x')).toBeNull()
    expect(ver()).toBe(0)
    expect(changes()).toBe(c0) // 拒绝零写
    expect((await submitParsed(fwd(A, 'edge-draw', { kind: 'edge-draw', workspaceId: WS, folderId: A, edgeId: 'e-a', fromNode: 'n-theme', toNode: 'n0', label: '甲内画边', dashed: false, color: '#c07a2a', fromAnchor: null, toAnchor: null }, 'u-draw-a'))).status).toBe('committed')
    expect(repos.lineageHistory.getEdge('e-a')).toMatchObject({ fromNode: 'n-theme', toNode: 'n0' })
    expect(ver()).toBe(1)
  })

  it('换端：旧双端实读乙→拒绝零写；甲边新端指乙→拒绝（跨图守卫同拒为对照）；乙内换端写穿在改前为红证', async () => {
    seedEdgeB()
    const frozenB = lineageEdgeStateOf(repos.lineageHistory.getEdge('e')!)
    const c0 = changes()
    expectRejected(await submitParsed(fwd(A, 'edge-reconnect', { kind: 'edge-reconnect', workspaceId: WS, folderId: A, edgeId: 'e', expected: frozenB, end: 'from', node: 'n3', anchor: { side: 'top', slot: 0 } }, 'u-rc-b')), 'conditional-write-conflict') // 旧双端=新增保护层（旧实现乙内换端写穿）
    expect(ver()).toBe(0)
    expect(repos.lineageHistory.getEdge('e')).toMatchObject({ fromNode: 'n1', toNode: 'n2' })
    expect(changes()).toBe(c0) // 旧双端实读乙=拒绝零写
    expect((await submitParsed(fwd(A, 'edge-draw', { kind: 'edge-draw', workspaceId: WS, folderId: A, edgeId: 'e-a', fromNode: 'n-theme', toNode: 'n0', label: '甲边', dashed: false, color: '#c07a2a', fromAnchor: null, toAnchor: null }, 'u-draw-a'))).status).toBe('committed')
    const c1 = changes() // 甲内画边后的写量基线（触发器计入，不硬编码笔数）
    // 甲边新端指乙：换端新旧并集判属与既有跨图守卫同拒零写（此格改前已拒——对照）
    expect((await submitParsed(fwd(A, 'edge-reconnect', { kind: 'edge-reconnect', workspaceId: WS, folderId: A, edgeId: 'e-a', expected: lineageEdgeStateOf(repos.lineageHistory.getEdge('e-a')!), end: 'to', node: 'n1', anchor: { side: 'top', slot: 1 } }, 'u-rc-new'))).status).toBe('rejected')
    expect(changes()).toBe(c1)
    expect(ver()).toBe(1)
  })
})

describe('T6-A 悬浮笔记与色行名', () => {
  it('乙内合法新增→编辑/移除声明甲拒绝；同值编辑不绕过；乙行夹属与内容不动', async () => {
    selectEmpty(B)
    const expectBoth = lineageDenials({ db, repos, source, snapshot: () => coordinator.getSnapshot(generation), submitParsed })
    expect((await submitParsed(fwd(B, 'floating-note-add', { kind: 'floating-note-add', workspaceId: WS, folderId: B, noteId: 'note', x: 1, y: 2, content: '乙注' }, 'u-fn-a'))).status).toBe('committed')
    const note0 = repos.lineageHistory.getFloatingNote('note')!
    expect(note0.folderId).toBe(B)
    const frozen = floatingNoteStateOf(note0)
    const c0 = changes()
    // 新增保护层：旧实现编辑会把乙行同 id 迁到声明甲并写穿（红证）
    await expectBoth(fwd(A, 'floating-note-edit', { kind: 'floating-note-edit', workspaceId: WS, folderId: A, noteId: 'note', expected: frozen, x: 9, y: 9, content: '越夹改' }, 'u-fn-e'), 'conditional-write-conflict')
    await expectBoth(fwd(A, 'floating-note-edit', { kind: 'floating-note-edit', workspaceId: WS, folderId: A, noteId: 'note', expected: frozen, x: 1, y: 2, content: '乙注' }, 'u-fn-same'), 'conditional-write-conflict') // 同值不绕过
    await expectBoth(fwd(A, 'floating-note-remove', { kind: 'floating-note-remove', workspaceId: WS, folderId: A, noteId: 'note', expected: frozen }, 'u-fn-r'), 'conditional-write-conflict')
    expect(changes()).toBe(c0)
    expect(ver()).toBe(1)
    const after = repos.lineageHistory.getFloatingNote('note')!
    expect(after).toMatchObject({ folderId: B, x: 1, y: 2, content: '乙注', createdAt: note0.createdAt, updatedAt: note0.updatedAt })
  })

  it('色行名：不存在夹拒绝且零 KV 写（声明夹存活=新增检查，旧实现写穿）；同值 no_change；主图改名仍按 id 真写', async () => {
    const expectBoth = lineageDenials({ db, repos, source, snapshot: () => coordinator.getSnapshot(generation), submitParsed })
    const names = defaultLineTypeNames()
    names[0] = '新行名'
    const c0 = changes()
    await expectBoth(fwd('f-missing', 'line-type-names', { kind: 'line-type-names', workspaceId: WS, folderId: 'f-missing', expected: defaultLineTypeNames(), names }, 'u-ln-x'), 'conditional-write-conflict')
    expect(changes()).toBe(c0)
    expect(ver()).toBe(0)
    expect(db.prepare('SELECT value FROM lineage_graph_meta WHERE key = ?').get(lineTypeNamesKey('f-missing'))).toBeUndefined()
    expect((await submitParsed(fwd(A, 'line-type-names', { kind: 'line-type-names', workspaceId: WS, folderId: A, expected: defaultLineTypeNames(), names: defaultLineTypeNames() }, 'u-ln-same'))).status).toBe('no_change')
    selectEmpty(MAIN)
    repos.folders.rename(MAIN, '主图新名')
    expect((await submitParsed(fwd(MAIN, 'line-type-names', { kind: 'line-type-names', workspaceId: WS, folderId: MAIN, expected: defaultLineTypeNames(), names }, 'u-ln-main'))).status).toBe('committed')
    expect(ver()).toBe(1)
    expect(db.prepare('SELECT value FROM lineage_graph_meta WHERE key = ?').get(lineTypeNamesKey(MAIN))).not.toBeUndefined()
  })
})

describe('T6-A 复合面：raw NULL 声明主图（投影不作授权证据）', () => {
  it('remove-node 删点与 slot-reroute 重排拒绝零写；实乙节点删点既有守卫为对照', async () => {
    selectEmpty(MAIN)
    const rawRow = (): number => (db.prepare('SELECT COUNT(*) AS n FROM lineage_nodes WHERE id = ?').get('n-main') as { n: number }).n
    const c0 = changes()
    // 拒因统一 conditional-write-conflict；红证区分判定层：remove-node ①=原始
    // 判据替代旧投影夹查、slot-reroute=新增触及端点层——旧实现两处均写穿
    expectRejected(await submitParsed(fwd(MAIN, 'remove-node', { kind: 'remove-node', workspaceId: WS, folderId: MAIN, nodeId: 'n-main', frame: { year: 2026, month: 1 }, expectedCascadeEdges: [], expectedSurvivingViaEdges: [] }, 'u-rn-main')), 'conditional-write-conflict')
    expect(rawRow()).toBe(1)
    expectRejected(await submitParsed(fwd(MAIN, 'slot-reroute', { kind: 'slot-reroute', workspaceId: WS, folderId: MAIN, dragId: 'd-main', nodeId: 'n-main', frame: { year: 2026, month: 1 }, landing: { width: 528, slot: 1 }, expectedSlots: [{ nodeId: 'n-main', slot: 0, slotWidth: null }, { nodeId: 'n-main2', slot: 1, slotWidth: null }], order: ['n-main2', 'n-main'], expectedViaEdges: [] }, 'u-sr-main')), 'conditional-write-conflict')
    expect((db.prepare('SELECT slot FROM lineage_nodes WHERE id = ?').get('n-main') as { slot: number }).slot).toBe(0)
    expect((db.prepare('SELECT slot FROM lineage_nodes WHERE id = ?').get('n-main2') as { slot: number }).slot).toBe(1)
    selectEmpty(A)
    expectRejected(await submitParsed(fwd(A, 'remove-node', { kind: 'remove-node', workspaceId: WS, folderId: A, nodeId: 'n3', frame: { year: 2026, month: 1 }, expectedCascadeEdges: [], expectedSurvivingViaEdges: [] }, 'u-rn-b')), 'conditional-write-conflict') // 实乙节点声明甲=既有守卫对照（旧已拒）
    expect(changes()).toBe(c0)
    expect(ver()).toBe(0)
  })
})

describe('T6-A admit 等待与账本', () => {
  it('扣住 admit 仅改 papers 行（不迁节点）制造业务行与节点失配：放行后拒绝零写', async () => {
    repos.lineage.upsertEdge({ id: 'e-h', fromNode: 'n-theme', toNode: 'n0', label: '原label' })
    const frozen = lineageEdgeStateOf(repos.lineageHistory.getEdge('e-h')!)
    const { held, heldGen, entered, release, heldSubmit } = makeHeldCoordinator()
    const pending = heldSubmit({ requestId: 1, originInstance: String(heldGen), source: fixtureSource(WS, heldGen, A), unit: { unitId: 'u-hold', domain: 'lineage', command: 'edge-label', scopeId: [A], forward: { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e-h', expected: frozen, label: '移动后改名' }, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } })
    await entered
    repos.papers.setFolderId('p0', B) // repo 直写（非正式移动——节点不随迁）：仅制造 papers 行与节点失配
    const c1 = changes() // 直写本身计入释放前基线
    release()
    expectRejected(await pending, 'conditional-write-conflict')
    expect(changes()).toBe(c1) // 释放后判属拒绝零业务写
    expect(held.getSnapshot(heldGen).version).toBe(0)
    expect(held.getSnapshot(heldGen).past).toHaveLength(0)
    expect(repos.lineageHistory.getEdge('e-h')).toMatchObject({ label: '原label' })
  })

  it('扣住 admit 经生产 moveFolder 真实移两篇入乙（节点随迁）：放行后画边拒绝零写（旧实现同在乙会画边）', async () => {
    seedPaper(db, 'p4', A)
    repos.lineage.upsertNode({ id: 'n4', paperId: 'p4', title: '甲文4', year: 2026, month: 1, slot: 2, folderId: A, x: null, y: null })
    const move = createPapersService({ repos })
    const { held, heldGen, entered, release, heldSubmit } = makeHeldCoordinator()
    // originInstance 取 heldGen（经 fwd 会误用全局 coordinator 代——held 会话请求身份须自洽）
    const pending = heldSubmit({ requestId: nextRequestId++, originInstance: String(heldGen), source: fixtureSource(WS, heldGen, A), unit: { unitId: 'u-mv', domain: 'lineage', command: 'edge-draw', scopeId: [A], forward: { kind: 'edge-draw', workspaceId: WS, folderId: A, edgeId: 'e-mv', fromNode: 'n4', toNode: 'n0', label: '移后画边', dashed: false, color: '#c07a2a', fromAnchor: null, toAnchor: null }, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } })
    await entered
    await move.moveFolder({ paperId: 'p4', toFolderId: B }) // 正式移动服务：papers 行+节点行真实随迁
    await move.moveFolder({ paperId: 'p0', toFolderId: B })
    expect(repos.papers.folderIdOf('p4')).toBe(B)
    expect(repos.papers.folderIdOf('p0')).toBe(B)
    expect(rawNodeFolder('n4')).toBe(B)
    expect(rawNodeFolder('n0')).toBe(B)
    const c1 = changes() // 两次真实移动计入释放前基线
    release()
    expectRejected(await pending, 'conditional-write-conflict')
    expect(changes()).toBe(c1) // 放行后零新写（旧实现两端同在乙=画边写穿——红证）
    expect(held.getSnapshot(heldGen).version).toBe(0)
    expect(held.getSnapshot(heldGen).past).toHaveLength(0)
    expect(repos.lineageHistory.getEdge('e-mv')).toBeNull()
  })

  it('账本：拒绝不进双侧、版本不动、双侧序保留（含非空 future）；同号复用不重新判属', async () => {
    const u1 = fwd(A, 'edge-draw', { kind: 'edge-draw', workspaceId: WS, folderId: A, edgeId: 'e-a', fromNode: 'n-theme', toNode: 'n0', label: '甲边', dashed: false, color: '#c07a2a', fromAnchor: null, toAnchor: null }, 'u1')
    expect((await submitParsed(u1)).status).toBe('committed')
    const u2 = fwd(A, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e-a', expected: lineageEdgeStateOf(repos.lineageHistory.getEdge('e-a')!), label: '甲改名' }, 'u2')
    expect((await submitParsed(u2)).status).toBe('committed')
    seedEdgeB()
    const u3 = fwd(A, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e', expected: lineageEdgeStateOf(repos.lineageHistory.getEdge('e')!), label: '改于乙' }, 'u3')
    expectRejected(await submitParsed(u3), 'conditional-write-conflict')
    const u4 = fwd(A, 'edge-style', { kind: 'edge-style', workspaceId: WS, folderId: A, edgeId: 'e-a', expected: lineageEdgeStateOf(repos.lineageHistory.getEdge('e-a')!), dashed: true, color: '#c2447f' }, 'u4')
    expect((await submitParsed(u4)).status).toBe('committed')
    expect(pastIds()).toEqual(['u1', 'u2', 'u4'])
    expect(ver()).toBe(3)
    expect((await submitParsed(rev('undo', 'u4'))).status).toBe('committed') // 合法撤销→future 非空
    expect(pastIds()).toEqual(['u1', 'u2'])
    expect(futureIds()).toEqual(['u4'])
    expect(ver()).toBe(4)
    const u5 = fwd(A, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e', expected: lineageEdgeStateOf(repos.lineageHistory.getEdge('e')!), label: '改于乙' }, 'u5')
    expectRejected(await submitParsed(u5), 'conditional-write-conflict') // 新身份独立判属拒绝
    expect(pastIds()).toEqual(['u1', 'u2'])
    expect(futureIds()).toEqual(['u4']) // 拒绝不越双侧（非空 future 序保留）
    expect(ver()).toBe(4)
    const c0 = changes()
    expect((await submitParsed(u3)).status).toBe('rejected') // 同号复用=核账重放，不重新判属
    expect((await submitParsed(u1)).status).toBe('committed') // 同号不重执行
    expect(changes()).toBe(c0)
    expect(ver()).toBe(4)
    expect(pastIds()).toEqual(['u1', 'u2'])
    expect(futureIds()).toEqual(['u4'])
  })

  it('旧拒因保留与条件不符拒绝对照；逆向恢复缺席实体合法；复原后他夹新身份冒认复原端不得写', async () => {
    seedEdgeB()
    const frozenB = lineageEdgeStateOf(repos.lineageHistory.getEdge('e')!)
    const expectBoth = lineageDenials({ db, repos, source, snapshot: () => coordinator.getSnapshot(generation), submitParsed })
    const staleWs = fwd(A, 'edge-draw', { kind: 'edge-draw', workspaceId: 'other-ws', folderId: A, edgeId: 'e-w', fromNode: 'n1', toNode: 'n2', label: 'x', dashed: false, color: '#c07a2a', fromAnchor: null, toAnchor: null }, 'u-ws')
    await expectBoth(staleWs, 'workspace-stale')
    const scopeClash: TopicHistoryRequest = { ...fwd(A, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: B, edgeId: 'e', expected: frozenB, label: 'x' }, 'u-sc') }
    await expectBoth(scopeClash, 'scope-conflict')
    const c0 = changes()
    expectRejected(await submitParsed(fwd(A, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e', expected: { ...frozenB, label: '过期' }, label: 'y' }, 'u-stale')), 'conditional-write-conflict') // 条件不符拒绝对照（stale expected——非事务回滚语义）
    expect(changes()).toBe(c0)
    // 合法撤回删点：节点+级联边一并复原（正向存在性不刀切逆向）
    repos.lineage.upsertEdge({ id: 'e-r', fromNode: 'n-theme', toNode: 'n0', label: '复原边' })
    const cascade = [lineageEdgeStateOf(repos.lineageHistory.getEdge('e-r')!)]
    expect((await submitParsed(fwd(A, 'remove-node', { kind: 'remove-node', workspaceId: WS, folderId: A, nodeId: 'n-theme', frame: { year: 2026, month: 1 }, expectedCascadeEdges: cascade, expectedSurvivingViaEdges: [] }, 'u-rn'))).status).toBe('committed')
    expect((db.prepare('SELECT COUNT(*) AS n FROM lineage_nodes WHERE id = ?').get('n-theme') as { n: number }).n).toBe(0)
    expect(repos.lineageHistory.getEdge('e-r')).toBeNull()
    expect((await submitParsed(rev('undo', 'u-rn'))).status).toBe('committed')
    expect((db.prepare('SELECT folder_id, paper_id FROM lineage_nodes WHERE id = ?').get('n-theme') as { folder_id: string; paper_id: null }).folder_id).toBe(A)
    expect(repos.lineageHistory.getEdge('e-r')).toMatchObject({ fromNode: 'n-theme', toNode: 'n0', label: '复原边' })
    // 复原后他夹以新身份冒认复原两端：expected 与真实行全符仍不得写
    // （新增保护层——旧实现以乙声明写甲复原边，红证）
    const c1 = changes()
    await expectBoth(fwd(B, 'edge-label', { kind: 'edge-label', workspaceId: WS, folderId: B, edgeId: 'e-r', expected: lineageEdgeStateOf(repos.lineageHistory.getEdge('e-r')!), label: '冒认改名' }, 'u-claim'), 'conditional-write-conflict')
    expect(changes()).toBe(c1)
    expect(repos.lineageHistory.getEdge('e-r')).toMatchObject({ label: '复原边' })
    expect(ver()).toBe(2)
  })
})
