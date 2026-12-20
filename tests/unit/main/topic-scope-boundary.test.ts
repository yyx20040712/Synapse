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
import { createRepos } from '../../../src/main/db/repos'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import type { TopicScopeBoundaryRequest } from '../../../src/shared/history/topic-scope-boundary'
import {
  createProbeAdapter,
  makeUnit,
  setTopicHistoryFixtureDb,
  type Harness,
  type ProbeControl
} from './topic-history-coordinator-fixtures'
import { REAL_MAIN_FOLDER_ID, currentProbeFolder, installProbeSession, probeFolderPorts, probeScopePorts } from './topic-probe-source'
import { seedPaper } from '../../utils/lineage-history-db'
import type { TopicHistoryRequest, TopicHistoryUnit, TextLocalReconcileJudge } from '../../../src/shared/history/topic-contract'
import { topicHistoryRequestSchema } from '../../../src/shared/history/topic-isolation-surface'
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
  // [T6.3-B] 严格来源门接线：requireCurrent 按本 harness 协调器独立取其安装
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'boundary-epoch',
    domainAdapters: new Map([
      ['reader', createProbeAdapter(control)],
      ['lineage', createProbeAdapter(control)]
    ]),
    withTransaction: <T>(fn: () => T): T => db.transaction(fn)(),
    reconcileJudge: judge,
    ...probeScopePorts(() => coordinator)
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

/** [T6.3-B] 携来源实例身份的正向请求：严格来源门下信封 originInstance＋顶层
 * source 一律必填（原「身份缺省=不携带」的 W7c 前形态构造已随来源门退役），
 * 来源按夹具实际课题与该代安装。 */
function forwardReq(requestId: number, unitId: string, originInstance: string, domain: 'reader' | 'lineage' = 'reader'): TopicHistoryRequest {
  return { requestId, originInstance, source: currentProbeFolder(), unit: withScopeDeps(makeUnit(unitId, 'v1', domain)) }
}

function reverseReq(requestId: number, expectedUnitId: string, expectedHistoryVersion: number, originInstance: string): TopicHistoryRequest {
  return { requestId, direction: 'undo', expectedUnitId, expectedHistoryVersion, originInstance, source: currentProbeFolder() }
}

describe('topic-scope-boundary（W7d 单相边界）', () => {
  it('commit 清除旧实例 reader 双侧并登记截止集；lineage 域单元不动；迟到旧实例意图拒绝零写', async () => {
    const fault = { current: false }
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = installProbeSession(harness.coordinator, 'workspace-1')
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'old-past', 'inst-old'))).status).toBe('committed')
    // 跨图对照：lineage 域单元（folder-1 scope）不受 reader 边界清除面影响——
    // 与 inst-old 同名实例亦不清（expire-scope 按域限定，实例同名不跨域命中）
    expect((await harness.coordinator.submit(generation, forwardReq(2, 'stay-lineage', 'inst-old', 'lineage'))).status).toBe('committed')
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
    // 原「身份缺省=W7c 前形态」正向的负例形态随严格来源门收敛到 schema：除此
    // 被测字段外完全有效的 strict 信封+单元（真实 edge-label 载荷；source 独立
    // 字面量不依赖夹具安装态），缺信封 originInstance 被拒；同件补回该字段即被
    // 接受（对照——排除其他缺失主键的提前遮蔽，不只认 false）。
    const noInstanceDraft = {
      requestId: 6,
      source: { workspaceId: 'workspace-1', generation: 'schema-no-inst:1', folderId: 'folder-1', folderEpoch: 0 },
      unit: {
        unitId: 'u-no-inst', domain: 'lineage', scopeId: ['folder-1'], command: 'edge-label',
        forward: {
          kind: 'edge-label', workspaceId: 'workspace-1', folderId: 'folder-1', edgeId: 'e-1',
          expected: { id: 'e-1', fromNode: 'n', toNode: 'n2', label: '原', dashed: false, color: '#1e3a8a', via: null, fromAnchor: null, toAnchor: null },
          label: '新'
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    expect(topicHistoryRequestSchema.safeParse(noInstanceDraft).success).toBe(false)
    expect(topicHistoryRequestSchema.safeParse({ ...noInstanceDraft, originInstance: 'inst-lineage' }).success).toBe(true)
  })

  it('来源实例等值不误清新实例单元：commit 后同篇新实例可提交可撤销，结算面登记 sourceInstance', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = installProbeSession(harness.coordinator, 'workspace-1')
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
    // [裁决 2026-12-18] 原字符串 judge／合成 write-* 单元造数换真实链：同一 db
    // 挂真实 reader adapter＋真实和解判定＋活仓储来源门——removed 锚、原件与
    // 重挂尝试全部取自真实回执，不以合成单元冒充真实批注。workspace-1/paper-1/
    // inst-old/grant-src 参数固定；原期望版本 3、拒绝原因与空栈断言保留。
    const repos = createRepos(db)
    const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'workspace-1' })
    // [T6.3-B] 实库来源门接线（requireCurrent 按本协调器独立取安装）
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'boundary-real-grant',
      domainAdapters: new Map([['reader', adapter]]),
      withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
      reconcileJudge: createReaderTextReconcileJudge(),
      ...probeFolderPorts(repos, () => coordinator)
    })
    const generation = installProbeSession(coordinator, 'workspace-1', REAL_MAIN_FOLDER_ID)
    seedPaper(db, 'paper-1')
    const row = repos.annotations.insert('paper-1', {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '边界锚',
      prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: 'A'
    })
    // 真实 comment 保存正向（提交 v1；信封 inst-old——结算盖章与和解/重挂同实例）
    const saveUnit: TopicHistoryUnit = {
      unitId: 'grant-src', domain: 'reader', scopeId: ['paper-1'], command: 'annotation-comment-save',
      forward: {
        kind: 'annotation-comment-save', workspaceId: 'workspace-1', paperId: 'paper-1',
        annotationId: row.id, before: row, after: { ...row, comment: 'B' }
      },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    expect((await coordinator.submit(generation, { requestId: 1, originInstance: 'inst-old', source: currentProbeFolder(), unit: saveUnit })).status).toBe('committed')
    // 局部撤销的物理写先落库（旁路 update 回实际前值——和解结算本体零 SQL 写）
    const undoEndRow = { ...row, updatedAt: '2026-01-02T00:00:00.000Z' }
    repos.annotations.update(undoEndRow)
    // 真实 removed：和解判定 unit-before → 移栈并登记资格（响应携带锚与原载荷）
    const reconcile = await coordinator.submit(generation, {
      requestId: 2,
      originInstance: 'inst-old',
      source: currentProbeFolder(),
      reconcile: {
        kind: 'text-local-reconcile',
        workspaceId: 'workspace-1',
        paperId: 'paper-1',
        annotationId: row.id,
        relatedUnitId: 'grant-src',
        source: 'local-undo',
        actualEndRow: undoEndRow,
        expectedHistoryVersion: 1
      }
    })
    expect(reconcile).toMatchObject({ status: 'committed' })
    expect(reconcile.reconcile?.outcome).toBe('removed')
    // 真实移除原件与锚精确——status 拒绝若来自错误目标或载荷在此显式失败
    expect(reconcile.reconcile?.removedAnchor).toEqual({ side: 'past', predecessorUnitId: null })
    expect(reconcile.reconcile?.removedUnit).toMatchObject({
      unitId: 'grant-src', command: 'annotation-comment-save', sourceInstance: 'inst-old'
    })
    const control: ProbeControl = { gates: new Map(), executions: [], transactionErrors: [] }
    const service = makeService({ control, coordinator }, { current: false })
    expect(service.apply(boundaryReq({ sessionGeneration: generation }))).toMatchObject({ phase: 'committed' })
    expect(service.evictCalls).toEqual(['expire-scope:inst-old'])
    // 用移除回执的同一锚、同一原件、同一实例重做重挂。局部重做的物理写先落库
    // （实库写回 redo 目标值并断言真实回写成功）——漏摘资格时不得因旧库值与内
    // 存构造值不符让拒绝「看似正确」：actualEndRow 取实库回读行，非内存后值。
    const redoEndRow = { ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' }
    repos.annotations.update(redoEndRow)
    const writtenBack = repos.annotations.findById(row.id)
    expect(writtenBack).toMatchObject({ id: row.id, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
    const remount = await coordinator.submit(generation, {
      requestId: 3,
      originInstance: 'inst-old',
      source: currentProbeFolder(),
      reconcile: {
        kind: 'text-local-reconcile',
        workspaceId: 'workspace-1',
        paperId: 'paper-1',
        annotationId: row.id,
        relatedUnitId: 'grant-src',
        source: 'local-redo',
        actualEndRow: writtenBack!,
        expectedHistoryVersion: 3,
        remount: { anchor: reconcile.reconcile!.removedAnchor!, unit: reconcile.reconcile!.removedUnit! }
      }
    })
    expect(remount).toMatchObject({ status: 'rejected', reason: 'reconcile-remount-grant-missing' })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('同 boundaryId 丢回执核账补发与重复 commit 幂等：返原终态、不删后来同篇新单元', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = installProbeSession(harness.coordinator, 'workspace-1')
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
    const generation = installProbeSession(harness.coordinator, 'workspace-1')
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
    const generation = installProbeSession(harness.coordinator, 'workspace-1')
    expect((await harness.coordinator.submit(generation, forwardReq(1, 'old-unit', 'inst-old'))).status).toBe('committed')
    const fault = { current: false }
    const service = makeService(harness, fault)
    expect(service.apply(boundaryReq({ sessionGeneration: generation, workspaceId: 'other-ws' }))).toMatchObject({ phase: 'stale' })
    // 换代（第二次 newSession）；旧代 boundaryId 一律 stale——零 evict 零清除
    const nextGeneration = installProbeSession(harness.coordinator, 'workspace-1')
    expect(service.apply(boundaryReq({ sessionGeneration: generation }))).toMatchObject({ phase: 'stale' })
    expect(harness.coordinator.getSnapshot(nextGeneration).version).toBe(0)
    expect(service.evictCalls).toEqual([])
    // 新代上同 boundaryId 是新边界（账本按代隔离）——正常提交
    expect((await harness.coordinator.submit(nextGeneration, forwardReq(2, 'fresh', 'inst-fresh'))).status).toBe('committed')
    expect(service.apply(boundaryReq({ sessionGeneration: nextGeneration, closedInstance: 'inst-fresh', boundaryId: 'b-1' }))).toMatchObject({ phase: 'committed', epoch: 1 })
  })

  it('historyFault 锁定期边界提交 failed 零清除', () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = installProbeSession(harness.coordinator, 'workspace-1')
    const fault = { current: true }
    const service = makeService(harness, fault)
    expect(service.apply(boundaryReq({ sessionGeneration: generation }))).toMatchObject({ phase: 'failed', reason: 'history-fault' })
    expect(service.evictCalls).toEqual([])
  })

  it('runner 准入接线：commit 后旧实例迟到逆向信封按意图身份拒绝（零 SQL；新实例信封不受影响）', async () => {
    const harness = makeJudgedHarness(() => ({ kind: 'unrelated' }))
    const generation = installProbeSession(harness.coordinator, 'workspace-1')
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
