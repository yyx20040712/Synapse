// @vitest-environment jsdom
/** S 捕获时固定图正向写结果的竞态：reader 慢于图 keyed 重读，也不得丢失原操作 false。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { makeTab } from '../../utils/factories'

const api = makeApiStub({ lineage: { graph: vi.fn() } })

import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { dispatchCommentSave, resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
// [T6.3-B 旧合约接线·B-fixture-3b] 局部真实主端两半（renderer 安装＋主端四字段
// 核实/live repos；种子篇与节点同夹 FOLDER）；定稿与业务写同样核来源。
import { resetFixtureFolder, installFixtureFolder, rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'

const FOLDER = 'folder-capture'
const PAPER = 'p-reader'
let db: Db
let repos: Repos
let submitCalls: Array<{ generation: string; request: TopicHistoryRequest }>
let holdReader = false
let readerHeld = false
let releaseReader!: () => void
let readerGate: Promise<void>

function node(id: string, paperId: string, slot: number): LineageNode {
  return repos.lineage.upsertNode({
    id, paperId, title: id, year: 2026, month: 1, slot, folderId: FOLDER, x: 1, y: 2
  })
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let turn = 0; turn < 200 && !predicate(); turn += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  if (!predicate()) throw new Error('等待真实参与者到达指定时点超时')
}

function graphResponse() {
  return {
    ok: true as const,
    data: {
      nodes: repos.lineage.listGraph().nodes.filter((n) => n.folderId === FOLDER),
      edges: [], floatingNotes: [], lineTypeNames: defaultLineTypeNames(),
      paperMetrics: {}, pubNos: {}, tagNames: {}
    }
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedFolder(db, FOLDER, '捕获图')
  seedPaper(db, 'pa', FOLDER)
  seedPaper(db, 'pb', FOLDER)
  seedPaper(db, PAPER, FOLDER)
  node('n-a', 'pa', 0)
  node('n-b', 'pb', 1)
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'lineage-forward-exits-capture',
    domainAdapters: new Map([
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })],
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]
    ]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    ...rendererFixtureFolderPorts(repos)
  })
  const generation = coordinator.newSession('default').sessionGeneration
  submitCalls = []
  holdReader = false
  readerHeld = false
  readerGate = new Promise<void>((resolve) => { releaseReader = resolve })
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true as const,
      data: {
        workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!,
        snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation))
      }
    }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      submitCalls.push(req)
      const unit = 'unit' in req.request ? req.request.unit : undefined
      if (holdReader && unit?.command === 'annotation-comment-save') {
        holdReader = false
        readerHeld = true
        await readerGate
      }
      const data = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({
      ok: true as const,
      data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation))
    }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({
      ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) }
    }),
    cancel: async () => { throw new Error('本格不取消请求') }
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetCommentIsolationForTests()
  resetTabLanes()
  resetLineageSessionsForTests()
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  installFixtureFolder('default', generation, FOLDER)
  lineagePageMounted()
  lineageRegistry.activate(FOLDER)
  useLineageStore.setState({
    folderId: FOLDER, status: 'ready', nodes: repos.lineage.listGraph().nodes,
    edges: [], floatingNotes: [], lineTypeNames: defaultLineTypeNames(), queue: [], inflight: null,
    undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, needsReload: false,
    saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null, forwardWrite: null
  })
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
})

afterEach(() => {
  releaseReader()
  db.prepare('PRAGMA query_only=OFF').run()
  resetLineageSessionsForTests()
  lineagePageUnmounted()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetCommentIsolationForTests()
  resetTabLanes()
  resetFixtureFolder()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetReaderHistoryBackendForTests()
  db.close()
})

describe('S 首次捕获的图正向写 Promise', () => {
  it('reader 后返、图失败重读先返：本轮仍失败且零封口，后次才成功', async () => {
    const annotation = repos.annotations.insert(PAPER, {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: 'reader 前序阻塞',
      prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
    })
    useReaderStore.setState({
      tabs: { [PAPER]: makeTab(PAPER, { folderId: FOLDER, instanceId: 'tab-capture', annotations: [annotation] }) },
      order: [PAPER], activeId: PAPER
    })
    holdReader = true
    const readerWrite = dispatchCommentSave({ annotation, comment: 'reader 后返正文' })
    await waitUntil(() => readerHeld)

    let graphReadStarted = false
    let releaseGraph!: () => void
    const graphGate = new Promise<void>((resolve) => { releaseGraph = resolve })
    api.lineage.graph.mockImplementationOnce(async () => {
      graphReadStarted = true
      await graphGate
      return graphResponse()
    })
    db.prepare('PRAGMA query_only=ON').run()
    try {
      useLineageStore.getState().removeNode('n-a')
      await waitUntil(() => graphReadStarted)
    } finally {
      db.prepare('PRAGMA query_only=OFF').run()
    }

    let replied = false
    const flight = runTopicGlobalFinalize().then((outcome) => {
      replied = true
      return outcome
    })
    try {
      releaseGraph()
      await waitUntil(() => lineageRegistry.entry(FOLDER)?.data.forwardWrite === null)
      expect(readerHeld).toBe(true)
      expect(replied).toBe(false)
      releaseReader()
      await readerWrite
      const outcome = await flight
      expect(outcome.outcome).not.toBe('success')
      expect(submitCalls.filter((req) => 'finalize' in req.request)).toHaveLength(0)
      expect(repos.lineageHistory.getNode('n-a')).not.toBeNull()
      expect(repos.annotations.findById(annotation.id)?.comment).toBe('reader 后返正文')
      const second = await runTopicGlobalFinalize()
      expect(second.outcome).toBe('success')
      expect(submitCalls.filter((req) => 'finalize' in req.request)).toHaveLength(1)
    } finally {
      releaseGraph()
      releaseReader()
      await readerWrite.catch(() => undefined)
      await flight.catch(() => undefined)
    }
  })
})
