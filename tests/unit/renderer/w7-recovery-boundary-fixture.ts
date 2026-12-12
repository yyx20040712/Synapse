/**
 * W7c 恢复替换边界测试夹具单源（真实 registry/store＋真实恢复宿主端口装配
 * ＋真实 W1 协调器/两域适配器/真实作用域边界服务经隔离桥桩）。可控面：确认
 * 决策（ask 回调）、takeOver save 结果、隔离桥 submit 挂起（旧 W3 回执）。
 * HISTORY_ISOLATION_BUILD 的模块桩由各测试文件自持（vi.mock 文件本地作用域）。
 */
import { expect, vi, type Mock } from 'vitest'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import {
  topicHistorySnapshotSchema,
  topicHistoryResponseSchema,
  topicHistoryCancelResSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { topicScopeBoundaryResSchema } from '../../../src/shared/history/topic-scope-boundary'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { buildRecoverySchedulerInit } from '../../../src/renderer/features/lineage/recovery-host-ports'
import { createRestoreFlow } from '../../../src/renderer/features/lineage/recovery-restore-flow'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  ensureTopicHistorySession,
  prepareTopicAnnotationCreate,
  prepareTopicHistoryUnitReverse,
  submitPreparedTopicAnnotationCreate,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import { resetTopicScopeBoundaryForTests } from '../../../src/renderer/shared/history/topic-scope-boundary'
import { defaultLineTypeNames, type LineageNode } from '@shared/models/lineage'
import type { LineageRecoveryPayload } from '@shared/recovery/schemas'

const WS = 'default'
const MAIN = '__main__'
/** [W12-E1②] 建栈手势种子（恰六行契约——line-type-names 整组成员）。 */
const NAMES_OTHER = ['乙1', '乙2', '乙3', '乙4', '乙5', '乙6']
const NAMES_MAIN = ['甲1', '甲2', '甲3', '甲4', '甲5', '甲6']
export const NAMES_MAIN_SECOND = ['甲二1', '甲二2', '甲二3', '甲二4', '甲二5', '甲二6']
const OTHER = 'f-other'

export function graphNode(id: string, folderId: string = MAIN, patch: Partial<LineageNode> = {}): LineageNode {
  return { id, paperId: null, title: `节点${id}`, year: 2026, x: 1, y: 1, month: 1, slot: 0, folderId, createdAt: 't', updatedAt: 't', ...patch }
}

export interface BoundaryCall {
  domain: string
  scopeId: string
  closedInstance: string
  generation: string
}

export interface RecoveryBoundaryHarness {
  db: { close(): void }
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  generation: string
  boundaryCalls: BoundaryCall[]
  ackCalls: number[]
  /** 挂起的隔离桥 submit 请求号（旧 W3 回执形态）与其释放 */
  holdRequestIds: Set<number>
  releaseHolds(): void
  saveCalls: LineageRecoveryPayload[]
  setSavePending(): void
  setPayload(payload: LineageRecoveryPayload): void
  flow: ReturnType<typeof createRestoreFlow>
  host: ReturnType<typeof buildRecoverySchedulerInit>
  ask: Mock
  gateSpy: Mock
  payload: LineageRecoveryPayload
}

const annInput = {
  page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W7c 引文',
  prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
  rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
}

export async function setupRecoveryBoundaryHarness(askImpl: (kind: string) => boolean): Promise<RecoveryBoundaryHarness> {
  const made = makeLineageDb()
  const { db, repos } = made
  seedPaper(db, 'p-reader')
  repos.lineage.upsertNode({ id: 'A1', paperId: null, title: '节点A1', year: 2026, month: 1, slot: 0, x: 1, y: 1 })
  repos.lineage.upsertNode({ id: 'B1', paperId: null, title: '节点B1', year: 2026, month: 1, slot: 0, x: 1, y: 1 })
  // 旁图节点归属真实第二图（upsertNode 缺省入主图——与主测同法改归属）
  repos.withTransaction(() => {
    db.prepare('INSERT INTO collections (id, name, position) VALUES (?, ?, 0)').run(OTHER, '旁图')
    db.prepare('UPDATE lineage_nodes SET folder_id = ? WHERE id = ?').run(OTHER, 'B1')
  })
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w7c-renderer',
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => WS })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn)
  })
  const generation = coordinator.newSession(WS).sessionGeneration
  const boundaryCalls: BoundaryCall[] = []
  const ackCalls: number[] = []
  const holdRequestIds = new Set<number>()
  const pendingHolds: Array<() => void> = []
  const fault = { current: false }
  const boundaryService = createTopicScopeBoundaryService({
    isGenerationActive: (gen) => coordinator.getSnapshot(gen).status === 'active',
    currentWorkspaceId: () => WS,
    isHistoryFaulted: () => fault.current,
    evict: (gen, cause) => coordinator.evict(gen, cause),
    markHistoryFault: () => {
      fault.current = true
    }
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: WS, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      const data = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
      if (holdRequestIds.has(req.request.requestId)) {
        await new Promise<void>((resolve) => {
          pendingHolds.push(resolve)
        })
      }
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => {
      ackCalls.push(req.requestId)
      return { ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }
    },
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({
      ok: true as const,
      data: topicHistoryCancelResSchema.parse(coordinator.cancelRequest(req.generation, req.request))
    }),
    scopeBoundary: async (req) => {
      const parsed = topicScopeBoundaryResSchema.parse(boundaryService.apply(req))
      if (parsed.phase === 'committed' || parsed.phase === 'stale') {
        boundaryCalls.push({ domain: req.domain, scopeId: req.scopeId, closedInstance: req.closedInstance, generation: req.sessionGeneration })
      }
      return { ok: true as const, data: parsed }
    }
  }
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(WS)
  resetTopicHistoryClientForTests()
  resetTopicScopeBoundaryForTests()
  resetLineageSessionsForTests()
  lineagePageMounted()
  await ensureTopicHistorySession()

  // 建置顺序沿全局 LIFO：旁图与 reader 先入 past，目标位移最后推入、随后撤顶
  // 入 future（forward 清 future——末位撤销才保得住双侧形态）
  useLineageStore.setState({
    nodes: [graphNode('A1')], edges: [], floatingNotes: [], lineTypeNames: defaultLineTypeNames(),
    folderId: MAIN, status: 'ready', error: null, queue: [], inflight: null, flushing: false,
    undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, needsReload: false, saveStatus: 'clean', lastWriteError: null
  })
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], tool: 'select', paletteFor: null })
  // 旁图真实 W1 单元（对照面——域限定保留）；[W12-E1②] 建栈手势换保留成员
  // line-type-names（node-move 专链退役——域限定对照面不变）
  lineageRegistry.ensure(OTHER)
  lineageRegistry.update(OTHER, { nodes: [graphNode('B1', OTHER)], status: 'ready' })
  lineageRegistry.lane(OTHER).commands.saveLineTypeNames(NAMES_OTHER)
  await lineageRegistry.lane(OTHER).save()
  // W2 reader 单元（同夹域限定保留面——真实 reader 适配器实写）
  const readerPrepared = await prepareTopicAnnotationCreate({ workspaceId: WS, paperId: 'p-reader', originInstance: 'tab-recovery-probe', annotation: annInput })
  if (!readerPrepared.done) throw new Error('reader prepare failed')
  const readerOutcome = await submitPreparedTopicAnnotationCreate(readerPrepared.prepared)
  if (!readerOutcome.done) throw new Error('reader create failed')
  // 目标图（主图）真实 W1 双侧：行名 past＋撤顶 future（origin=图会话身份）
  useLineageStore.getState().saveLineTypeNames(NAMES_MAIN)
  await useLineageStore.getState().save()
  // [批二 T7] 逆向真实入口同径：未决核账门（新建置无未决=null）→读顶→prepare→FromTop
  expect(await lineageGlobalHistoryPort.reconcileUnresolved('undo')).toBeNull()
  // identity=lane 所查 registry entry 的现时三键（store 投影的 sessionGeneration
  // 可能滞留模块初始化期值——FromTop 同代门以会话真相为准，防夹具假红）
  const identity = ((d) => ({ folderId: d.folderId, sessionGeneration: d.sessionGeneration, invalidationEpoch: d.invalidationEpoch }))(lineageRegistry.entry(MAIN)!.data)
  const reverseTop = await readTopicReverseTop('undo')
  if (!reverseTop.done) throw new Error(`读顶失败：${reverseTop.reason}`)
  const reversePrepared = await prepareTopicHistoryUnitReverse({ workspaceId: WS, domain: 'lineage', scopeId: identity.folderId, direction: 'undo', originInstance: String(identity.sessionGeneration), top: reverseTop.top })
  if (!reversePrepared.done) throw new Error(`逆向准备失败：${reversePrepared.reason}`)
  expect(await useLineageStore.getState().isolationHistoryFromTop(reversePrepared.prepared, identity)).toBe(true)

  const saveCalls: LineageRecoveryPayload[] = []
  let savePending = false
  const payload: LineageRecoveryPayload = {
    folderId: MAIN,
    graph: { nodes: [graphNode('A1', MAIN, { x: 99, y: 99 }), graphNode('A1-new', MAIN, { x: 2, y: 2 })], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [] },
    queue: [{ kind: 'patch-node', id: 'A1', patch: { x: 99, y: 99 } }],
    draft: null
  }
  const ask = vi.fn(async (decision: { kind: string }) => askImpl(decision.kind))
  const gateSpy = vi.fn()
  const host = buildRecoverySchedulerInit(ask, { workspaceId: () => WS })
  const flow = createRestoreFlow({
    ports: {
      getState: () => ({ phase: 'await-decision', slotKind: 'available', file: { token: 'tok' }, busy: false, pendingChip: false }),
      getGen: () => 0,
      read: async () => ({ status: 'found', payload }),
      save: async (p: unknown) => {
        saveCalls.push(p as LineageRecoveryPayload)
        return savePending ? { status: 'pending', token: 't', epoch: 0 } : { status: 'saved', token: 'new', epoch: 0 }
      },
      adoptEpoch: () => undefined,
      emit: () => undefined,
      setGateOpen: gateSpy
    } as never,
    getHost: () => host as never,
    onLoaded: () => undefined,
    emit: () => undefined,
    setGateOpen: gateSpy,
    onGateReopened: () => undefined,
    onTakeOver: () => undefined
  })
  return {
    db,
    coordinator,
    generation,
    boundaryCalls,
    ackCalls,
    holdRequestIds,
    releaseHolds: () => {
      for (const resolve of pendingHolds.splice(0)) resolve()
    },
    saveCalls,
    setSavePending: () => {
      savePending = true
    },
    setPayload: (next) => {
      payload.folderId = next.folderId
      payload.graph = next.graph
      payload.queue = next.queue
      payload.draft = next.draft
    },
    flow,
    host,
    ask,
    gateSpy,
    payload
  }
}

export async function teardownRecoveryBoundaryHarness(dbHandle: { close(): void }): Promise<void> {
  lineagePageUnmounted()
  resetLineageSessionsForTests()
  resetTopicScopeBoundaryForTests()
  resetTopicHistoryClientForTests()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetReaderHistoryBackendForTests()
  dbHandle.close()
}

export { WS, MAIN, OTHER, graphNode as makeNode }
