/**
 * [W8/R11] main 侧 reader 结算事实：W4 逆向两方向（undo/redo）的真写 committed
 * reason 缺省、零写移栈 committed 携带共享常量标记，两分支移栈/版本/结算载荷
 * 相同；同号恢复按原 reason 重放；失败回滚零写零移栈；query/ack 兼容。真
 * SQLite＋真 W1 协调器（适配器=createReaderTopicAdapter 与生产同源）。
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedPaper } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { TOPIC_HISTORY_COMMITTED_ZERO_WRITE } from '../../../src/shared/history/topic-contract'
import { topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest, TopicHistoryResponse } from '../../../src/shared/history/topic-contract'

const paperId = 'p-1'
// [T6.3-B] 已安装的活动夹 C（固定主图；实库行 beforeEach 造——不从请求反推许可）
const folderId = '__main__'
const activeSource = (): FolderContext => fixtureSource('default', generation, folderId)
let db: SqliteDb
let repos: ReturnType<typeof createRepos>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let generation: string
let root = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'w8-settlement-'))
  db = openDatabase(join(root, 'test.db'))
  migrate(db)
  seedPaper(db, paperId)
  repos = createRepos(db)
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    ...fixtureFolderPorts(repos, activeSource)
  })
  generation = coordinator.newSession('default').sessionGeneration
})

afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

function insertRow(comment: string): ReturnType<typeof repos.annotations.insert> {
  return repos.annotations.insert(paperId, {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'R11 引文',
    prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment
  })
}

function forwardSave(unitId: string, requestId: number, before: { id: string }, comment: string): TopicHistoryRequest {
  const after = { ...before, comment }
  return {
    requestId,
    originInstance: 'tab-r11',
    source: activeSource(),
    unit: {
      unitId, domain: 'reader', command: 'annotation-comment-save', scopeId: [paperId],
      forward: { kind: 'annotation-comment-save', workspaceId: 'default', paperId, annotationId: before.id, before: before as never, after: after as never },
      inverse: {
        undo: { kind: 'annotation-comment-save', workspaceId: 'default', paperId, annotationId: before.id, before: after as never, after: before as never },
        redo: { kind: 'annotation-comment-save', workspaceId: 'default', paperId, annotationId: before.id, before: before as never, after: after as never }
      }
    }
  }
}

function reverse(direction: 'undo' | 'redo', requestId: number, expectedUnitId: string, expectedHistoryVersion: number): TopicHistoryRequest {
  return { requestId, direction, expectedUnitId, expectedHistoryVersion, originInstance: 'tab-r11', source: activeSource() }
}

async function send(request: TopicHistoryRequest): Promise<TopicHistoryResponse> {
  return topicHistoryResponseSchema.parse(await coordinator.submit(generation, request))
}

/** 正向保存建栈：past=[U1]、DB 注文=after、版本=1。 */
async function forwardOnce(row: { id: string }, comment: string): Promise<TopicHistoryResponse> {
  const res = await send(forwardSave('u1', 1, row, comment))
  expect(res.status).toBe('committed')
  return res
}

const stackShape = (): { version: number; past: unknown[]; future: unknown[] } => {
  const snap = coordinator.getSnapshot(generation)
  return JSON.parse(JSON.stringify({ version: snap.version, past: snap.past, future: snap.future }))
}

it('撤销真写：reason 缺省、DB 回前值、移栈一版', async () => {
  const row = insertRow('A')
  await forwardOnce(row, 'B')
  const res = await send(reverse('undo', 2, 'u1', 1))
  expect(res.status).toBe('committed')
  expect(res.reason).toBeUndefined()
  expect(repos.annotations.findById(row.id)!.comment).toBe('A')
  expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 2, past: [], future: [{ unitId: 'u1' }] })
})

it('撤销零写移栈：reason=共享常量、移栈/版本/载荷与真写相同、DB 不动', async () => {
  expect(TOPIC_HISTORY_COMMITTED_ZERO_WRITE).toBe('zero-write-settled') // 常量取值契约（未导出/改名即红）
  const row = insertRow('A')
  await forwardOnce(row, 'B')
  // 局部撤销已落库（A）而单元未和解——全局撤销目标端态已达：零写移栈
  repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
  const updatedAtBefore = repos.annotations.findById(row.id)!.updatedAt
  const zero = await send(reverse('undo', 2, 'u1', 1))
  expect(zero.status).toBe('committed')
  expect(zero.reason).toBe(TOPIC_HISTORY_COMMITTED_ZERO_WRITE)
  expect(repos.annotations.findById(row.id)!.updatedAt).toBe(updatedAtBefore)
  // 与真写撤销（上一用例）的移栈/版本/结算载荷完全相同，仅 reason 不同
  expect(stackShape()).toEqual({ version: 2, past: [], future: [JSON.parse(JSON.stringify(zero.settledUnit))] })
  expect(zero.settledUnit!.unitId).toBe('u1')
})

it('重做真写与零写对称：reason 分别缺省/共享常量，移栈相同', async () => {
  const row = insertRow('A')
  await forwardOnce(row, 'B')
  expect((await send(reverse('undo', 2, 'u1', 1))).status).toBe('committed')
  const real = await send(reverse('redo', 3, 'u1', 2))
  expect(real.status).toBe('committed')
  expect(real.reason).toBeUndefined()
  expect(repos.annotations.findById(row.id)!.comment).toBe('B')
  expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 3, past: [{ unitId: 'u1' }], future: [] })
  // 零写重做：撤回 A 后局部重做已落库（B）——全局重做目标端态已达
  expect((await send(reverse('undo', 4, 'u1', 3))).status).toBe('committed')
  repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
  const updatedAtBefore = repos.annotations.findById(row.id)!.updatedAt
  const zero = await send(reverse('redo', 5, 'u1', 4))
  expect(zero.status).toBe('committed')
  expect(zero.reason).toBe(TOPIC_HISTORY_COMMITTED_ZERO_WRITE)
  expect(repos.annotations.findById(row.id)!.updatedAt).toBe(updatedAtBefore)
  expect(stackShape()).toEqual({ version: 5, past: [JSON.parse(JSON.stringify(zero.settledUnit))], future: [] })
})

it('同号恢复：终态按原 status/reason/settledUnit 重放', async () => {
  const row = insertRow('A')
  await forwardOnce(row, 'B')
  repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
  const first = await send(reverse('undo', 2, 'u1', 1))
  expect(first.reason).toBe(TOPIC_HISTORY_COMMITTED_ZERO_WRITE)
  const replay = await send(reverse('undo', 2, 'u1', 1))
  expect(replay).toEqual(first)
  expect(replay.reason).toBe(TOPIC_HISTORY_COMMITTED_ZERO_WRITE)
})

it('失败回滚：端态已变化 rejected，零写零移栈零版本', async () => {
  const row = insertRow('A')
  await forwardOnce(row, 'B')
  repos.annotations.update({ ...row, comment: 'C', updatedAt: '2026-01-04T00:00:00.000Z' })
  const before = stackShape()
  const res = await send(reverse('undo', 2, 'u1', 1))
  expect(res.status).toBe('rejected')
  expect(res.reason).toBe('conditional-write-conflict')
  expect(repos.annotations.findById(row.id)!.comment).toBe('C')
  expect(stackShape()).toEqual(before)
})

it('query/ack 兼容：账本 reason 两分支如实、确认水位推进', async () => {
  const row = insertRow('A')
  await forwardOnce(row, 'B')
  expect(coordinator.queryRequest(generation, 1).reason).toBeUndefined()
  repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
  expect(await send(reverse('undo', 2, 'u1', 1))).toMatchObject({ status: 'committed' })
  expect(coordinator.queryRequest(generation, 2)).toMatchObject({ status: 'committed', reason: TOPIC_HISTORY_COMMITTED_ZERO_WRITE })
  expect(coordinator.queryRequest(generation, 1).reason).toBeUndefined()
  expect(coordinator.acknowledgeThrough(generation, 2)).toBe(true)
  expect(coordinator.acknowledgeThrough(generation, 2)).toBe(true)
})
