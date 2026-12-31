/**
 * G 按键清除·协调器集成测试（自 topic-history-eviction.test 拆件——该件保留
 * evictInSession 纯函数面）。三次准入与生命周期防线＋W7 返工新增负控：
 * F3 historyFault 锁在协调器执行/事务准入复核（已入队未提交登记拒绝终态、
 * 已提交账本仍同号核对）、F4 正向请求不可携带第二身份（结算身份=信封
 * originInstance）、F6 生产已接命令缺可信 deps fail-closed、F7 真实 reader
 * adapter 滞留 redo 顶的复活拒绝（计划变异 3 形态——拒绝表已登记＋可匹配
 * redo 顶＋重建条件原本满足，禁 deletedKeys 匹配器即真实重建一行）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  makeHarness,
  newSession,
  requestOf,
  setTopicHistoryFixtureDb,
  undoRequest
} from './topic-history-coordinator-fixtures'
import { currentProbeFolder, installProbeSession, probeScopePorts } from './topic-probe-source'
import { singleKindKey, type TopicEntityDeps, type TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'
import type { TopicHistoryDomain, TopicHistoryDomainAdapter, TopicHistoryDomainInput, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let rootDir: string
let db: SqliteDb

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-evict-coord-'))
  db = openDatabase(join(rootDir, 'evict.db'))
  migrate(db)
  db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
  setTopicHistoryFixtureDb(db)
})

afterEach(() => {
  db.close()
  rmSync(rootDir, { recursive: true, force: true })
})

function depUnit(
  unitId: string,
  deps: TopicEntityDeps,
  opts: { domain?: TopicHistoryDomain; sourceInstance?: string } = {}
): TopicHistoryUnit {
  const value = unitId.toUpperCase()
  const domain = opts.domain ?? 'reader'
  return {
    unitId,
    domain,
    scopeId: [domain === 'reader' ? 'paper-1' : 'folder-1'],
    command: `write-${unitId}`,
    ...(opts.sourceInstance === undefined ? {} : { sourceInstance: opts.sourceInstance }),
    entityDeps: deps,
    forward: { id: unitId, value, expectedValue: null },
    inverse: { undo: { id: unitId, value: null, expectedValue: value }, redo: { id: unitId, value, expectedValue: null } }
  }
}

function deps(...keys: TopicEntityKey[]): TopicEntityDeps {
  return { forward: keys, inverse: keys }
}

const paperP = singleKindKey('paper', 'paper-1')

describe('协调器集成：三次准入与生命周期防线', () => {
  it('已摘顶的撤销按现有 top/version 拒绝（零 SQL）；runner 层语义拒绝见 admit 挂起用例', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const doomed = depUnit('doomed', deps(singleKindKey('paper', 'doomed')))
    expect((await harness.coordinator.submit(generation, requestOf(1, doomed))).status).toBe('committed')
    expect(harness.coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', 'doomed')] }).status).toBe('evicted')
    harness.control.executions.length = 0
    // 顶已被清除：按现有 top 检查拒绝；同一匹配器在 runner 层对仍被持有的
    // selectedUnit 给出 history-entity-missing（见 admit 挂起用例）。
    const rejected = await harness.coordinator.submit(generation, undoRequest(2, 'doomed', harness.coordinator.getSnapshot(generation).version))
    expect(rejected).toMatchObject({ status: 'rejected', reason: 'history-top-conflict' })
    expect(harness.control.executions).toEqual([])
    expect(db.prepare('SELECT value FROM history_probe WHERE id = ?').get('doomed')).toEqual({ value: 'DOOMED' })
    expect(harness.coordinator.getSnapshot(generation).version).toBe(2)
  })

  it('同篇删除后新单元拒绝（会话内永久）；换代后同域单元可再提交', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    expect((await harness.coordinator.submit(generation, requestOf(1, depUnit('first', deps(singleKindKey('paper', 'doomed')))))).status).toBe('committed')
    harness.coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', 'doomed')] })
    const blocked = await harness.coordinator.submit(generation, requestOf(2, depUnit('second', deps(singleKindKey('paper', 'doomed')))))
    expect(blocked).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(harness.control.executions).toEqual(['forward:first'])
    // 换代（newSession）抛弃拒绝表：新代同域单元不再命中旧键
    const revived = await harness.coordinator.submit(newSession(harness), requestOf(3, depUnit('third', deps(singleKindKey('paper', 'doomed')))))
    expect(revived.status).toBe('committed')
  })

  it('expire-scope 后旧实例意图写前拒绝；新实例同篇单元可提交可撤销', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const oldUnit = depUnit('old-unit', deps(paperP), { sourceInstance: 'inst-old' })
    expect((await harness.coordinator.submit(generation, requestOf(1, oldUnit))).status).toBe('committed')
    harness.coordinator.evict(generation, { kind: 'expire-scope', domain: 'reader', keys: [singleKindKey('paper', 'paper-1')], closedInstance: 'inst-old' })
    // 旧实例迟到新意图：入队前拒绝（零 SQL）
    const late = await harness.coordinator.submit(generation, requestOf(2, depUnit('late-old', deps(paperP), { sourceInstance: 'inst-old' })))
    expect(late).toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
    // 新实例（同篇重开）单元可提交，且撤销成功——G 放行用例
    const newUnit = depUnit('new-unit', deps(paperP), { sourceInstance: 'inst-new' })
    expect((await harness.coordinator.submit(generation, requestOf(3, newUnit))).status).toBe('committed')
    // 清除事件曾推进版本：撤销按当前权威版本（旧单元 1 → 清除 2 → 新单元 3）；
    // 信封实例与 new-unit 登记来源实例等值（结算盖章沿用其声明值）
    const undone = await harness.coordinator.submit(generation, undoRequest(4, 'new-unit', 3, 'inst-new'))
    expect(undone.status).toBe('committed')
    expect(db.prepare('SELECT value FROM history_probe WHERE id = ?').get('new-unit')).toEqual({ value: null })
    // expire-scope 未登记永久键：无身份单元照常提交
    expect((await harness.coordinator.submit(generation, requestOf(5, depUnit('plain', deps(paperP))))).status).toBe('committed')
  })

  it('admit 挂起期间清除：放行后按拒绝终态零执行，不拿已摘单元执行', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const unit = depUnit('pending', deps(paperP))
    harness.control.gates.set(1, { resolve: () => undefined })
    const receipt = harness.coordinator.submit(generation, requestOf(1, unit))
    await Promise.resolve()
    harness.coordinator.evict(generation, { kind: 'delete-entities', keys: [paperP] })
    harness.control.gates.get(1)?.resolve()
    const response = await receipt
    expect(response).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(harness.control.executions).toEqual([])
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('事务内终检：结算单元可信 deps 命中已删键→拒绝并回滚零残留', async () => {
    const lateDepsAdapter: TopicHistoryDomainAdapter = {
      admit: async () => undefined,
      execute: (input: TopicHistoryDomainInput) => {
        const selected = input.selectedUnit as TopicHistoryUnit
        return {
          kind: 'committed' as const,
          committedWrite: {
            actualWrite: { unitId: selected.unitId, domain: 'reader', change: selected.forward },
            // 适配器事务内重建的可信 deps 揭示实体已删（栈内声明缺位）
            settlementUnit: { ...selected, entityDeps: { forward: [singleKindKey('paper', 'gone')], inverse: [] } }
          }
        }
      }
    }
    // [T6.3-B] 独立协调器同接来源门（requireCurrent 按本协调器独立取安装）
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'late-deps',
      domainAdapters: new Map([['reader', lateDepsAdapter]]),
      withTransaction: <T>(fn: () => T): T => db.transaction(fn)(),
      ...probeScopePorts(() => coordinator)
    })
    const generation = installProbeSession(coordinator, 'workspace-1')
    coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', 'gone')] })
    const response = await coordinator.submit(generation, requestOf(1, depUnit('sneaky', deps(paperP))))
    expect(response).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(db.prepare('SELECT value FROM history_probe WHERE id = ?').get('sneaky')).toBeUndefined()
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 0, past: [] })
  })

  it('publish 抛错：publishFault 冻结逆向，resumePublish 恢复后栈顶仍可执行', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    expect((await harness.coordinator.submit(generation, requestOf(1, depUnit('stay', deps(paperP))))).status).toBe('committed')
    expect((await harness.coordinator.submit(generation, requestOf(2, depUnit('kill', deps(singleKindKey('paper', 'kill')))))).status).toBe('committed')
    const throwing = harness.coordinator.subscribe(generation, () => {
      throw new Error('listener down')
    })
    expect(harness.coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', 'kill')] }).status).toBe('evicted')
    const version = harness.coordinator.getSnapshot(generation).version
    expect(await harness.coordinator.submit(generation, undoRequest(3, 'stay', version))).toMatchObject({ status: 'rejected', reason: 'publish-fault' })
    throwing.unsubscribe()
    expect(harness.coordinator.resumePublish(generation)).toEqual({ status: 'committed' })
    expect((await harness.coordinator.submit(generation, undoRequest(4, 'stay', version))).status).toBe('committed')
  })

  it('已提交同号核账与确认水位不清：清除后同号同载荷返原终态，ack 连续可用', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const unit = depUnit('settled', deps(singleKindKey('paper', 'kill')))
    expect((await harness.coordinator.submit(generation, requestOf(1, unit))).status).toBe('committed')
    harness.coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', 'kill')] })
    expect(harness.coordinator.queryRequest(generation, 1)).toMatchObject({ status: 'committed', committedVersion: 1 })
    expect(await harness.coordinator.submit(generation, requestOf(1, unit))).toMatchObject({ status: 'committed', committedVersion: 1 })
    expect(harness.coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    expect(harness.coordinator.queryRequest(generation, 1)).toMatchObject({ status: 'stale', reason: 'request-reclaimed' })
  })

  it('stale 代际清除零副作用；resolver 不可用返回 stale', () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    harness.coordinator.newSession('workspace-1')
    expect(harness.coordinator.evict(generation, { kind: 'delete-entities', keys: [paperP] }).status).toBe('stale')
    expect(harness.coordinator.evict('missing-gen', { kind: 'expire-scope', domain: 'reader', keys: [singleKindKey('paper', 'paper-1')], closedInstance: 'i' }).status).toBe('stale')
  })

  it('finalize 不解禁：定稿清史后已删键拒绝表保持，命中单元仍拒绝', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    expect((await harness.coordinator.submit(generation, requestOf(1, depUnit('base', deps(paperP))))).status).toBe('committed')
    harness.coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', 'kill')] })
    expect(harness.coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    const finalized = await harness.coordinator.submit(generation, {
      requestId: 2,
      source: currentProbeFolder(),
      finalize: { kind: 'finalize-folder', expectedHistoryVersion: harness.coordinator.getSnapshot(generation).version }
    })
    expect(finalized.status).toBe('committed')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
    // 定稿只清栈与重挂资格：拒绝表不解禁——命中已删键的新单元仍被拒
    const blocked = await harness.coordinator.submit(generation, requestOf(3, depUnit('after-finalize', deps(singleKindKey('paper', 'kill')))))
    expect(blocked).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(harness.control.executions).toEqual(['forward:base'])
  })
})
