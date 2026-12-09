/**
 * W11 片 K：课题会话有效历史容量合同（len(past)+len(future) ≤ 64，undo/redo
 * 共享上限）——正向容量主链。真 SQLite＋合成探针适配器：截最老业务身份而非
 * 按请求号、截深不删业务行、undo/redo 只搬移总数恒定、失败/noop/取消/重复号
 * 零截断、在途旧顶被截零逆写、两域共享 64、单次版本/发布。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import {
  makeHarness,
  makeUnit,
  newSession,
  requestOf,
  setTopicHistoryFixtureDb,
  undoRequest,
  type Harness
} from './topic-history-coordinator-fixtures'
import type { TopicHistoryEvent, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let rootDir: string
let db: SqliteDb

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-topic-history-capacity-'))
  db = openDatabase(join(rootDir, 'history.db'))
  migrate(db)
  db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
  setTopicHistoryFixtureDb(db)
})

afterEach(() => {
  db.close()
  rmSync(rootDir, { recursive: true, force: true })
})

function totalOf(harness: Harness, generation: string): { total: number; first: string | null; top: string | null } {
  const snap = harness.coordinator.getSnapshot(generation)
  return {
    total: snap.past.length + snap.future.length,
    first: snap.past[0]?.unitId ?? null,
    top: snap.past.at(-1)?.unitId ?? null
  }
}

async function commitForward(harness: Harness, generation: string, rid: number, unit: TopicHistoryUnit): Promise<void> {
  const response = await harness.coordinator.submit(generation, requestOf(rid, unit))
  expect(response.status).toBe('committed')
  expect(harness.coordinator.acknowledgeThrough(generation, rid)).toBe(true)
}

describe('W11 片 K 容量主链（合成探针域）', () => {
  it('第 65 个有效正向截掉最老身份：序 u2…u65、DB 65 笔在、单次版本/发布', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let rid = 0
    let publishes = 0
    const events: TopicHistoryEvent[] = []
    harness.coordinator.subscribe(generation, (event) => {
      publishes += 1
      events.push(event)
    })
    for (let i = 1; i <= 65; i += 1) {
      const domain = i % 2 === 1 ? 'reader' : 'lineage'
      await commitForward(harness, generation, ++rid, makeUnit(`u${i}`, `value${i}`, domain))
    }
    const snap = harness.coordinator.getSnapshot(generation)
    expect(snap.past.length + snap.future.length).toBe(64)
    expect(snap.past.map((unit) => unit.unitId)).toEqual(
      Array.from({ length: 64 }, (_, index) => `u${index + 2}`)
    )
    expect(snap.version).toBe(65)
    expect(publishes).toBe(65)
    expect(events.at(-1)?.past).toHaveLength(64)
    expect(db.prepare('SELECT COUNT(*) AS n FROM history_probe').get()).toEqual({ n: 65 })
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'u1'`).get()).toEqual({ value: 'value1' })
  })

  it('64 次 undo 后顶空、64 次 redo 恢复；混侧搬移每步总数恒 64、截深项不可撤', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let rid = 0
    for (let i = 1; i <= 65; i += 1) {
      const domain = i % 2 === 1 ? 'reader' : 'lineage'
      await commitForward(harness, generation, ++rid, makeUnit(`u${i}`, `value${i}`, domain))
    }
    const expected = Array.from({ length: 64 }, (_, index) => `u${index + 2}`)
    for (let step = 0; step < 64; step += 1) {
      const snap = harness.coordinator.getSnapshot(generation)
      const response = await harness.coordinator.submit(generation, undoRequest(++rid, snap.past.at(-1)!.unitId, snap.version))
      expect(response.status).toBe('committed')
      expect(harness.coordinator.acknowledgeThrough(generation, rid)).toBe(true)
      expect(totalOf(harness, generation).total).toBe(64)
    }
    const emptied = harness.coordinator.getSnapshot(generation)
    expect(emptied.past).toHaveLength(0)
    expect(emptied.future.map((unit) => unit.unitId)).toEqual(expected)
    // 截深的最老身份（u1）不可撤：past 空即拒绝
    const trimmedUndo = await harness.coordinator.submit(generation, undoRequest(++rid, 'u1', emptied.version))
    expect(trimmedUndo.status).toBe('rejected')
    for (let step = 0; step < 64; step += 1) {
      const snap = harness.coordinator.getSnapshot(generation)
      const response = await harness.coordinator.submit(generation, {
        requestId: ++rid,
        direction: 'redo',
        expectedUnitId: snap.future[0]!.unitId,
        expectedHistoryVersion: snap.version
      })
      expect(response.status).toBe('committed')
      expect(harness.coordinator.acknowledgeThrough(generation, rid)).toBe(true)
      expect(totalOf(harness, generation).total).toBe(64)
    }
    const restored = harness.coordinator.getSnapshot(generation)
    expect(restored.past.map((unit) => unit.unitId)).toEqual(expected)
    expect(restored.future).toHaveLength(0)
    expect(restored.version).toBe(193)
  })

  it('先撤再真新写只清分支：仍不足 64 时最老项不误截', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let rid = 0
    for (let i = 1; i <= 64; i += 1) {
      await commitForward(harness, generation, ++rid, makeUnit(`u${i}`, `value${i}`, i % 2 === 1 ? 'reader' : 'lineage'))
    }
    const undoTop = await harness.coordinator.submit(generation, undoRequest(++rid, 'u64', 64))
    expect(undoTop.status).toBe('committed')
    const branched = await harness.coordinator.submit(generation, requestOf(++rid, makeUnit('u-new', 'value-new', 'reader')))
    expect(branched.status).toBe('committed')
    const snap = harness.coordinator.getSnapshot(generation)
    expect(snap.past.map((unit) => unit.unitId)).toEqual([...Array.from({ length: 63 }, (_, index) => `u${index + 1}`), 'u-new'])
    expect(snap.future).toHaveLength(0)
    expect(snap.version).toBe(66)
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'u64'`).get()).toEqual({ value: null })
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'u1'`).get()).toEqual({ value: 'value1' })

    const small = harness.coordinator.newSession('workspace-2').sessionGeneration
    rid = 0
    for (let i = 1; i <= 10; i += 1) {
      await commitForward(harness, small, ++rid, makeUnit(`s${i}`, `v${i}`, 'reader'))
    }
    for (let step = 0; step < 5; step += 1) {
      const smallSnap = harness.coordinator.getSnapshot(small)
      const undone = await harness.coordinator.submit(small, undoRequest(++rid, smallSnap.past.at(-1)!.unitId, smallSnap.version))
      expect(undone.status).toBe('committed')
    }
    const branchWrite = await harness.coordinator.submit(small, requestOf(++rid, makeUnit('s-new', 'v-new', 'lineage')))
    expect(branchWrite.status).toBe('committed')
    const smallSnap = harness.coordinator.getSnapshot(small)
    expect(smallSnap.past.map((unit) => unit.unitId)).toEqual(['s1', 's2', 's3', 's4', 's5', 's-new'])
    expect(smallSnap.future).toHaveLength(0)
  })

  it('失败/noop/取消/重复号零截断零版本漂移，重复号不产生第二项', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let rid = 0
    for (let i = 1; i <= 63; i += 1) {
      await commitForward(harness, generation, ++rid, makeUnit(`u${i}`, `value${i}`, 'reader'))
    }
    // 同号重发：首个提交占满 64（不确认），重发复用终态不产生第二项
    const original = requestOf(++rid, makeUnit('u64', 'value64', 'lineage'))
    const first = await harness.coordinator.submit(generation, original)
    expect(first.status).toBe('committed')
    const duplicate = await harness.coordinator.submit(generation, original)
    expect(duplicate.status).toBe('committed')
    expect(duplicate.committedVersion).toBe(first.committedVersion)
    const before = harness.coordinator.getSnapshot(generation)
    const failed = await harness.coordinator.submit(generation, {
      requestId: ++rid,
      unit: { ...makeUnit('f', 'F'), command: 'rollback' }
    })
    expect(failed.status).toBe('failed')
    const noop = await harness.coordinator.submit(generation, {
      requestId: ++rid,
      unit: { ...makeUnit('n', 'N'), command: 'noop' }
    })
    expect(noop.status).toBe('no_change')
    harness.control.gates.set(rid + 1, { resolve: () => undefined })
    const pending = harness.coordinator.submit(generation, requestOf(rid + 1, makeUnit('c', 'C', 'lineage')))
    await Promise.resolve()
    expect(harness.coordinator.cancelRequest(generation, rid + 1).status).toBe('cancelled')
    await pending
    const after = harness.coordinator.getSnapshot(generation)
    expect(after.past.map((unit) => unit.unitId)).toEqual(before.past.map((unit) => unit.unitId))
    expect(after.future).toHaveLength(0)
    expect(after.version).toBe(before.version)
    expect(totalOf(harness, generation)).toEqual({ total: 64, first: 'u1', top: 'u64' })
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'u64'`).get()).toEqual({ value: 'value64' })
  })

  it('在途旧顶被容量截掉：恢复后零逆写拒绝，栈与 DB 不动', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let rid = 0
    for (let i = 1; i <= 64; i += 1) {
      await commitForward(harness, generation, ++rid, makeUnit(`u${i}`, `value${i}`, i === 64 ? 'lineage' : 'reader'))
    }
    harness.control.gates.set(65, { resolve: () => undefined })
    const staleUndo = harness.coordinator.submit(generation, undoRequest(65, 'u64', 64))
    await Promise.resolve()
    expect(harness.coordinator.queryRequest(generation, 65).status).toBe('accepted')
    // 64 笔 reader 新正向不排在被闸逆向的 lineage 队列后；确认水位被在途号
    // 65 卡住，故这里只断提交、不推进确认
    for (let i = 65; i <= 128; i += 1) {
      const response = await harness.coordinator.submit(generation, requestOf(i + 1, makeUnit(`u${i}`, `value${i}`, 'reader')))
      expect(response.status).toBe('committed')
    }
    expect(totalOf(harness, generation)).toEqual({ total: 64, first: 'u65', top: 'u128' })
    harness.control.gates.get(65)?.resolve()
    const rejection = await staleUndo
    expect(rejection.status).toBe('rejected')
    expect(db.prepare(`SELECT value FROM history_probe WHERE id = 'u64'`).get()).toEqual({ value: 'value64' })
    expect(totalOf(harness, generation)).toEqual({ total: 64, first: 'u65', top: 'u128' })
    expect(harness.coordinator.getSnapshot(generation).version).toBe(128)
  })

  it('两域共享 64：任一域都不能各占 64', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let rid = 0
    for (let i = 1; i <= 65; i += 1) {
      const domain = i % 2 === 1 ? 'reader' : 'lineage'
      await commitForward(harness, generation, ++rid, makeUnit(`u${i}`, `value${i}`, domain))
    }
    const snap = harness.coordinator.getSnapshot(generation)
    expect(snap.past.filter((unit) => unit.domain === 'reader')).toHaveLength(32)
    expect(snap.past.filter((unit) => unit.domain === 'lineage')).toHaveLength(32)
    expect(snap.past.length + snap.future.length).toBe(64)
  })
})
