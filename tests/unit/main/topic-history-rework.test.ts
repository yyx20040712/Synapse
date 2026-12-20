/** F-UNDOHIST-02：独立实现评审发现的事务、代际与确认水位反例。 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { TopicHistoryProjection } from '../../../src/renderer/shared/history/topic-history-projection'
import type { TopicHistoryDomainAdapter } from '../../../src/shared/history/topic-contract'
import {
  makeHarness,
  makeUnit,
  newSession,
  redoRequest,
  requestOf,
  setTopicHistoryFixtureDb,
  undoRequest
} from './topic-history-coordinator-fixtures'
import { installProbeSession, probeScopePorts } from './topic-probe-source'

let db: SqliteDb

beforeEach(() => {
  db = openDatabase(':memory:')
  db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
  setTopicHistoryFixtureDb(db)
})

afterEach(() => db.close())

function start(adapter: TopicHistoryDomainAdapter) {
  // [T6.3-B] 独立协调器同接来源门（requireCurrent 按本协调器独立取安装）
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'review',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: (callback) => db.transaction(callback)(),
    ...probeScopePorts(() => coordinator)
  })
  return { coordinator, generation: installProbeSession(coordinator, 'workspace') }
}

describe('W1 实现评审回归', () => {
  it('已写 SQL 后返回非提交结果仍由外层事务回滚', async () => {
    const { coordinator, generation } = start({
      admit: async () => undefined,
      // W7 返工 F6：合成测试夹具豁免口（手工造单元不硬迁可信 deps 契约）
      trustedDepsExempt: true as const,
      execute: () => {
        db.prepare('INSERT INTO history_probe VALUES (?, ?)').run('a', 'A')
        return { kind: 'failed', reason: 'adapter-failure', message: '失败', rolledBack: false }
      }
    })
    const response = await coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    expect(response).toMatchObject({ status: 'failed', currentVersion: 0 })
    expect(db.prepare('SELECT * FROM history_probe').all()).toEqual([])
  })

  it('逆写返回的实际端态用于重做准入', async () => {
    const { coordinator, generation } = start({
      admit: async () => undefined,
      // W7 返工 F6：合成测试夹具豁免口（手工造单元不硬迁可信 deps 契约）
      trustedDepsExempt: true as const,
      execute: ({ direction, selectedUnit }) => {
        if (!selectedUnit) throw new Error('缺少历史单元')
        const undo = direction === 'undo'
        const value = undo ? 'SQLite 实际撤销结果' : 'A'
        if (direction === 'redo') {
          const row = db.prepare('SELECT value FROM history_probe WHERE id = ?').get('a')
          if (!row || (row as { value: string }).value !== selectedUnit.inverse.redo.expectedValue) {
            return { kind: 'rejected', reason: 'stale' }
          }
        }
        db.prepare('INSERT OR REPLACE INTO history_probe VALUES (?, ?)').run('a', value)
        return {
          kind: 'committed',
          committedWrite: {
            actualWrite: { unitId: 'a', domain: 'reader', change: { value } },
            settlementUnit: undo
              ? { ...selectedUnit, inverse: { ...selectedUnit.inverse, redo: { expectedValue: value } } }
              : selectedUnit
          }
        }
      }
    })
    await coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    await coordinator.submit(generation, undoRequest(2, 'a', 1))
    expect(coordinator.getSnapshot(generation).future[0]?.inverse.redo.expectedValue)
      .toBe('SQLite 实际撤销结果')
    const redo = await coordinator.submit(generation, redoRequest(3, 'a', 2))
    expect(redo).toMatchObject({ status: 'committed', currentVersion: 3 })
    expect(db.prepare('SELECT value FROM history_probe').get()).toEqual({ value: 'A' })
  })

  it('领域端态冲突返回拒绝并保留实际库值及栈顶', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    db.prepare('UPDATE history_probe SET value = ? WHERE id = ?').run('较新的值', 'a')
    const undo = await harness.coordinator.submit(generation, undoRequest(2, 'a', 1))
    expect(undo).toMatchObject({ status: 'rejected', currentVersion: 1 })
    expect(db.prepare('SELECT value FROM history_probe').get()).toEqual({ value: '较新的值' })
    expect(harness.coordinator.getSnapshot(generation).past[0]?.unitId).toBe('a')
  })

  it('旧代通知和回执不能删除或冒充新代终态', async () => {
    const harness = makeHarness()
    const old = newSession(harness)
    const oldReceipt = await harness.coordinator.submit(old, requestOf(1, makeUnit('old', '旧')))
    // 新代请求按新代安装来源（精确映射——不沿用旧代上下文）
    const generation = newSession(harness, 'new')
    const projection = new TopicHistoryProjection()
    projection.rebind(harness.coordinator.getSnapshot(generation))
    const receipt = await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    projection.observeResponse(receipt)
    projection.applyEvent({ generation: old, version: 1, past: [], future: [] })
    projection.observeResponse({ ...oldReceipt, status: 'failed', currentGeneration: generation })
    expect(projection.queryRequest(1)).toMatchObject({ generation, status: 'committed' })
    expect(projection.acknowledgeThrough(1)).toBe(true)
  })

  it('异载荷拒绝不可确认，原终态可查询且促使投影重读', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const projection = new TopicHistoryProjection()
    projection.rebind(harness.coordinator.getSnapshot(generation))
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    const mismatch = await harness.coordinator.submit(generation, requestOf(1, makeUnit('b', 'B')))
    projection.observeResponse(mismatch)
    expect(projection.acknowledgeThrough(1)).toBe(false)
    projection.setResyncNeeded(() => projection.refresh(harness.coordinator.getSnapshot(generation)))
    projection.observeResponse(harness.coordinator.queryRequest(generation, 1))
    expect(projection.acknowledgeThrough(1)).toBe(true)
    expect(projection.nextUndo()?.unitId).toBe('a')
  })

  it('领域准入晚失败时保持已登记取消终态', async () => {
    let failAdmission!: (error: Error) => void
    const { coordinator, generation } = start({
      admit: () => new Promise((_resolve, reject) => { failAdmission = reject }),
      trustedDepsExempt: true as const,
      execute: () => { throw new Error('已取消的写入不得进入事务') }
    })
    const request = requestOf(1, makeUnit('a', 'A'))
    const result = coordinator.submit(generation, request)
    await Promise.resolve()
    coordinator.cancelRequest(generation, request)
    failAdmission(new Error('准入晚失败'))
    expect(await result).toMatchObject({ status: 'cancelled' })
    expect(coordinator.queryRequest(generation, 1).status).toBe('cancelled')
    expect((await coordinator.submit(generation, request)).status).toBe('cancelled')
  })

  it('发布再次失败仍冻结逆写，恢复后只执行一次逆写', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    let fail = true
    harness.coordinator.subscribe(generation, () => {
      if (fail) throw new Error('发布失败')
    })
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    harness.coordinator.resumePublish(generation)
    const blocked = await harness.coordinator.submit(generation, undoRequest(2, 'a', 1))
    expect(blocked).toMatchObject({ status: 'rejected', currentVersion: 1 })
    expect(db.prepare('SELECT value FROM history_probe').get()).toEqual({ value: 'A' })
    fail = false
    harness.coordinator.resumePublish(generation)
    const result = await harness.coordinator.submit(generation, undoRequest(3, 'a', 1))
    expect(result).toMatchObject({ status: 'committed', currentVersion: 2 })
    expect(harness.control.executions).toEqual(['forward:a', 'undo:a'])
  })

  it('调用端先投递第二号，再用原请求取消尚未到达的第一号', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const second = await harness.coordinator.submit(generation, requestOf(2, makeUnit('b', 'B')))
    expect(second.status).toBe('committed')
    expect(harness.coordinator.acknowledgeThrough(generation, 2)).toBe(false)
    const cancelled = harness.coordinator.cancelRequest(generation, requestOf(1, makeUnit('a', 'A')))
    expect(cancelled.status).toBe('cancelled')
    expect(harness.coordinator.acknowledgeThrough(generation, 2)).toBe(true)
    expect(db.prepare('SELECT id FROM history_probe').all()).toEqual([{ id: 'b' }])
  })
})
