/**
 * W9⑤ 颜色/行名载荷族合约（矩阵⑤行·M 件往返面）。真实迁移 SQLite＋生产
 * lineage adapter＋W1 协调器，逐项核 w9-impl-plan §4 提交⑤：
 * 1) 既有边实线/虚线＋颜色：只改该边 dashed/color 且可撤/可重做——label/via/
 *    双锚/端点与其他字段、旧边 label 原样；同值 no_change；
 * 2) 色行名：缺配置=该夹默认六行起步；同夹归一后完整六行回显（trim/空名→
 *    「待命名」）；两夹同色不同名互不串写（另一夹 meta 字节不动）；undo/redo
 *    按**本夹当前整组六行**比对后写另一端；
 * 3) deps：edge-style=graph+实际 edge+有向 pair+两侧节点+其绑定 paper；names=
 *    graph+graph-meta 实键（lineTypeNamesKey(folderId)）；
 * 4) W7a：删夹足迹键（graph/graph-meta 实键）下 names 单元整项清除仍失效，
 *    meta 行不被恢复语义伪造复活；另一图无关单元不受累。
 * 拒绝面（expected 不符/missing/非六行/strict 未知键）与渲染器隔离/输入法序
 * 见同文件后半与 R 件（分件申报——测试件 ≤300 行预算，断言不挪松）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { evictTargetKeepingPeerSettled } from './w9-peer-history-fixture'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema, topicHistoryResponseSchema, topicHistorySubmitReqSchema } from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import { defaultLineTypeNames } from '../../../src/shared/models/lineage'
import { lineTypeNamesKey } from '../../../src/main/db/repos/lineage.repo'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { LineageEdge } from '../../../src/shared/models/lineage'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'

let db: Db
let repos: Repos
let generation: string
let source: ReturnType<typeof fixtureSource>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const WS = 'default'
const FOLDER = 'f-w9s'
const FOLDER_B = 'f-w9s-b'

function node(id: string, paperId: string | null, title: string, folderId = FOLDER): void {
  repos.lineage.upsertNode({ id, paperId, title, year: 2026, month: 1, slot: 0, folderId, x: null, y: null })
}

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedFolder(db, FOLDER, '色行名图')
  seedFolder(db, FOLDER_B, '另一色行名图')
  seedPaper(db, 'p0', FOLDER)
  seedPaper(db, 'p1', FOLDER)
  seedPaper(db, 'p2', FOLDER)
  node('n0', 'p0', '节点零')
  node('n1', 'p1', '节点一')
  node('n2', 'p2', '节点二')
  const adapter = createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })
  coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => source),
    domainAdapters: new Map([['lineage', adapter]]),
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

function unitRequest(command: string, forward: TopicHistoryUnit['forward'], unitId: string, requestId = nextRequestId++): TopicHistoryRequest {
  return {
    requestId, originInstance: String(generation), source,
    unit: { unitId, domain: 'lineage', command, scopeId: [FOLDER], forward, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } satisfies TopicHistoryUnit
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

const rowOf = (id: string): LineageEdge => {
  const row = repos.lineageHistory.getEdge(id)
  if (row === null) throw new Error('边行缺失')
  return row
}

const stylePayload = (edgeId: string, row: LineageEdge, dashed: boolean, color: string) =>
  ({ kind: 'edge-style', workspaceId: WS, folderId: FOLDER, edgeId, expected: lineageEdgeStateOf(row), dashed, color })

const namesPayload = (folderId: string, expected: string[], names: string[]) =>
  ({ kind: 'line-type-names', workspaceId: WS, folderId, expected, names })

const metaOf = (folderId: string): string[] | null => {
  const row = db.prepare('SELECT value FROM lineage_graph_meta WHERE key = ?').get(lineTypeNamesKey(folderId)) as { value: string } | undefined
  return row === undefined ? null : (JSON.parse(row.value) as string[])
}

const metaRows = (): Array<{ key: string; value: string }> =>
  db.prepare("SELECT key, value FROM lineage_graph_meta WHERE key LIKE 'lineTypeNames:%' ORDER BY key").all() as Array<{ key: string; value: string }>

function keyText(keys: readonly TopicEntityKey[]): string[] {
  return keys.map((key) => key.kind === 'edge-pair' ? `edge-pair:${key.fromNode}>${key.toNode}` : `${key.kind}:${(key as { id: string }).id}`)
}

describe('W9⑤ 颜色/行名合约（往返面）', () => {
  it('既有边实线/虚线＋颜色：只改该边 dashed/color 可撤可重做；其他字段与旧边 label 原样；deps 全键', async () => {
    repos.lineage.upsertEdge({ id: 'e-keep', fromNode: 'n2', toNode: 'n0', label: '旧边名' })
    repos.lineage.upsertEdge({ id: 'e-s', fromNode: 'n1', toNode: 'n2', label: '样式边' })
    repos.lineageHistory.putEdgeExact({ ...rowOf('e-s'), via: [{ x: 4, y: 4 }], fromAnchor: { side: 'top', slot: 0 }, dashed: false, color: '#1e3a8a' })
    const before = rowOf('e-s')
    expect((await submitParsed(unitRequest('edge-style', stylePayload('e-s', before, true, '#c2447f'), 'u-style'))).status).toBe('committed')
    const after = rowOf('e-s')
    expect(after).toMatchObject({ dashed: true, color: '#c2447f', label: '样式边', fromNode: 'n1', toNode: 'n2', fromAnchor: { side: 'top', slot: 0 }, toAnchor: before.toAnchor })
    expect(after.via).toEqual([{ x: 4, y: 4 }])
    expect(rowOf('e-keep')).toMatchObject({ label: '旧边名', dashed: false, color: '#1e3a8a' }) // 旧边 label/线形不动
    const unit = topUnit()
    expect(unit.forward).toMatchObject({ kind: 'edge-update', before: { dashed: false, color: '#1e3a8a' }, after: { dashed: true, color: '#c2447f' } })
    expect(keyText(unit.entityDeps!.forward)).toEqual([`graph:${FOLDER}`, 'edge:e-s', 'edge-pair:n1>n2', 'node:n1', 'paper:p1', 'node:n2', 'paper:p2'])
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(rowOf('e-s')).toMatchObject({ dashed: false, color: '#1e3a8a', label: '样式边', via: [{ x: 4, y: 4 }] })
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(rowOf('e-s')).toMatchObject({ dashed: true, color: '#c2447f', label: '样式边' })
  })

  it('edge-style 同值 no_change 零写不移栈；missing/expected 不符拒绝零写；strict 未知键 schema 拒', async () => {
    repos.lineage.upsertEdge({ id: 'e-sv', fromNode: 'n1', toNode: 'n2', label: '同值边', dashed: true, color: '#0f8a6d' })
    const base = version()
    expect((await submitParsed(unitRequest('edge-style', stylePayload('e-sv', rowOf('e-sv'), true, '#0f8a6d'), 'u-same'))).status).toBe('no_change')
    expect(version()).toBe(base)
    expect((await submitParsed(unitRequest('edge-style', stylePayload('e-ghost', { ...rowOf('e-sv'), id: 'e-ghost' }, false, '#c07a2a'), 'u-miss'))).status).toBe('rejected')
    repos.lineage.upsertEdge({ id: 'e-mm', fromNode: 'n2', toNode: 'n1', label: '冻结后旁路' })
    const frozen = rowOf('e-mm')
    repos.lineageHistory.putEdgeExact({ ...rowOf('e-mm'), label: '旁路改名' }) // freeze 后 label 被他写
    expect((await submitParsed(unitRequest('edge-style', stylePayload('e-mm', frozen, true, '#c2447f'), 'u-stale'))).status).toBe('rejected')
    expect(rowOf('e-mm').label).toBe('旁路改名')
    expect(rowOf('e-mm').dashed).toBe(false)
    expect(version()).toBe(base)
    // 非本片字段：edge-style 载荷携带 label/fromNode（④子型或非本片字段）=strict 未知键
    expect(() =>
      topicHistoryRequestSchema.parse(unitRequest('edge-style', { ...stylePayload('e-sv', rowOf('e-sv'), false, '#c07a2a'), label: 'x' }, 'u-extra'))
    ).toThrow()
    expect(() =>
      topicHistoryRequestSchema.parse(unitRequest('edge-style', { ...stylePayload('e-sv', rowOf('e-sv'), false, '#c07a2a'), fromNode: 'n0' }, 'u-extra2'))
    ).toThrow()
  })

  it('色行名缺配置=该夹默认六行起步；同夹归一后完整六行回显＋meta 行；deps=graph+graph-meta 实键', async () => {
    expect(metaOf(FOLDER)).toBeNull() // 缺配置
    const names = defaultLineTypeNames().map((n, i) => (i === 0 ? '主色行名' : i === 2 ? '  ' : n)) // 空白行→归一「待命名」
    expect((await submitParsed(unitRequest('line-type-names', namesPayload(FOLDER, defaultLineTypeNames(), names), 'u-names'))).status).toBe('committed')
    const after = metaOf(FOLDER)
    expect(after).not.toBeNull()
    expect(after![0]).toBe('主色行名')
    expect(after![2]).toBe('待命名')
    expect(after).toHaveLength(6)
    const unit = topUnit()
    expect(unit.forward).toMatchObject({ kind: 'line-type-names', before: defaultLineTypeNames(), after })
    expect(keyText(unit.entityDeps!.forward)).toEqual([`graph:${FOLDER}`, `graph-meta:${lineTypeNamesKey(FOLDER)}`])
    expect(keyText(unit.entityDeps!.inverse)).toEqual(keyText(unit.entityDeps!.forward))
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(metaOf(FOLDER)).toEqual(defaultLineTypeNames()) // undo 按**本夹当前整组六行**核对后写另一端
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(metaOf(FOLDER)).toEqual(after)
  })

  it('两夹同色不同名互不串写：另一夹 meta 字节不动；迟到旧夹单元对已删配置拒恢复', async () => {
    repos.lineage.setLineTypeNames(FOLDER_B, defaultLineTypeNames().map((n, i) => (i === 1 ? '乙夹独立名' : n)))
    const names = defaultLineTypeNames().map((n, i) => (i === 0 ? '甲夹主色名' : n))
    expect((await submitParsed(unitRequest('line-type-names', namesPayload(FOLDER, defaultLineTypeNames(), names), 'u-two'))).status).toBe('committed')
    expect(metaOf(FOLDER)![0]).toBe('甲夹主色名')
    expect(metaOf(FOLDER_B)).toEqual(defaultLineTypeNames().map((n, i) => (i === 1 ? '乙夹独立名' : n))) // 另一夹值字节不动
    expect(metaRows()).toHaveLength(2) // 全库仅两夹各一行——A 夹写不新增/不改 B 夹行
    expect(metaRows().map((r) => r.value)).toEqual([
      JSON.stringify(defaultLineTypeNames().map((n, i) => (i === 0 ? '甲夹主色名' : n))),
      JSON.stringify(defaultLineTypeNames().map((n, i) => (i === 1 ? '乙夹独立名' : n)))
    ])
    // 冻结后本夹被旁路改写→expected 不符拒绝零写（归一业务值比对）
    repos.lineage.setLineTypeNames(FOLDER, defaultLineTypeNames().map((n, i) => (i === 0 ? '旁路写' : n)))
    expect((await submitParsed(unitRequest('line-type-names', namesPayload(FOLDER, names, defaultLineTypeNames()), 'u-stale-n'))).status).toBe('rejected')
    expect(metaOf(FOLDER)![0]).toBe('旁路写')
    // W7a 删夹足迹（graph+graph-meta 实键）：names 单元整项清除仍失效；meta 不复活；旁夹真实结算项不受累
    // namesUnitId 在目标真实提交后即取（旁夹结算项随后置底插入，目标保持栈顶）
    const namesUnitId = topUnit().unitId
    repos.lineage.upsertNode({ id: 'n-b2', paperId: null, title: '另图主题节点', year: 2026, month: 1, slot: 0, folderId: FOLDER_B, x: null, y: null })
    // [批二 C8] 异图对照成员保留 edge-label（FOLDER_B scope）；[V02b 单夹分层]
    // 改由旁夹独立来源真实结算（不再要求旁夹单元经主夹来源成功跨夹写）
    repos.lineage.upsertNode({ id: 'n-b3', paperId: null, title: '另图第二节点', year: 2026, month: 1, slot: 1, folderId: FOLDER_B, x: null, y: null })
    const otherEdge = repos.lineage.upsertEdge({ id: 'e-style-b', fromNode: 'n-b2', toNode: 'n-b3', label: '另图边' })
    const labelUnit: TopicHistoryUnit = {
      unitId: 'u-label-other', domain: 'lineage', command: 'edge-label', scopeId: [FOLDER_B],
      forward: { kind: 'edge-label', workspaceId: WS, folderId: FOLDER_B, edgeId: 'e-style-b', expected: lineageEdgeStateOf(otherEdge), label: '另图改名' },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    // 旁夹独立来源真实结算并置底插入，随后按本题删夹足迹键（graph+graph-meta
    // 实键命中 names）真实淘汰；共用助手核对精确移除、版本、旁夹原行与旧号拒因
    await evictTargetKeepingPeerSettled({
      repos, target: coordinator, generation, workspaceId: WS, peerFolderId: FOLDER_B,
      unit: labelUnit, targetUnitId: namesUnitId, getPeerRow: () => rowOf('e-style-b'),
      evict: () => coordinator.evict(generation, {
        kind: 'delete-entities',
        keys: [singleKindKey('folder', FOLDER), singleKindKey('graph', FOLDER), singleKindKey('graph-meta', lineTypeNamesKey(FOLDER))]
      }),
      submitOldIdUndo: () => submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: namesUnitId, expectedHistoryVersion: version(), originInstance: String(generation), source })
    })
    expect(rowOf('e-style-b')).toMatchObject({ label: '另图改名' }) // 旁夹实写生效且原行幸存
    expect(metaOf(FOLDER)![0]).toBe('旁路写') // 拒恢复旧 meta——库行不被清除语义伪造复活
    expect(metaOf(FOLDER_B)![1]).toBe('乙夹独立名')
  })

  it('names 同值 no_change 版本不动；非恰六行传输 schema 拒；untrim expected 按归一放行', async () => {
    const names = defaultLineTypeNames().map((n, i) => (i === 3 ? '第四行名' : n))
    expect((await submitParsed(unitRequest('line-type-names', namesPayload(FOLDER, defaultLineTypeNames(), names), 'u-n1'))).status).toBe('committed')
    const base = version()
    expect((await submitParsed(unitRequest('line-type-names', namesPayload(FOLDER, names, names), 'u-n2'))).status).toBe('no_change')
    expect(version()).toBe(base)
    expect(() => topicHistoryRequestSchema.parse(unitRequest('line-type-names', { ...namesPayload(FOLDER, names, names), names: names.slice(0, 5) }, 'u-five'))).toThrow()
    expect(() => topicHistoryRequestSchema.parse(unitRequest('line-type-names', { ...namesPayload(FOLDER, names, names), expected: [...names, '第七行'] }, 'u-seven'))).toThrow()
    // expected 携带未 trim 同值（'第四行名 '）——归一业务值比对放行
    const untrim = names.map((n) => (n === '第四行名' ? ' 第四行名 ' : n))
    expect((await submitParsed(unitRequest('line-type-names', namesPayload(FOLDER, untrim, names), 'u-untrim'))).status).toBe('no_change')
    expect(version()).toBe(base)
  })
})
