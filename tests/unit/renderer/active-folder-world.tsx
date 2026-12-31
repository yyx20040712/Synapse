/**
 * [T6.1 先建对照] 活动夹对照世界——真 App+真 store+真实文件夹行点击（jsdom）。
 *
 * ── 真假夹具分界 ──
 * 真：App 组合根、workspace/library/folder-catalog store、FolderNav/FolderNavRows
 * 真实行点击、library.list 真实查询对象（folderScope 精确形状）。
 * 假（局部桥桩+主端模拟）：workspaces.folderContext 是**单个函数**桥（请求经
 * unwrap(bridge()(parsed)) 调用），本桩只按 kind 分派请求/响应，不复刻主端校验
 * 算法。请求/上下文/查询类型一律 type-only 引自 src/shared/history/folder-context
 * 与 src/shared/models/paper（LibraryQuery）；本件不手写等价跨进程类型、不复制
 * schema。
 *
 * ── 主端模拟（分派语义）──
 * resolve=返回当前 C；select=CAS 比较 expected（四键全等）→目标实存→真实不同夹
 * 才推进 folderEpoch（主图 0 起算，同夹重选不变）→回新 C；expected 失配或目标
 * 不存在=拒绝零改。扣回执=armed 布尔+独立 deferred 门：命中即撤 armed、冻结当
 * 前回包、await 原门，release/afterEach 可放行已命中门；结果不明=切账后 reject
 * （渲染层应只 resolve 重核，不得重发 select）。
 *
 * ── 世界数据 ──
 * 甲课题(default)：甲夹(p-a,p-b)、总览(=改名的 __main__，非首项,p-m)、乙夹(p-c)、
 * 丙夹(p-d)；乙课题(ws-yi)：另一课题同名夹种子（跨课题切换消歧不在本批）。
 * library.list 桩按 folderScope 精确供数：无范围=整库混出（旧版混合浏览对照面）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import type { FolderContext, FolderContextRequest, FolderContextResolveRequest, FolderContextSelectRequest } from '../../../src/shared/history/folder-context'
import type { LibraryQuery } from '../../../src/shared/models/paper'
import { OPEN_PAPER_EVENT } from '../../../src/renderer/shared/open-paper-bus'
import { OPEN_LINEAGE_EVENT } from '../../../src/renderer/shared/open-lineage-bus'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import { App } from '../../../src/renderer/app/App'

stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

export const ok = <T,>(data: T): { ok: true; data: T } => ({ ok: true, data })
export const fail = (message: string): { ok: false; error: { code: string; message: string } } => ({
  ok: false,
  error: { code: 'DB_ERROR', message }
})

export const WS_ID = 'default'
export const GEN = 'gen-7'
export const MAIN = '__main__'
export const F_JIA = 'f-jia'
export const F_YI = 'f-yi'
export const F_BING = 'f-bing'
export const C_TITLE = '长江口沉积序列重构'
export const D_TITLE = '滇池浮游植物季度演替'

/** 目录顺序打乱：主图（改名「总览」）非首项；paperCount=行计数单源（漂移对照） */
export const CATALOG = [
  { id: F_JIA, name: '甲', position: 1, paperCount: 2 },
  { id: MAIN, name: '总览', position: 0, paperCount: 1 },
  { id: F_YI, name: '乙', position: 2, paperCount: 1 },
  { id: F_BING, name: '丙', position: 3, paperCount: 1 }
]

const P_M = { id: 'p-m', title: '总览导言', folderId: MAIN }
const P_A = { id: 'p-a', title: '阿尔卑斯冰川退缩记', folderId: F_JIA }
const P_B = { id: 'p-b', title: '渤海湾盐度季节观测', folderId: F_JIA }
const P_C = { id: 'p-c', title: C_TITLE, folderId: F_YI }
const P_D = { id: 'p-d', title: D_TITLE, folderId: F_BING }
const PAPERS = [P_M, P_A, P_B, P_C, P_D]
export const JIA_TITLES: [string, string] = [P_A.title, P_B.title]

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
  workspaces: {
    list: vi.fn(),
    folderContext: vi.fn(),
    folderWork: vi.fn()
  },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  settings: { get: vi.fn() },
  library: { list: vi.fn() },
  folders: { list: vi.fn() }
})
/** workspaces.folderContext 单函数桥（本桩按 kind 分派请求/响应） */
export const folderContext = api.workspaces.folderContext

// ── 主端实夹状态与受控门（分派实现唯一收口在 installWorld——先重置后安装）──
let cur: FolderContext = { workspaceId: WS_ID, generation: GEN, folderId: MAIN, folderEpoch: 0 }
let lostReceiptArmed = false
let resolveHoldArmed = false
let selectHoldArmed = false
const resolveHoldGate = { gate: deferred() }
const selectHoldGate = { gate: deferred() }
const listHold: { scope: string | null; gate: ReturnType<typeof deferred>; result: unknown } = {
  scope: null,
  gate: deferred(),
  result: null
}

export const currentCtx = (): FolderContext => ({ ...cur })
/** 模拟主端实查当前夹已删除后的回退；后续选择仍按更新后的来源核对。 */
export function fallbackAfterCurrentDelete(): void {
  cur = { ...cur, folderId: MAIN, folderEpoch: cur.folderEpoch + 1 }
}
const ctxCalls = (): FolderContextRequest[] =>
  folderContext.mock.calls.map((c) => c[0] as FolderContextRequest)
export const resolveCalls = (): FolderContextResolveRequest[] =>
  ctxCalls().filter((c): c is FolderContextResolveRequest => c.kind === 'resolve')
export const selectCalls = (): FolderContextSelectRequest[] =>
  ctxCalls().filter((c): c is FolderContextSelectRequest => c.kind === 'select')

/** library.list 原始查询的 folderScope 数组（undefined/{kind:'all'}/{kind:'folder',folderId}） */
export const listRawScopes = (): Array<LibraryQuery['folderScope']> =>
  api.library.list.mock.calls.map((c) => (c[0] as LibraryQuery | undefined)?.folderScope)
/** folderId 视图（ID 统计用：folder=其 id；all/无范围=undefined） */
export const listScopes = (): Array<string | undefined> =>
  listRawScopes().map((s) => (s?.kind === 'folder' ? s.folderId : undefined))
/** 末笔原始 scope（完整对象对照用） */
export const lastRawScope = (): LibraryQuery['folderScope'] => {
  const arr = listRawScopes()
  return arr[arr.length - 1]
}

async function serveList(query: unknown): Promise<unknown> {
  const q = (query ?? {}) as LibraryQuery
  const fid = q.folderScope?.kind === 'folder' ? q.folderScope.folderId : undefined
  if (fid !== undefined && fid === listHold.scope) {
    listHold.scope = null // 只扣首笔命中
    await listHold.gate.promise
    if (listHold.result !== null) return listHold.result
  }
  const rows = (fid === undefined ? PAPERS : PAPERS.filter((p) => p.folderId === fid)).map(summary)
  return ok({ items: rows, total: rows.length })
}

// ── 受控挂起/放行入口（armed 布尔+独立 deferred 门：命中即撤 armed、冻结回包、
// await 原门；先等请求真实到达再放行，release/afterEach 可放行已命中门）──
export function armResolveHold(): void {
  resolveHoldArmed = true
  resolveHoldGate.gate = deferred()
}
export async function releaseResolveHold(): Promise<void> {
  await act(async () => {
    resolveHoldGate.gate.release()
  })
}
export function armSelectHold(): void {
  selectHoldArmed = true
  selectHoldGate.gate = deferred()
}
export async function releaseSelectHolds(): Promise<void> {
  await act(async () => {
    selectHoldGate.gate.release()
  })
}
export function armLostReceipt(): void {
  lostReceiptArmed = true
}
export function armListHold(folderId: string, result: unknown = null): void {
  listHold.scope = folderId
  listHold.gate = deferred()
  listHold.result = result
}
export async function releaseListHold(): Promise<void> {
  await act(async () => {
    listHold.gate.release()
  })
}
/** afterEach 清理：放行全部已命中/未命中门，不留悬挂回包 */
export async function releaseAllGates(): Promise<void> {
  await act(async () => {
    resolveHoldGate.gate.release()
    selectHoldGate.gate.release()
    listHold.gate.release()
  })
}

// ── 广播计数（open-paper / open-lineage / open-library 三总线——常量引用既有导出）──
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

// ── 宿主与挂载 ──
export let host: HTMLDivElement = document.createElement('div')
let root: Root | null = null

export async function mountApp(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<App />)
  })
}
export async function unmountApp(): Promise<void> {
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
export async function settleTurns(turns = 12): Promise<void> {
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
export function rowTitles(): string[] {
  return [...host.querySelectorAll('.lib-row .lib-r-title')].map((el) => el.textContent ?? '')
}
export function activeView(): string | null {
  return host.querySelector('nav.rail [aria-current="page"]')?.getAttribute('aria-label') ?? null
}
export function hasAlert(): boolean {
  return host.querySelector('[role="alert"]') !== null
}
export function alertText(): string {
  return host.querySelector('[role="alert"]')?.textContent ?? ''
}
export function hasLibAlert(): boolean {
  return host.querySelector('.lib-page [role="alert"]') !== null
}
/** 普通列表在途标量（LibraryPage 加载行在场）——「已发送未落定」观察点 */
export function libLoading(): boolean {
  return (host.textContent ?? '').includes('正在加载文献列表')
}

// ── 真实行交互 ──
export async function clickFolderRow(id: string): Promise<void> {
  const row = folderRow(id)
  if (row === null) throw new Error(`真实文件夹行不存在：${id}`)
  await act(async () => {
    row.click()
  })
}
export async function dblclickRowByTitle(title: string): Promise<void> {
  const row = [...host.querySelectorAll<HTMLButtonElement>('.lib-row')].find(
    (b) => b.querySelector('.lib-r-title')?.textContent === title
  )
  if (row === undefined) throw new Error(`文献行不存在：${title}`)
  await act(async () => {
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
}

/** 启动至某实夹为当前夹：resolve→首笔普通读→目录行在场→点真实夹行→该夹列表落定。
 *  旧版无 resolve（该等待空转不红）；经 setQuery 同样收敛到该夹列表——journey 共用。 */
export async function bootToFolderCurrent(folderId: string): Promise<void> {
  await mountApp()
  await waitFor(() => resolveCalls().length > 0)
  expect(await waitFor(() => api.library.list.mock.calls.length > 0), '首笔普通读未落定').toBe(true)
  expect(await waitFor(() => folderRowIds().length === CATALOG.length), '目录行未就绪').toBe(true)
  await clickFolderRow(folderId)
  expect(await waitFor(() => rowTitles().length > 0), '目标夹列表未落定').toBe(true)
}

let hostApiPatched = false
/** 安装全局桩与宿主缺面（jsdom scrollIntoView 缺位——library-cards 同口径） */
export function stubAppGlobals(): void {
  if (!hostApiPatched) {
    hostApiPatched = true
    Element.prototype.scrollIntoView = () => undefined
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // App 组合根/TitleBarControls 直用 window.api/window.apiEvents（workspace-initial-load 同型）
  vi.stubGlobal('api', { system: api.system })
  vi.stubGlobal('apiEvents', { onWindowState: () => () => undefined })
}

/** 每用例装配：重置桩与主端状态机、store 初始态、历史后端、广播计数 */
export function installWorld(): void {
  vi.clearAllMocks()
  api.workspaces.list.mockReset()
  api.settings.get.mockReset()
  api.system.setQuitDirty.mockReset()
  api.system.windowControl.mockReset()
  api.library.list.mockReset()
  api.folders.list.mockReset()
  // 本世界只播静态目录和文献，没有历史。工作、故障和交错格在各自用例单独覆盖。
  api.workspaces.folderWork.mockReset().mockImplementation(async () => ok({
    source: currentCtx(), version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false
  }))
  folderContext.mockReset()
  folderContext.mockImplementation(async (req: FolderContextRequest): Promise<unknown> => {
    if (req.kind === 'resolve') {
      // 扣回执：命中即撤 armed、冻结当前回包、await 原门
      if (resolveHoldArmed) {
        resolveHoldArmed = false
        const receipt = ok({ ...cur })
        await resolveHoldGate.gate.promise
        return receipt
      }
      return ok({ ...cur })
    }
    if (!CATALOG.some((f) => f.id === req.targetFolderId)) return fail('目标夹不存在')
    const same =
      req.expected.workspaceId === cur.workspaceId &&
      req.expected.generation === cur.generation &&
      req.expected.folderId === cur.folderId &&
      req.expected.folderEpoch === cur.folderEpoch
    if (!same) return fail(`expected 与主端实夹不符：主端=${JSON.stringify(cur)}`)
    // 真实不同夹成功才推进序号（同夹重选不变）
    if (req.targetFolderId !== cur.folderId) {
      cur = { ...cur, folderId: req.targetFolderId, folderEpoch: cur.folderEpoch + 1 }
    }
    if (lostReceiptArmed) {
      lostReceiptArmed = false
      throw new Error('folderContext.select 回执丢失（受控模拟）')
    }
    if (selectHoldArmed) {
      selectHoldArmed = false
      const receipt = ok({ ...cur })
      await selectHoldGate.gate.promise
      return receipt
    }
    return ok({ ...cur })
  })
  cur = { workspaceId: WS_ID, generation: GEN, folderId: MAIN, folderEpoch: 0 }
  lostReceiptArmed = false
  resolveHoldArmed = false
  selectHoldArmed = false
  listHold.scope = null
  listHold.gate = deferred()
  listHold.result = null
  resolveHoldGate.gate = deferred()
  selectHoldGate.gate = deferred()
  resetBusCounts()
  api.workspaces.list.mockResolvedValue(
    ok({
      items: [
        { id: WS_ID, name: '甲课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 5 },
        // 乙课题=另一课题同名夹种子（跨课题切换消歧不在本批）
        { id: 'ws-yi', name: '乙课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 1 }
      ],
      currentId: WS_ID
    })
  )
  api.settings.get.mockResolvedValue(ok({ contactEmail: '', theme: 'light', uiScale: 'small' }))
  api.system.setQuitDirty.mockResolvedValue(ok({ ok: true }))
  api.system.windowControl.mockResolvedValue(ok({ ok: true, maximized: false }))
  api.folders.list.mockResolvedValue(ok(CATALOG.map((f) => ({ ...f }))))
  api.library.list.mockImplementation(async (query: unknown) => serveList(query))
}
