// Task 5/D 公共取证世界：真实 SQLite＋双域协调器（reader/lineage＋reader 文本和解）＋真实
// createTopicScopeBoundaryService＋七方法桥；同夹 A/B、同年月两卡（NODE_A 实指 A）；组合根
// installTopicBusinessSurfaces 接 onEvicted→installTopicLifecycleEvictions。调用示例：
//   const world = await setupReaderScopeWorld(); const instA = await world.openTab(PAPER_A)
//   await world.writePaperNote(PAPER_A, 'A 总评'); const ui = world.mountUi()
//   const hold = world.holdBoundary('before-delegate'); ui.clickClose(PAPER_A)
//   await world.waitFor(() => world.tab(PAPER_A).closingPhase === 'confirm', 'confirm')
//   ui.confirmClose(); const call = await hold.reached; hold.release(); await world.dispose()
// 时序：正向写辅助 await 真实终态；关页/按钮/按键 fire-and-forget，用 hold.reached 或
// waitFor 观察真实状态（无固定延时猜）。reader 页默认未挂：定位尝试记 openPaperRequests；
// setReaderPageMounted(true) 后记 locateAnchorCalls（anchor-locate spy）；清观察用 clearLocateObservations。
// dispose 统一放行闸门、卸载 UI、复位模块态并关库；每次用例配一个 world，afterEach 调 dispose。
import { installCommandFolder } from './folder-command-fixture'
import { vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
const locateAnchorMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => 'exact' as const))
vi.mock('../../../src/renderer/features/reader/anchors/anchor-locate', () => ({ locateAnchor: locateAnchorMock }))
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { createTestDb } from '../../utils/fixtures'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { toAppError, type Result } from '../../../src/shared/app-error'
import type { ApiHandlers } from '../../../src/shared/ipc/api-surface'
import type { TopicEntityDeps } from '../../../src/shared/history/topic-entity-deps'
import type { TopicHistorySnapshot } from '../../../src/shared/history/topic-contract'
import type { Note } from '../../../src/shared/models/note'
import { annotationSchema, type Annotation, type AnnotationKind } from '../../../src/shared/models/annotation'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'
import type { LineageNode } from '../../../src/shared/models/lineage'
import type { TabState } from '../../../src/renderer/features/reader/state/tab-state'
import type { LineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import type { SqliteDb } from '../../../src/main/db/connection'
import { createReaderService } from '../../../src/main/services/reader.service'
import { createNotesService } from '../../../src/main/services/notes.service'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋本世界实夹 FOLDER_ID；装配单源=tests/utils/renderer-fixture-folder）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import { useReaderStore, createReaderStoreInitialState } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { ReaderToolbarCommands } from '../../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'
// [T6.2] 单挂夹具显式装配统一进入判定端口（正式 TabBar 激活/真关 D2/历史定位
// 落地均要求已核准端口与签身份；不装配即拒绝——不设全局默认成功）
import { bindReaderEntryFixture, paperFolderId } from './reader-entry-fixture'
import { useGlobalHistoryShortcuts } from '../../../src/renderer/app/topic-history/global-history-shortcuts'
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { ensureTopicHistorySession, peekTopicHistorySession, prepareTopicAnnotationCreate, resetTopicHistoryClientForTests, submitPreparedTopicAnnotationCreate } from '../../../src/renderer/shared/history/topic-history-client'
import { installTopicBusinessSurfaces } from '../../../src/renderer/app/topic-business-assembly'
import { resetTopicLifecycleForTests } from '../../../src/renderer/shared/history/topic-lifecycle-client'
import { resetNoteTopicBridgeForTests } from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { resetTopicScopeBoundaryForTests } from '../../../src/renderer/shared/history/topic-scope-boundary'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { clearAllReaderOpHistory, openReaderOpHistory } from '../../../src/renderer/features/reader/state/reader-op-history-registry'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'
import { resetNoteAssociationsForTests } from '../../../src/renderer/features/notes/notes-topic-reconcile'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeBoundaryForTests } from '../../../src/renderer/shared/history/topic-finalize-boundary'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import { resetRetainedTopicAnnotationDeletesForTests } from '../../../src/renderer/shared/history/topic-annotation-delete-client'
import { dispatchCommentSave, resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { normalizeTextRawWriteResult } from '../../../src/renderer/shared/history/text-history-command-context'
import { readerPageMounted, readerPageUnmounted } from '../../../src/renderer/features/reader/view/reader-page-presence'
import { OPEN_PAPER_EVENT, takePendingOpenPaper, type OpenPaperRequest } from '../../../src/renderer/shared/open-paper-bus'
import { setLineageHistorySelectSink } from '../../../src/renderer/features/lineage/lineage-history-locate'
import { unregisterKeymap } from '../../../src/renderer/shared/keymap'
import { createEvictedHub, createReaderScopeBridge } from './reader-scope-bridge'
export type { BoundaryCallRecord, BoundaryGateStage, BoundaryMatch, EvictedEventRecord, HoldHandle, SnapshotCallRecord, SnapshotMatch, SubmitCallRecord, SubmitGateStage, SubmitMatch, SubmitFailureArm, CancelCallRecord, AckCallRecord, ReaderScopeBridge } from './reader-scope-bridge'

export const WORKSPACE_ID = 'ws-reader-scope'
export const FOLDER_ID = 'folder-reader-scope'
export const PAPER_A = 'p-a'; export const PAPER_B = 'p-b'; export const NODE_A = 'n-a'; export const NODE_A2 = 'n-a2'
export const GRAPH_YEAR = 2026; export const GRAPH_MONTH = 1

export interface UnitRow { unitId: string; domain: string; command: string; scope: readonly string[]; sourceInstance: string | null }
export interface ReverseTopRow extends UnitRow { version: number }
export type ClosingPhase = 'none' | 'flushing' | 'confirm' | 'error'
export interface TabRow { exists: boolean; instanceId: string | null; status: TabState['status'] | null; title: string; annotationIds: string[]; unfinalized: boolean; editRevision: number; dirty: boolean; closingPhase: ClosingPhase; closingError: string | null }
export interface NoteStateRow { contentMd: string; pending: boolean; saving: boolean; saveFailed: boolean; loaded: boolean; awaitingVerify: boolean; dbContentMd: string | null; dbUpdatedAt: string | null }
export interface NodeSlotRow { id: string; slot: number | null }
export interface TabLifecycleEvent { seq: number; kind: 'added' | 'removed' | 'replaced'; paperId: string; instanceId: string | null }
export interface LocateCallRow { paperId: string; annotationId: string | null; anchorPage: number | null; anchorPresent: boolean }
export interface OpenPaperRequestRow { paperId: string; anchor: 'absent' | 'null' | 'value' }
export interface MountUiOptions { tabBar?: boolean; readerToolbar?: boolean; lineageToolbar?: boolean; shortcuts?: boolean }
export interface ReaderScopeUi {
  unmount(): void; clickTab(paperId: string): void; pressTabKey(paperId: string, key: 'Enter' | ' ' | 'Delete'): KeyboardEvent
  clickClose(paperId: string): void; hasCloseDialog(): boolean; closeDialogText(): string | null
  confirmClose(): void; cancelClose(): void; retryClose(): void; leaveClose(): void; closeDialogX(): void; pressEscapeKey(): KeyboardEvent
  clickDialogOverlay(): void
  toolbarDisabled(which: 'reader' | 'lineage', direction: 'undo' | 'redo'): boolean
  clickToolbar(which: 'reader' | 'lineage', direction: 'undo' | 'redo'): void
  pressUndoKey(): KeyboardEvent; pressRedoShiftKey(): KeyboardEvent; pressRedoYKey(): KeyboardEvent
  dirtyDotPresent(paperId: string): boolean
}
export interface ReaderScopeNotesPanel {
  textarea(): HTMLTextAreaElement; value(): string; statusText(): string; inputState(): { disabled: boolean; readOnly: boolean }
  typeText(text: string): void; blur(): void; pressKey(key: string, init?: KeyboardEventInit): KeyboardEvent; unmount(): void
}
export interface CreateAnnotationOptions { comment?: string; kind?: AnnotationKind; quoteText?: string; originInstance?: string; echoToStore?: boolean }

type ReaderReq<K extends keyof ApiHandlers['reader']> = Parameters<ApiHandlers['reader'][K]>[0]
type NotesReq<K extends keyof ApiHandlers['notes']> = Parameters<ApiHandlers['notes'][K]>[0]
interface ActiveServices { reader: ApiHandlers['reader']; notes: ApiHandlers['notes']; graph(folderId?: string): LineageGraphRes }
let activeServices: ActiveServices | null = null
async function apiCall<T>(call: (s: ActiveServices) => Promise<T> | T): Promise<Result<T>> {
  const services = activeServices
  if (services === null) throw new Error('reader-scope-world 未启动（先 setupReaderScopeWorld）')
  try { return { ok: true, data: await call(services) } } catch (error) { return { ok: false, error: toAppError(error) } }
}
makeApiStub({
  reader: {
    open: vi.fn((req: ReaderReq<'open'>) => apiCall((s) => s.reader.open(req))),
    saveAnnotation: vi.fn((req: ReaderReq<'saveAnnotation'>) => apiCall((s) => s.reader.saveAnnotation(req))),
    updateAnnotation: vi.fn((req: ReaderReq<'updateAnnotation'>) => apiCall((s) => s.reader.updateAnnotation(req))),
    deleteAnnotation: vi.fn((req: ReaderReq<'deleteAnnotation'>) => apiCall((s) => s.reader.deleteAnnotation(req))),
    listAnnotations: vi.fn((req: ReaderReq<'listAnnotations'>) => apiCall((s) => s.reader.listAnnotations(req))),
    saveProgress: vi.fn((req: ReaderReq<'saveProgress'>) => apiCall((s) => s.reader.saveProgress(req)))
  },
  notes: {
    get: vi.fn((req: NotesReq<'get'>) => apiCall((s) => s.notes.get(req))),
    save: vi.fn((req: NotesReq<'save'>) => apiCall((s) => s.notes.save(req)))
  },
  lineage: { graph: vi.fn((req: { folderId?: string }) => apiCall((s) => s.graph(req.folderId))) }
})

const PANES: LineagePaneControls = {
  navCollapsed: false, toggleNav: () => undefined,
  sidebar: { width: 252, collapsed: false, onResizeStart: () => undefined, onResizeKey: () => undefined, collapse: () => undefined, expand: () => undefined }
}
function ShortcutProbe(): JSX.Element | null { useGlobalHistoryShortcuts(); return null }
let pendingAct: Promise<unknown> | null = null
function syncAct(fn: () => void): void { if (pendingAct !== null) { fn(); return } act(fn) }
async function asyncAct<T,>(fn: () => T | Promise<T>): Promise<T> {
  if (pendingAct !== null) return await fn()
  const flight = act(fn); pendingAct = flight
  try { return await flight } finally { if (pendingAct === flight) pendingAct = null }
}
function mountRoot(node: JSX.Element): { root: Root; host: HTMLDivElement } {
  const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host)
  syncAct(() => { root.render(node) }); return { root, host }
}
function unmountRoot(handle: { root: Root; host: HTMLDivElement }): void { syncAct(() => { handle.root.unmount() }); handle.host.remove() }
function resetRenderModules(): void {
  const resets = [resetTopicScopeBoundaryForTests, resetTopicLifecycleForTests, resetNoteTopicBridgeForTests, resetTopicHistoryClientForTests, resetReaderReverseForTests, resetGlobalHistoryCommandForTests, resetGlobalHistorySurfaceForTests, resetNoteAuthorityForTests, resetNoteTopicWriteForTests, resetNoteAssociationsForTests, resetTopicFinalizeIntentsForTests, resetTopicFinalizeBoundaryForTests, resetTopicFinalizeCoordinatorForTests, resetTopicFinalizeViewForTests, resetRetainedTopicAnnotationDeletesForTests, resetReaderTextSharedHistoryForTests, resetTabLanes, resetCommentIsolationForTests, clearAllTextHistory, clearAllReaderOpHistory]
  for (const reset of resets) reset()
  useNotesStore.getState().resetEditStateForTests()
  useNotesStore.setState({ noteByPaper: {}, noteReadOkByPaper: {}, noteAuthorityUnsettledByPaper: {} })
  useReaderStore.setState(createReaderStoreInitialState())
  // [T6.3-B] 已核 C 随世界装配/拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  useLineageViewStore.getState().resetForWorkspace()
  unregisterKeymap('topic-history-global')
}

export async function setupReaderScopeWorld() {
  resetRenderModules()
  resetLineageSessionsForTests()
  locateAnchorMock.mockClear()
  takePendingOpenPaper()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const db: SqliteDb = createTestDb()
  const repos: Repos = createRepos(db)
  seedFolder(db, FOLDER_ID, '同夹证据图'); seedPaper(db, PAPER_A, FOLDER_ID); seedPaper(db, PAPER_B, FOLDER_ID)
  const nodeSeed = { year: GRAPH_YEAR, month: GRAPH_MONTH, folderId: FOLDER_ID }
  repos.lineage.upsertNode({ id: NODE_A, paperId: PAPER_A, title: 'A 图卡', slot: 0, x: 1, y: 2, ...nodeSeed })
  repos.lineage.upsertNode({ id: NODE_A2, paperId: null, title: 'A2 图卡', slot: 1, x: 5, y: 6, ...nodeSeed })
  const readerService = createReaderService({ repos, currentWorkspaceId: () => WORKSPACE_ID })
  const notesService = createNotesService({ repos, currentWorkspaceId: () => WORKSPACE_ID })
  const graphPayload = (folderId?: string): LineageGraphRes => {
    const scoped = folderId ?? FOLDER_ID; const graph = repos.lineage.listGraph()
    const nodes = graph.nodes.filter((node) => node.folderId === scoped).map((node) => structuredClone(node))
    const ids = new Set(nodes.map((node) => node.id))
    return { nodes, edges: graph.edges.filter((edge) => ids.has(edge.fromNode) && ids.has(edge.toNode)).map((edge) => structuredClone(edge)), paperMetrics: {}, lineTypeNames: repos.lineage.getLineTypeNames(scoped), pubNos: {}, tagNames: {}, floatingNotes: repos.floatingNotes.listByFolder(scoped).map((note) => structuredClone(note)) }
  }
  activeServices = { reader: readerService, notes: notesService, graph: graphPayload }
  let historyFault = false
  const evictedHub = createEvictedHub()
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => WORKSPACE_ID })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WORKSPACE_ID })]
    ]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    onEvicted: (event) => { evictedHub.emit(event) },
    isHistoryFaulted: () => historyFault,
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(repos)
  })
  const generation = coordinator.newSession(WORKSPACE_ID).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代＋本世界实夹安装（mountUi 的 installCommandFolder
  // 同夹重核同值——序号不变，装配单一身份）
  installFixtureFolder(WORKSPACE_ID, generation, FOLDER_ID)
  const scopeBoundaryService = createTopicScopeBoundaryService({
    isGenerationActive: (gen) => coordinator.getSnapshot(gen).status === 'active',
    currentWorkspaceId: () => WORKSPACE_ID, isHistoryFaulted: () => historyFault,
    evict: (gen, cause) => historyFault ? { status: 'stale', removedPastUnitIds: [], removedFutureUnitIds: [], removedGrantIds: [], version: 0 } : coordinator.evict(gen, cause),
    markHistoryFault: () => { historyFault = true }
  })
  const bridge = createReaderScopeBridge({ workspaceId: WORKSPACE_ID, generation: () => generation, coordinator, scopeBoundary: (request) => scopeBoundaryService.apply(request), evicted: evictedHub })
  configureReaderHistoryBackend('reader'); setReaderHistoryWorkspaceId(WORKSPACE_ID); resetTopicHistoryClientForTests()
  await ensureTopicHistorySession(); installTopicBusinessSurfaces()
  // [T6.2] 核准端口：签=篇实库归属（openTab/seedTab 按 FOLDER_ID 签身份），
  // 核准前按 papers.folder_id 实属核验目标篇（非默认成功）；真实异步串行由
  // folder-reader-* 专测
  const unbindReaderNav = bindReaderEntryFixture({
    activeFolderId: FOLDER_ID,
    owns: (paperId, targetFolderId) => paperFolderId(db, paperId) === targetFolderId,
    workspaceId: WORKSPACE_ID,
    generation
  })
  let lineageMounted = true; lineagePageMounted()
  let readerMounted = false
  let disposed = false
  const openPaperLog: OpenPaperRequestRow[] = []
  const onOpenPaper = (event: Event): void => {
    const detail = (event as CustomEvent<OpenPaperRequest>).detail
    if (typeof detail?.paperId === 'string') openPaperLog.push({ paperId: detail.paperId, anchor: detail.anchor === undefined ? 'absent' : detail.anchor === null ? 'null' : 'value' })
  }
  window.addEventListener(OPEN_PAPER_EVENT, onOpenPaper)
  const selectedNodes: string[] = []
  setLineageHistorySelectSink((nodeId) => { if (nodeId !== null) selectedNodes.push(nodeId) })
  const tabLog: TabLifecycleEvent[] = []; let tabEventSeq = 0
  const unsubscribeTabs = useReaderStore.subscribe((state, previous) => {
    for (const [paperId, current] of Object.entries(state.tabs)) {
      const before = previous.tabs[paperId]
      if (before === undefined) tabLog.push({ seq: ++tabEventSeq, kind: 'added', paperId, instanceId: current.instanceId ?? null })
      else if (before.instanceId !== current.instanceId) tabLog.push({ seq: ++tabEventSeq, kind: 'replaced', paperId, instanceId: current.instanceId ?? null })
    }
    for (const [paperId, before] of Object.entries(previous.tabs)) {
      if (state.tabs[paperId] === undefined) tabLog.push({ seq: ++tabEventSeq, kind: 'removed', paperId, instanceId: before.instanceId ?? null })
    }
  })
  const showGraph = (): void => {
    syncAct(() => {
      lineageRegistry.activate(FOLDER_ID)
      const payload = graphPayload(FOLDER_ID)
      useLineageStore.setState({
        nodes: payload.nodes, edges: payload.edges, floatingNotes: payload.floatingNotes, lineTypeNames: payload.lineTypeNames,
        folderId: FOLDER_ID, status: 'ready', error: null, queue: [], undoStack: [], redoStack: [],
        saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null, flushing: false, inflight: null,
        unfinalized: false, editRevision: 0, needsReload: false, staleHistory: null
      })
      useLineageViewStore.setState({ focusSet: [] })
    })
  }
  showGraph()
  const settle = async (turns = 40): Promise<void> => { await asyncAct(async () => { for (let i = 0; i < turns; i += 1) await Promise.resolve() }) }
  const waitFor = async <T,>(predicate: () => T | null | undefined | false, label: string, maxTurns = 400): Promise<T> => {
    for (let i = 0; i < maxTurns; i += 1) {
      const value = predicate(); if (value !== null && value !== undefined && value !== false) return value
      await asyncAct(async () => { await Promise.resolve() })
    }
    throw new Error(`[reader-scope-world] 等待条件未满足：${label}`)
  }
  const unitRow = (unit: TopicHistorySnapshot['past'][number]): UnitRow => ({ unitId: unit.unitId, domain: unit.domain, command: unit.command, scope: [...unit.scopeId], sourceInstance: unit.sourceInstance ?? null })
  const mainSnapshot = (): TopicHistorySnapshot => coordinator.getSnapshot(generation)
  const projectionSnapshot = (): TopicHistorySnapshot | null => peekTopicHistorySession()?.projection.snapshot ?? null
  const units = (side: 'past' | 'future' = 'past', source: 'main' | 'projection' = 'main'): UnitRow[] => {
    const snap = source === 'main' ? mainSnapshot() : projectionSnapshot()
    return snap === null ? [] : (side === 'past' ? snap.past : snap.future).map(unitRow)
  }
  const entityDepsOf = (unitId: string, source: 'main' | 'projection' = 'main'): TopicEntityDeps | null => {
    const snap = source === 'main' ? mainSnapshot() : projectionSnapshot()
    return snap === null ? null : [...snap.past, ...snap.future].find((unit) => unit.unitId === unitId)?.entityDeps ?? null
  }
  const tab = (paperId: string): TabRow => {
    const current = useReaderStore.getState().tabs[paperId]; const annotations = current?.annotations ?? []
    return { exists: current !== undefined, instanceId: current?.instanceId ?? null, status: current?.status ?? null, title: current?.title ?? '', annotationIds: annotations.map((item) => item.id), unfinalized: current?.unfinalized === true, editRevision: current?.editRevision ?? 0, dirty: current?.dirty === true, closingPhase: current?.closing?.phase ?? 'none', closingError: current?.closing?.error ?? null }
  }
  const noteState = (paperId: string): NoteStateRow => {
    const notes = useNotesStore.getState(); const draft = notes.noteByPaper[paperId]; const row = repos.notes.findByPaper(paperId)
    return { contentMd: draft?.contentMd ?? '', pending: draft?.pending === true, saving: draft?.saving === true, saveFailed: draft?.saveFailed === true, loaded: notes.noteReadOkByPaper[paperId] === true, awaitingVerify: notes.noteSaveAwaitingVerify(paperId), dbContentMd: row?.contentMd ?? null, dbUpdatedAt: row?.updatedAt ?? null }
  }
  const dbNode = (id: string): LineageNode | null => repos.lineageHistory.getNode(id)
  const nodeSlots = (source: 'db' | 'store' = 'db'): NodeSlotRow[] => [NODE_A, NODE_A2].map((id) => ({
    id, slot: source === 'db' ? (repos.lineageHistory.getNode(id)?.slot ?? null) : (useLineageStore.getState().nodes.find((node) => node.id === id)?.slot ?? null)
  }))
  const annotationIds = (paperId: string, source: 'store' | 'db' = 'store'): string[] => source === 'store' ? (useReaderStore.getState().tabs[paperId]?.annotations ?? []).map((item) => item.id) : repos.annotations.listByPaper(paperId).map((item) => item.id)

  let uiHandle: { root: Root; host: HTMLDivElement } | null = null
  let notesHandle: { root: Root; host: HTMLDivElement } | null = null
  let dragCounter = 0; let quoteCounter = 0
  const mountUi = (options: MountUiOptions = {}): ReaderScopeUi => {
    installCommandFolder(WORKSPACE_ID, generation, FOLDER_ID)
    if (uiHandle !== null) throw new Error('UI 已挂载（先 unmount）')
    const handle = mountRoot(
      <div>
        {(options.tabBar ?? true) && <TabBar />}
        {(options.readerToolbar ?? true) && <ReaderToolbarCommands />}
        {(options.lineageToolbar ?? true) && <LineageToolbar graphName="同夹证据图" panes={PANES} />}
        {(options.shortcuts ?? true) && <ShortcutProbe />}
      </div>
    )
    uiHandle = handle; const host = handle.host
    const requireHost = (): HTMLDivElement => { if (uiHandle === null) throw new Error('UI 已卸载'); return host }
    const button = (testId: string): HTMLButtonElement => {
      const found = requireHost().querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
      if (found === null) throw new Error(`${testId} 不在场`); return found
    }
    const tabEl = (paperId: string): HTMLElement => {
      const found = requireHost().querySelector<HTMLElement>(`[data-tab-id="${paperId}"]`)
      if (found === null) throw new Error(`tab 不在场：${paperId}`); return found
    }
    const dialog = (): HTMLElement | null => requireHost().querySelector<HTMLElement>('[role="dialog"]')
    const dialogButton = (text: string): HTMLButtonElement => {
      const root = dialog(); if (root === null) throw new Error('关闭对话框不在场')
      const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((item) => (item.textContent ?? '').trim() === text)
      if (found === undefined) throw new Error(`对话框按钮缺席：${text}`); return found
    }
    const pressOn = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
      syncAct(() => { target.dispatchEvent(event) }); return event
    }
    const toolbarIds = { reader: { undo: 'reader-toolbar-undo', redo: 'reader-toolbar-redo' }, lineage: { undo: 'lineage-undo', redo: 'lineage-redo' } } as const
    return {
      unmount() { if (uiHandle?.root === handle.root) { unmountRoot(handle); uiHandle = null } },
      clickTab(paperId) { syncAct(() => { tabEl(paperId).click() }) },
      pressTabKey(paperId, key) { return pressOn(tabEl(paperId), { key }) },
      clickClose(paperId) { const close = tabEl(paperId).querySelector<HTMLButtonElement>('.rdr-tab-close'); if (close === null) throw new Error(`关闭叉不在场：${paperId}`); syncAct(() => { close.click() }) },
      hasCloseDialog: () => dialog() !== null,
      closeDialogText: () => dialog()?.textContent ?? null,
      confirmClose() { syncAct(() => { dialogButton('关闭').click() }) },
      cancelClose() { syncAct(() => { dialogButton('取消').click() }) },
      retryClose() { syncAct(() => { dialogButton('重试').click() }) },
      leaveClose() { syncAct(() => { dialogButton('留在当前 tab').click() }) },
      closeDialogX() { const root = dialog(); if (root === null) throw new Error('关闭对话框不在场'); const close = root.querySelector<HTMLButtonElement>('button[aria-label="关闭对话框"]'); if (close === null) throw new Error('关闭对话框叉不在场'); syncAct(() => { close.click() }) },
      pressEscapeKey: () => pressOn(document, { key: 'Escape' }),
      clickDialogOverlay() { const root = dialog(); const overlay = root?.parentElement; if (overlay === null || overlay === undefined) throw new Error('关闭对话框遮罩不在场'); syncAct(() => { overlay.click() }) },
      toolbarDisabled(which, direction) { return button(toolbarIds[which][direction]).disabled },
      clickToolbar(which, direction) { const target = button(toolbarIds[which][direction]); if (target.disabled) throw new Error(`${which} ${direction} 钮禁用`); syncAct(() => { target.click() }) },
      pressUndoKey: () => pressOn(document.body, { key: 'z', ctrlKey: true }),
      pressRedoShiftKey: () => pressOn(document.body, { key: 'Z', ctrlKey: true, shiftKey: true }),
      pressRedoYKey: () => pressOn(document.body, { key: 'y', ctrlKey: true }),
      dirtyDotPresent: (paperId) => requireHost().querySelector(`[data-tab-id="${paperId}"] [data-testid="tab-dirty-dot"]`) !== null
    }
  }
  const mountNotesPanel = (): ReaderScopeNotesPanel => {
    if (notesHandle !== null) throw new Error('总评面板已挂载（先 unmount）')
    const handle = mountRoot(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />); notesHandle = handle
    const host = handle.host
    const textarea = (): HTMLTextAreaElement => {
      const found = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
      if (found === null) throw new Error('总评 textarea 不在场（活动 tab 缺失或面板未就绪）'); return found
    }
    return {
      textarea, value: () => textarea().value,
      statusText: () => host.querySelector('[data-testid="reader-notes-panel"] [aria-live="polite"]')?.textContent?.trim() ?? '',
      inputState() { const el = textarea(); return { disabled: el.disabled, readOnly: el.readOnly } },
      typeText(text) {
        const el = textarea(); if (el.disabled || el.readOnly) throw new Error('总评输入未准入（disabled/readOnly）')
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        syncAct(() => { el.focus(); setter?.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true })) })
      },
      blur() { syncAct(() => { textarea().dispatchEvent(new FocusEvent('focusout', { bubbles: true })) }) },
      pressKey(key, init = {}) { const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init, key }); syncAct(() => { textarea().dispatchEvent(event) }); return event },
      unmount() { if (notesHandle?.root === handle.root) { unmountRoot(handle); notesHandle = null } }
    }
  }

  const openTab = async (paperId: string): Promise<string> => {
    // [T6.2] 新开签按题设归属签身份（folderId=当次实核夹——旧签激活/定位的目标提示）
    await asyncAct(async () => { await useReaderStore.getState().openPaper(paperId, FOLDER_ID) }); await settle()
    const current = useReaderStore.getState().tabs[paperId]
    if (current === undefined || current.status !== 'ready' || current.instanceId === undefined) throw new Error(`openPaper 未落 ready：${paperId}`)
    return current.instanceId
  }
  const seedTab = (paperId: string, instanceId: string, patch: Partial<TabState> = {}): void => {
    const row = repos.papers.findById(paperId); if (row === null) throw new Error(`文献不存在：${paperId}`)
    syncAct(() => {
      const state = useReaderStore.getState()
      // [T6.2] 直植签同样按实库归属签身份（patch 可覆盖——显式还原到无身份面）
      const next = makeTab(paperId, { instanceId, title: row.title, annotations: repos.annotations.listByPaper(paperId), folderId: FOLDER_ID, ...patch })
      useReaderStore.setState({ tabs: { ...state.tabs, [paperId]: next }, order: [...state.order.filter((id) => id !== paperId), paperId], activeId: paperId })
    })
    openReaderOpHistory(paperId)
  }
  const createAnnotation = async (paperId: string, options: CreateAnnotationOptions = {}): Promise<Annotation> => {
    const originInstance = options.originInstance ?? useReaderStore.getState().tabs[paperId]?.instanceId
    if (originInstance === undefined) throw new Error(`来源实例缺席：${paperId}`)
    const quoteText = options.quoteText ?? `T5D 引文 ${++quoteCounter}`
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: WORKSPACE_ID, paperId, originInstance,
      annotation: { page: 0, kind: options.kind ?? 'highlight', color: 'yellow', quoteText, prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: options.comment ?? '' }
    })
    if (!prepared.done) throw new Error(`批注准备失败：${prepared.reason}${prepared.detail === undefined ? '' : `/${prepared.detail}`}`)
    const outcome = await asyncAct(async () => submitPreparedTopicAnnotationCreate(prepared.prepared))
    if (!outcome.done || outcome.annotation === null) throw new Error(`批注提交未成功：${outcome.done ? 'annotation-null' : `${outcome.reason}${outcome.detail === undefined ? '' : `/${outcome.detail}`}`}`)
    const created = outcome.annotation
    if (options.echoToStore !== false && useReaderStore.getState().tabs[paperId]?.instanceId === originInstance) {
      syncAct(() => {
        useReaderStore.getState().addAnnotation(paperId, created); useReaderStore.getState().markTabUnfinalized(paperId); useReaderStore.getState().clearTabDirty(paperId)
      })
    }
    return created
  }
  const saveAnnotationComment = async (paperId: string, annotationId: string, comment: string): Promise<Annotation> => {
    const current = useReaderStore.getState().tabs[paperId]; const annotation = current?.annotations.find((item) => item.id === annotationId)
    if (current === undefined || annotation === undefined) throw new Error(`标注不在场：${paperId}/${annotationId}`)
    if (annotation.comment !== comment) syncAct(() => { useReaderStore.getState().markTabUnfinalized(paperId) })
    const result = normalizeTextRawWriteResult(await asyncAct(async () => dispatchCommentSave({ annotation, comment, isGenerationCurrent: () => true })))
    const row = annotationSchema.safeParse(result.row); if (!result.ok || !row.success) throw new Error('批注评论保存未成功')
    return row.data
  }
  const writePaperNote = async (paperId: string, content: string, options: { touchTab?: boolean } = {}): Promise<Note> => {
    if (useReaderStore.getState().tabs[paperId]?.instanceId === undefined) throw new Error(`总评写缺少 tab 实例：${paperId}`)
    if (useNotesStore.getState().noteReadOkByPaper[paperId] !== true) await asyncAct(async () => { await useNotesStore.getState().load(paperId) })
    syncAct(() => { if (options.touchTab !== false) useReaderStore.getState().markTabUnfinalized(paperId); useNotesStore.getState().edit(paperId, { contentMd: content }) })
    const ok = await asyncAct(async () => useNotesStore.getState().persistNow(paperId, undefined, true))
    if (!ok) throw new Error(`总评持久化未成功：${paperId}`)
    const row = repos.notes.findByPaper(paperId); if (row === null || row.contentMd !== content) throw new Error(`总评落库值不符：${paperId}`)
    return row
  }
  const rerouteGraph = async (options: { dragId?: string; order?: [string, string]; draggedNodeId?: string } = {}): Promise<{ dragId: string; generation: number; order: [string, string] }> => {
    const entry = lineageRegistry.entry(FOLDER_ID); if (entry === undefined || entry.data.status !== 'ready') showGraph()
    const slots = nodeSlots('store'); const slotOf = (id: string): number => slots.find((item) => item.id === id)?.slot ?? Number.MAX_SAFE_INTEGER
    const order: [string, string] = options.order ?? (slotOf(NODE_A2) < slotOf(NODE_A) ? [NODE_A, NODE_A2] : [NODE_A2, NODE_A])
    const dragged = options.draggedNodeId ?? order[0]; const dragId = options.dragId ?? `t5d-drag-${++dragCounter}`
    const sessionGeneration = useLineageStore.getState().sessionGeneration
    await asyncAct(async () => {
      const accepted = useLineageStore.getState().reorderMonthSlots({ folderId: FOLDER_ID, generation: sessionGeneration, dragId, landing: { width: 528, slot: order.indexOf(dragged) } }, order, dragged)
      if (!accepted) throw new Error('slot-reroute 未接纳（图会话未 ready 或被守卫拒绝）')
      await useLineageStore.getState().save()
    })
    return { dragId, generation: sessionGeneration, order }
  }
  const reverseTop = async (direction: 'undo' | 'redo'): Promise<ReverseTopRow | null> => {
    const result = await asyncAct(async () => readTopicReverseTop(direction))
    return result.done ? { ...unitRow(result.top.selected), version: result.top.version } : null
  }

  return {
    db, repos, coordinator, bridge, generation, workspaceId: WORKSPACE_ID, folderId: FOLDER_ID, paperA: PAPER_A, paperB: PAPER_B, nodeA: NODE_A, nodeA2: NODE_A2,
    mainSnapshot, projectionSnapshot, units, entityDepsOf, acknowledgedRequestId: () => coordinator.getAcknowledgedRequestId(generation),
    nextRequestId: () => peekTopicHistorySession()?.nextRequestId ?? null,
    graphGeneration: () => useLineageStore.getState().sessionGeneration,
    tab, note: noteState, activeId: () => useReaderStore.getState().activeId, order: () => [...useReaderStore.getState().order],
    annotationIds, dbNode, nodeSlots, lineageFocusSet: () => [...useLineageViewStore.getState().focusSet], selectedNodeLog: () => [...selectedNodes],
    tabEvents: () => tabLog, boundaryCalls: () => bridge.boundaryCalls(), evictedEvents: () => bridge.evictedEvents(), submitCalls: () => bridge.submitCalls(),
    reverseSubmits: () => bridge.reverseSubmits(), unitSubmits: () => bridge.unitSubmits(), snapshotCalls: () => bridge.snapshotCalls(),
    cancelCalls: () => bridge.cancelCalls(), acknowledgeCalls: () => bridge.acknowledgeCalls(), startCount: () => bridge.startCount(), listenerCount: () => bridge.listenerCount(),
    holdBoundary: bridge.holdBoundary, holdSubmit: bridge.holdSubmit, holdSnapshot: bridge.holdSnapshot, failSubmit: bridge.failSubmit,
    locateAnchorCalls: (): LocateCallRow[] => locateAnchorMock.mock.calls.map((call) => {
      const target = call[0] as { paperId?: unknown; annotationId?: unknown; anchor?: { anchorPage?: unknown } | null }; const anchor = target.anchor
      return { paperId: typeof target.paperId === 'string' ? target.paperId : '', annotationId: typeof target.annotationId === 'string' ? target.annotationId : null, anchorPage: anchor !== null && anchor !== undefined && typeof anchor.anchorPage === 'number' ? anchor.anchorPage : null, anchorPresent: anchor !== null && anchor !== undefined }
    }),
    openPaperRequests: () => [...openPaperLog], takePendingOpenPaperRequest: () => takePendingOpenPaper(),
    clearLocateObservations(): void { locateAnchorMock.mockClear(); openPaperLog.length = 0; selectedNodes.length = 0; syncAct(() => { useLineageViewStore.setState({ focusSet: [] }) }); takePendingOpenPaper() },
    openTab, seedTab, createAnnotation, saveAnnotationComment, writePaperNote, rerouteGraph, reverseTop, showGraph, settle, waitFor, mountUi, mountNotesPanel,
    runHistory: (direction: 'undo' | 'redo'): Promise<boolean> => runGlobalHistorySurface(direction),
    setReaderPageMounted(mounted: boolean): void { if (mounted === readerMounted) return; if (mounted) readerPageMounted(); else readerPageUnmounted(); readerMounted = mounted },
    async dispose(): Promise<void> {
      if (disposed) return; disposed = true
      bridge.releaseAllHolds()
      if (uiHandle !== null) { const handle = uiHandle; uiHandle = null; unmountRoot(handle) }
      if (notesHandle !== null) { const handle = notesHandle; notesHandle = null; unmountRoot(handle) }
      await settle(40); unsubscribeTabs(); window.removeEventListener(OPEN_PAPER_EVENT, onOpenPaper); takePendingOpenPaper()
      unbindReaderNav()
      if (lineageMounted) { lineagePageUnmounted(); lineageMounted = false }
      if (readerMounted) { readerPageUnmounted(); readerMounted = false }
      setLineageHistorySelectSink(null); resetLineageSessionsForTests(); resetRenderModules()
      configureReaderHistoryBackend('off'); resetReaderHistoryBackendForTests(); activeServices = null; db.close()
      delete window.apiHistoryIsolation; toastSpy.mockClear(); locateAnchorMock.mockClear()
    }
  }
}

export type ReaderScopeWorld = Awaited<ReturnType<typeof setupReaderScopeWorld>>
