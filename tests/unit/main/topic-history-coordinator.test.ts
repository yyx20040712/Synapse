/**
 * W1 课题会话历史协调器合约测试。隔离入口直接构造服务；数据库是独立临时
 * 文件库，领域执行器只写本测试的探针表，不接生产 IPC 或业务入口。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { TopicHistoryProjection } from '../../../src/renderer/shared/history/topic-history-projection'
import {
  makeHarness,
  makeUnit,
  newSession,
  requestOf,
  setTopicHistoryFixtureDb,
  undoRequest,
} from './topic-history-coordinator-fixtures'

let rootDir: string
let db: SqliteDb

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-topic-history-w1-'))
  db = openDatabase(join(rootDir, 'history.db'))
  migrate(db)
  db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
  db.exec(`CREATE TABLE history_probe_generated (
    id TEXT PRIMARY KEY,
    input_value TEXT NOT NULL,
    stored_value TEXT GENERATED ALWAYS AS (upper(input_value)) STORED
  )`)
  setTopicHistoryFixtureDb(db)
})

afterEach(() => {
  db.close()
  rmSync(rootDir, { recursive: true, force: true })
})

describe('W1 课题会话历史协调器', () => {
  it('SQL 先 A 后 B，回执独立先取 B；逆写按 B→A 栈顶结算', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const a = makeUnit('a', 'A')
    const b = makeUnit('b', 'B', 'lineage')
    harness.control.gates.set(1, { resolve: () => undefined })
    harness.control.gates.set(2, { resolve: () => undefined })
    const aReceipt = harness.coordinator.submit(generation, requestOf(1, a))
    const bReceipt = harness.coordinator.submit(generation, requestOf(2, b))
    await Promise.resolve()
    expect(harness.control.executions).toEqual([])
    harness.control.gates.get(1)?.resolve()
    await new Promise((resolve) => setImmediate(resolve))
    const afterA = await aReceipt
    expect(afterA.status).toBe('committed')
    expect(afterA.currentVersion).toBe(1)
    expect(db.prepare('SELECT rowid, id, value FROM history_probe').all()).toEqual([
      { rowid: 1, id: 'a', value: 'A' }
    ])

    harness.control.gates.get(2)?.resolve()
    const afterB = await bReceipt
    expect(afterB.status).toBe('committed')
    expect(afterB.currentVersion).toBe(2)
    expect(db.prepare('SELECT rowid, id, value FROM history_probe').all()).toEqual([
      { rowid: 1, id: 'a', value: 'A' },
      { rowid: 2, id: 'b', value: 'B' }
    ])
    expect(harness.control.executions).toEqual(['forward:a', 'forward:b'])
    const snapshot = harness.coordinator.getSnapshot(generation)
    expect(snapshot.past.map((unit) => unit.unitId)).toEqual(['a', 'b'])
    expect(snapshot.version).toBe(2)

    const undoBReceipt = harness.coordinator.submit(
      generation,
      undoRequest(3, 'b', snapshot.version)
    )
    const undoAReceipt = harness.coordinator.submit(
      generation,
      undoRequest(4, 'a', snapshot.version + 1)
    )
    const undoB = await undoBReceipt
    expect(undoB.status).toBe('committed')
    expect(undoB.currentVersion).toBe(3)
    const undoA = await undoAReceipt
    expect(undoA.status).toBe('committed')
    expect(undoA.currentVersion).toBe(4)
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(db.prepare('SELECT id, value FROM history_probe ORDER BY id').all()).toEqual([
      { id: 'a', value: null },
      { id: 'b', value: null }
    ])
    expect(harness.control.executions).toEqual([
      'forward:a',
      'forward:b',
      'undo:b',
      'undo:a'
    ])
  })

  it('旧撤 A 排队期间 B 提交；已见/未见 B 都零逆写并由拒绝驱动重读', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const seenProjection = new TopicHistoryProjection()
    const missedProjection = new TopicHistoryProjection()
    seenProjection.refresh(harness.coordinator.getSnapshot(generation))
    missedProjection.refresh(harness.coordinator.getSnapshot(generation))

    const forwardA = await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    expect(forwardA.status).toBe('committed')
    const initialEvent = harness.coordinator.getSnapshot(generation)
    seenProjection.applyEvent({
      generation,
      version: initialEvent.version,
      past: initialEvent.past,
      future: initialEvent.future
    })
    missedProjection.applyEvent({
      generation,
      version: initialEvent.version,
      past: initialEvent.past,
      future: initialEvent.future
    })

    harness.control.gates.set(2, { resolve: () => undefined })
    const staleUndoA = harness.coordinator.submit(generation, undoRequest(2, 'a', 1))
    await Promise.resolve()
    expect(harness.coordinator.queryRequest(generation, 2).status).toBe('accepted')

    const independentB = await harness.coordinator.submit(
      generation,
      requestOf(3, makeUnit('b', 'B', 'lineage'))
    )
    expect(independentB.status).toBe('committed')
    const afterB = harness.coordinator.getSnapshot(generation)
    seenProjection.applyEvent({
      generation,
      version: afterB.version,
      past: afterB.past,
      future: afterB.future
    })
    expect(seenProjection.nextUndo()?.unitId).toBe('b')
    expect(missedProjection.nextUndo()?.unitId).toBe('a')

    harness.control.gates.get(2)?.resolve()
    const rejection = await staleUndoA
    expect(rejection.status).toBe('rejected')
    expect(rejection.reason).toBe('history-top-conflict')
    expect(harness.control.executions).toEqual(['forward:a', 'forward:b'])
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'a'`).get()).toEqual({
      value: 'A'
    })
    expect(harness.coordinator.getSnapshot(generation).past.at(-1)?.unitId).toBe('b')
    expect(harness.coordinator.getSnapshot(generation).version).toBe(2)

    seenProjection.observeResponse(rejection)
    seenProjection.refresh(harness.coordinator.getSnapshot(generation))
    missedProjection.observeResponse(rejection)
    missedProjection.refresh(harness.coordinator.getSnapshot(generation))
    expect(seenProjection.nextUndo()?.unitId).toBe('b')
    expect(missedProjection.nextUndo()?.unitId).toBe('b')
    expect(seenProjection.snapshot?.version).toBe(2)
    expect(missedProjection.snapshot?.version).toBe(2)

    const nextB = await harness.coordinator.submit(
      generation,
      undoRequest(4, 'b', 2)
    )
    expect(nextB.status).toBe('committed')
  })

  it('失败与无变化不移栈不清重做，成功新正向清重做', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    await harness.coordinator.submit(generation, undoRequest(2, 'a', 1))
    const failed = await harness.coordinator.submit(generation, {
      requestId: 3,
      unit: { ...makeUnit('f', 'F'), command: 'rollback' }
    })
    const noop = await harness.coordinator.submit(generation, {
      requestId: 4,
      unit: { ...makeUnit('n', 'N'), command: 'noop' }
    })
    expect(failed.status).toBe('failed')
    expect(failed.reason).toBe('rolled-back')
    expect(harness.control.transactionErrors).toEqual(['实际写入后事务失败'])
    expect(noop.status).toBe('no_change')
    expect(harness.coordinator.getSnapshot(generation).future[0]?.unitId).toBe('a')
    expect(db.prepare('SELECT id, value FROM history_probe ORDER BY id').all()).toEqual([
      { id: 'a', value: null }
    ])

    const cleared = await harness.coordinator.submit(
      generation,
      requestOf(5, makeUnit('b', 'B', 'lineage'))
    )
    expect(cleared.status).toBe('committed')
    const snapshot = harness.coordinator.getSnapshot(generation)
    expect(snapshot.past.map((unit) => unit.unitId)).toEqual(['b'])
    expect(snapshot.future).toHaveLength(0)
  })

  it('事务内错回执抛回滚；SQLite 实际回显成为栈内结算载荷', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const mismatch = await harness.coordinator.submit(generation, {
      requestId: 1,
      unit: { ...makeUnit('bad', 'BAD'), command: 'mismatch-echo' }
    })
    expect(mismatch.status).toBe('failed')
    expect(mismatch.reason).toBe('rolled-back')
    expect(db.prepare('SELECT COUNT(*) AS n FROM history_probe').get()).toEqual({ n: 0 })
    expect(harness.coordinator.getSnapshot(generation).version).toBe(0)

    const generated = await harness.coordinator.submit(generation, {
      requestId: 2,
      unit: { ...makeUnit('a', 'input-A'), command: 'generated' }
    })
    expect(generated.status).toBe('committed')
    expect(
      db.prepare(`SELECT stored_value FROM history_probe_generated WHERE id = 'a'`).get()
    ).toEqual({ stored_value: 'A' })
    const stored = harness.coordinator.getSnapshot(generation).past.at(-1)
    expect(stored?.forward).toEqual({ id: 'a', value: 'A', expectedValue: null })
    expect(stored?.inverse.undo).toEqual({ id: 'a', value: null, expectedValue: 'A' })

    const undo = await harness.coordinator.submit(generation, undoRequest(3, 'a', 1))
    expect(undo.status).toBe('committed')
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'a'`).get()).toEqual({
      value: null
    })
  })

  it('派发前取消登记已取消；执行等待取消返回未知，提交结果仍是权威', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    harness.control.gates.set(1, { resolve: () => undefined })
    const cancelledRequest = harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    await Promise.resolve()
    const cancelled = harness.coordinator.cancelRequest(generation, 1)
    expect(cancelled.status).toBe('cancelled')
    harness.control.gates.get(1)?.resolve()
    await cancelledRequest
    expect(harness.control.executions).toEqual([])
    expect(harness.coordinator.queryRequest(generation, 1).status).toBe('cancelled')
    expect(harness.coordinator.getSnapshot(generation).version).toBe(0)

    harness.control.cancelWhileExecuting = (id) => {
      harness.control.capturedCancelStatus = harness.coordinator.cancelRequest(generation, id).status
    }
    const racing = harness.coordinator.submit(generation, {
      requestId: 2,
      unit: { ...makeUnit('b', 'B'), command: 'cancel-race' }
    })
    while (harness.control.capturedCancelStatus === undefined) {
      await new Promise((resolve) => setImmediate(resolve))
    }
    expect(harness.control.capturedCancelStatus).toBe('result_unknown')
    const committed = await racing
    expect(committed.status).toBe('committed')
    expect(harness.coordinator.queryRequest(generation, 2).status).toBe('committed')
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'b'`).get()).toEqual({
      value: 'B'
    })
  })

  it('同号同内容共享执行与终态，异载荷拒绝且保留原记录', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const request = requestOf(1, makeUnit('a', 'A'))
    const [first, duplicate] = await Promise.all([
      harness.coordinator.submit(generation, request),
      harness.coordinator.submit(generation, request)
    ])
    expect(first.status).toBe('committed')
    expect(duplicate.status).toBe('committed')
    expect(harness.control.executions).toEqual(['forward:a'])
    const mismatch = await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'other')))
    expect(mismatch.status).toBe('rejected')
    expect(mismatch.reason).toBe('request-payload-conflict')
    expect(harness.coordinator.queryRequest(generation, 1).status).toBe('committed')
    expect(harness.control.executions).toEqual(['forward:a'])
  })

  it('缺号请求查询未知且确认不能越过，连续终态才回收账本', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const projection = new TopicHistoryProjection()
    projection.refresh(harness.coordinator.getSnapshot(generation))
    expect(projection.queryRequest(1).status).toBe('unknown')
    const second = await harness.coordinator.submit(
      generation,
      requestOf(2, makeUnit('b', 'B', 'lineage'))
    )
    projection.observeResponse(second)
    expect(projection.acknowledgeThrough(2)).toBe(false)
    const first = await harness.coordinator.submit(
      generation,
      requestOf(1, makeUnit('a', 'A'))
    )
    projection.observeResponse(first)
    expect(projection.acknowledgeThrough(1)).toBe(true)
    expect(projection.acknowledgeThrough(2)).toBe(true)
    expect(harness.coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    expect(harness.coordinator.acknowledgeThrough(generation, 2)).toBe(true)
    expect(harness.coordinator.queryRequest(generation, 1).status).toBe('stale')
    expect(harness.coordinator.acknowledgeThrough(generation, 1)).toBe(true)
  })

  it('查询回执携带请求代际与当前权威版本元数据', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const committed = await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    expect(committed.status).toBe('committed')
    const activeQuery = harness.coordinator.queryRequest(generation, 1)
    expect(activeQuery).toMatchObject({
      generation,
      currentGeneration: generation,
      currentVersion: 1,
      status: 'committed',
      committedVersion: 1
    })
    const nextGeneration = harness.coordinator.newSession('workspace-2').sessionGeneration
    expect(harness.coordinator.queryRequest(generation, 1)).toMatchObject({
      generation,
      currentGeneration: nextGeneration,
      currentVersion: 0,
      status: 'stale'
    })
  })

  it('已分配未到达的原冻结请求可登记取消，确认水位不缺号卡死', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const request = requestOf(1, makeUnit('a', 'A'))
    expect(harness.coordinator.queryRequest(generation, 1).status).toBe('unknown')

    const cancelled = harness.coordinator.cancelRequest(generation, request)
    expect(cancelled.status).toBe('cancelled')
    expect(harness.coordinator.queryRequest(generation, 1).status).toBe('cancelled')

    const second = await harness.coordinator.submit(
      generation,
      requestOf(2, makeUnit('b', 'B', 'lineage'))
    )
    expect(second.status).toBe('committed')
    expect(harness.coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    expect(harness.coordinator.acknowledgeThrough(generation, 2)).toBe(true)
  })

  it('旧代与重启协调器的请求零写并返回过期', async () => {
    const harness = makeHarness()
    const oldGeneration = newSession(harness)
    harness.coordinator.newSession('workspace-2')
    const stale = await harness.coordinator.submit(oldGeneration, requestOf(1, makeUnit('a', 'A')))
    expect(stale.status).toBe('stale')
    expect(stale.reason).toBe('generation-stale')
    expect(harness.control.executions).toEqual([])
    expect(harness.coordinator.getSnapshot(oldGeneration).status).toBe('stale')

    const restarted = makeHarness('epoch-2')
    const staleAcrossCoordinator = await restarted.coordinator.submit(
      oldGeneration,
      requestOf(1, makeUnit('a', 'A'))
    )
    expect(staleAcrossCoordinator.status).toBe('stale')
    expect(restarted.control.executions).toEqual([])
  })

  it('切换到不同 workspace 后旧代零写，快照指向新代', async () => {
    const harness = makeHarness()
    const oldGeneration = newSession(harness)
    const oldWrite = await harness.coordinator.submit(oldGeneration, requestOf(1, makeUnit('a', 'A')))
    expect(oldWrite.status).toBe('committed')
    const nextGeneration = harness.coordinator.newSession('workspace-2').sessionGeneration
    const stale = await harness.coordinator.submit(oldGeneration, requestOf(2, makeUnit('b', 'B')))
    expect(stale.status).toBe('stale')
    expect(stale.currentGeneration).toBe(nextGeneration)
    expect(harness.control.executions).toEqual(['forward:a'])
    const snapshot = harness.coordinator.getSnapshot(oldGeneration)
    expect(snapshot.status).toBe('stale')
    expect(snapshot.version).toBe(0)
    expect(snapshot.past).toEqual([])
    expect(snapshot.future).toEqual([])
    expect(snapshot.currentGeneration).toBe(nextGeneration)
    const projection = new TopicHistoryProjection()
    projection.refresh(harness.coordinator.getSnapshot(oldGeneration))
    projection.applyEvent({
      generation: oldGeneration,
      version: 1,
      past: [makeUnit('late', 'late')],
      future: []
    })
    projection.refresh(harness.coordinator.getSnapshot(nextGeneration))
    expect(projection.snapshot?.generation).toBe(nextGeneration)
  })


  it('发布异常保留提交事实；只冻结逆向游标命令且已挂 admit 的逆向也终检', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let publicationFails = true
    harness.coordinator.subscribe(generation, () => {
      if (publicationFails) throw new Error('发布失败')
    })
    const committed = await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    expect(committed.status).toBe('committed')
    expect(committed.committedVersion).toBe(1)
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'a'`).get()).toEqual({ value: 'A' })

    publicationFails = false
    expect(harness.coordinator.resumePublish(generation).status).toBe('committed')

    harness.control.gates.set(2, { resolve: () => undefined })
    const admittedUndo = harness.coordinator.submit(generation, undoRequest(2, 'a', 1))
    await Promise.resolve()
    expect(harness.coordinator.queryRequest(generation, 2).status).toBe('accepted')

    publicationFails = true
    const forwardDuringFault = await harness.coordinator.submit(
      generation,
      requestOf(3, makeUnit('b', 'B', 'lineage'))
    )
    expect(forwardDuringFault.status).toBe('committed')
    expect(forwardDuringFault.committedVersion).toBe(2)
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'b'`).get()).toEqual({ value: 'B' })
    expect(harness.coordinator.queryRequest(generation, 2).status).toBe('accepted')

    harness.control.gates.get(2)?.resolve()
    const frozenUndo = await admittedUndo
    expect(frozenUndo.status).toBe('rejected')
    expect(frozenUndo.reason).toBe('publish-fault')
    expect(harness.control.executions).toEqual(['forward:a', 'forward:b'])
    expect(harness.coordinator.getSnapshot(generation).past.at(-1)?.unitId).toBe('b')

    publicationFails = false
    expect(harness.coordinator.resumePublish(generation).status).toBe('committed')
    const afterRecovery = await harness.coordinator.submit(
      generation,
      requestOf(4, makeUnit('c', 'C'))
    )
    expect(afterRecovery.status).toBe('committed')
    expect(db.prepare('SELECT COUNT(*) AS n FROM history_probe').get()).toEqual({ n: 3 })
    expect(harness.control.executions).toEqual(['forward:a', 'forward:b', 'forward:c'])
  })

  it('拒绝、失败和取消可分别查询并按原 ID 重试返回原终态', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const rejected = await harness.coordinator.submit(
      generation,
      undoRequest(1, 'missing', 0)
    )
    const failed = await harness.coordinator.submit(generation, {
      requestId: 2,
      unit: { ...makeUnit('f', 'F'), command: 'rollback' }
    })
    harness.control.gates.set(3, { resolve: () => undefined })
    const cancelledRequest = harness.coordinator.submit(generation, requestOf(3, makeUnit('a', 'A')))
    await Promise.resolve()
    const cancelled = harness.coordinator.cancelRequest(generation, 3)
    harness.control.gates.get(3)?.resolve()
    await cancelledRequest
    expect(rejected.status).toBe('rejected')
    expect(failed.status).toBe('failed')
    expect(cancelled.status).toBe('cancelled')

    const retryRejected = await harness.coordinator.submit(
      generation,
      undoRequest(1, 'missing', 0)
    )
    const retryFailed = await harness.coordinator.submit(generation, {
      requestId: 2,
      unit: { ...makeUnit('f', 'F'), command: 'rollback' }
    })
    const retryCancelled = await harness.coordinator.submit(generation, requestOf(3, makeUnit('a', 'A')))
    expect(retryRejected.status).toBe('rejected')
    expect(retryFailed.status).toBe('failed')
    expect(retryCancelled.status).toBe('cancelled')
    expect(db.prepare('SELECT COUNT(*) AS n FROM history_probe').get()).toEqual({ n: 0 })
    expect(harness.coordinator.getSnapshot(generation).version).toBe(0)
  })
})

