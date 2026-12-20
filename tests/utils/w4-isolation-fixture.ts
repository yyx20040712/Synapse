/**
 * W4 隔离档测试夹具单源（真实 SQLite + 真实 W1 协调器经隔离桥桩）。
 * 时序旋钮（submitCalls/submitGate 等）由各测试文件自持并在 beforeEach 重置，
 * 桩闭包经取值函数读取当前绑定；本模块只持数据库、协调器与桥装配。
 * W4-RR1：cancel 桩返回登记后的实际终态响应（renderer 据此观察推进确认水位）。
 */
import { makeTab } from './factories'
import { toastSpy } from './api-client-mock'
import { makeLineageDb, seedPaper, type Db, type Repos } from './lineage-history-db'
import { createReaderTopicAdapter } from '../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../src/shared/history/topic-isolation-surface'
import { useReaderStore } from '../../src/renderer/features/reader/state/reader.store'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../src/renderer/shared/history/topic-history-client'
import { resetTabLanes } from '../../src/renderer/shared/tab-write-lane'
import { resetReaderTextSharedHistoryForTests } from '../../src/renderer/features/reader/state/reader-text-shared-history'
import { resetCommentIsolationForTests } from '../../src/renderer/features/reader/interact/annotation-comment-isolation'
// W11 片 A：业务面（总评 tab 实例桥）不再随测试驱动安装函数附带——夹具与生产
// 组合根同形，显式经业务装配单件安装
import { installNoteTopicBridgeFromAssembly } from '../../src/renderer/features/reader/state/note-topic-bridge-assembly'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=renderer-fixture-folder——严格四字段比较＋live 仓储）
import { fixtureSource } from './history-folder-fixture'
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from './renderer-fixture-folder'
import type { TopicHistoryRequest } from '../../src/shared/history/topic-contract'
import type { TopicHistoryEvictedEvent } from '../../src/shared/history/topic-isolation-surface'
import type { Annotation } from '../../src/shared/models/annotation'

export interface W4SubmitGate {
  requestId: number
  release: () => void
  armed: boolean
}

/** 测试自持旋钮：桩经取值函数读当前绑定（各文件 beforeEach 自行重置）。 */
export interface W4IsolationKnobs {
  /** 只有执行带定位的逆向命令且不挂 App 的宿主显式提供。 */
  bindReaderEntry?(database: Db, generation: string): () => void
  workspaceRef: { current: string }
  submitCalls(): number[]
  submitCommands(): string[]
  submitGate(): W4SubmitGate | null
  failRequestIds(): Set<number>
}

export const paperId = 'p-1'
export const tabInstanceId = 'tab-w4'

let releaseReaderEntry: (() => void) | undefined
export let db: Db
export let repos: Repos
export let generation: string
export let coordinator: ReturnType<typeof createTopicHistoryCoordinator>

/** W4 真实单夹库的直接定稿请求，随本次安装的代绑定。 */
export function w4Finalize(requestId: number, expectedHistoryVersion: number): TopicHistoryRequest {
  return { requestId, source: fixtureSource('default', generation, '__main__'), finalize: { kind: 'finalize-folder', expectedHistoryVersion } }
}

export function insertAnnotation(comment: string): Annotation {
  return repos.annotations.insert(paperId, {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'W4 引文',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    comment
  })
}

export function seedStoreRow(row: Annotation): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [row] }) },
    activeId: paperId
  })
}

export function dbRow(annotationId: string): Annotation {
  const row = repos.annotations.findById(annotationId)
  if (row === null) throw new Error('标注行缺失')
  return row
}

/** [W12-E2 02a] 夹具 evicted 订阅注册表（onEvicted 配对退订；G 收口测试经
 *  fireW4Evicted 自行发帧——事件源在测试世界静默）。teardown 清空。 */
const evictedListeners: Array<(event: TopicHistoryEvictedEvent) => void> = []

export function fireW4Evicted(event: TopicHistoryEvictedEvent): void {
  for (const listener of [...evictedListeners]) listener(event)
}

export function setupW4IsolationFixture(knobs: W4IsolationKnobs): void {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedPaper(db, paperId)
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => knobs.workspaceRef.current })
  function withTransaction<T>(fn: () => T): T {
    return repos.withTransaction(fn)
  }
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w4-renderer-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction,
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(repos)
  })
  generation = coordinator.newSession('default').sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（renderer 来源读口经 library.store 读同值）
  installFixtureFolder('default', generation)
  releaseReaderEntry = knobs.bindReaderEntry?.(db, generation)
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true as const,
      data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) }
    }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      knobs.submitCalls().push(req.request.requestId)
      const reqBody = req.request as TopicHistoryRequest & { command?: string }
      knobs.submitCommands().push('unit' in req.request ? req.request.unit.command : 'direction' in req.request ? req.request.direction : 'reconcile')
      void reqBody
      const gate = knobs.submitGate()
      if (gate !== null && gate.requestId === req.request.requestId) {
        gate.armed = true
        await new Promise<void>((resolve) => { gate.release = resolve })
      }
      if (knobs.failRequestIds().has(req.request.requestId)) {
        // 只失败首发（核账重试同号放行——丢失回执后第二次到达）
        knobs.failRequestIds().delete(req.request.requestId)
        throw new Error('transport down')
      }
      const data = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({
      ok: true as const,
      data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation))
    }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({
      ok: true as const,
      data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) }
    }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({
      ok: true as const,
      data: topicHistoryCancelResSchema.parse(coordinator.cancelRequest(req.generation, req.request))
    }),
    // [W12-E2 02a] 组合根完整验桥要求七方法在场（requireTopicHistoryBridge）——
    // 补 scopeBoundary/onEvicted 两成员使夹具桥=完整真桥：scopeBoundary 本夹具
    // 消费面不触（触达即抛暴露误用）；onEvicted 提供可观察订阅注册（配对退订，
    // 事件源缺省静默——G 投影缺口收口测试自行 fire）。
    scopeBoundary: async () => {
      throw new Error('w4 夹具不触 scopeBoundary')
    },
    onEvicted: (listener: (event: TopicHistoryEvictedEvent) => void) => {
      evictedListeners.push(listener)
      return () => {
        const index = evictedListeners.indexOf(listener)
        if (index >= 0) evictedListeners.splice(index, 1)
      }
    }
  }
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
  resetTabLanes()
  resetCommentIsolationForTests()
  // 与生产组合根（main.tsx）同形：业务面由业务装配态驱动安装。[W11-T] W2
  // 测试驱动随消费者清零退役——隔离档逆向在测试里走真实全局入场槽
  // （runGlobalHistorySurface，tests/utils/w11-t-history-controls 供实控件）。
  installNoteTopicBridgeFromAssembly()
}

/**
 * [W12-E2 02b] 便捷真桥世界：默认旋钮＋setup 一口——02b 去档位后的 reader/notes
 * 测试经本口获得真实 coordinator＋reader adapter＋七方法桥＋tab 实例（组合端口）。
 * 返回默认旋钮（数组+取值函数两用——各文件 beforeEach 自行清数组）。
 * teardown 用 teardownW4IsolationFixture。
 */
export function setupTopicWorld(): W4IsolationKnobs & { workspaceRef: { current: string }; submitCallsArr: number[]; submitCommandsArr: string[] } {
  const submitCallsArr: number[] = []
  const submitCommandsArr: string[] = []
  const knobs = {
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCallsArr,
    submitCommands: () => submitCommandsArr,
    submitGate: () => null as W4SubmitGate | null,
    failRequestIds: () => new Set<number>(),
    submitCallsArr,
    submitCommandsArr
  }
  setupW4IsolationFixture(knobs)
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  return knobs
}

export function teardownW4IsolationFixture(): void {
  releaseReaderEntry?.()
  releaseReaderEntry = undefined
  evictedListeners.length = 0
  resetCommentIsolationForTests()
  // [T6.3-B] 已核 C 随夹具拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  db.close()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetTabLanes()
  resetReaderTextSharedHistoryForTests()
  toastSpy.mockClear()
}
