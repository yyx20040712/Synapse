/**
 * W1 renderer 只读投影合约：只按同一代际连续推进，显式重绑新代并重置
 * 请求确认水位。本件不接 App 组合根或 IPC。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { TopicHistoryProjection } from '../../../src/renderer/shared/history/topic-history-projection'
import { makeHarness, makeUnit, newSession, setTopicHistoryFixtureDb } from './topic-history-coordinator-fixtures'

let db: SqliteDb

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db)
  db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
  setTopicHistoryFixtureDb(db)
})

afterEach(() => {
  db.close()
})

describe('W1 topic history projection', () => {
  it('投影忽略重复、倒序、跳号和旧代事件；换代重置确认水位', async () => {
    const projection = new TopicHistoryProjection()
    const harness = makeHarness()
    const generation = newSession(harness)
    projection.refresh(harness.coordinator.getSnapshot(generation))
    const resyncs: string[] = []
    projection.setResyncNeeded((source) => resyncs.push(source))
    projection.acknowledgeThrough(0)
    const oldGeneration = harness.coordinator.newSession('workspace-2').sessionGeneration
    projection.applyEvent({
      generation: oldGeneration,
      version: 1,
      past: [makeUnit('old', 'old')],
      future: []
    })
    projection.observeResponse({
      generation: oldGeneration,
      requestId: 1,
      status: 'committed',
      currentGeneration: oldGeneration,
      currentVersion: 1
    })
    expect(resyncs).toEqual([])
    expect(projection.snapshot?.generation).toBe(generation)
    expect(projection.snapshot?.version).toBe(0)
    expect(projection.queryRequest(1).status).toBe('unknown')

    projection.applyEvent({ generation, version: 2, past: [makeUnit('x', 'x')], future: [] })
    expect(resyncs).toEqual(['gap'])
    projection.refresh({ status: 'active', generation, version: 2, past: [], future: [makeUnit('b', 'B')], currentGeneration: generation, currentVersion: 2 })
    projection.applyEvent({ generation, version: 2, past: [makeUnit('repeat', 'r')], future: [] })
    projection.applyEvent({ generation, version: 1, past: [makeUnit('old-order', 'o')], future: [] })
    expect(projection.snapshot?.generation).toBe(generation)
    expect(projection.snapshot?.version).toBe(2)
    expect(projection.snapshot?.past).toEqual([])
    expect(projection.snapshot?.future).toEqual([makeUnit('b', 'B')])

    const response = {
      generation,
      requestId: 1,
      status: 'rejected' as const,
      reason: 'history-top-conflict',
      currentGeneration: generation,
      currentVersion: 3
    }
    projection.observeResponse(response)
    expect(resyncs).toEqual(['gap', 'response'])
    projection.refresh({ status: 'active', generation, version: 3, past: [makeUnit('b', 'B')], future: [], currentGeneration: generation, currentVersion: 3 })
    expect(projection.nextUndo()?.unitId).toBe('b')
    expect(projection.snapshot?.version).toBe(3)
    expect(projection.acknowledgeThrough(1)).toBe(true)
  })
  it('连续确认取已观察终态最大连续水位；unrecorded 不参与候选', async () => {
    const projection = new TopicHistoryProjection()
    const generation = 'generation:1'
    projection.rebind({
      status: 'active',
      generation,
      version: 0,
      past: [],
      future: [],
      currentGeneration: generation,
      currentVersion: 0
    })
    projection.observeResponse({
      generation,
      requestId: 2,
      status: 'committed',
      committedVersion: 1,
      currentGeneration: generation,
      currentVersion: 1
    })
    expect(projection.continuousAcknowledgementRequestId()).toBeNull()

    projection.observeResponse({
      generation,
      requestId: 1,
      status: 'rejected',
      reason: 'history-top-conflict',
      currentGeneration: generation,
      currentVersion: 1
    })
    projection.observeResponse({
      generation,
      requestId: 3,
      status: 'committed',
      committedVersion: 2,
      unrecorded: true,
      currentGeneration: generation,
      currentVersion: 2
    })
    expect(projection.continuousAcknowledgementRequestId()).toBe(2)
    expect(projection.acknowledgeThrough(2)).toBe(true)
    expect(projection.queryRequest(1).status).toBe('stale')
    expect(projection.queryRequest(2).status).toBe('stale')
    expect(projection.queryRequest(3).status).toBe('unknown')
  })

  it('refresh 不隐式切换代际，显式 rebind 后安装新代并清确认水位', async () => {
    const projection = new TopicHistoryProjection()
    const harness = makeHarness()
    const generation = newSession(harness)
    projection.rebind(harness.coordinator.getSnapshot(generation))
    projection.observeResponse({
      generation,
      requestId: 1,
      status: 'committed',
      currentGeneration: generation,
      currentVersion: 1
    })
    expect(projection.queryRequest(1)).toMatchObject({
      generation,
      currentGeneration: generation,
      currentVersion: 1,
      status: 'committed'
    })

    expect(projection.acknowledgeThrough(1)).toBe(true)
    expect(projection.queryRequest(1).status).toBe('stale')
    const nextGeneration = harness.coordinator.newSession('workspace-2').sessionGeneration
    const nextSnapshot = harness.coordinator.getSnapshot(nextGeneration)
    projection.refresh(nextSnapshot)
    expect(projection.snapshot?.generation).toBe(generation)
    expect(projection.acknowledgeThrough(1)).toBe(true)

    projection.rebind(nextSnapshot)
    expect(projection.snapshot?.generation).toBe(nextGeneration)
    expect(projection.queryRequest(1)).toMatchObject({
      generation: nextGeneration,
      currentGeneration: nextGeneration,
      currentVersion: 0,
      status: 'unknown'
    })
    expect(projection.acknowledgeThrough(1)).toBe(false)
  })

})
