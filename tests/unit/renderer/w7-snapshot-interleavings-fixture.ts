/**
 * W7b 快照×W1 竞态四格夹具单源（真实迁移 SQLite 双签名库＋真实 W1 协调器
 * 两域适配器经隔离桥桩＋真实结构事件接线）。可控面：submit 回执扣留（D 格
 * 「逆写已提交回显未应用」——先调真实 coordinator 捕获已提交响应再挂住交付）、
 * cancel 观测（C 格「已分配未发取消原号」）、snapshot 调用计数（C 格冻结完成
 * 判据）。api/client 桩=本文件顶部注册（测试文件经 import 顺序共享同一 mock）；
 * HISTORY_ISOLATION_BUILD 桩由测试文件自持。
 */
import { vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const eventStubs = {
  folders: vi.fn((_cb: () => void) => () => undefined),
  lineage: vi.fn((_cb: () => void) => () => undefined)
}
const reposForStub: { current: { annotations: { listByPaper(paperId: string): unknown[] } } | null } = { current: null }
const graphForStub: { current: () => unknown } = {
  current: () => ({ nodes: [], edges: [], floatingNotes: [], lineTypeNames: defaultLineTypeNames() })
}
const stubApi = makeApiStub({
  reader: {
    open: vi.fn(async (req: { paperId: string }) => ({
      ok: true as const,
      data: { fileUrl: `app-file://${req.paperId}`, fileName: `${req.paperId}.pdf`, lastReadPage: 0 }
    })),
    listAnnotations: vi.fn(async (_req: { paperId: string }) => ({
      ok: true as const,
      data: reposForStub.current?.annotations.listByPaper(_req.paperId) ?? []
    })),
    updateAnnotation: vi.fn()
  },
  notes: {
    get: vi.fn(async () => ({ ok: true as const, data: { contentMd: '', savedAt: null, pending: false, saveFailed: false } }))
  },
  lineage: { graph: vi.fn(async (_req: { folderId?: string }) => ({ ok: true as const, data: graphForStub.current() })) }
})
stubApiEvents({
  onFoldersChanged: eventStubs.folders,
  onLineageChanged: eventStubs.lineage
})

import {
  exportVol,
  makeSnapshotSide,
  pair,
  type SnapshotSide
} from '../../utils/snapshot-lineage-sides'
import { seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createImportSnapshotService } from '../../../src/main/services/snapshot/import-snapshot.service'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import {
  configureReaderHistoryBackend,
  currentReaderAuthorityEpoch,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
// [W11-T] W2 受控对象退役：夹具不再安装 W2 Window/commands；逆向宿主=真实
// 全局入场槽（宿主件 w7-topic-snapshot-interleavings 经 runGlobalHistorySurface）。
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'

export const WS = 'default'
export const MAIN = '__main__'
export const OWNER_LOCAL = '8b9a0f15-6e7f-4a2b-8c3d-0f1a2b3c4d5e'
export const OWNER_PEER = '7a8f9e04-5c6d-4e1f-9a2b-7c8d9e0f1a2b'
export const BASE_AT = '2026-11-01T00:00:00.000Z'
/** 卷内第三值时点：晚于本地一切真实写（LWW 判据单源） */
export const VOL_AT = '2027-06-01T00:00:00.000Z'

type ImportRes = ReturnType<ReturnType<typeof createImportSnapshotService>['importFromBuffer']>

export interface InterleavingsHarness {
  target: SnapshotSide
  source: SnapshotSide
  db: Db
  repos: Repos
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  generation: string
  paperId: string
  submitCalls: number[]
  submitCommands: string[]
  cancelCalls: number[]
  readonly snapshotCalls: number
  /** D 格：coordinator 已提交后扣住回执（响应捕获先于交付；释放=显式调用） */
  holdDeliveryIds: Set<number>
  releaseDelivery(requestId: number): void
  /** 真实结构双播导入（提交后 sendFolders/Lineage→真实订阅回调→权威代际推进） */
  importWithBroadcast(volume: Buffer): ImportRes
  /** 双播观测面：顺序log（folders→lineage）与计数（noop/拒收零新增） */
  broadcastOrder: string[]
  buildVolume(): Buffer
  readerEpoch(): number
  seedAnnotation(side: SnapshotSide, id: string, comment: string, updatedAt?: string, rowPaperId?: string): Annotation
  seedGraphNode(side: SnapshotSide, id: string, x: number, y: number, updatedAt?: string): LineageNode
  /** 接收库图行→registry/store 会话就绪（pageVisible 已挂） */
  mountGraph(): void
  /** 结构事件退订（teardown 用） */
  disposeEvents(): void
}

export function annotationInput(comment: string): AnnotationInput {
  return {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W7b 四格锚文本',
    prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment
  }
}

export function setupInterleavingsFixture(paperId = 'p-w7b'): InterleavingsHarness {
  const target = makeSnapshotSide(OWNER_LOCAL)
  const source = makeSnapshotSide(OWNER_PEER)
  pair(target, source)
  for (const side of [target, source]) seedPaper(side.db, paperId)
  reposForStub.current = target.repos
  const submitCalls: number[] = []
  const submitCommands: string[] = []
  const cancelCalls: number[] = []
  let snapshotCalls = 0
  const holdDeliveryIds = new Set<number>()
  const pendingDeliveries = new Map<number, () => void>()
  const broadcastOrder: string[] = []
  const coordinator = createTopicHistoryCoordinator({
    ...rendererFixtureFolderPorts(target.repos),
    processEpoch: 'w7b-interleave-epoch',
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos: target.repos, currentWorkspaceId: () => WS })],
      ['lineage', createLineageTopicAdapter({ repos: target.repos, currentWorkspaceId: () => WS })]
    ]),
    withTransaction: <T>(fn: () => T): T => target.repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge()
  })
  const generation = coordinator.newSession(WS).sessionGeneration
  installFixtureFolder(WS, generation, MAIN)
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: WS, acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      submitCalls.push(req.request.requestId)
      submitCommands.push('unit' in req.request ? req.request.unit.command : 'direction' in req.request ? req.request.direction : 'reconcile')
      const data = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
      if (holdDeliveryIds.has(req.request.requestId)) {
        return await new Promise<{ ok: true; data: typeof data }>((resolve) => {
          pendingDeliveries.set(req.request.requestId, () => resolve({ ok: true as const, data }))
        })
      }
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => {
      snapshotCalls += 1
      return { ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }
    },
    acknowledge: async (req: { generation: string; requestId: number }) => ({
      ok: true as const,
      data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) }
    }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => {
      cancelCalls.push(req.request.requestId)
      return { ok: true as const, data: topicHistoryCancelResSchema.parse(coordinator.cancelRequest(req.generation, req.request)) }
    }
  }
  graphForStub.current = () => ({
    nodes: target.repos.lineage.listGraph().nodes,
    edges: [],
    floatingNotes: [],
    lineTypeNames: defaultLineTypeNames()
  })
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(WS)
  resetTopicHistoryClientForTests()
  resetTabLanes()
  resetCommentIsolationForTests()
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
  resetLineageSessionsForTests()
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  useLineageStore.setState({
    nodes: [], edges: [], floatingNotes: [], lineTypeNames: defaultLineTypeNames(),
    status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null,
    queue: [], flushing: false, inflight: null, needsReload: false, invalidationEpoch: 0,
    undoStack: [], redoStack: [], staleHistory: null, unfinalized: false, editRevision: 0,
    folderId: MAIN, sessionGeneration: 0
  })
  const disposeEvents = bindStructureEvents()
  lineagePageMounted()
  return {
    target, source, db: target.db, repos: target.repos, coordinator, generation, paperId,
    submitCalls, submitCommands, cancelCalls, broadcastOrder,
    get snapshotCalls() { return snapshotCalls },
    holdDeliveryIds,
    releaseDelivery(requestId: number) {
      holdDeliveryIds.delete(requestId)
      pendingDeliveries.get(requestId)?.()
      pendingDeliveries.delete(requestId)
    },
    importWithBroadcast(volume) {
      const folders = eventStubs.folders.mock.calls.at(-1)?.[0]
      const lineage = eventStubs.lineage.mock.calls.at(-1)?.[0]
      return createImportSnapshotService({
        repos: target.repos,
        sendFoldersChanged: () => {
          broadcastOrder.push('folders')
          folders?.()
        },
        sendLineageChanged: () => {
          broadcastOrder.push('lineage')
          lineage?.()
        }
      }).importFromBuffer(volume)
    },
    buildVolume: () => exportVol(source),
    readerEpoch: () => currentReaderAuthorityEpoch(),
    seedAnnotation(side: SnapshotSide, id: string, comment: string, updatedAt = BASE_AT, rowPaperId?: string): Annotation {
      side.repos.annotations.insert(rowPaperId ?? paperId, annotationInput(comment))
      side.db.prepare('UPDATE annotations SET id = ?, updated_at = ? WHERE rowid = (SELECT MAX(rowid) FROM annotations)')
        .run(id, updatedAt)
      const row = side.repos.annotations.findById(id)
      if (row === null) throw new Error('种子行缺失')
      return row
    },
    seedGraphNode(side: SnapshotSide, id: string, x: number, y: number, updatedAt = BASE_AT): LineageNode {
      const node = side.repos.lineage.upsertNode({
        id, paperId: null, title: `节点${id}`, year: 2026, month: 1, slot: 0, x, y
      })
      side.db.prepare('UPDATE lineage_nodes SET updated_at = ? WHERE id = ?').run(updatedAt, id)
      return { ...node, updatedAt }
    },
    mountGraph(): void {
      lineageRegistry.ensure(MAIN)
      const nodes = target.repos.lineage.listGraph().nodes.filter((n) => n.folderId === MAIN)
      lineageRegistry.update(MAIN, { nodes, status: 'ready' })
      useLineageStore.setState((s) => ({ ...s, nodes, status: 'ready', folderId: MAIN }))
    },
    disposeEvents: () => disposeEvents()
  }
}

export function teardownInterleavingsFixture(h?: InterleavingsHarness | null): void {
  lineagePageUnmounted()
  resetFixtureFolder()
  resetCommentIsolationForTests()
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  resetLineageSessionsForTests()
  resetTabLanes()
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
  resetTopicHistoryClientForTests()
  configureReaderHistoryBackend('off')
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
  reposForStub.current = null
  h?.source.db.close()
  h?.target.db.close()
}

export { stubApi, eventStubs, vi }
