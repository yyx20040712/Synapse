/**
 * [T6.1-B 对照候选世界] folder-nav 对照世界——真 FolderNav+真 store+真实行点击
 * （jsdom；FolderNav 单挂载形态=LibraryPage 同接线：query=useLibraryStore 订阅、
 * onMutated=上抛计数 spy）。subject=FolderNav 组件合约与 app/folder-navigation
 * 编排链（requestFolderSelection→严格 folderContext→installActiveContext→load）；
 * 与 active-folder-world（真 App 世界）分域不互替，主端模拟语义与其头注同口径。
 *
 * ── 真假夹具分界 ──
 * 真：FolderNav/FolderNavRows/FolderMenu/FolderDialogs、WorkspaceDirectory
 * （[UI01] ViewHost 恒注入的课题目录，本世界同形接线——真实「新建文件夹」入口
 * 与其忙态）、workspace/library/folder-catalog store、真实行点击与右键、
 * library.list 真实查询对象（folderScope 精确形状）。
 * 假（局部桥+主端模拟，非全局放行）：workspaces.folderContext 是
 * 单函数桥——resolve=返回当前实夹 C；select=按完整 expected CAS 比较四键全等→
 * 目标实存→真实跨夹才推进 folderEpoch→回新 C；expected 失配/目标不存在/带篇
 * 归属不符=拒绝零改。请求/上下文/查询类型 type-only 引自 src/shared（不手写
 * 等价跨进程类型、不复制 schema）。本世界不绑历史会话（W6 门隔离档与定稿桥
 * 在 folder-nav-gate-world，由 gate 测试文件自行装配申报）。
 * [T6.2] 跨夹进入链的 folderWork 只读检查=workspaces.folderWork 单函数桥：
 * installWorld 不默认装配（缺桥负例环境保留给 gate 件）；正例件经
 * installCleanFolderWorkBridge 显式装上「干净来源工作事实」，负格经
 * installFolderWorkFacts 显式给定主端历史/资格事实（来源 C 与 folderContext
 * 同一实夹状态机 CAS+目标与篇归属核，不以只读签、灰点或存量冒充工作）。
 * 本桥不预放行：目标实存与篇归属仍由 select 终核，判定与提示仍在产品链。
 *
 * ── 世界数据（tests-map §先建对照：打乱目录顺序、主图实夹非首项）──
 * 甲课题(default)：主图 __main__（实夹，快照计数 2，实库 p-m1/p-m2 两篇）、
 * 调研计划 f-1（快照计数 1，实库 0 篇——快照与实时可漂移=TOCTOU 对照面）、
 * 另一领域 f-2（0 篇）。workspaces.list 桩供清单 currentId=WS_ID——入夹前先
 * 核清单（workspace.store.load）再 verify。删当前夹/目录失效的主端结构回退
 * 裁决=fallbackToMain（实夹改主图且 folderEpoch+1），由用例在主端侧预置。
 *
 * ── 首读语义 ──
 * installActiveContext 不自动读（首读=业务页挂载沿，LibraryPage 职责）；本世界
 * 无 LibraryPage，显示读只由编排链落定沿（takeDeferredLoad）与同夹重选发起
 * ——listRawScopes() 恰为链驱动读，可精确断言「无新 load/读数恰一次」。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import type { Folder } from '@shared/models/folder'
import { makeFolderWorkBridge, type FolderWorkFacts } from './local-entry-fixture'
import type { FolderContext, FolderContextRequest } from '@shared/history/folder-context'
import type { LibraryQuery } from '@shared/models/paper'
import { OPEN_PAPER_EVENT } from '../../../src/renderer/shared/open-paper-bus'
import { OPEN_LINEAGE_EVENT } from '../../../src/renderer/shared/open-lineage-bus'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import { FolderNav } from '../../../src/renderer/features/library/FolderNav'
import { WorkspaceDirectory } from '../../../src/renderer/features/workspaces/WorkspaceDirectory'
import { useLibraryStore, createLibraryStoreInitialState } from '../../../src/renderer/features/library/library.store'
import { useFolderCatalog } from '../../../src/renderer/features/library/folder-catalog.store'
import { useWorkspaceStore, createWorkspaceStoreInitialState } from '../../../src/renderer/features/workspaces/workspace.store'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { ensureActiveFolderVerified } from '../../../src/renderer/app/folder-navigation'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

export const ok = <T,>(data: T): { ok: true; data: T } => ({ ok: true, data })
export const fail = (message: string): { ok: false; error: { code: string; message: string } } => ({
  ok: false,
  error: { code: 'DB_ERROR', message }
})

export const WS_ID = 'default'
export const GEN = 'gen-nav-1'
export const MAIN = '__main__'
export const F_JIA = 'f-1'
export const F_YI = 'f-2'
/** 甲课题清单项（当前课题——夹子树挂在它下面；桩回包与直接挂载的预置同源） */
const TOPIC = { id: WS_ID, name: '甲课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 2 }

/** 目录顺序打乱：调研计划在前、主图（实夹）非首项；paperCount=行计数快照单源 */
export const CATALOG: Folder[] = [
  { id: F_JIA, name: '调研计划', position: 1, paperCount: 1 },
  { id: MAIN, name: '主图', position: 0, paperCount: 2 },
  { id: F_YI, name: '另一领域', position: 2, paperCount: 0 }
]

export const folder = (id: string, name: string, paperCount = 0): Folder => ({
  id,
  name,
  position: 0,
  paperCount
})

const P_M1 = { id: 'p-m1', title: '主图文献一', folderId: MAIN }
const P_M2 = { id: 'p-m2', title: '主图文献二', folderId: MAIN }
const PAPERS = [P_M1, P_M2]

function summary(p: { id: string; title: string; folderId: string }): Record<string, unknown> {
  return {
    id: p.id,
    title: p.title,
    authors: [],
    year: 2024,
    venue: '第四纪研究',
    doi: null,
    tagNames: [],
    annotationCount: 0,
    noteCount: 0,
    lastReadPage: 0,
    addedAt: '2026-12-01T00:00:00Z',
    folderId: p.folderId,
    impactFactor: null,
    isStarred: false
  }
}

export const api = makeApiStub({
  workspaces: { list: vi.fn(), folderContext: vi.fn(), folderWork: vi.fn() },
  library: { list: vi.fn() },
  folders: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), delete: vi.fn() },
  lineage: { graph: vi.fn() },
  notes: { get: vi.fn(), save: vi.fn() }
})
/** workspaces.folderContext 单函数桥（按 kind 分派——CAS expected 对照面） */
export const folderContext = api.workspaces.folderContext
/** workspaces.folderWork 只读桥（[T6.2] 正例件经 installCleanFolderWorkBridge
 *  显式装配事实；本导出供正例用例按需覆写显式非干净事实） */
export const folderWork = api.workspaces.folderWork

/** folders.changed 订阅捕获（目录失效联动驱动面——多订阅者全录） */
const foldersChangedCbs: Array<() => void> = []
stubApiEvents({
  onFoldersChanged: (cb: () => void) => {
    foldersChangedCbs.push(cb)
    return () => {
      const i = foldersChangedCbs.indexOf(cb)
      if (i >= 0) foldersChangedCbs.splice(i, 1)
    }
  },
  onImportProgress: vi.fn(() => () => undefined)
})
export const fireFoldersChanged = (): void => {
  for (const cb of [...foldersChangedCbs]) cb()
}

// ── 主端实夹状态（分派实现唯一收口在 installWorld——先重置后安装）──
/** 实夹代：未绑历史=GEN；已绑历史（隔离档定稿桥 start 后）=绑定会话代
 *  ——folder-context-client 交叉核对「返回代=已绑定历史代」，主端模拟必须
 *  与绑定会话同代，否则严格客户端按错包拒绝（非全局放行的一部分） */
function activeGeneration(): string {
  return peekTopicHistorySession()?.generation ?? GEN
}
function mkCur(folderId: string, folderEpoch: number): FolderContext {
  return { workspaceId: WS_ID, generation: activeGeneration(), folderId, folderEpoch }
}
let cur: FolderContext = mkCur(MAIN, 0)
/** 目录快照（folders.list 桩返回值——用例经 setCatalog 演进） */
let foldersNow: Folder[] = CATALOG.map((f) => ({ ...f }))

export const currentCtx = (): FolderContext => ({ ...cur })
/** 预置主端实夹（resolve 直返——主端记住的最近有效夹，不经 W6 门） */
export function setCur(folderId: string): void {
  if (folderId !== cur.folderId) {
    cur = mkCur(folderId, cur.folderEpoch + 1)
  }
}
/** 删当前夹/失效的结构回退裁决（主端侧）：实夹=主图且 folderEpoch+1 */
export function fallbackToMain(): void {
  cur = mkCur(MAIN, cur.folderEpoch + 1)
}
/** 目录快照演进（folders.list 桩返回值） */
export function setCatalog(folders: Folder[]): void {
  foldersNow = folders.map((f) => ({ ...f }))
}

const ctxCalls = (): FolderContextRequest[] =>
  folderContext.mock.calls.map((c) => c[0] as FolderContextRequest)
export const resolveCalls = (): Array<Extract<FolderContextRequest, { kind: 'resolve' }>> =>
  ctxCalls().filter((c): c is Extract<FolderContextRequest, { kind: 'resolve' }> => c.kind === 'resolve')
export const selectCalls = (): Array<Extract<FolderContextRequest, { kind: 'select' }>> =>
  ctxCalls().filter((c): c is Extract<FolderContextRequest, { kind: 'select' }> => c.kind === 'select')

/** library.list 原始查询的 folderScope 数组（精确形状对照面） */
export const listRawScopes = (): Array<LibraryQuery['folderScope']> =>
  api.library.list.mock.calls.map((c) => (c[0] as LibraryQuery | undefined)?.folderScope)
/** 普通列表读（非 limit:1 预检）的 folderScope 数组——useFolderDelete 的
 * limit:1 计数预检与普通列表按调用目的区分（不一刀切禁空查询），读数断言
 * 用本口才不被预检调用污染 */
export const plainReadScopes = (): Array<LibraryQuery['folderScope']> =>
  api.library.list.mock.calls
    .filter((c) => (c[0] as LibraryQuery | undefined)?.limit !== 1)
    .map((c) => (c[0] as LibraryQuery | undefined)?.folderScope)
export const folderScopeOf = (folderId: string): LibraryQuery['folderScope'] => ({
  kind: 'folder',
  folderId
})
export const lastRawScope = (): LibraryQuery['folderScope'] => {
  const arr = listRawScopes()
  return arr[arr.length - 1]
}

async function serveList(query: unknown): Promise<unknown> {
  const q = (query ?? {}) as LibraryQuery
  const fid = q.folderScope?.kind === 'folder' ? q.folderScope.folderId : undefined
  const rows = (fid === undefined ? PAPERS : PAPERS.filter((p) => p.folderId === fid)).map(summary)
  return ok({ items: rows, total: rows.length })
}

/** 图预检回包（空图=静默判据缺省；用例可覆 nodes/edges 造有资产面） */
export const okGraph = (nodes: unknown[] = [], edges: unknown[] = []): unknown =>
  ok({ nodes, edges, paperMetrics: {}, lineTypes: [], pubNos: {} })
export const EMPTY_GRAPH_OK = okGraph()

/** 每用例装配：重置桩与主端状态机（CAS 桥、清单、目录、列表、图预检） */
export function installWorld(): void {
  vi.clearAllMocks()
  foldersNow = CATALOG.map((f) => ({ ...f }))
  cur = mkCur(MAIN, 0)
  foldersChangedCbs.length = 0
  folderContext.mockImplementation(async (req: FolderContextRequest): Promise<unknown> => {
    // 绑定沿代对齐：定稿桥 start 后主端实夹随绑定会话同代（严格客户端按
    // 「返回代=已绑定历史代」交叉核对——错代即错包拒绝）
    cur = { ...cur, generation: activeGeneration() }
    if (req.kind === 'resolve') return ok({ ...cur })
    // 目标实存核（主端目录）→ CAS expected 四键全等 → 带篇归属核 → 真实跨夹才推进序号
    if (!foldersNow.some((f) => f.id === req.targetFolderId)) return fail('目标夹不存在')
    const same =
      req.expected.workspaceId === cur.workspaceId &&
      req.expected.generation === cur.generation &&
      req.expected.folderId === cur.folderId &&
      req.expected.folderEpoch === cur.folderEpoch
    if (!same) return fail(`expected 与主端实夹不符：主端=${JSON.stringify(cur)}`)
    if (typeof req.paperId === 'string') {
      const paper = PAPERS.find((p) => p.id === req.paperId)
      if (paper === undefined || paper.folderId !== req.targetFolderId) return fail('篇归属与目标夹不符')
    }
    if (req.targetFolderId !== cur.folderId) {
      cur = mkCur(req.targetFolderId, cur.folderEpoch + 1)
    }
    return ok({ ...cur })
  })
  api.workspaces.list.mockResolvedValue(ok({ items: [{ ...TOPIC }], currentId: WS_ID }))
  api.folders.list.mockImplementation(async () => ok(foldersNow.map((f) => ({ ...f }))))
  api.library.list.mockImplementation(async (query: unknown) => serveList(query))
  api.lineage.graph.mockResolvedValue(EMPTY_GRAPH_OK)
}

/**
 * [T6.2 正例事实口] folderWork 干净事实桥——仅供正例件 beforeEach 显式装配；
 * installWorld 不默认安装（缺桥/错包负例由 gate 件与未装配环境自守）。净值事实
 * 由真实定稿挣得（本口不预清历史）；核对与事实给定同 installFolderWorkFacts。
 */
export function installCleanFolderWorkBridge(): void {
  installFolderWorkFacts({ hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
}

/**
 * [T6.2 W6 事实口] 显式主端工作事实桥（负格 hasHistory/可恢复资格与干净正例共
 * 用）：来源 C=folderContext 桥同一实夹状态机（绑定沿代对齐+四键 CAS），目标核
 * =主端目录在场、带篇核=主端实库归属，不符拒绝零放行（错包不当成功）。事实由
 * 用例显式给定，不以只读签、灰点或存量冒充；本口只读，不改变选择。
 */
export function installFolderWorkFacts(facts: FolderWorkFacts): void {
  folderWork.mockImplementation(makeFolderWorkBridge(
    () => ({ ...cur, generation: activeGeneration() }), facts,
    (target, paperId) => foldersNow.some((f) => f.id === target) &&
      (!paperId || PAPERS.some((p) => p.id === paperId && p.folderId === target))
  ))
}

/** store 复位（模块级单例——链闭包经 ctx=null/ctxState=idle 回到首核前态） */
export function resetWorldStores(): void {
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  useFolderCatalog.setState({ folders: null, loading: false, error: null, invalidations: 0 })
  useImportBusyStore.getState().setBusy(false)
}

// ── 广播计数（open-paper / open-lineage / open-library 三总线）──
const BUS_EVENTS = [OPEN_PAPER_EVENT, OPEN_LINEAGE_EVENT, OPEN_LIBRARY_EVENT] as const
const busCounts: Record<string, number> = {}
let busInstalled = false
function ensureBusListeners(): void {
  if (busInstalled) return
  busInstalled = true
  for (const name of BUS_EVENTS) {
    window.addEventListener(name, () => {
      busCounts[name] = (busCounts[name] ?? 0) + 1
    })
  }
}
export function resetBusCounts(): void {
  ensureBusListeners()
  for (const n of BUS_EVENTS) busCounts[n] = 0
}
export const busTotal = (): number => BUS_EVENTS.reduce((acc, n) => acc + (busCounts[n] ?? 0), 0)
export const busCount = (name: string): number => busCounts[name] ?? 0

// ── 宿主与挂载（NavHost=LibraryPage 同接线：query 订阅真实 store；目录=ViewHost
// 同形的真实 WorkspaceDirectory——切换回调缺省，本世界不测课题切换）──
export let host: HTMLDivElement = document.createElement('div')
let root: Root | null = null
let mutatedCalls = 0
export const mutatedCount = (): number => mutatedCalls

function NavHost(props: { guideHidden?: boolean }): JSX.Element {
  const query = useLibraryStore((s) => s.query)
  return (
    <FolderNav
      query={query}
      onMutated={() => {
        mutatedCalls += 1
      }}
      guideHidden={props.guideHidden}
      renderDirectory={(folders) => (
        <WorkspaceDirectory dirty={false} onCreateFolder={folders.onCreateFolder} folderBusy={folders.folderBusy} currentCount={folders.currentCount}>
          {folders.children}
        </WorkspaceDirectory>
      )}
    />
  )
}

export async function mountElement(tree: JSX.Element): Promise<void> {
  mutatedCalls = 0
  // [UI01] 直接挂载没有 App 的清单装载：先放入当前课题，真实目录才挂出夹子树
  useWorkspaceStore.setState({ items: [{ ...TOPIC }], currentId: WS_ID, loading: false, error: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(tree)
  })
  await settle()
}

export async function mountNav(opts: { guideHidden?: boolean } = {}): Promise<void> {
  await mountElement(<NavHost guideHidden={opts.guideHidden} />)
}

/** 同根重渲染（受控 props 换参——reconcile 保持面用） */
export async function rerenderElement(tree: JSX.Element): Promise<void> {
  await act(async () => {
    root?.render(tree)
  })
  await settle()
}

export async function unmountNav(): Promise<void> {
  if (root !== null) {
    const r = root
    root = null
    await act(async () => {
      r.unmount()
    })
  }
  host.remove()
}

// ── 等待与轮转（有界微任务轮转——不靠超时制造红例）──
export async function settle(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}
export async function waitFor(pred: () => boolean, turns = 80): Promise<boolean> {
  for (let i = 0; i < turns && !pred(); i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
  return pred()
}
/** 等待普通读落定到 ≥n 笔（编排链落定沿读——有界轮转非超时红例） */
export async function waitForPlainReads(n: number): Promise<boolean> {
  return waitFor(() => plainReadScopes().length >= n)
}

// ── DOM 读数（全部先取标量/文本再断言——Element 不入 expect）──
export function folderRow(id: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(`.lib-fn-row[data-folder-id="${id}"]`)
}
export function rowByText(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll<HTMLButtonElement>('.lib-fn-row')].find((b) =>
    (b.textContent ?? '').startsWith(label)
  )
}
export function folderRowIds(): string[] {
  return [...host.querySelectorAll('.lib-fn-row[data-folder-id]')].map((el) => el.getAttribute('data-folder-id') ?? '')
}
export function selectedFolderIds(): string[] {
  return [...host.querySelectorAll('.lib-fn-row[data-folder-id][aria-current="true"]')].map(
    (el) => el.getAttribute('data-folder-id') ?? ''
  )
}
export function countCell(id: string): string | null {
  return folderRow(id)?.querySelector('.lib-fn-ct')?.textContent ?? null
}
export function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === text)
}
export function menuButton(label: string): HTMLButtonElement | undefined {
  return [...(host?.querySelectorAll<HTMLButtonElement>('[data-testid="folder-menu"] button') ?? [])].find(
    (b) => (b.textContent ?? '').includes(label)
  )
}
/** store papers 题名集（原行实字观察点——无列表挂载面的 store 级投影） */
export const paperTitles = (): string[] => useLibraryStore.getState().papers.map((p) => p.title)

// ── 真实交互 ──
export async function clickEl(el: HTMLElement | undefined): Promise<void> {
  expect(el).toBeDefined()
  await act(async () => {
    el!.click()
  })
}
export async function clickFolderRow(id: string): Promise<void> {
  const row = folderRow(id)
  if (row === null) throw new Error(`真实文件夹行不存在：${id}`)
  await clickEl(row)
}
export async function clickRowByText(label: string): Promise<void> {
  await clickEl(rowByText(label))
}
export async function clickMenuItem(label: string): Promise<void> {
  await clickEl(menuButton(label))
}
export function rightClickRow(id: string): void {
  const row = folderRow(id)
  if (row === null) throw new Error(`真实文件夹行不存在：${id}`)
  act(() => {
    row.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 210, clientY: 160, bubbles: true, cancelable: true })
    )
  })
}
/** 受控/非受控输入驱动+回车（isComposing 可控——组词守卫断言面） */
export function enterValue(input: HTMLInputElement, value: string, isComposing = false): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
  Object.defineProperty(ev, 'isComposing', { value: isComposing })
  act(() => {
    input.dispatchEvent(ev)
  })
}

// ── boot（入夹前核清单 currentId→首核→（需要时）真实行点击进夹）──
/** 清单装载（workspace.store.load——currentId 单源，resolve 待核值） */
export async function loadWorkspaceChecklist(): Promise<void> {
  await act(async () => {
    await useWorkspaceStore.getState().load()
  })
  expect(useWorkspaceStore.getState().currentId, '清单 currentId 未就绪').toBe(WS_ID)
}

/** 首核（组合根同口 ensureActiveFolderVerified——核成前零普通读零业务页） */
export async function verifyActiveFolder(): Promise<void> {
  await loadWorkspaceChecklist()
  await act(async () => {
    await ensureActiveFolderVerified()
  })
  expect(useLibraryStore.getState().ctxState, '首核未就绪').toBe('ready')
  expect(useLibraryStore.getState().ctx).not.toBeNull()
}

/** 业务页首读替身（installActiveContext 不自动读——首读=LibraryPage mount
 * effect 沿；本世界由本口扮演该沿，使后续用例的读数断言确定性收敛） */
export async function firstDisplayRead(): Promise<void> {
  await act(async () => {
    await useLibraryStore.getState().load()
  })
}

/**
 * boot 至某实夹为当前夹：清单→首核→（非主图时）真实行点击→该夹换装+列表读落定。
 * 主图=首核直装（无点击）；普通夹=真实入口点击（W6 无凭证空工作豁免放行）。
 */
export async function bootToFolderCurrent(folderId: string): Promise<void> {
  resetBusCounts()
  await mountNav()
  await verifyActiveFolder()
  await firstDisplayRead()
  if (folderId !== MAIN) {
    await clickFolderRow(folderId)
    expect(
      await waitFor(() => useLibraryStore.getState().ctx?.folderId === folderId),
      '目标夹未核准换装'
    ).toBe(true)
    expect(
      await waitFor(() => listRawScopes().some((s) => s?.kind === 'folder' && s.folderId === folderId)),
      '目标夹列表读未落定'
    ).toBe(true)
  }
}
