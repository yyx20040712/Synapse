/**
 * W9⑥ 悬浮笔记载荷族合约（矩阵⑥行·M 件往返面）。真实迁移 SQLite＋生产
 * lineage adapter＋W1 协调器，逐项核 w9-impl-plan §4 提交⑥（main 面）：
 * 1) add ∅→N：真实新行（真实 N 结算）可撤可重做；undo 删行、redo 恢复**同
 *    id/createdAt**（逆向恢复同 graph note id）；deps=graph+floating-note；
 * 2) edit N→N′：正文/坐标整定案值写同 id 行（created_at 保留）；同值
 *    no_change 零写不移栈；missing/expected 不符拒绝零写（不插幽灵）；
 * 3) remove N→∅：undo 恢复原行、redo 再删；缺席拒绝；
 * 4) strict 未知键 schema 拒（非本片字段不可改）；
 * 5) W7a：删夹足迹键（graph/floating-note）下笔记单元整项清除仍失效，另一图
 *    无关单元不受累。
 * 渲染器隔离/草稿来源区分见 R 件（分件申报——测试件 ≤300 行预算）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { lineageDenials } from './lineage-rejection-fixture'
import { evictTargetKeepingPeerSettled } from './w9-peer-history-fixture'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema, topicHistoryResponseSchema, topicHistorySubmitReqSchema } from '../../../src/shared/history/topic-isolation-surface'
import { floatingNoteStateOf } from '../../../src/shared/history/lineage-floating-note-contract'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { FloatingNote } from '../../../src/shared/models/lineage'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'

let db: Db
let repos: Repos
let generation: string
let source: ReturnType<typeof fixtureSource>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const WS = 'default'
const FOLDER = 'f-w9n'
const FOLDER_B = 'f-w9n-b'

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedFolder(db, FOLDER, '悬浮笔记图')
  seedFolder(db, FOLDER_B, '另一悬浮笔记图')
  seedPaper(db, 'p0', FOLDER)
  repos.lineage.upsertNode({ id: 'n0', paperId: 'p0', title: '节点零', year: 2026, month: 1, slot: 0, folderId: FOLDER, x: null, y: null })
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
const noteRow = (id: string): FloatingNote | null => repos.lineageHistory.getFloatingNote(id)

const addPayload = (noteId: string, content: string, x = 10, y = 20) =>
  ({ kind: 'floating-note-add', workspaceId: WS, folderId: FOLDER, noteId, x, y, content })
const editPayload = (noteId: string, row: FloatingNote, next: Partial<Pick<FloatingNote, 'x' | 'y' | 'content'>>) =>
  ({ kind: 'floating-note-edit', workspaceId: WS, folderId: FOLDER, noteId, expected: floatingNoteStateOf(row), x: next.x ?? row.x, y: next.y ?? row.y, content: next.content ?? row.content })
const removePayload = (noteId: string, row: FloatingNote) =>
  ({ kind: 'floating-note-remove', workspaceId: WS, folderId: FOLDER, noteId, expected: floatingNoteStateOf(row) })

function keyText(keys: readonly TopicEntityKey[]): string[] {
  return keys.map((key) => key.kind === 'edge-pair' ? `edge-pair:${key.fromNode}>${key.toNode}` : `${key.kind}:${(key as { id: string }).id}`)
}

describe('W9⑥ 悬浮笔记合约（往返面）', () => {
  it('add ∅→N：真实新行可撤可重做；undo 删行/redo 恢复同 id+createdAt；deps=graph+floating-note', async () => {
    expect((await submitParsed(unitRequest('floating-note-add', addPayload('fn-1', '首条笔记'), 'u-add'))).status).toBe('committed')
    const created = noteRow('fn-1')
    expect(created).not.toBeNull()
    expect(created).toMatchObject({ id: 'fn-1', folderId: FOLDER, x: 10, y: 20, content: '首条笔记' })
    expect(created!.createdAt).toBe(created!.updatedAt) // 新行=真实 N（结算面从写后实读合成）
    const unit = topUnit()
    expect(unit.forward).toMatchObject({ kind: 'floating-note-create', note: { id: 'fn-1', content: '首条笔记' } })
    expect(keyText(unit.entityDeps!.forward)).toEqual([`graph:${FOLDER}`, 'floating-note:fn-1'])
    expect(keyText(unit.entityDeps!.inverse)).toEqual(keyText(unit.entityDeps!.forward))
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(noteRow('fn-1')).toBeNull() // undo 删行（严格缺席结算）
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    const restored = noteRow('fn-1')
    expect(restored).toMatchObject({ id: 'fn-1', content: '首条笔记', createdAt: created!.createdAt }) // 恢复同 graph note id+创建时戳
  })

  it('edit N→N′：同 id 行整定案值写（created_at 保留）；同值 no_change；missing/expected 不符拒绝零写', async () => {
    expect((await submitParsed(unitRequest('floating-note-add', addPayload('fn-e', '原稿', 1, 2), 'u-add-e'))).status).toBe('committed')
    const before = noteRow('fn-e')!
    expect((await submitParsed(unitRequest('floating-note-edit', editPayload('fn-e', before, { content: '改后正文', y: 30 }), 'u-edit'))).status).toBe('committed')
    const after = noteRow('fn-e')!
    expect(after).toMatchObject({ id: 'fn-e', content: '改后正文', x: 1, y: 30, createdAt: before.createdAt }) // 同 id 行、created_at 保留
    const unit = topUnit()
    expect(unit.forward).toMatchObject({ kind: 'floating-note-update', before: { content: '原稿' }, after: { content: '改后正文' } })
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(noteRow('fn-e')).toMatchObject({ content: '原稿', y: 2 })
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(noteRow('fn-e')).toMatchObject({ content: '改后正文', y: 30 })
    const base = version()
    expect((await submitParsed(unitRequest('floating-note-edit', editPayload('fn-e', after, { content: '改后正文', y: 30 }), 'u-same'))).status).toBe('no_change')
    expect(version()).toBe(base) // 同值 no_change 零写不移栈
    // missing：编辑缺席行拒绝（不插幽灵——隔离 update 必先验在场）
    expect((await submitParsed(unitRequest('floating-note-edit', editPayload('fn-ghost', { ...before, id: 'fn-ghost' }, { content: 'x' }), 'u-miss'))).status).toBe('rejected')
    expect(noteRow('fn-ghost')).toBeNull()
    // expected 不符：冻结后旁路改写拒绝零写
    repos.floatingNotes.upsert({ id: 'fn-e', folderId: FOLDER, x: after.x, y: after.y, content: '旁路改写' })
    expect((await submitParsed(unitRequest('floating-note-edit', editPayload('fn-e', after, { content: '再改' }), 'u-stale'))).status).toBe('rejected')
    expect(noteRow('fn-e')).toMatchObject({ content: '旁路改写' })
    expect(version()).toBe(base)
  })

  it('remove N→∅：undo 恢复原行、redo 再删；缺席/expected 不符拒绝', async () => {
    expect((await submitParsed(unitRequest('floating-note-add', addPayload('fn-r', '待删笔记', 5, 6), 'u-add-r'))).status).toBe('committed')
    const row = noteRow('fn-r')!
    expect((await submitParsed(unitRequest('floating-note-remove', removePayload('fn-r', row), 'u-rm'))).status).toBe('committed')
    expect(noteRow('fn-r')).toBeNull() // 真实缺席结算
    const unit = topUnit()
    expect(unit.forward).toMatchObject({ kind: 'floating-note-delete', noteId: 'fn-r', expected: { content: '待删笔记' } })
    expect((await submitReverse('undo', unit.unitId)).status).toBe('committed')
    expect(noteRow('fn-r')).toMatchObject({ id: 'fn-r', content: '待删笔记', createdAt: row.createdAt }) // 恢复同 id+createdAt
    expect((await submitReverse('redo', unit.unitId)).status).toBe('committed')
    expect(noteRow('fn-r')).toBeNull()
    const base = version()
    expect((await submitParsed(unitRequest('floating-note-remove', removePayload('fn-r', row), 'u-rm2'))).status).toBe('rejected') // 已缺席拒绝
    expect((await submitParsed(unitRequest('floating-note-remove', removePayload('fn-x', { ...row, id: 'fn-x', content: '旁路' }), 'u-rm3'))).status).toBe('rejected')
    expect(version()).toBe(base)
  })

  it('strict 未知键 schema 拒（非本片字段）；workspace/scope 终检拒绝', async () => {
    expect(() =>
      topicHistoryRequestSchema.parse(unitRequest('floating-note-add', { ...addPayload('fn-s', 'x'), createdAt: '2026-01-01' }, 'u-x1'))
    ).toThrow()
    expect(() =>
      topicHistoryRequestSchema.parse(unitRequest('floating-note-edit', { ...editPayload('fn-s', { id: 'fn-s', folderId: FOLDER, x: 1, y: 1, content: '', createdAt: '', updatedAt: '' }, {}), paperId: 'p' }, 'u-x2'))
    ).toThrow()
    expect(() =>
      topicHistoryRequestSchema.parse(unitRequest('floating-note-remove', { ...removePayload('fn-s', { id: 'fn-s', folderId: FOLDER, x: 1, y: 1, content: '', createdAt: '', updatedAt: '' }), dashed: true }, 'u-x3'))
    ).toThrow()
    const expectBoth = lineageDenials({ db, repos, source, snapshot: () => coordinator.getSnapshot(generation), submitParsed })
    // workspace 终检：载荷 workspaceId≠当前工作区拒绝
    const foreign = { ...addPayload('fn-w', '异工作区'), workspaceId: 'other' }
    expect((await expectBoth(unitRequest('floating-note-add', foreign, 'u-ws'), 'workspace-stale')).status).toBe('rejected')
    expect(noteRow('fn-w')).toBeNull()
    // scope 终检：scopeId≠载荷 folderId 拒绝
    const badScope: TopicHistoryRequest = {
      requestId: nextRequestId++, originInstance: String(generation), source,
      unit: { unitId: 'u-scope', domain: 'lineage', command: 'floating-note-add', scopeId: [FOLDER_B], forward: addPayload('fn-s2', '错 scope'), inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } } satisfies TopicHistoryUnit
    }
    expect((await expectBoth(badScope, 'scope-conflict')).status).toBe('rejected')
    expect(noteRow('fn-s2')).toBeNull()
  })

  it('幽灵 folder 拒绝（域归属存在性）；W7a 删夹足迹键下笔记单元整项清除仍失效，另一图不受累', async () => {
    const expectBoth = lineageDenials({ db, repos, source, snapshot: () => coordinator.getSnapshot(generation), submitParsed })
    // 旧请求的 scopeId 仍为 FOLDER，载荷另指不存在的夹，故图适配器先拒范围不符。
    const ghost = { ...addPayload('fn-g', '死夹笔记'), folderId: 'f-ghost' }
    expect((await expectBoth(unitRequest('floating-note-add', ghost, 'u-ghost'), 'scope-conflict')).status).toBe('rejected')
    expect(noteRow('fn-g')).toBeNull()
    // 主夹目标真实提交在先：删夹足迹键（graph+floating-note）命中的单元
    expect((await submitParsed(unitRequest('floating-note-add', addPayload('fn-k', '删夹前笔记'), 'u-k'))).status).toBe('committed')
    const noteUnitId = topUnit().unitId
    // 旁夹自备节点与实边（种子行走 repo 公开面——n0 属主夹）
    repos.lineage.upsertNode({ id: 'n-b', paperId: null, title: '另图主题节点', year: 2026, month: 1, slot: 0, folderId: FOLDER_B, x: null, y: null })
    // [批二 C7] 异图对照成员保留 edge-label（FOLDER_B scope）；[V02b 单夹分层]
    // 改由旁夹独立来源真实结算（不再要求旁夹单元经主夹来源成功跨夹写）
    repos.lineage.upsertNode({ id: 'n-b2', paperId: null, title: '另图第二节点', year: 2026, month: 1, slot: 1, folderId: FOLDER_B, x: null, y: null })
    const otherEdge = repos.lineage.upsertEdge({ id: 'e-note-b', fromNode: 'n-b', toNode: 'n-b2', label: '另图边' })
    const labelUnit: TopicHistoryUnit = {
      unitId: 'u-label-other', domain: 'lineage', command: 'edge-label', scopeId: [FOLDER_B],
      forward: { kind: 'edge-label', workspaceId: WS, folderId: FOLDER_B, edgeId: 'e-note-b', expected: lineageEdgeStateOf(otherEdge), label: '另图改名' },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    // 旁夹独立来源真实结算并置底插入，随后按本题删夹足迹键（graph+floating-note
    // 命中 fn-k）真实淘汰；共用助手核对精确移除、版本、旁夹原行与旧号拒因
    await evictTargetKeepingPeerSettled({
      repos, target: coordinator, generation, workspaceId: WS, peerFolderId: FOLDER_B,
      unit: labelUnit, targetUnitId: noteUnitId, getPeerRow: () => repos.lineageHistory.getEdge('e-note-b'),
      evict: () => coordinator.evict(generation, {
        kind: 'delete-entities',
        keys: [singleKindKey('folder', FOLDER), singleKindKey('graph', FOLDER), singleKindKey('floating-note', 'fn-k')]
      }),
      submitOldIdUndo: () => submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: noteUnitId, expectedHistoryVersion: version(), originInstance: String(generation), source })
    })
    expect(repos.lineageHistory.getEdge('e-note-b')).toMatchObject({ label: '另图改名' }) // 旁夹实写生效且原行幸存
    expect(noteRow('fn-k')).not.toBeNull() // 拒恢复语义不伪造删行——库行原样
  })
})
