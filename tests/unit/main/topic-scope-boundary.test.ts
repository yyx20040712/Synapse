/**
 * W7d/R3 关页作用域边界测试（真实 SQLite 端口：探针库＋真实协调器＋真实边界
 * 服务）。覆盖：commit 只清旧 reader 域双侧（来源实例等值；跨图 lineage 域不
 * 动）、来源实例等值不误清新实例单元、grant 经真实 reconcile removed 资格摘除
 * （重挂拒绝）、同 boundaryId 丢回执核账补发与重复 commit 幂等（不删后来同篇
 * 新单元）、未 commit 零清（单相无 cancel 相位）、workspace/换代 stale、
 * historyFault 锁 failed、runner 准入接线（旧实例迟到正向/逆向意图 history-
 * instance-expired 拒绝零写；结算面登记 sourceInstance）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import type { TopicScopeBoundaryRequest } from '../../../src/shared/history/topic-scope-boundary'
import {
  createProbeAdapter,
  makeUnit,
  setTopicHistoryFixtureDb,
  type Harness,
  type ProbeControl
} from './topic-history-coordinator-fixtures'
import type { TopicHistoryRequest, TextLocalReconcileJudge } from '../../../src/shared/history/topic-contract'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { singleKindKey, type TopicEntityDeps } from '../../../src/shared/history/topic-entity-deps'

let rootDir: string
let db: SqliteDb

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-scope-boundary-'))
  db = openDatabase(join(rootDir, 'boundary.db'))
  migrate(db)
  db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
  setTopicHistoryFixtureDb(db)
})

afterEach(() => {
  db.close()
  rmSync(rootDir, { recursive: true, force: true })
})

/** 自带 reconcile 判定的协调器夹具（真实探针适配器＋真实 SQLite 事务）。 */
function makeJudgedHarness(judge: TextLocalReconcileJudge): Harness {
  const control: ProbeControl = { gates: new Map(), executions: [], transactionErrors: [] }
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'boundary-epoch',
    domainAdapters: new Map([
      ['reader', createProbeAdapter(control)],
      ['lineage', createProbeAdapter(control)]
    ]),
    withTransaction: <T>(fn: () => T): T => db.transaction(fn)(),
    reconcileJudge: judge
  })
  return { control, coordinator }
}

/** 边界服务（ports 与真实协调器直连）＋ evict 观察口。 */
function makeService(harness: Harness, fault: { current: boolean }) {
  const evictCalls: string[] = []
  const service = createTopicScopeBoundaryService({
    isGenerationActive: (generation) => harness.coordinator.getSnapshot(generation).status === 'active',
    currentWorkspaceId: () => 'workspace-1',
    isHistoryFaulted: () => fault.current,
    evict: (generation, cause) => {
      evictCalls.push(cause.kind === 'expire-scope' ? `${cause.kind}:${cause.closedInstance}` : cause.kind)
      return harness.coordinator.evict(generation, cause)
    },
    markHistoryFault: () => {
      fault.current = true
    }
  })
  return { apply: (req: TopicScopeBoundaryRequest) => service.apply(req), evictCalls }
}

function boundaryReq(overrides: Partial<TopicScopeBoundaryRequest> = {}): TopicScopeBoundaryRequest {
  return {
    workspaceId: 'workspace-1',
    sessionGeneration: 'gen',
    domain: 'reader',
    scopeId: 'paper-1',
    closedInstance: 'inst-old',
    boundaryId: 'b-1',
    ...overrides
  }
}

/** W7 返工 F6：expire-scope 匹配走类型化实体键——本件合成单元按生产语义携带
 *  可信 deps（reader=paper(P)/lineage=graph(F)；生产单元由适配器事务内重建）。 */
function withScopeDeps(unit: ReturnType<typeof makeUnit>): ReturnType<typeof makeUnit> {
  const key = unit.domain === 'reader' ? singleKindKey('paper', unit.scopeId[0]!) : singleKindKey('graph', unit.scopeId[0]!)
  const deps: TopicEntityDeps = { forward: [key], inverse: [key] }
  return { ...unit, entityDeps: deps }
}

/** 携来源实例身份的正向请求（身份缺省=不携带——lineage 正向 W7c 前形态）。 */
function forwardReq(requestId: number, unitId: string, originInstance: string, domain: 'reader' | 'lineage' = 'reader'): TopicHistoryRequest {
  return { requestId, unit: withScopeDeps(makeUnit(unitId, 'v1', domain)), ...(originInstance === '' ? {} : { originInstance }) }
}

function reverseReq(requestId: number, expectedUnitId: string, expectedHistoryVersion: number, originInstance: string): TopicHistoryRequest {
  return { requestId, direction: 'undo', expectedUnitId, expectedHistoryVersion, originInstance }
}

describe('topic-scope-boundary（W7d 单相边界）', () => {
  it('commit 清除旧实例 reader 双侧并登记截止集；lineage 域单元不动；迟到旧实例意图拒绝零写', async () => {
    const fault = { current: false }
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'old-past', 'inst-old'))).status).toBe('committed')
    // 跨图对照：lineage 域单元（folder-1 scope）不属 reader 边界清除面
    expect((await harness.coordinator.submit(generation, forwardReq(2, 'stay-lineage', '', 'lineage'))).status).toBe('committed')
    expect((await harness.coordinator.submit(generation, forwardReq(3, 'old-future', 'inst-old'))).status).toBe('committed')
    // 旧实例自身的撤销（LIFO 顶）：old-future 入 future 侧（commit 需双侧命中）
    expect((await harness.coordinator.submit(generation, reverseReq(4, 'old-future', 3, 'inst-old'))).status).toBe('committed')
    const service = makeService(harness, fault)
    const response = service.apply(boundaryReq({ sessionGeneration: generation }))
    expect(response).toMatchObject({ phase: 'committed', boundaryId: 'b-1', epoch: 1 })
    const snapshot = harness.coordinator.getSnapshot(generation)
    expect(snapshot.past.map((unit) => unit.unitId)).toEqual(['stay-lineage'])
    expect(snapshot.future).toHaveLength(0)
    expect(snapshot.version).toBe(5)
    expect(service.evictCalls).toEqual(['expire-scope:inst-old'])
    // 旧实例迟到正向意图：截止集准入拒绝（零 SQL——executions 不再前进）
    const late = await harness.coordinator.submit(generation, forwardReq(5, 'late-old', 'inst-old'))
    expect(late).toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
    expect(harness.control.executions).toEqual([
      'forward:old-past', 'forward:stay-lineage', 'forward:old-future', 'undo:old-future'
    ])
  })

  it('来源实例等值不误清新实例单元：commit 后同篇新实例可提交可撤销，结算面登记 sourceInstance', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'old-unit', 'inst-old'))).status).toBe('committed')
    const service = makeService(harness, { current: false })
    expect(service.apply(boundaryReq({ sessionGeneration: generation }))).toMatchObject({ phase: 'committed' })
    // 新实例（同篇重开）正向可提交；结算单元登记来源实例身份（main 登记面）
    expect((await harness.coordinator.submit(generation, forwardReq(2, 'new-unit', 'inst-new'))).status).toBe('committed')
    const stamped = harness.coordinator.getSnapshot(generation).past.find((unit) => unit.unitId === 'new-unit')
    expect(stamped?.sourceInstance).toBe('inst-new')
    // 新实例单元可撤销——G/R1 放行用例（清除事件已推进版本至 2）
    const undone = await harness.coordinator.submit(generation, reverseReq(3, 'new-unit', 3, 'inst-new'))
    expect(undone.status).toBe('committed')
    expect(db.prepare('SELECT value FROM history_probe WHERE id = ?').get('new-unit')).toEqual({ value: null })
  })

  it('grant 摘除（真实 reconcile removed 资格）：commit 后重挂资格不再可用', async () => {
    const judge: TextLocalReconcileJudge = (input) =>
      input.actualEndRow === 'undo-end' ? { kind: 'unit-before' } : { kind: 'unrelated' }
    const harness = makeJudgedHarness(judge)
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'grant-src', 'inst-old'))).status).toBe('committed')
    // 真实 removed：和解判定 unit-before → 移栈并登记资格（响应携带锚与原载荷）
    const reconcile = await harness.coordinator.submit(generation, {
      requestId: 2,
      reconcile: {
        kind: 'text-local-reconcile',
        workspaceId: 'workspace-1',
        paperId: 'paper-1',
        annotationId: 'a-1',
        relatedUnitId: 'grant-src',
        source: 'local-undo',
        actualEndRow: 'undo-end',
        expectedHistoryVersion: 1
      }
    })
    expect(reconcile).toMatchObject({ status: 'committed' })
    expect(reconcile.reconcile?.outcome).toBe('removed')
    const service = makeService(harness, { current: false })
    expect(service.apply(boundaryReq({ sessionGeneration: generation }))).toMatchObject({ phase: 'committed' })
    // 资格已随边界摘除：同载荷重挂被拒（reconcile-remount-grant-missing）
    const remount = await harness.coordinator.submit(generation, {
      requestId: 3,
      reconcile: {
        kind: 'text-local-reconcile',
        workspaceId: 'workspace-1',
        paperId: 'paper-1',
        annotationId: 'a-1',
        relatedUnitId: 'grant-src',
        source: 'local-redo',
        actualEndRow: 'v1-end',
        expectedHistoryVersion: 3,
        remount: {
          anchor: { side: 'past', predecessorUnitId: null },
          unit: { ...withScopeDeps(makeUnit('grant-src', 'v1')), sourceInstance: 'inst-old' }
        }
      }
    })
    expect(remount).toMatchObject({ status: 'rejected', reason: 'reconcile-remount-grant-missing' })
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('同 boundaryId 丢回执核账补发与重复 commit 幂等：返原终态、不删后来同篇新单元', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'old-unit', 'inst-old'))).status).toBe('committed')
    const service = makeService(harness, { current: false })
    const first = service.apply(boundaryReq({ sessionGeneration: generation }))
    expect(first).toMatchObject({ phase: 'committed', epoch: 1, version: 2 })
    // 新实例单元在首次 commit 后进入栈（不得被幂等重放删除）
    expect((await harness.coordinator.submit(generation, forwardReq(2, 'new-unit', 'inst-new'))).status).toBe('committed')
    // 丢回执重试与重复 commit：同号返原终态（epoch/version 不变、evict 不再调用）
    const replay = service.apply(boundaryReq({ sessionGeneration: generation }))
    expect(replay).toEqual(first)
    expect(harness.coordinator.getSnapshot(generation).past.map((unit) => unit.unitId)).toEqual(['new-unit'])
    expect(harness.coordinator.getSnapshot(generation).version).toBe(3)
    expect(service.evictCalls).toHaveLength(1)
  })

  it('未 commit 零清（单相无 cancel 相位——不提交即零副作用）；epoch 按 scope 推进', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'kept', 'inst-old'))).status).toBe('committed')
    const service = makeService(harness, { current: false })
    // 未 commit：栈原样（零清除零截止登记）
    expect(harness.coordinator.getSnapshot(generation).past.map((unit) => unit.unitId)).toEqual(['kept'])
    expect(harness.coordinator.getSnapshot(generation).version).toBe(1)
    const first = service.apply(boundaryReq({ sessionGeneration: generation }))
    expect(first).toMatchObject({ phase: 'committed', epoch: 1, version: 2 })
    // 同 scope 第二枚边界 epoch=2（第二个实例无单元——零移除、零版本推进）
    const second = service.apply(boundaryReq({ sessionGeneration: generation, closedInstance: 'inst-keep', boundaryId: 'b-2' }))
    expect(second).toMatchObject({ phase: 'committed', epoch: 2, version: 2 })
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('workspace 不匹配与换代后旧代 boundaryId stale：零清除零 evict', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'old-unit', 'inst-old'))).status).toBe('committed')
    const fault = { current: false }
    const service = makeService(harness, fault)
    expect(service.apply(boundaryReq({ sessionGeneration: generation, workspaceId: 'other-ws' }))).toMatchObject({ phase: 'stale' })
    // 换代（第二次 newSession）；旧代 boundaryId 一律 stale——零 evict 零清除
    const nextGeneration = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect(service.apply(boundaryReq({ sessionGeneration: generation }))).toMatchObject({ phase: 'stale' })
    expect(harness.coordinator.getSnapshot(nextGeneration).version).toBe(0)
    expect(service.evictCalls).toEqual([])
    // 新代上同 boundaryId 是新边界（账本按代隔离）——正常提交
    expect((await harness.coordinator.submit(nextGeneration, forwardReq(2, 'fresh', 'inst-fresh'))).status).toBe('committed')
    expect(service.apply(boundaryReq({ sessionGeneration: nextGeneration, closedInstance: 'inst-fresh', boundaryId: 'b-1' }))).toMatchObject({ phase: 'committed', epoch: 1 })
  })

  it('historyFault 锁定期边界提交 failed 零清除', () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    const fault = { current: true }
    const service = makeService(harness, fault)
    expect(service.apply(boundaryReq({ sessionGeneration: generation }))).toMatchObject({ phase: 'failed', reason: 'history-fault' })
    expect(service.evictCalls).toEqual([])
  })

  it('runner 准入接线：commit 后旧实例迟到逆向信封按意图身份拒绝（零 SQL；新实例信封不受影响）', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = harness.coordinator.newSession('workspace-1').sessionGeneration
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'old-unit', 'inst-old'))).status).toBe('committed')
    const service = makeService(harness, { current: false })
    service.apply(boundaryReq({ sessionGeneration: generation }))
    expect((await harness.coordinator.submit(generation, forwardReq(2, 'new-unit', 'inst-new'))).status).toBe('committed')
    // 已关闭 tab 的冻结逆向信封重试：意图 originInstance∈截止集→CONFLICT 零写
    // （即便栈顶已是新实例单元——准入视图按信封身份复核）
    const staleUndo = await harness.coordinator.submit(generation, reverseReq(3, 'new-unit', 3, 'inst-old'))
    expect(staleUndo).toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
    expect(harness.control.executions).toEqual(['forward:old-unit', 'forward:new-unit'])
    expect(db.prepare('SELECT value FROM history_probe WHERE id = ?').get('new-unit')).toEqual({ value: 'v1' })
    // 新实例自己的逆向信封不受旧截止集影响
    const freshUndo = await harness.coordinator.submit(generation, reverseReq(4, 'new-unit', 3, 'inst-new'))
    expect(freshUndo.status).toBe('committed')
  })
})
