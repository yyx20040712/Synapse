/**
 * W7 返工防线负控（自 topic-history-eviction-coordinator.test 拆件——该件保留
 * G 协调器集成 describe）。F3 historyFault 锁三面复核＋F3 残留（r2）和解/重挂
 * 队列起步锁守卫、F4 双身份拒绝、F6 事务内检查可信依赖
 * （实际写后结算单元／替换单元缺 deps 即拒绝、已写 SQL 回滚；全依赖正例同一写入
 * 提交并替换）、F7 真实 reader adapter 滞留 redo 顶复活拒绝（计划 §三.3 变异
 * 形态——禁 deletedKeys 匹配器即真实重建一行）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { runTopicDomain } from '../../../src/main/services/history/topic-history-domain-runner'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { TopicHistoryStack } from '../../../src/main/services/history/topic-history-stack'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createDeferredResponse, type TopicRequestRecord, type TopicSessionState } from '../../../src/main/services/history/topic-history-state'
import {
  makeHarness,
  newSession,
  requestOf,
  setTopicHistoryFixtureDb,
  createProbeAdapter,
  type ProbeControl
} from './topic-history-coordinator-fixtures'
import { singleKindKey, entityKeySetId, type TopicEntityDeps, type TopicEntityKey } from '../../../src/shared/history/topic-entity-deps'
import { topicHistoryRequestSchema } from '../../../src/shared/history/topic-isolation-surface'
import {
  PROBE_ORIGIN_INSTANCE,
  REAL_MAIN_FOLDER_ID,
  currentProbeFolder,
  installProbeSession,
  probeFolderPorts,
  probeScopePorts
} from './topic-probe-source'
import type { TopicHistoryDomain, TopicHistoryDomainAdapter, TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let rootDir: string
let db: SqliteDb

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-rework-guards-'))
  db = openDatabase(join(rootDir, 'guards.db'))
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

/** F7 私有会话（计划 §三.3 明示形态——拒绝表已登记＋滞留 redo 顶；不向生产
 *  导出，仅本测试构造栈/账本态）。 */
function privateSession(input: {
  deletedKeyIds?: string[]
  redoTop: TopicHistoryUnit
  version: number
}): TopicSessionState {
  const stack = new TopicHistoryStack()
  stack.settleUndo(input.redoTop)
  return {
    generation: 'f7-private:1', active: true, version: input.version, stack,
    requests: new Map<number, TopicRequestRecord>(), acknowledgedRequestId: input.version,
    commandQueue: Promise.resolve(), domainQueues: new Map(), listeners: new Set(),
    publishFault: false, remountGrants: new Map(),
    deletedKeys: new Set(input.deletedKeyIds ?? []), expiredInstances: new Map()
  }
}

describe('W7 返工防线（F3/F4/F6/F7）', () => {
  it('F3：锁置位后已入队未提交的请求登记拒绝终态（零 SQL）；已提交账本仍可同号核对', async () => {
    const latch = { value: false }
    const control: ProbeControl = { gates: new Map(), executions: [], transactionErrors: [] }
    // [T6.3-B] 独立协调器同接来源门（requireCurrent 按本协调器独立取安装）
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'f3-lock',
      domainAdapters: new Map([['reader', createProbeAdapter(control)]]),
      withTransaction: <T>(fn: () => T): T => db.transaction(fn)(),
      isHistoryFaulted: () => latch.value,
      ...probeScopePorts(() => coordinator)
    })
    const generation = installProbeSession(coordinator, 'workspace-1')
    // 已提交事实先成立（请求 1 committed）
    const settled = depUnit('settled', deps(paperP))
    expect((await coordinator.submit(generation, requestOf(1, settled))).status).toBe('committed')
    // 请求 2 已入队（admit 挂起=未提交未执行）
    control.gates.set(2, { resolve: () => undefined })
    const queued = coordinator.submit(generation, requestOf(2, depUnit('queued', deps(paperP))))
    // 微任务深度固定：等 runner 任务到达 admit 挂起（真 resolve 已装入门对象）
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    // 锁置位（evict 一致性故障同型 latch——bootstrap markHistoryFault 语义）
    latch.value = true
    control.gates.get(2)?.resolve()
    // 审核反例形态：锁后已排队请求不得 committed——登记拒绝终态、零 SQL
    const response = await queued
    expect(response).toMatchObject({ status: 'rejected', reason: 'history-fault' })
    expect(control.executions).toEqual(['forward:settled'])
    expect(db.prepare('SELECT value FROM history_probe WHERE id = ?').get('queued')).toBeUndefined()
    expect(coordinator.queryRequest(generation, 2)).toMatchObject({ status: 'rejected', reason: 'history-fault' })
    // 锁定期新请求：未登记拒绝（unrecorded）
    const fresh = await coordinator.submit(generation, requestOf(3, depUnit('fresh', deps(paperP))))
    expect(fresh).toMatchObject({ status: 'rejected', reason: 'history-fault', unrecorded: true })
    expect(coordinator.queryRequest(generation, 3).status).toBe('unknown')
    // 已提交账本仍可同号核对：原 committed 事实照常返回
    expect(await coordinator.submit(generation, requestOf(1, settled))).toMatchObject({ status: 'committed', committedVersion: 1 })
    expect(coordinator.acknowledgeThrough(generation, 1)).toBe(true)
  })

  it('F3：admit 持有期的意图在放行后按锁拒绝（执行面复核——非只包新 submit）', async () => {
    const latch = { value: false }
    let releaseAdmit!: () => void
    const admitHold = new Promise<void>((resolve) => { releaseAdmit = resolve })
    const writeSpy = { calls: 0 }
    const adapter: TopicHistoryDomainAdapter = {
      admit: async () => { await admitHold },
      execute: () => {
        writeSpy.calls += 1
        return { kind: 'noop', reason: 'unchanged' }
      }
    }
    // [T6.3-B] 独立协调器同接来源门（requireCurrent 按本协调器独立取安装）
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'f3-admit',
      domainAdapters: new Map([['reader', adapter]]),
      withTransaction: <T>(fn: () => T): T => db.transaction(fn)(),
      isHistoryFaulted: () => latch.value,
      ...probeScopePorts(() => coordinator)
    })
    const generation = installProbeSession(coordinator, 'workspace-1')
    const receipt = coordinator.submit(generation, requestOf(1, depUnit('held', deps(paperP))))
    await Promise.resolve()
    latch.value = true // 锁置位（admit 仍持有）
    releaseAdmit()
    expect(await receipt).toMatchObject({ status: 'rejected', reason: 'history-fault' })
    expect(writeSpy.calls).toBe(0)
  })

  it('F4：正向请求不可携带第二身份——strict schema 拒绝；结算身份=信封 originInstance 且 expire 该身份命中', async () => {
    // schema 层：正向 draft 携带 sourceInstance=请求不可携带，strict 拒绝
    // [批二 C4] 载荷样本换保留成员 edge-label（保留成员信封同受 strict 第二身份拒绝）
    // [裁决 2026-12-18] 除此被测字段外完全有效（真实 edge-label 载荷；source 独立
    // 字面量不依赖夹具安装态），并以同件补正对照证明拒绝归因：删去单元第二身份
    // 即被接受——排除其他缺失主键的提前遮蔽，不只认 false。
    const twoIdentityDraft = {
      requestId: 1,
      originInstance: 'inst-a',
      source: { workspaceId: 'workspace-1', generation: 'schema-f4:1', folderId: 'folder-1', folderEpoch: 0 },
      unit: {
        unitId: 'u-two-id', domain: 'lineage', scopeId: ['folder-1'], command: 'edge-label',
        sourceInstance: 'inst-b',
        forward: {
          kind: 'edge-label', workspaceId: 'workspace-1', folderId: 'folder-1', edgeId: 'e-1',
          expected: { id: 'e-1', fromNode: 'n', toNode: 'n2', label: '原', dashed: false, color: '#1e3a8a', via: null, fromAnchor: null, toAnchor: null },
          label: '新'
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    expect(topicHistoryRequestSchema.safeParse(twoIdentityDraft).success).toBe(false)
    // 同件补正对照：仅删去被测坏字段——omit 后 sourceInstance 对成员 strict 是
    // 未知键，显式 undefined 键仍拒，须真正解构移除；其余字段不动即被接受。
    const { sourceInstance: secondIdentity, ...envelopeUnit } = twoIdentityDraft.unit
    void secondIdentity
    expect(topicHistoryRequestSchema.safeParse({ ...twoIdentityDraft, unit: envelopeUnit }).success).toBe(true)
    // 协调器层：信封与单元字段并存两个身份时，结算以已校验信封为准
    const harness = makeHarness()
    const generation = newSession(harness)
    const twoIdentity = depUnit('two-id', deps(singleKindKey('graph', 'folder-1')), { domain: 'lineage', sourceInstance: 'inst-b' })
    // [T6.3-B] 信封来源补齐；信封/单元双身份并存的原负例构造不改（结算以信封为准）
    expect((await harness.coordinator.submit(generation, { requestId: 1, originInstance: 'inst-a', source: currentProbeFolder(), unit: twoIdentity })).status).toBe('committed')
    expect(harness.coordinator.getSnapshot(generation).past[0]?.sourceInstance).toBe('inst-a')
    // expire 信封身份命中清除；第二字段身份不是登记身份
    const outcome = harness.coordinator.evict(generation, { kind: 'expire-scope', domain: 'lineage', keys: [singleKindKey('graph', 'folder-1')], closedInstance: 'inst-a' })
    expect(outcome).toMatchObject({ status: 'evicted', removedPastUnitIds: ['two-id'] })
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  /** F6 真事务格：gap＝去掉可信 deps 的位置（undefined＝全依赖正例）；三行共用同一适配器与同一写入。 */
  const trustedDepsGapCases: readonly {
    title: string; gap: 'settlement' | 'dependency' | undefined; status: 'rejected' | 'committed'
  }[] = [
    { title: '实际写后结算单元缺可信 deps', gap: 'settlement', status: 'rejected' },
    { title: '实际写后替换单元缺可信 deps', gap: 'dependency', status: 'rejected' },
    { title: '结算单元与替换单元全带可信 deps（正例）', gap: undefined, status: 'committed' }
  ]

  it.each(trustedDepsGapCases)('F6 真事务：$title→$status', async ({ gap, status }) => {
    // 局部夹具：base 经现有探针适配器入栈；replace 请求同样由现有探针适配器真实写探针
    // 行并给出带可信 deps 的结算单元，这里只追加「替换 base」的 dependencyUnits（base 的
    // 撤销期望端态改指事务内实读的探针行值，deps 沿用栈内可信值），再在 gap 处去掉 deps
    // ——三行唯一差异＝缺 deps 的位置。
    const control: ProbeControl = { gates: new Map(), executions: [], transactionErrors: [] }
    const probe = createProbeAdapter(control)
    const seen: unknown[] = []
    const dropDeps = (unit: TopicHistoryUnit, target: 'settlement' | 'dependency'): TopicHistoryUnit => {
      if (gap !== target) return unit
      const copy = { ...unit }
      delete copy.entityDeps
      return copy
    }
    const adapter: TopicHistoryDomainAdapter = {
      admit: probe.admit,
      execute: (input) => {
        const result = probe.execute(input)
        if (result.kind !== 'committed' || input.command !== 'replace') return result
        const base = input.relatedUnits[0] as TopicHistoryUnit
        const actual = (db.prepare('SELECT value FROM history_probe WHERE id = ?').get(base.unitId) as { value: string }).value
        seen.push(db.prepare('SELECT value FROM history_probe WHERE id = ?').get(input.unitId))
        return {
          ...result,
          committedWrite: {
            ...result.committedWrite,
            settlementUnit: dropDeps(result.committedWrite.settlementUnit, 'settlement'),
            dependencyUnits: [dropDeps(
              { ...base, inverse: { ...base.inverse, undo: { ...base.inverse.undo, expectedValue: actual } } },
              'dependency'
            )]
          }
        }
      }
    }
    // [T6.3-B] 独立协调器同接来源门（requireCurrent 按本协调器独立取安装）
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'f6-real-tx',
      domainAdapters: new Map([['reader', adapter]]),
      withTransaction: <T>(fn: () => T): T => db.transaction(fn)(),
      ...probeScopePorts(() => coordinator)
    })
    const generation = installProbeSession(coordinator, 'workspace-1')
    expect((await coordinator.submit(generation, requestOf(1, depUnit('base', deps(paperP))))).status).toBe('committed')
    const before = coordinator.getSnapshot(generation)
    // 历史之外的端态变化：base 的撤销期望（BASE）不再等于实际行——替换据此改指，替换
    // 是否生效因此可观察
    db.prepare('UPDATE history_probe SET value = ? WHERE id = ?').run('BASE-ext', 'base')
    const response = await coordinator.submit(generation, requestOf(2, { ...depUnit('replace', deps(paperP)), command: 'replace' }))
    // replace 的探针行在事务内已实际写入并可见（去掉 deps 之前回读）
    expect(seen).toEqual([{ value: 'REPLACE' }])
    if (status === 'rejected') {
      // 拒绝：已写 SQL 随外层事务回滚零残留；历史版本与原单元（base 仍期望 BASE）不变
      expect(response).toMatchObject({ status, reason: 'trusted-deps-missing' })
      expect(db.prepare('SELECT id, value FROM history_probe ORDER BY id').all()).toEqual([{ id: 'base', value: 'BASE-ext' }])
      expect(coordinator.getSnapshot(generation)).toEqual(before)
      expect(before.past[0]?.inverse.undo).toMatchObject({ expectedValue: 'BASE' })
      return
    }
    // 正例：同一写入提交——SQL 落库、版本推进、base 被改指替换单元原位替换
    expect(response).toMatchObject({ status, committedVersion: 2 })
    expect(db.prepare('SELECT id, value FROM history_probe ORDER BY id').all()).toEqual([
      { id: 'base', value: 'BASE-ext' },
      { id: 'replace', value: 'REPLACE' }
    ])
    const after = coordinator.getSnapshot(generation)
    expect(after.past.map((unit) => unit.unitId)).toEqual(['base', 'replace'])
    expect(after.past[0]?.inverse.undo).toMatchObject({ expectedValue: 'BASE-ext' })
    expect(after.past.map((unit) => unit.entityDeps !== undefined)).toEqual([true, true])
  })

  it('F7：真实 reader adapter＋拒绝表已登记＋滞留可匹配 redo 顶——基线零写拒绝（禁 deletedKeys 匹配器即真实重建一行）', async () => {
    const repos: Repos = createRepos(db)
    const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })
    // [T6.3-B] 实库来源门接线（requireCurrent 按本协调器独立取安装）
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'f7-real',
      domainAdapters: new Map([['reader', adapter]]),
      withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
      ...probeFolderPorts(repos, () => coordinator)
    })
    const generation = installProbeSession(coordinator, 'default', REAL_MAIN_FOLDER_ID)
    // 存活父篇
    db.prepare(
      "INSERT INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id) VALUES ('p-f7', 'f/p-f7.pdf', 'sha-f7', 'F7 父篇', 't', 't', '__main__')"
    ).run()
    // 真实正向：annotation-create（echo 落库，单元入 past）
    const created = await coordinator.submit(generation, {
      requestId: 1,
      // [T6.3-B] 信封实例与撤销信封同值——结算盖章与逆向实例等值核通过
      originInstance: PROBE_ORIGIN_INSTANCE,
      source: currentProbeFolder(),
      unit: {
        unitId: 'u-f7', domain: 'reader', scopeId: ['p-f7'], command: 'annotation-create',
        forward: {
          kind: 'annotation-create', workspaceId: 'default', paperId: 'p-f7',
          input: {
            page: 0, kind: 'highlight', color: 'yellow', quoteText: 'F7 锚',
            prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
            rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: '原始'
          }
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    })
    expect(created.status).toBe('committed')
    const committedUnit = created.settledUnit!
    expect(committedUnit.entityDeps).toBeDefined()
    // 真实撤销：批注缺席（行删除），create 单元滞留 redo 顶
    const undone = await coordinator.submit(generation, {
      requestId: 2, direction: 'undo' as const, expectedUnitId: 'u-f7',
      originInstance: PROBE_ORIGIN_INSTANCE,
      source: currentProbeFolder(),
      expectedHistoryVersion: coordinator.getSnapshot(generation).version
    })
    expect(undone.status).toBe('committed')
    const redoTop = undone.settledUnit!
    expect(db.prepare('SELECT COUNT(*) c FROM annotations WHERE paper_id = ?').get('p-f7')).toEqual({ c: 0 })
    // 私有会话注入：拒绝表已登记（paper+原批注键）＋滞留 redo 顶＋当前版本
    const session = privateSession({
      deletedKeyIds: [
        entityKeySetId(singleKindKey('paper', 'p-f7')),
        entityKeySetId(singleKindKey('annotation', (redoTop.inverse.redo as { annotation: { id: string } }).annotation.id))
      ],
      redoTop,
      version: 2
    })
    const request: TopicHistoryRequest = {
      // [T6.3-B] 已关 tab 的冻结重做信封携带原来源与实例；本例准入拒绝（拒绝表
      // 命中）先于来源核，信封值不被消费——按信封身份如实构造
      requestId: 3, direction: 'redo', expectedUnitId: 'u-f7', expectedHistoryVersion: 2,
      originInstance: PROBE_ORIGIN_INSTANCE, source: currentProbeFolder()
    }
    const record: TopicRequestRecord = { request, status: 'accepted', response: createDeferredResponse() }
    session.requests.set(3, record)
    // 领域 runner 直驱（私有 session＋真实 adapter＋真实 SQLite 事务）
    void runTopicDomain(
      { getActive: () => session, domainAdapters: new Map([['reader', adapter]]), withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn) },
      session, record, 'reader', redoTop
    )
    const response = await record.response.promise
    // 基线：拒绝表已登记——拒绝终态、零重建（insert=0）
    expect(response).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(db.prepare('SELECT COUNT(*) c FROM annotations WHERE paper_id = ?').get('p-f7')).toEqual({ c: 0 })
    expect(session.stack.snapshot().future.map((u) => u.unitId)).toEqual(['u-f7']) // 顶未动
    expect(session.version).toBe(2)
  })

  it('F3 残留（r2）：锁置位后已入队未提交的重挂请求在 commandQueue 起步登记拒绝终态（零 SQL、版本不动、past 不回插）', async () => {
    const latch = { value: false }
    const repos: Repos = createRepos(db)
    const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })
    // [T6.3-B] 实库来源门接线：和解分支须过 C/整栈归属/原件实例核（按本协调器独立取安装）
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'f3-remount',
      domainAdapters: new Map([['reader', adapter]]),
      withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
      reconcileJudge: createReaderTextReconcileJudge(),
      isHistoryFaulted: () => latch.value,
      ...probeFolderPorts(repos, () => coordinator)
    })
    const generation = installProbeSession(coordinator, 'default', REAL_MAIN_FOLDER_ID)
    db.prepare(
      "INSERT INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id) VALUES ('p-f3r', 'f/p-f3r.pdf', 'sha-f3r', 'F3 残留父篇', 't', 't', '__main__')"
    ).run()
    const row = repos.annotations.insert('p-f3r', {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: 'F3 残留锚',
      prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: 'A'
    })
    // W4 comment 保存单元入 past（version 1；forward.before='A'/after='B'）
    const saved = await coordinator.submit(generation, topicHistoryRequestSchema.parse({
      requestId: 1,
      originInstance: 'tab-f3r',
      // [T6.3-B] 顶层来源 C（strict 必填——和解原件实例等值核按本信封登记）
      source: currentProbeFolder(),
      unit: {
        unitId: 'u-f3r', domain: 'reader', scopeId: ['p-f3r'], command: 'annotation-comment-save',
        forward: {
          kind: 'annotation-comment-save', workspaceId: 'default', paperId: 'p-f3r',
          annotationId: row.id, before: row, after: { ...row, comment: 'B' }
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }))
    expect(saved.status).toBe('committed')
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    // 局部撤销文字实写回 'A'（恰一次 SQLite 逆写先落库）→ 完全抵消：单元移栈
    // ＋重挂资格登记（version 2，past 清空）
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    const removed = await coordinator.submit(generation, topicHistoryRequestSchema.parse({
      requestId: 2,
      // [T6.3-B] 和解信封：来源 C＋原件实例（与保存正向盖章的 tab-f3r 等值）
      originInstance: 'tab-f3r',
      source: currentProbeFolder(),
      reconcile: {
        kind: 'text-local-reconcile', workspaceId: 'default', paperId: 'p-f3r',
        annotationId: row.id, relatedUnitId: 'u-f3r', source: 'local-undo',
        actualEndRow: { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' },
        expectedHistoryVersion: 1
      }
    }))
    expect(removed.status).toBe('committed')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 2, past: [], future: [] })
    // 局部重做实写回 'B' → 重挂请求 accepted（入账本入 commandQueue）后同步置锁
    repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
    const remountRequest = topicHistoryRequestSchema.parse({
      requestId: 3,
      // [T6.3-B] 重挂信封同规则（锁面在队列起步，信封不进结算核）
      originInstance: 'tab-f3r',
      source: currentProbeFolder(),
      reconcile: {
        kind: 'text-local-reconcile', workspaceId: 'default', paperId: 'p-f3r',
        annotationId: row.id, relatedUnitId: 'u-f3r', source: 'local-redo',
        actualEndRow: { ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' },
        expectedHistoryVersion: 2,
        remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
      }
    })
    const receipt = coordinator.submit(generation, remountRequest)
    latch.value = true // 置锁同步先于队列任务执行体（微任务起步）
    const response = await receipt
    // 审核反例形态：锁后重挂不得 committed——拒绝终态、版本不动、past 不回插
    expect(response).toMatchObject({ status: 'rejected', reason: 'history-fault' })
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 2, past: [], future: [] })
    // 已登记账本的同号核对不受锁影响（与 r1 F3 口径一致）：同号同载荷返回原拒
    // 绝终态，不再执行、零二次副作用
    expect(await coordinator.submit(generation, remountRequest)).toMatchObject({ status: 'rejected', reason: 'history-fault' })
    expect(coordinator.queryRequest(generation, 3)).toMatchObject({ status: 'rejected', reason: 'history-fault' })
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 2, past: [], future: [] })
  })
})
