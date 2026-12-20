/**
 * [T6.2 独立反例夹具] folder-graph-depart-* 装配单源（w9-edge-scope-fixture /
 * lineage-drag-topic-world 桥世界先例：真库/真 W1 协调器/具名隔离桥桩；App 宿主
 * 面沿 lineage-drag-quit-page-orchestration.test.tsx「页面真实编排」段的挂载与
 * Rail 点按入口）。本件增补两旋钮——扣首次 start 与扣 submit——分别定格
 * renderer-plan §3「离场」的首次绑定窗与已派发窗。
 *
 * 首次绑定条件（核实结论，反例用例的前提自证依据）：
 * - 客户端课题会话绑定单点=topic-history-client 的 ensureTopicHistorySession
 *   （state 模块级单例）；本件装配不经该口（不调用它、也不调桥桩 start 预热）。
 *   库页首核走 workspaces.folderContext、图读数走 api.lineage.graph——都不触课题
 *   历史，首个课题写在场前会话未绑定（startCalls=0 且 peek 无绑定）。
 * - 图正向命令 execute 在 await drain/prepareForward 后仍查 pageVisible()
 *   （lineage-topic-forward.ts）；prepareForward→ensureTopicHistorySession 在未
 *   绑定时走真实 start IPC 往返（生产=跨任务真实异步窗）。反例用例扣住这一次
 *   start（holdFirstStart）把该窗定格为可观察点；「已绑定再强造未绑定」无路径
 *   ——若前提发现 startCalls≠0，用例断言显式红，不静默放过。
 * - 已派发窗旋钮 holdSubmitIpc 与 w9-edge-scope-fixture 的 holdSubmit 同型。
 * - lineagePageMounted 不手工维持：可见性由真实 LineagePage 挂载/卸载效应驱动
 *   （use-active-graph-projection 对齐沿成对注册），卸载不掩盖。
 *
 * 顺序契约：测试文件先 import 本件、后 import 被测模块（api-client-mock 同款）。
 * 本件 vi.mock 注册：HISTORY_ISOLATION_BUILD=true＋fireLineageNoteCommit 计数
 * （透传 actual——只观察「路由提交不重复 flush」，不改收口行为）。
 *
 * [T6.3-B] 来源门前提（lineage-drag-topic-world 同款接线）：协调器展开公用
 * renderer-fixture-folder 的 rendererFixtureFolderPorts——submit 入口与领域
 * 任务起步两次准入的 requireCurrent/folderHistoryReads 核对照 store 已安装
 * ctx（App 真实 resolve→installActiveContext，经用例的 makeFolderBridge 载荷
 * ——不从请求反推归属）；teardown resetFixtureFolder 复位。缺端口=协调器按
 * source-missing 过早拒绝（故障注入与原拒绝语义不变）。
 */
import { expect, vi } from 'vitest'
import type * as noteDraftModule from '../../../src/renderer/features/lineage/lineage-note-draft'

const noteCommit = vi.hoisted(() => ({ commit: 0 }))
export const fireCommitCount = (): number => noteCommit.commit
vi.mock('../../../src/renderer/features/lineage/lineage-note-draft', async (importOriginal) => {
  const actual = await importOriginal<typeof noteDraftModule>()
  return { ...actual, fireLineageNoteCommit: () => { noteCommit.commit += 1; actual.fireLineageNoteCommit() } }
})
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
/** App 宿主 api 桩（lineage-drag-quit-page-orchestration 同款分节；graph 由
 *  用例 beforeEach 接 graphPayload 真库读口，其余保持可解析缺省形状） */
export const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    removeNode: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn(),
    historyUnit: vi.fn()
  },
  notes: { get: vi.fn(), save: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn(), reportQuitFlush: vi.fn() },
  library: { list: vi.fn() },
  settings: { get: vi.fn(), set: vi.fn() },
  workspaces: { list: vi.fn(), switch: vi.fn(), folderContext: vi.fn() },
  folders: { list: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  onFoldersChanged: vi.fn(() => () => undefined),
  onQuitFlush: vi.fn(() => () => undefined),
  onQuitFlushAbort: vi.fn(() => () => undefined)
})
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedPaper } from '../../utils/lineage-history-db'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'
import type { FloatingNote } from '../../../src/shared/models/lineage'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { useLibraryStore, createLibraryStoreInitialState } from '../../../src/renderer/features/library/library.store'
import { App } from '../../../src/renderer/app/App'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { isLineagePageMounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { peekTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

export const MAIN = MAIN_GRAPH_ID
/** 反例用例的既有非空悬浮笔记（种子行与观察点共用同一常量） */
export const NOTE_ID = 'fn-depart'
export const NOTE_BASE = '原有正文'
/** composition 用例定案值（组词前值+一个定案片段字符） */
export const NOTE_COMPOSED = `${NOTE_BASE}片`

export type DepartSubmitRecord = { requestId: number; command?: string; direction?: 'undo' | 'redo'; originInstance?: string; forward?: unknown }

let root = ''
let db!: SqliteDb
let repos!: ReturnType<typeof createRepos>
let coordinator!: ReturnType<typeof createTopicHistoryCoordinator>
let generation = ''
let holdStart = false
let releaseStart: (() => void) | null = null
let startCalls = 0
let holdSubmit = false
let releaseSubmit: (() => void) | null = null
const submitCalls: DepartSubmitRecord[] = []

export const forwardSubmits = (): DepartSubmitRecord[] => submitCalls.filter((c) => c.command !== undefined)
export const removeSubmits = (): DepartSubmitRecord[] => submitCalls.filter((c) => c.command === 'floating-note-remove')
export const submitCount = (): number => submitCalls.length
export const startCallsCount = (): number => startCalls
export const startHoldEngaged = (): boolean => holdStart && releaseStart !== null
export const submitHoldEngaged = (): boolean => holdSubmit && releaseSubmit !== null
export const holdFirstStart = (): void => { holdStart = true }
export const releaseFirstStart = (): void => { holdStart = false; const r = releaseStart; releaseStart = null; r?.() }
export const holdSubmitIpc = (): void => { holdSubmit = true }
export const releaseSubmitIpc = (): void => { holdSubmit = false; const r = releaseSubmit; releaseSubmit = null; r?.() }
/** 客户端课题会话绑定状态（首次绑定窗自证读口——真实单源=topic-history-client） */
export const topicSessionBound = (): boolean => peekTopicHistorySession() !== null
/** W1 单元结算面同源实读（清空意图是否真实落库的 SQL 面观察点） */
export const dbNote = (id: string): FloatingNote | null => repos.lineageHistory.getFloatingNote(id)
export const storeNotes = (): FloatingNote[] => useLineageStore.getState().floatingNotes
export const pageMounted = (): boolean => isLineagePageMounted()
export const snap = (): ReturnType<typeof coordinator.getSnapshot> => coordinator.getSnapshot(generation)

/** 真库权威图响应（api.lineage.graph 桩代理——首载与链尾和解 keyed 读同源） */
export function graphPayload(): LineageGraphRes {
  const graph = repos.lineage.listGraph()
  return {
    nodes: graph.nodes.map((n) => structuredClone(n)),
    edges: graph.edges.map((e) => structuredClone(e)),
    floatingNotes: repos.floatingNotes.listAll().map((n) => structuredClone(n)),
    paperMetrics: {}, pubNos: {}, tagNames: {},
    lineTypeNames: repos.lineage.getLineTypeNames(lineageRegistry.activeFolder())
  }
}

/** 真桥世界装配（App 宿主用例通用）：真库+真协调器+桥桩。start 可扣（首次绑定
 *  窗）、submit 可扣（已派发窗）；装配本身不绑定客户端课题会话。 */
export async function setupDepartWorld(): Promise<void> {
  noteCommit.commit = 0
  lineageRegistry.resetWorkspace('default')
  useLibraryStore.setState(createLibraryStoreInitialState())
  stubApi.workspaces.list.mockResolvedValue({ ok: true, data: { currentId: 'default', items: [
    { id: 'default', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 1 }
  ] } })
  root = mkdtempSync(join(tmpdir(), 't62-depart-'))
  db = openDatabase(join(root, 'test.db'))
  migrate(db)
  repos = createRepos(db)
  holdStart = false; releaseStart = null; startCalls = 0
  holdSubmit = false; releaseSubmit = null; submitCalls.length = 0
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    // [T6.3-B] 写前来源核端口（renderer-plan 离场件与 drag-topic-world 同装配）
    ...rendererFixtureFolderPorts(repos)
  })
  generation = coordinator.newSession('default').sessionGeneration
  window.apiHistoryIsolation = {
    start: async () => {
      startCalls += 1
      const build = async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } })
      if (!holdStart) return await build()
      return await new Promise<Awaited<ReturnType<typeof build>>>((resolve) => { releaseStart = () => { void build().then(resolve) } })
    },
    submit: async (req) => {
      const r = req.request
      submitCalls.push('unit' in r
        ? { requestId: r.requestId, command: (r as { unit: { command: string } }).unit.command, originInstance: r.originInstance, forward: (r as { unit: { forward: unknown } }).unit.forward }
        : { requestId: r.requestId, direction: (r as { direction?: 'undo' | 'redo' }).direction, originInstance: (r as { originInstance?: string }).originInstance })
      const send = async () => ({ ok: true as const, data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, r)) })
      if (!holdSubmit) return await send()
      return await new Promise<Awaited<ReturnType<typeof send>>>((resolve) => { releaseSubmit = () => { void send().then(resolve) } })
    },
    snapshot: async (req) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async (req) => ({ ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
  }
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
}

/** 图域种子：一文献一节点守卫的节点＋既有非空悬浮笔记（直写 repo——App 图读数
 *  经 graphPayload 再水化，不手工植入 store 投影） */
export function seedDepartGraph(): void {
  seedPaper(db, 'p-depart', MAIN)
  repos.lineage.upsertNode({ id: 'n-depart', paperId: 'p-depart', title: '离页节点', year: 2026, month: 1, slot: 0, folderId: MAIN, x: 10, y: 20 })
  repos.floatingNotes.upsert({ id: NOTE_ID, folderId: MAIN, x: 30, y: 40, content: NOTE_BASE })
}

export function teardownDepartWorld(): void {
  resetLineageSessionsForTests()
  resetGlobalHistoryCommandForTests()
  db.close()
  resetFixtureFolder()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  rmSync(root, { recursive: true, force: true })
}

// ── App 宿主装配与图页进入（folder-graph-depart 两测试件共用——真实 App/Rail
//    链的装配事实单源；入口形态沿 lineage-drag-quit-page-orchestration）──
let appRoot: Root | null = null
let appHost: HTMLDivElement | null = null
const rafs: FrameRequestCallback[] = []
export const stubFrameRequests = (): void => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => { rafs.push(cb); return rafs.length })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
}
export function mountApp(): void {
  appHost = document.createElement('div')
  document.body.appendChild(appHost)
  appRoot = createRoot(appHost)
  act(() => { appRoot?.render(<App />) })
}
export async function unmountApp(): Promise<void> {
  await act(async () => { appRoot?.unmount() })
  appRoot = null
  appHost?.remove()
  appHost = null
}
export const cancelIdleTimers = (): void => { lineageRegistry.cancelAllIdle() }
export function railButton(label: string): HTMLButtonElement {
  const rail = document.querySelector('nav.rail')
  const btn = Array.from(rail?.querySelectorAll('button') ?? []).find((b) => b.getAttribute('aria-label') === label)
  if (btn === undefined) throw new Error(`rail 应含 aria-label「${label}」的 button`)
  return btn
}
/** 微任务轮转（写链落定——每轮包 act：已挂载组件随 store 变更提交） */
export async function turns(n = 40): Promise<void> {
  for (let i = 0; i < n; i++) {
    await act(async () => { await Promise.resolve() })
  }
}
export const noteEl = (): HTMLElement | null => document.querySelector(`.tl-note[data-note-id="${NOTE_ID}"]`)
export const taOf = (): HTMLTextAreaElement | null => noteEl()?.querySelector('textarea') ?? null
/** 受控 textarea 输入（原生 setter+input——React onChange 面同 lineage-note-draft-host；act 包裹同源） */
export function typeInto(ta: HTMLTextAreaElement, value: string): void {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
/** textarea blur（React onBlur 监听 focusout——lineage-note-ime-composition 同型） */
export function blurTa(ta: HTMLTextAreaElement): void {
  act(() => { ta.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
}
/** 真实链进入图页编辑态：App 挂载→Rail 脉络→图就绪（真库读数再水化）→edit 模式
 *  →点按既有笔记开编辑会话。返回在场 textarea。 */
export async function bootGraphEditor(): Promise<HTMLTextAreaElement> {
  mountApp()
  await turns(12)
  act(() => { railButton('脉络').click() })
  await turns(16)
  expect(noteEl() !== null, '主图读回笔记').toBe(true)
  expect(lineageRegistry.entry(MAIN)?.data.floatingNotes.map((n) => n.id)).toEqual([NOTE_ID])
  act(() => { useLineageViewStore.getState().setMode('edit') })
  act(() => { noteEl()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 150 })) })
  const ta = taOf()
  expect(ta !== null, '前提：编辑会话已开（textarea 在场）').toBe(true)
  expect(ta!.value, '前提：编辑器载入既有正文').toBe(NOTE_BASE)
  return ta!
}
