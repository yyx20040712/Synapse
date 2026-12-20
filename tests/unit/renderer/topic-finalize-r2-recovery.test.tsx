// @vitest-environment jsdom
/**
 * W5r2 审核 R2-P4/P5：真实 main coordinator（真实 reader/lineage 适配器+真
 * SQLite）作为桥后端的恢复核账——
 * P4：定稿已提交、快照暂时失败但 ack 已回收请求号后，恢复核对用已知提交版本
 * +原封口向量判定成功，不依赖已回收请求的同号重放（重放返回 request-reclaimed
 * 不得报「定稿未执行」）；
 * P5：confirmEcho 读到正确权威快照后必须消费它（projection.refresh 更新投影）
 * 再按原封口清账——凭证谓词依赖投影版本。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=tests/utils/renderer-fixture-folder）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  ensureTopicHistorySession,
  peekTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'

const workspace = 'default'
const paperId = 'p-r2'
let made: { db: Db; repos: Repos }
let snapshotFailed = false

// 真实 coordinator harness（真实 reader/lineage 适配器+真账本）
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
/** 真实代际（client 绑定后回填——桥各方法经 client 读）。 */
let realGeneration = ''

beforeEach(() => {
  made = makeLineageDb()
  seedPaper(made.db, paperId)
  const readerAdapter = createReaderTopicAdapter({ repos: made.repos, currentWorkspaceId: () => workspace })
  const lineageAdapter = createLineageTopicAdapter({ repos: made.repos, currentWorkspaceId: () => workspace })
  function withTransaction<T>(fn: () => T): T {
    return made.repos.withTransaction(fn)
  }
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w5r2-recovery-epoch',
    domainAdapters: new Map([['reader', readerAdapter], ['lineage', lineageAdapter]]),
    withTransaction,
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(made.repos)
  })
  realGeneration = coordinator.newSession(workspace).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（renderer create prepare 冻结同一现值）
  installFixtureFolder(workspace, realGeneration)
  snapshotFailed = false
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  // 桥=真实 coordinator 的 Result 包装（generation=真实代际）
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true as const,
      data: {
        workspaceId: 'default',
        acknowledgedRequestId: coordinator.getAcknowledgedRequestId(realGeneration)!,
        snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(realGeneration))
      }
    }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      const raw = await coordinator.submit(realGeneration, req.request as TopicHistoryRequest)
      return { ok: true as const, data: topicHistoryResponseSchema.parse(raw) }
    },
    snapshot: (async () => {
      if (snapshotFailed) {
        return { ok: false as const, error: { code: 'FAILED', message: 'snapshot 暂时失败' } }
      }
      return { ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(realGeneration)) }
    }) as unknown as NonNullable<typeof window.apiHistoryIsolation>['snapshot'],
    acknowledge: async (req: { generation: string; requestId: number }) => ({
      ok: true as const,
      data: { ok: coordinator.acknowledgeThrough(realGeneration, req.requestId) }
    }),
    cancel: async () => ({ ok: true as const, data: { generation: realGeneration, requestId: 1, status: 'cancelled' as const, currentGeneration: realGeneration, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  resetReaderHistoryBackendForTests()
  // [T6.3-B] 已核 C 随世界拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  delete window.apiHistoryIsolation
  made.db.close()
})

async function submitCreateViaRenderer(): Promise<void> {
  const client = await import('../../../src/renderer/shared/history/topic-history-client')
  const prepared = await client.prepareTopicAnnotationCreate({
    workspaceId: 'default', paperId, originInstance: 'tab-r2',
    annotation: {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: 'R2', prefixText: '', suffixText: '',
      startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
    }
  })
  if (!prepared.done) throw new Error('create prepare 失败')
  const outcome = await client.submitPreparedTopicAnnotationCreate(prepared.prepared)
  expect(outcome.done).toBe(true)
  expect(coordinator.getSnapshot(realGeneration).version).toBe(1)
}

describe('W5r2 恢复核账（真实 coordinator 桥）', () => {
  it('audit-r2p4p5: unconfirmed 后请求已回收——恢复核对用已知提交版本+原封口向量确认成功并刷新投影', async () => {
    await ensureTopicHistorySession()
    await submitCreateViaRenderer()
    // 全局定稿：快照暂时失败（observe 刷新与 confirmEcho 均失败）→unconfirmed；
    // submitFinalizeRequest 内的 acknowledgeReady 已把定稿号回收（真账本）
    snapshotFailed = true
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('unconfirmed')
    // 已提交事实：两侧已清、版本=2（main 真账本）
    const snapshotAfterCommit = coordinator.getSnapshot(realGeneration)
    expect(snapshotAfterCommit.past).toHaveLength(0)
    expect(snapshotAfterCommit.version).toBe(2)

    // 恢复快照后再次核对：同号重放返回 request-reclaimed（号已回收）——
    // 用冻结的已知提交版本（v2）+原封口向量确认成功，不报「定稿未执行」
    snapshotFailed = false
    const retry = await runTopicGlobalFinalize()
    expect(retry.outcome).toBe('success')
    expect((retry as { sealedHistoryVersion: number }).sealedHistoryVersion).toBe(2)
    // P5：confirmEcho 消费权威快照——投影更新到封口版本，凭证谓词可读
    expect(peekTopicHistorySession()?.projection.snapshot?.version).toBe(2)
    expect(isCurrentFinalized()).toBe(true)
  })

  it('audit-r2p5-standalone: confirmEcho 读到正确快照必须刷新投影（首次刷新失败的恢复窗）', async () => {
    await ensureTopicHistorySession()
    await submitCreateViaRenderer()
    // 观察路径的刷新失败（第一次 snapshot 拒绝发生在 observeAndRefresh），
    // confirmEcho 的快照（第二次）成功——恢复窗内必须消费快照更新投影
    let snapshotCalls = 0
    const bridge = window.apiHistoryIsolation!
    const originalSnapshot = bridge.snapshot
    bridge.snapshot = (async () => {
      snapshotCalls += 1
      if (snapshotCalls === 1) {
        return { ok: false as const, error: { code: 'FAILED', message: '首次刷新失败' } }
      }
      return originalSnapshot({ generation: realGeneration })
    }) as unknown as typeof bridge.snapshot
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('success')
    expect(peekTopicHistorySession()?.projection.snapshot?.version).toBe(2)
    expect(isCurrentFinalized()).toBe(true)
  })
})
