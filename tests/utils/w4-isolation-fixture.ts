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
import { installTopicHistoryIsolationCommands } from '../../src/renderer/features/reader/state/topic-isolation-commands'
// W11 片 A：业务面（总评 tab 实例桥）不再随测试驱动安装函数附带——夹具与生产
// 组合根同形，显式经业务装配单件安装
import { installNoteTopicBridgeFromAssembly } from '../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import type { TopicHistoryRequest } from '../../src/shared/history/topic-contract'
import type { Annotation } from '../../src/shared/models/annotation'

export interface ControlledHistoryWindow {
  __synapseW2TopicHistory?: {
    undo(paperId: string): Promise<boolean>
    redo(paperId: string): Promise<boolean>
  }
}

export interface W4SubmitGate {
  requestId: number
  release: () => void
  armed: boolean
}

/** 测试自持旋钮：桩经取值函数读当前绑定（各文件 beforeEach 自行重置）。 */
export interface W4IsolationKnobs {
  workspaceRef: { current: string }
  submitCalls(): number[]
  submitCommands(): string[]
  submitGate(): W4SubmitGate | null
  failRequestIds(): Set<number>
}

export const paperId = 'p-1'
export const tabInstanceId = 'tab-w4'

export let db: Db
export let repos: Repos
export let generation: string
export let coordinator: ReturnType<typeof createTopicHistoryCoordinator>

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
    tabs: { [paperId]: makeTab(paperId, { instanceId: tabInstanceId, annotations: [row] }) },
    activeId: paperId
  })
}

export function dbRow(annotationId: string): Annotation {
  const row = repos.annotations.findById(annotationId)
  if (row === null) throw new Error('标注行缺失')
  return row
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
    reconcileJudge: createReaderTextReconcileJudge()
  })
  generation = coordinator.newSession('default').sessionGeneration
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true as const,
      data: { workspaceId: 'default', snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) }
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
  }
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
  resetTabLanes()
  resetCommentIsolationForTests()
  // 与生产组合根（main.tsx）同形：业务面先于测试驱动安装（W11 片 A 分离后，
  // 总评 tab 实例桥由业务装配态驱动，不再随 installTopicHistoryIsolationCommands 附带）
  installNoteTopicBridgeFromAssembly()
  installTopicHistoryIsolationCommands()
}

export function teardownW4IsolationFixture(): void {
  resetCommentIsolationForTests()
  delete (window as ControlledHistoryWindow).__synapseW2TopicHistory
  db.close()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetTabLanes()
  resetReaderTextSharedHistoryForTests()
  toastSpy.mockClear()
}
