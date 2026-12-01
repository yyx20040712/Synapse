/**
 * G 按键清除与拒绝复活测试（evictInSession 纯函数面；协调器集成在
 * topic-history-eviction-coordinator.test——W7 返工拆件）：delete-entities /
 * expire-scope 分型正反例、双侧稳定过滤、资格摘除、F6 类型化实体键匹配。
 * 服务级用例直接构造私有会话态。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { evictInSession, topicUnitRejectionReason } from '../../../src/main/services/history/topic-history-eviction'
import { TopicHistoryStack } from '../../../src/main/services/history/topic-history-stack'
import type { TopicRequestRecord, TopicSessionState } from '../../../src/main/services/history/topic-history-state'
import { setTopicHistoryFixtureDb } from './topic-history-coordinator-fixtures'
import type { TopicEntityDeps, TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'
import { entityKeySetId, singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { TopicHistoryDomain, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let rootDir: string
let db: SqliteDb

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-eviction-g-'))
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

function bareSession(input: {
  grants?: Array<{ unitId: string; unit: TopicHistoryUnit }>
  deletedKeys?: string[]
  expired?: Array<{ domain: TopicHistoryDomain; instance: string }>
}): TopicSessionState {
  const grants = new Map<string, { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }>()
  for (const grant of input.grants ?? []) {
    grants.set(grant.unitId, { anchor: { side: 'past', predecessorUnitId: null }, unit: grant.unit })
  }
  const expiredInstances = new Map<TopicHistoryDomain, Set<string>>()
  for (const item of input.expired ?? []) {
    expiredInstances.set(item.domain, new Set([item.instance]))
  }
  return {
    generation: 'gen-evict:1', active: true, version: 0, stack: new TopicHistoryStack(),
    requests: new Map<number, TopicRequestRecord>(), acknowledgedRequestId: 0,
    commandQueue: Promise.resolve(), domainQueues: new Map(), listeners: new Set(),
    publishFault: false, remountGrants: grants,
    deletedKeys: new Set(input.deletedKeys ?? []), expiredInstances
  }
}

function deps(...keys: TopicEntityKey[]): TopicEntityDeps {
  return { forward: keys, inverse: keys }
}

/** 按真实栈操作序播种：pushed 依序入 past；undone=从 pushed 尾部按撤销序
 *  弹入 future（future[0]=最后撤销项——栈不变量约束下的可达状态）。 */
function seedStack(session: TopicSessionState, pushed: TopicHistoryUnit[], undone: TopicHistoryUnit[]): void {
  for (const unit of pushed) session.stack.pushForward(unit)
  for (const unit of undone) session.stack.settleUndo(unit)
}

const paperP = singleKindKey('paper', 'paper-1')

describe('evictInSession：delete-entities', () => {
  it('双侧夹杂稳定过滤：保序、不清无关项、version+1、同步发布', () => {
    const session = bareSession({})
    const keepA = depUnit('keep-a', deps(paperP))
    const killB = depUnit('kill-b', deps(singleKindKey('paper', 'doomed')))
    const keepC = depUnit('keep-c', deps(paperP))
    const killD = depUnit('kill-d', deps(singleKindKey('paper', 'doomed')))
    seedStack(session, [keepA, killB, keepC, killD], [killD, keepC])
    const events: number[] = []
    session.listeners.add((event) => events.push(event.version))
    const outcome = evictInSession(session, { kind: 'delete-entities', keys: [singleKindKey('paper', 'doomed')] })
    expect(outcome.status).toBe('evicted')
    expect(outcome.removedPastUnitIds).toEqual(['kill-b'])
    expect(outcome.removedFutureUnitIds).toEqual(['kill-d'])
    const snapshot = session.stack.snapshot()
    expect(snapshot.past.map((unit) => unit.unitId)).toEqual(['keep-a'])
    expect(snapshot.future.map((unit) => unit.unitId)).toEqual(['keep-c'])
    expect(session.version).toBe(1)
    expect(events).toEqual([1])
    // 永久拒绝键已登记；账本/水位字段不动
    expect(session.deletedKeys.size).toBe(1)
    expect(session.acknowledgedRequestId).toBe(0)
    expect(session.lastFinalizedVersion).toBeUndefined()
  })

  it('相同裸 id 不同 kind 不相交；方向任一端命中即整单元移除；合成边端点键无库行也命中', () => {
    const session = bareSession({})
    const paperUnit = depUnit('u-paper', deps(singleKindKey('paper', 'x')))
    const folderUnit = depUnit('u-folder', deps(singleKindKey('folder', 'x')), { domain: 'lineage' })
    const oneSided = depUnit('u-one-sided', { forward: [singleKindKey('paper', 'a')], inverse: [singleKindKey('paper', 'b')] })
    const edgeUnit = depUnit('u-edge', deps({ kind: 'edge-pair', fromNode: 'n1', toNode: 'n2' }, singleKindKey('node', 'n2')))
    seedStack(session, [paperUnit, folderUnit, oneSided, edgeUnit], [])
    const outcome = evictInSession(session, { kind: 'delete-entities', keys: [singleKindKey('folder', 'x'), singleKindKey('paper', 'b'), singleKindKey('node', 'n2')] })
    expect(outcome.removedPastUnitIds).toEqual(['u-folder', 'u-one-sided', 'u-edge'])
    expect(session.stack.snapshot().past.map((unit) => unit.unitId)).toEqual(['u-paper'])
  })

  it('命中资格不在栈也摘除并推进版本；无关资格保留；重复事件无第二次副作用', () => {
    const grantUnit = depUnit('grant-hit', deps(singleKindKey('paper', 'doomed')))
    const keepGrant = depUnit('grant-keep', deps(paperP))
    const session = bareSession({ grants: [{ unitId: 'grant-hit', unit: grantUnit }, { unitId: 'grant-keep', unit: keepGrant }] })
    const events: number[] = []
    session.listeners.add((event) => events.push(event.version))
    const first = evictInSession(session, { kind: 'delete-entities', keys: [singleKindKey('paper', 'doomed')] })
    expect(first).toMatchObject({ status: 'evicted', removedGrantIds: ['grant-hit'], removedPastUnitIds: [] })
    expect(session.version).toBe(1)
    expect(events).toEqual([1])
    expect(session.remountGrants.has('grant-keep')).toBe(true)
    // 同因重复：键已登记、栈/资格零变化——不再推进版本、不再发布
    expect(evictInSession(session, { kind: 'delete-entities', keys: [singleKindKey('paper', 'doomed')] })).toMatchObject({ status: 'unchanged', version: 1 })
    expect(events).toEqual([1])
  })

  it('零命中仅登记拒绝键不推进版本；finalize 不解禁已登记键', () => {
    const session = bareSession({})
    const outcome = evictInSession(session, { kind: 'delete-entities', keys: [singleKindKey('paper', 'ghost')] })
    expect(outcome.status).toBe('evicted')
    expect(outcome.version).toBe(0)
    expect(session.deletedKeys.has(entityKeySetId(singleKindKey('paper', 'ghost')))).toBe(true)
    // finalize 不触碰拒绝表：登记后匹配器仍拒绝（协调器级 finalize 用例另验）
    expect(topicUnitRejectionReason(session, depUnit('late', deps(singleKindKey('paper', 'ghost'))))).toBe('history-entity-missing')
  })
})

describe('evictInSession：expire-scope 分型', () => {
  it('按来源实例身份等值清除双侧并摘资格，不登记永久实体键；缺身份单元保守不命中', () => {
    const session = bareSession({})
    const oldMove = depUnit('old-move', deps(paperP), { sourceInstance: 'inst-old' })
    const noIdentity = depUnit('no-identity', deps(paperP))
    const oldGrant = depUnit('old-grant', deps(paperP), { sourceInstance: 'inst-old' })
    const oldFuture = depUnit('old-future', deps(paperP), { sourceInstance: 'inst-old' })
    seedStack(session, [oldMove, noIdentity, oldFuture], [oldFuture])
    session.remountGrants.set('old-grant', { anchor: { side: 'past', predecessorUnitId: null }, unit: oldGrant })
    const outcome = evictInSession(session, { kind: 'expire-scope', domain: 'reader', keys: [paperP], closedInstance: 'inst-old' })
    expect(outcome).toMatchObject({
      status: 'evicted',
      removedPastUnitIds: ['old-move'],
      removedFutureUnitIds: ['old-future'],
      removedGrantIds: ['old-grant']
    })
    expect(session.version).toBe(1)
    expect(session.expiredInstances.get('reader')?.has('inst-old')).toBe(true)
    // 不登记任何永久实体键
    expect(session.deletedKeys.size).toBe(0)
    // 缺来源身份的既有单元保守不命中、原序保留
    expect(session.stack.snapshot().past.map((unit) => unit.unitId)).toEqual(['no-identity'])
    // 同因重复零第二次副作用
    expect(evictInSession(session, { kind: 'expire-scope', domain: 'reader', keys: [paperP], closedInstance: 'inst-old' })).toMatchObject({ status: 'unchanged', version: 1 })
  })

  it('域限定：lineage 域边界不清 reader 域单元', () => {
    const session = bareSession({})
    const readerUnit = depUnit('reader-unit', deps(paperP), { sourceInstance: 'inst-old' })
    seedStack(session, [readerUnit], [])
    const outcome = evictInSession(session, { kind: 'expire-scope', domain: 'lineage', keys: [singleKindKey('graph', 'folder-1')], closedInstance: 'inst-old' })
    expect(outcome.status).toBe('evicted')
    expect(outcome.removedPastUnitIds).toEqual([])
    expect(session.stack.snapshot().past.map((unit) => unit.unitId)).toEqual(['reader-unit'])
    expect(session.expiredInstances.get('lineage')?.has('inst-old')).toBe(true)
    expect(session.expiredInstances.get('reader')?.has('inst-old')).toBeFalsy()
  })

  it('F6：作用域命中走类型化实体键（entityDeps 相交）——scopeId 序列不参与匹配（裸序列比较的漏清反例形态）', () => {
    const session = bareSession({})
    // 真实 W3 形态：lineage 单元 deps=graph(F)+node(n)；scopeId 数组形与作用域
    // 键的物化形态不同源（Q6——scope 物化为 graph 键，不做第二种清除算法）
    const typedUnit = depUnit('typed-hit', deps(singleKindKey('graph', 'folder-1'), singleKindKey('node', 'n-1')), {
      domain: 'lineage', sourceInstance: 'inst-old'
    })
    ;(typedUnit as unknown as { scopeId: string[] }).scopeId = ['decoy-scope'] // 单元 scopeId 不等于作用域——类型化命中不受影响
    const otherGraph = depUnit('other-graph', deps(singleKindKey('graph', 'folder-2'), singleKindKey('node', 'n-2')), {
      domain: 'lineage', sourceInstance: 'inst-old'
    })
    const noDeps = depUnit('no-deps', deps(paperP), { domain: 'lineage', sourceInstance: 'inst-old' })
    ;(noDeps as unknown as { scopeId: string[] }).scopeId = ['folder-1'] // 裸 scopeId 相等但缺可信 deps——保守不命中
    seedStack(session, [typedUnit, otherGraph, noDeps], [])
    const outcome = evictInSession(session, {
      kind: 'expire-scope', domain: 'lineage', keys: [singleKindKey('graph', 'folder-1')], closedInstance: 'inst-old'
    })
    // 仅 graph(F) 键命中的单元被清；其他 graph 键与缺可信 deps 的单元原序保留
    expect(outcome).toMatchObject({ status: 'evicted', removedPastUnitIds: ['typed-hit'] })
    expect(session.stack.snapshot().past.map((unit) => unit.unitId)).toEqual(['other-graph', 'no-deps'])
  })
})
