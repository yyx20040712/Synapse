/**
 * [Task 4 T8] 作用域边界与旧回执夹具单源（真实 registry/store＋真实 W1 协调器/
 * 两域适配器＋真实 reader 作用域边界服务经隔离桥桩）。可控面：隔离桥 submit
 * 回执挂起（旧图请求已提交但回执未交付）。HISTORY_ISOLATION_BUILD 的模块桩由
 * 各测试文件自持（vi.mock 文件本地作用域）。
 *
 * [V02b] 单夹前提：前置=合法单夹真实写（reader 标注＋主图改名→撤销）。真实代
 * 的固定 MAIN 双侧安装——renderer 经唯一公布通道 installActiveContext 装入
 * （读口=library.store 模块装配，恒读 store 现值）；协调器写前来源核与领域归
 * 属核共用实仓读口 fixtureFolderPorts（requireCurrent+folderHistoryReads 同
 * 源，固定 MAIN 未装=fail-closed 拒绝，不默认主图）。旁夹存量原件只在旁夹自
 * 己的会话真实结算（tests/utils/settled-history-fixture 的 createPeerHistory
 * —不借目标会话跨夹写），由 insertSettledPeerStock 在用例前置完成后按原顺序
 * 插回目标栈首；旧图回执题只用 MAIN 单夹。图恢复载入/接管/替换专用流程随磁盘
 * 恢复域退役（R23）：本夹具不装配恢复宿主或恢复流程。
 */
import { expect } from 'vitest'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { createPeerHistory, insertPeerHistory } from '../../utils/settled-history-fixture'
import type { Repos } from '../../../src/main/db/repos'
import type { FolderContext } from '../../../src/shared/history/folder-context'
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
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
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
  repos: Repos
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  generation: string
  boundaryCalls: BoundaryCall[]
  ackCalls: number[]
  /** 挂起的隔离桥 submit 请求号（旧图请求已入账、回执未交付）与其释放 */
  holdRequestIds: Set<number>
  releaseHolds(): void
}

const annInput = {
  page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W7c 引文',
  prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
  rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
}

/** 库句柄由夹具自踪：setup 建库即登记、teardown 取走即闭——前置失败时
 * afterEach 仍安全复位，不再以缺失句柄的二次错误遮蔽真实失败。 */
let activeDb: { close(): void } | undefined

export async function setupRecoveryBoundaryHarness(): Promise<RecoveryBoundaryHarness> {
  const made = makeLineageDb()
  activeDb = made.db
  const { db, repos } = made
  seedPaper(db, 'p-reader')
  repos.lineage.upsertNode({ id: 'A1', paperId: null, title: '节点A1', year: 2026, month: 1, slot: 0, x: 1, y: 1 })
  repos.lineage.upsertNode({ id: 'B1', paperId: null, title: '节点B1', year: 2026, month: 1, slot: 0, x: 1, y: 1 })
  // 旁图实库行（真实第二图夹——V02b 起旁夹历史只在旁夹会话结算，旁图不再经
  // 目标会话写史；upsertNode 缺省入主图——与主测同法改归属）
  repos.withTransaction(() => {
    db.prepare('INSERT INTO collections (id, name, position) VALUES (?, ?, 0)').run(OTHER, '旁图')
    db.prepare('UPDATE lineage_nodes SET folder_id = ? WHERE id = ?').run(OTHER, 'B1')
  })
  // [V02b] 写前来源核与领域归属核＝实仓读口（requireCurrent+folderHistoryReads
  // 同源；固定 MAIN 未装=fail-closed，与生产 source-missing 同向）
  const installed: { ctx: FolderContext | null } = { ctx: null }
  const sourcePorts = fixtureFolderPorts(repos, () => {
    if (installed.ctx === null) throw new Error('固定 MAIN 活动夹未安装（fail-closed）')
    return installed.ctx
  })
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w7c-renderer',
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => WS })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    requireCurrent: sourcePorts.requireCurrent,
    folderHistoryReads: sourcePorts.folderHistoryReads
  })
  const generation = coordinator.newSession(WS).sessionGeneration
  // [V02b] 真实代的固定 MAIN：renderer 经唯一公布通道装入（读口恒读 store 现值）；
  // 协调器写前核同一值（实仓在场一并核实——错代/越界由 main 拒绝）
  const fixedMain = fixtureSource(WS, generation, MAIN)
  installed.ctx = fixedMain
  useLibraryStore.getState().installActiveContext(fixedMain)
  const boundaryCalls: BoundaryCall[] = []
  const ackCalls: number[] = []
  const holdRequestIds = new Set<number>()
  const pendingHolds: Array<() => void> = []
  const boundaryService = createTopicScopeBoundaryService({
    isGenerationActive: (gen) => coordinator.getSnapshot(gen).status === 'active',
    currentWorkspaceId: () => WS,
    isHistoryFaulted: () => false,
    evict: (gen, cause) => coordinator.evict(gen, cause),
    markHistoryFault: () => undefined
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: WS, acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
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

  // 建置顺序沿全局 LIFO：reader 先入 past，目标位移最后推入、随后撤顶
  // 入 future（forward 清 future——末位撤销才保得住双侧形态）
  useLineageStore.setState({
    nodes: [graphNode('A1')], edges: [], floatingNotes: [], lineTypeNames: defaultLineTypeNames(),
    folderId: MAIN, status: 'ready', error: null, queue: [], inflight: null, flushing: false,
    undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, needsReload: false, saveStatus: 'clean', lastWriteError: null
  })
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], tool: 'select', paletteFor: null })
  // W2 reader 单元（同夹域限定保留面——真实 reader 适配器实写；sourceInstance=
  // tab-recovery-probe，供 reader 关页真边界清除）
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

  return {
    db,
    repos,
    coordinator,
    generation,
    boundaryCalls,
    ackCalls,
    holdRequestIds,
    releaseHolds: () => {
      for (const resolve of pendingHolds.splice(0)) resolve()
    }
  }
}

/**
 * [V02b] 旁夹存量原件：旁夹在自己的会话真实结算一件行名正写（原实例=旁夹会话
 * 代——旁夹图会话身份），前置完成后按原顺序插回目标栈首（afterId=null）。只
 * 构造存量反例：不走目标会话跨夹写（写前归属核对异夹零写拒绝），不动目标账
 * 本与连续确认（insertPeerHistory 自核两面前后相等）。
 */
export async function insertSettledPeerStock(harness: RecoveryBoundaryHarness): Promise<void> {
  const peer = createPeerHistory(harness.repos, WS, OTHER)
  const peerGeneration = peer.snapshot().generation
  await peer.forward({
    unitId: crypto.randomUUID(),
    domain: 'lineage',
    scopeId: [OTHER],
    command: 'line-type-names',
    forward: { kind: 'line-type-names', workspaceId: WS, folderId: OTHER, expected: defaultLineTypeNames(), names: NAMES_OTHER },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  } satisfies TopicHistoryUnit, peerGeneration)
  insertPeerHistory(harness.coordinator, harness.generation, peer, null)
}

export async function teardownRecoveryBoundaryHarness(): Promise<void> {
  lineagePageUnmounted()
  resetLineageSessionsForTests()
  resetTopicScopeBoundaryForTests()
  resetTopicHistoryClientForTests()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetReaderHistoryBackendForTests()
  // [V02b] 固定 MAIN 复位：读口恢复未核实=null（不残留测试活动夹）
  useLibraryStore.setState({ ctx: null, ctxState: 'idle', ctxError: null, pendingFolderId: null })
  const dbHandle = activeDb
  activeDb = undefined
  dbHandle?.close()
}

export { WS, MAIN, OTHER, graphNode as makeNode }
