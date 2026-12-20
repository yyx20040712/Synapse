/**
 * W9④ 独立边编辑合约（矩阵④行·M 件往返面）。真实迁移 SQLite＋生产 lineage
 * adapter＋W1 协调器，逐项核 w9-impl-plan §4 提交④：
 * 1) 画边（∅→E）/改标签/设或清 via/换端/独立删边各一次往返——查两端所属、方向、
 *    双锚（含 null）、via、label、色及无关边/节点；撤/重做对称；删后恢复原 id/
 *    原 createdAt＋恢复时戳新 updatedAt；
 * 2) deps 覆盖 graph/实际 edge/有向 pair/两侧节点+其绑定 paper；
 * 3) 失败回滚零残留（forward 注入写错=failed；undo 恢复注入写错=failed）；
 *    交换回执（同号异载荷）未登记拒绝零写；同号同载荷幂等共享终态；
 * 4) W7a：永久删键（paper）下边单元整项清除仍失效，两侧无关项在。
 * 拒绝面（自环/重复/成环/跨图/幽灵/移夹/删端/非本片字段/同值）见同目录
 * w9-edge-reject.test.ts（分件申报——测试件 ≤300 行预算，断言不挪松）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema, topicHistoryResponseSchema, topicHistorySubmitReqSchema } from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import type { LineageEdge } from '../../../src/shared/models/lineage'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'

let db: Db
let realRepos: Repos
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number
let breakEdgeWrite: boolean
let breakUpsertEdge: boolean

const WS = 'default'
const FOLDER = 'f-w9e'
// [T6.3-B] 已安装的活动夹 C（本件固定图夹 FOLDER；实库行 beforeEach 已造——不从请求反推许可）
const activeSource = (): FolderContext => fixtureSource(WS, generation, FOLDER)

function node(id: string, paperId: string | null, title: string, folderId = FOLDER): void {
  realRepos.lineage.upsertNode({ id, paperId, title, year: 2026, month: 1, slot: 0, folderId, x: null, y: null })
}

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  realRepos = made.repos
  breakEdgeWrite = false
  breakUpsertEdge = false
  seedFolder(db, FOLDER, '边探针图')
  seedPaper(db, 'p0', FOLDER)
  seedPaper(db, 'p1', FOLDER)
  seedPaper(db, 'p2', FOLDER)
  node('n0', 'p0', '节点零')
  node('n1', 'p1', '节点一')
  node('n2', 'p2', '节点二')
  repos = {
    ...realRepos,
    lineage: {
      ...realRepos.lineage,
      upsertEdge(input: Parameters<typeof realRepos.lineage.upsertEdge>[0]) {
        if (breakUpsertEdge) throw new Error('边 upsert 注入失败')
        return realRepos.lineage.upsertEdge(input)
      }
    },
    lineageHistory: {
      ...realRepos.lineageHistory,
      putEdgeExact(edge: LineageEdge) {
        if (breakEdgeWrite) throw new Error('边恢复注入失败')
        return realRepos.lineageHistory.putEdgeExact(edge)
      }
    }
  } as Repos
  const adapter = createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['lineage', adapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    // 实库读口走 realRepos（本件写失败注入只包 lineage 写——门只读真实行）
    ...fixtureFolderPorts(realRepos, activeSource)
  })
  generation = coordinator.newSession(WS).sessionGeneration
  nextRequestId = 1
})

afterEach(() => db.close())

function submitParsed(request: TopicHistoryRequest) {
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((response) => topicHistoryResponseSchema.parse(response))
}

function edgeRequest(command: string, forward: TopicHistoryUnit['forward'], unitId: string, requestId = nextRequestId++): TopicHistoryRequest {
  return {
    requestId, originInstance: String(generation), source: activeSource(),
    unit: { unitId, domain: 'lineage', command, scopeId: [FOLDER], forward, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } satisfies TopicHistoryUnit
  }
}

const drawPayload = (edgeId: string, from: string, to: string) =>
  ({ kind: 'edge-draw', workspaceId: WS, folderId: FOLDER, edgeId, fromNode: from, toNode: to, label: '初始名', dashed: false, color: '#c07a2a', fromAnchor: { side: 'left', slot: 0 }, toAnchor: null })

async function drawEdge(edgeId: string, from = 'n1', to = 'n2'): Promise<void> {
  const response = await submitParsed(edgeRequest('edge-draw', drawPayload(edgeId, from, to), `u-draw-${edgeId}`))
  if (response.status !== 'committed') throw new Error(`画边提交失败：${response.status}`)
}

const rowOf = (id: string): LineageEdge => {
  const row = repos.lineageHistory.getEdge(id)
  if (row === null) throw new Error('边行缺失')
  return row
}

const labelPayload = (edgeId: string, row: LineageEdge, label: string) =>
  ({ kind: 'edge-label', workspaceId: WS, folderId: FOLDER, edgeId, expected: lineageEdgeStateOf(row), label })

async function submitReverse(direction: 'undo' | 'redo', unitId: string) {
  return submitParsed({
    requestId: nextRequestId++, direction, expectedUnitId: unitId,
    expectedHistoryVersion: coordinator.getSnapshot(generation).version, originInstance: String(generation),
    source: activeSource()
  })
}

const topUnit = (): TopicHistoryUnit => coordinator.getSnapshot(generation).past.at(-1)!

function keyText(keys: readonly TopicEntityKey[]): string[] {
  return keys.map((key) => key.kind === 'edge-pair'
    ? `edge-pair:${key.fromNode}>${key.toNode}`
    : `${key.kind}:${(key as { id: string }).id}`)
}

describe('W9④ 独立边编辑合约（往返面）', () => {
  it('画边 ∅→E：落库形状（两端/方向/双锚含 null/无 via/label/色）＋deps 全键＋无关项不动；撤/重做恢复原 createdAt', async () => {
    realRepos.lineage.upsertEdge({ id: 'e-keep', fromNode: 'n2', toNode: 'n0', label: '既有边' })
    await drawEdge('e-new')
    const row = rowOf('e-new')
    expect(row).toMatchObject({ fromNode: 'n1', toNode: 'n2', label: '初始名', dashed: false, color: '#c07a2a', fromAnchor: { side: 'left', slot: 0 }, toAnchor: undefined })
    expect(row.via).toBeUndefined()
    expect(rowOf('e-keep').label).toBe('既有边')
    expect(repos.lineage.listGraph().nodes).toHaveLength(3)
    const unit = topUnit()
    expect(keyText(unit.entityDeps!.forward)).toEqual([`graph:${FOLDER}`, 'edge:e-new', 'edge-pair:n1>n2', 'node:n1', 'paper:p1', 'node:n2', 'paper:p2'])
    expect(keyText(unit.entityDeps!.inverse)).toEqual(keyText(unit.entityDeps!.forward))
    // 三槽同一规范时序载荷（create={before:∅,after:行}）——undo/redo 按方向走查
    expect((unit.inverse.undo as { kind: string }).kind).toBe('edge-create')
    expect((unit.inverse.redo as { kind: string }).kind).toBe('edge-create')
    const createdAt = row.createdAt
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(repos.lineageHistory.getEdge('e-new')).toBeNull()
    expect(rowOf('e-keep').label).toBe('既有边')
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    const restored = rowOf('e-new')
    expect(restored.createdAt).toBe(createdAt)
    expect(restored.updatedAt >= row.updatedAt).toBe(true)
    expect(coordinator.getSnapshot(generation).future).toHaveLength(0)
  })

  it('改标签往返：只动 label（via/双锚/视觉字段原样）；无关带 via 边原样', async () => {
    await drawEdge('e-l')
    realRepos.lineage.upsertEdge({ id: 'e-via', fromNode: 'n2', toNode: 'n0', label: '带拐点' })
    realRepos.lineageHistory.putEdgeExact({ ...rowOf('e-via'), via: [{ x: 3, y: 3 }] })
    const before = rowOf('e-l')
    expect((await submitParsed(edgeRequest('edge-label', labelPayload('e-l', before, '改名后'), 'u-label'))).status).toBe('committed')
    expect(rowOf('e-l')).toMatchObject({ label: '改名后', fromAnchor: before.fromAnchor, toAnchor: before.toAnchor, dashed: false, color: before.color, via: undefined })
    const unit = topUnit()
    expect(unit.forward).toMatchObject({ kind: 'edge-update', before: { label: '初始名' }, after: { label: '改名后' } })
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(rowOf('e-l').label).toBe('初始名')
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(rowOf('e-l').label).toBe('改名后')
    expect(rowOf('e-via').via).toEqual([{ x: 3, y: 3 }])
  })

  it('设 via/清 via 往返：null=清除回自动；undo 恢复拐点；redo 复写', async () => {
    await drawEdge('e-v2')
    const set = await submitParsed(edgeRequest('edge-via', { kind: 'edge-via', workspaceId: WS, folderId: FOLDER, edgeId: 'e-v2', expected: lineageEdgeStateOf(rowOf('e-v2')), via: [{ x: 12, y: 30 }, { x: 40, y: 30 }] }, 'u-via-set'))
    expect(set.status).toBe('committed')
    expect(rowOf('e-v2').via).toEqual([{ x: 12, y: 30 }, { x: 40, y: 30 }])
    const unit = topUnit()
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(rowOf('e-v2').via).toBeUndefined()
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(rowOf('e-v2').via).toEqual([{ x: 12, y: 30 }, { x: 40, y: 30 }])
    const clear = await submitParsed(edgeRequest('edge-via', { kind: 'edge-via', workspaceId: WS, folderId: FOLDER, edgeId: 'e-v2', expected: lineageEdgeStateOf(rowOf('e-v2')), via: null }, 'u-via-clear'))
    expect(clear.status).toBe('committed')
    expect(rowOf('e-v2').via).toBeUndefined()
  })

  it('换端往返：被抓端新锚＋固定端不丢＋via 清；undo 恢复旧端锚与原 via', async () => {
    realRepos.lineage.upsertEdge({ id: 'e-r', fromNode: 'n1', toNode: 'n2', label: '换端前' })
    realRepos.lineageHistory.putEdgeExact({ ...rowOf('e-r'), via: [{ x: 5, y: 5 }], fromAnchor: { side: 'top', slot: 1 } })
    const before = rowOf('e-r')
    const payload = { kind: 'edge-reconnect', workspaceId: WS, folderId: FOLDER, edgeId: 'e-r', expected: lineageEdgeStateOf(before), end: 'to', node: 'n0', anchor: { side: 'right', slot: 2 } }
    expect((await submitParsed(edgeRequest('edge-reconnect', payload, 'u-rec'))).status).toBe('committed')
    const after = rowOf('e-r')
    expect(after).toMatchObject({ fromNode: 'n1', toNode: 'n0', fromAnchor: { side: 'top', slot: 1 }, toAnchor: { side: 'right', slot: 2 } })
    expect(after.via).toBeUndefined()
    expect(after.label).toBe('换端前')
    const unit = topUnit()
    expect(keyText(unit.entityDeps!.forward)).toEqual(expect.arrayContaining(['edge-pair:n1>n2', 'edge-pair:n1>n0', 'node:n0', 'paper:p0', 'node:n2', 'paper:p2']))
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    const undone = rowOf('e-r')
    expect(undone.via).toEqual([{ x: 5, y: 5 }])
    expect(undone.toAnchor).toEqual(before.toAnchor)
    expect(undone.toNode).toBe('n2')
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(rowOf('e-r')).toMatchObject({ toNode: 'n0', toAnchor: { side: 'right', slot: 2 }, via: undefined })
  })

  it('独立删边往返：E→∅；撤后恢复原 id/createdAt＋恢复时戳；重做再删', async () => {
    realRepos.lineage.upsertEdge({ id: 'e-d', fromNode: 'n1', toNode: 'n2', label: '待删边' })
    const before = rowOf('e-d')
    expect((await submitParsed(edgeRequest('edge-delete', { kind: 'edge-delete', workspaceId: WS, folderId: FOLDER, edgeId: 'e-d', expected: lineageEdgeStateOf(before) }, 'u-del'))).status).toBe('committed')
    expect(repos.lineageHistory.getEdge('e-d')).toBeNull()
    const unit = topUnit()
    expect((unit.forward as { kind: string }).kind).toBe('edge-remove')
    expect((unit.inverse.undo as { kind: string }).kind).toBe('edge-remove')
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    const restored = rowOf('e-d')
    expect(restored.id).toBe('e-d')
    expect(restored.createdAt).toBe(before.createdAt)
    expect(Date.parse(restored.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt))
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(repos.lineageHistory.getEdge('e-d')).toBeNull()
  })

  it('失败回滚零残留：forward 写错=failed；undo 恢复写错=failed 库栈不动；同号幂等；交换回执拒绝', async () => {
    realRepos.lineage.upsertEdge({ id: 'e-f', fromNode: 'n1', toNode: 'n2', label: '失败前' })
    const before = rowOf('e-f')
    breakUpsertEdge = true
    expect((await submitParsed(edgeRequest('edge-label', labelPayload('e-f', before, '失败名'), 'u-fail'))).status).toBe('failed')
    expect(rowOf('e-f').label).toBe('失败前')
    expect(coordinator.getSnapshot(generation).version).toBe(0)
    breakUpsertEdge = false
    expect((await submitParsed(edgeRequest('edge-label', labelPayload('e-f', rowOf('e-f'), '成功名'), 'u-fail2'))).status).toBe('committed')
    // 同号同载荷重发=共享已登记终态（版本不再推进）
    const shared = edgeRequest('edge-label', labelPayload('e-f', rowOf('e-f'), '幂等名'), 'u-idem')
    expect((await coordinator.submit(generation, topicHistoryRequestSchema.parse(shared))).status).toBe('committed')
    const afterIdem = coordinator.getSnapshot(generation).version
    expect((await coordinator.submit(generation, topicHistoryRequestSchema.parse(shared))).status).toBe('committed')
    expect(coordinator.getSnapshot(generation).version).toBe(afterIdem)
    // 交换回执：同号异载荷=未登记拒绝、零写
    const conflict = await coordinator.submit(generation, topicHistoryRequestSchema.parse({
      ...shared, requestId: (shared as { requestId: number }).requestId,
      unit: { ...(shared as { unit: TopicHistoryUnit }).unit, unitId: 'u-idem-swapped' }
    }))
    expect(conflict.status).toBe('rejected')
    expect(conflict.unrecorded).toBe(true)
    expect(coordinator.getSnapshot(generation).version).toBe(afterIdem)
    // undo 恢复注入写错=failed：库行与栈端态不动，解除注入后该 undo（新号）成功
    const labelUnit = topUnit().unitId
    breakEdgeWrite = true
    expect((await submitReverse('undo', labelUnit)).status).toBe('failed')
    expect(rowOf('e-f').label).toBe('幂等名')
    breakEdgeWrite = false
    expect((await submitReverse('undo', labelUnit)).status).toBe('committed')
    expect(rowOf('e-f').label).toBe('成功名')
  })
})
