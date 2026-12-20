/**
 * [T6.1-B 迁移对照世界] lineage-folder-scope-world —— 脉络图域「按已核 C 挂载」
 * 的局部对照世界（lineage-nav-graph-picker / lineage-page-goto / lineage-page-
 * mount-flush-first / lineage-side-jumps 共用；独立新夹具——不入 work 交付树）。
 *
 * ── 真假分界（沿 active-folder-world 口径）──
 * 真：folder-context 严格客户端（resolveActiveFolderContext/selectActiveFolder
 *     Context→出站 schema 解析+unwrap+回包交叉核对 verifyContext）、真实选夹链
 *     app/folder-navigation（统一串行链；原 W6 门在 select 提交前——准入落点=
 *     点击后、提交前）、真实 library/lineage/registry store、真实组件入口
 *     （LineagePage 挂载效应按 ctx 单点同步、NavGraphPicker 经 requestFolder
 *     Selection 提交）。
 * 假（局部桥+主端模拟）：workspaces.folderContext 是**单个函数桥**，本桩只做
 *     主端分派语义，不复刻主端校验算法；请求/上下文/查询类型一律 type-only
 *     引自 src/shared/history/folder-context——不手写等价跨进程类型、不复制
 *     schema。store 引用由各测试文件直取 src 模块（本世界不转口）。
 *
 * ── 主端模拟（分派语义）──
 * 显式实夹 cur（generation 与本世界真桥一致——verifyContext 会核回包代与已绑定
 * 历史代相符）：resolve=核当前夹已不在活夹清单→结构回退主图且序号 +1（主端
 * 核实删除的唯一回退径；主图恒在列不重复回退），否则原样回 C；select=目标必须
 * 实存（=当前活夹清单）→expected 四键全等 CAS（错代/旧序号/异键一律拒绝零改）
 * →真实不同夹才推进 folderEpoch→回新 C。**禁止全局默认核成**：每个用例经
 * verifyCurrentFolder 走真实首核入口（ensureActiveFolderVerified→resolve 回执
 * →installActiveContext 换装），C 只来自回执；手改 store ctx/query 的夹具会在
 * 下一笔 select 的 expected 比较或 load 出站闭合处暴露——本世界不提供 scopeTo
 * 类手改 query 的切图夹具（旧「手改 query 制造切图」随范围收紧退役，graph-delta
 * §C）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { makeFolderWorkBridge, type FolderWorkFacts } from './local-entry-fixture'
import { deferred } from '../../utils/reader-note-raw-gates'
import type {
  FolderContext,
  FolderContextRequest,
  FolderContextResolveRequest,
  FolderContextSelectRequest
} from '../../../src/shared/history/folder-context'

export const ok = <T,>(data: T): { ok: true; data: T } => ({ ok: true, data })
export const fail = (message: string): { ok: false; error: { code: string; message: string } } => ({
  ok: false,
  error: { code: 'DB_ERROR', message }
})

export const WS_ID = 'default'
export const MAIN = '__main__'
export const F_X = 'f-x'
/** 实夹/真桥同代（verifyContext 核回包代=已绑定历史代——两处必须同源） */
export const FOLDER_GEN = 'lineage-folder-scope:1'

export interface FolderRow { id: string; name: string; position: number; paperCount: number }

export const stubApi = makeApiStub({
  workspaces: { folderContext: vi.fn(), folderWork: vi.fn() },
  folders: { list: vi.fn() },
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn(), removeNode: vi.fn(), upsertLineTypes: vi.fn() },
  notes: { get: vi.fn() },
  reader: { listAnnotations: vi.fn() },
  ai_sensor: { listByPaper: vi.fn() },
  library: { list: vi.fn(), detail: vi.fn(() => Promise.reject(new Error('library.detail: 侧栏接缝面未桩接'))) }
})
stubApi.library.list.mockImplementation(async () => ok({ items: [], total: 0 }))
stubApi.notes.get.mockResolvedValue(ok(null))
stubApi.reader.listAnnotations.mockResolvedValue(ok([]))
stubApi.ai_sensor.listByPaper.mockResolvedValue(ok([]))
stubApi.lineage.removeEdge.mockResolvedValue(ok({ ok: true }))

/** folders.changed 订阅捕获（S3/S4/重拉驱动面——生产面=App 级接线，本世界直捕回调） */
let fireFoldersChanged: () => void = () => undefined
stubApiEvents({
  onFoldersChanged: (cb: () => void) => {
    fireFoldersChanged = () => cb()
    return () => undefined
  }
})
export function fireFoldersChangedEvent(): void {
  fireFoldersChanged()
}

// ── 世界数据：活夹清单（folders.list 桩源+select 目标实存判据；主图恒在列）──
export let foldersNow: FolderRow[] = [
  { id: MAIN, name: '主图', position: 0, paperCount: 0 },
  { id: F_X, name: '测试图乙', position: 1, paperCount: 0 }
]
export function setFoldersNow(rows: FolderRow[]): void {
  if (!rows.some((f) => f.id === MAIN)) throw new Error('主图恒在列（不可删）')
  foldersNow = rows
}

stubApi.folders.list.mockImplementation(async () => ok(foldersNow.map((f) => ({ ...f }))))

// ── 主端实夹状态（显式实夹——非全局默认核成：值只经 verifyCurrentFolder 的
// 真实 resolve 回执进入 renderer）──
let cur: FolderContext = { workspaceId: WS_ID, generation: FOLDER_GEN, folderId: MAIN, folderEpoch: 0 }

/** 显式设定主端实夹（主端按课题记住的最近有效夹——改名/重载/同夹重选不改） */
export function setMainClamp(folderId: string): void {
  cur = { workspaceId: WS_ID, generation: FOLDER_GEN, folderId, folderEpoch: cur.folderEpoch }
}

/** [T6.2] 各宿主自行声明工作事实；来源和目标与 select 使用同一份在册数据。 */
export function bindScopeWork(facts: FolderWorkFacts): void {
  stubApi.workspaces.folderWork.mockImplementation(makeFolderWorkBridge(
    () => cur, facts, (folder, paper) => !paper && foldersNow.some((row) => row.id === folder)
  ))
}

export const folderContext = stubApi.workspaces.folderContext
const ctxCalls = (): FolderContextRequest[] => folderContext.mock.calls.map((c) => c[0] as FolderContextRequest)
export const resolveCalls = (): FolderContextResolveRequest[] =>
  ctxCalls().filter((c): c is FolderContextResolveRequest => c.kind === 'resolve')
export const selectCalls = (): FolderContextSelectRequest[] =>
  ctxCalls().filter((c): c is FolderContextSelectRequest => c.kind === 'select')

// ── 受控 resolve 扣回执（过期窗口可控验证——交错为可控验证，非传输故障证据）──
// 命中即撤 armed、冻结当点回包、await 原门；release/afterEach 放行已命中门。
let resolveHoldArmed = false
const resolveHoldGate = { gate: deferred() }
export function armResolveHold(): void {
  resolveHoldArmed = true
  resolveHoldGate.gate = deferred()
}
export async function releaseResolveHold(): Promise<void> {
  resolveHoldArmed = false
  await act(async () => {
    resolveHoldGate.gate.release()
  })
}

// 桥分派（唯一收口；resetLineageWorld 复位实夹与清单）
folderContext.mockImplementation(async (req: FolderContextRequest): Promise<unknown> => {
  if (req.kind === 'resolve') {
    // 已绑定夹确已丢失且主图已核实→结构回退一次、序号加一（回退后主图恒在列
    // ——重复通知不再加）
    if (!foldersNow.some((f) => f.id === cur.folderId)) {
      cur = { ...cur, folderId: MAIN, folderEpoch: cur.folderEpoch + 1 }
    }
    if (resolveHoldArmed) {
      resolveHoldArmed = false
      const receipt = ok({ ...cur })
      await resolveHoldGate.gate.promise
      return receipt
    }
    return ok({ ...cur })
  }
  if (!foldersNow.some((f) => f.id === req.targetFolderId)) return fail('目标文件夹不存在')
  const same =
    req.expected.workspaceId === cur.workspaceId &&
    req.expected.generation === cur.generation &&
    req.expected.folderId === cur.folderId &&
    req.expected.folderEpoch === cur.folderEpoch
  if (!same) return fail(`expected 与主端实夹不符：主端=${JSON.stringify(cur)}`)
  if (req.targetFolderId !== cur.folderId) {
    cur = { ...cur, folderId: req.targetFolderId, folderEpoch: cur.folderEpoch + 1 }
  }
  return ok({ ...cur })
})

// ── 宿主与挂载 ──
export let host: HTMLDivElement | null = null
let root: Root | null = null

export async function mount(element: JSX.Element): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(element)
  })
}

export async function unmount(): Promise<void> {
  if (root !== null) {
    await act(async () => {
      root?.unmount()
    })
    root = null
  }
  host?.remove()
  host = null
}

export const flush = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}
/** 有界微任务轮转等待（不靠超时制造红例；false=轮转耗尽未就绪） */
export async function waitFor(pred: () => boolean, turns = 60): Promise<boolean> {
  for (let i = 0; i < turns && !pred(); i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
  return pred()
}

export const graphCalls = (): Array<{ folderId: string }> =>
  stubApi.lineage.graph.mock.calls.map((c) => c[0] as { folderId: string })

// ── 真实 picker/页面交互（对裸 picker 与整页挂载同型——testid 查询走 host 根）──
function req(selector: string): Element {
  const el = host?.querySelector(selector)
  if (el === null || el === undefined) throw new Error(`元素未渲染：${selector}`)
  return el
}
export async function openPickerMenu(): Promise<void> {
  await act(async () => {
    req('[data-testid="lineage-nav-graph"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(2)
}
export async function pickGraph(folderId: string): Promise<void> {
  const el = req(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${folderId}"]`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(4)
}
export function pickerMenuOptions(): string[] {
  return Array.from(host?.querySelectorAll('[data-testid="lineage-nav-graph-menu"] button') ?? []).map(
    (b) => b.textContent ?? ''
  )
}
export function pickerMenuOpen(): boolean {
  return host?.querySelector('[data-testid="lineage-nav-graph-menu"]') !== null
}
export function pickerButtonText(): string {
  return req('[data-testid="lineage-nav-graph"]').textContent ?? ''
}

// ── 真桥与凭证（门族用例；generation 与实夹同源——回包交叉核对才能通过）──
import { installGateBridge } from './folder-gate-bridge'


/**
 * 真实凭证建立：目标图先物化（捕获集内）→真桥→reader 打开 tab（未定稿——
 * hasNoFinalizableWork 假，verdict 必须走 isCurrentFinalized 判）→真实课题
 * 定稿终态成功且凭证谓词为真。放行路径由此走真凭证（非空课题豁免）。
 */
export async function establishCredential(targetFolderId = F_X): Promise<void> {
  lineageRegistry.ensure(targetFolderId)
  installGateBridge(WS_ID, FOLDER_GEN)
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(WS_ID)
  resetTopicHistoryClientForTests()
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-folder-cred': makeTab('p-folder-cred', { instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
    order: [...s.order, 'p-folder-cred'],
    activeId: 'p-folder-cred'
  }))
  const outcome = await runTopicGlobalFinalize()
  if (outcome.outcome !== 'success') throw new Error('前提：真实定稿终态失败')
  if (!isCurrentFinalized()) throw new Error('分层验证：封口回显后凭证谓词为假')
}

// ── 首核唯一入口（显式实夹+真实 resolve 回执换装——禁全局默认核成）──
export async function verifyCurrentFolder(folderId: string = MAIN): Promise<void> {
  setMainClamp(folderId)
  useWorkspaceStore.setState({ ...createWorkspaceStoreInitialState(), currentId: WS_ID })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  await ensureActiveFolderVerified()
  const ctx = useLibraryStore.getState().ctx
  if (ctx === null || ctx.folderId !== folderId || ctx.workspaceId !== WS_ID) {
    throw new Error(`已核 C 未按实夹安装（真实 resolve 回执沿）：期望 ${folderId}，实得 ${JSON.stringify(ctx)}`)
  }
}

/** 每用例装配：store/registry/历史后端/桥复位（桩实现重装默认，调用记录清零） */
export function resetLineageWorld(): void {
  stubApi.workspaces.folderWork.mockReset()
  vi.clearAllMocks()
  stubApi.folders.list.mockImplementation(async () => ok(foldersNow.map((f) => ({ ...f }))))
  stubApi.library.list.mockImplementation(async () => ok({ items: [], total: 0 }))
  stubApi.notes.get.mockResolvedValue(ok(null))
  stubApi.reader.listAnnotations.mockResolvedValue(ok([]))
  stubApi.ai_sensor.listByPaper.mockResolvedValue(ok([]))
  stubApi.lineage.removeEdge.mockResolvedValue(ok({ ok: true }))
  stubApi.lineage.graph.mockResolvedValue(ok({ nodes: [], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'] }))
  stubApi.lineage.patchNode.mockImplementation(async (req: unknown) => ({
    ok: true as const,
    data: { id: (req as { id?: unknown }).id, ...(req as Record<string, unknown>), updatedAt: 'server' }
  }))
  cur = { workspaceId: WS_ID, generation: FOLDER_GEN, folderId: MAIN, folderEpoch: 0 }
  resolveHoldArmed = false
  resolveHoldGate.gate = deferred()
  foldersNow = [
    { id: MAIN, name: '主图', position: 0, paperCount: 0 },
    { id: F_X, name: '测试图乙', position: 1, paperCount: 0 }
  ]
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
  resetCommentIsolationForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
  useLineageStore.setState({
    nodes: [],
    edges: [],
    floatingNotes: [],
    status: 'loading',
    error: null,
    folderId: MAIN,
    saveStatus: 'clean',
    lastWriteError: null,
    needsReload: false,
    queue: [],
    flushing: false,
    inflight: null,
    undoStack: [],
    redoStack: []
  })
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useImportBusyStore.getState().setBusy(false)
  toastStoreSpy.mockClear()
  delete window.apiHistoryIsolation
}

/** afterEach：放行悬挂沿（含扣住的 resolve）+卸载+复位 */
export async function teardownLineageWorld(): Promise<void> {
  await releaseResolveHold()
  await unmount()
  resetLineageWorld()
}

// ── 被测模块（本世界顶部 mock 的 api/client 桩对其生效；store 引用由测试文件
// 直取 src 模块——本世界只消费不转口）──
import { ensureActiveFolderVerified } from '../../../src/renderer/app/folder-navigation'
import { resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize, isCurrentFinalized } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { configureReaderHistoryBackend, setReaderHistoryWorkspaceId, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
