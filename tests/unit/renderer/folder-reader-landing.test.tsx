// @vitest-environment jsdom
/** T6.2：真实核准、正文切换和锚消费。仅代替 PDF 解码与绘制，记录每一次正文渲染。 */
import { act, Profiler, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { makeTab } from '../../utils/factories'
import type { FolderContextSelectRequest } from '@shared/history/folder-context'

const frames: string[] = []
const destination = vi.fn(async () => [3])
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: ({ url }: { url: string }) => ({
    promise: Promise.resolve({
      url, numPages: 12, getPage: vi.fn(), getPageIndex: vi.fn(), getDestination: destination,
      getOutline: async () => [{ title: `目录 ${url}`, dest: 'chapter', items: [] }]
    }), destroy: vi.fn()
  })
}))
vi.mock('../../../src/renderer/features/reader/view/PagesOverlay', () => ({
  PagesOverlay: ({ doc, fileUrl }: { doc: { url: string }; fileUrl: string }) => {
    frames.push(`${fileUrl}|${doc.url}`)
    return <div className="textLayer"><span>river sediments</span><i data-annotation-id="mark" /></div>
  }
}))
const ctx = { workspaceId: 'w', generation: 'g', folderId: 'f', folderEpoch: 1 }
const ok = <T,>(data: T) => ({ ok: true as const, data })
const opened = (id: string) => ok({ fileName: `${id}.pdf`, fileUrl: `app-file://${id}`, title: id, lastReadPage: 6 })
const api = makeApiStub({
  workspaces: { folderContext: vi.fn(), folderWork: vi.fn() },
  reader: { open: vi.fn(), listAnnotations: vi.fn(), saveProgress: vi.fn(async () => ok(null)) }
})
import { Rail } from '../../../src/renderer/app/Rail'
import { useAppNavigation } from '../../../src/renderer/app/useAppNavigation'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { finalizeInFlight } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { runGlobalHistorySurface, peekGlobalHistorySurfaceFlight } from '../../../src/renderer/app/topic-history/global-history-surface'
import { useReaderSearchStore } from '../../../src/renderer/features/reader/view/reader-search.store'
import { ReaderPage } from '../../../src/renderer/features/reader/view/ReaderPage'
import { bindReaderNavigation, requestReaderTabActivation } from '../../../src/renderer/features/reader/reader-navigation'
import { useLibraryStore, createLibraryStoreInitialState } from '../../../src/renderer/features/library/library.store'
import {
  cancelFolderNavigation, currentNavigationId, canLeaveEditor, requestFolderNavigation
} from '../../../src/renderer/app/folder-navigation'
import {
  OPEN_PAPER_EVENT, requestOpenPaperAnchored, takePendingOpenPaper, type OpenPaperRequest
} from '../../../src/renderer/shared/open-paper-bus'

const anchor = { quoteText: 'river', prefixText: '', suffixText: '', anchorPage: 2, startOffset: 0, annotationId: 'mark' }
const store = useReaderStore.getState
const events: OpenPaperRequest[] = []
const collect = (event: Event) => { events.push((event as CustomEvent<OpenPaperRequest>).detail) }
let host: HTMLDivElement
let root: Root
let unbind: () => void

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  events.length = 0
  frames.length = 0
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  useLibraryStore.setState(createLibraryStoreInitialState())
  useLibraryStore.getState().installActiveContext(ctx)
  useReaderStore.setState({ activeId: null, tabs: {}, order: [], researchOpen: false, scrollRequest: null })
  api.workspaces.folderContext.mockImplementation(async (req: FolderContextSelectRequest) => {
    if (req.kind !== 'select' || req.targetFolderId !== 'f' || !['a', 'b'].includes(req.paperId ?? '')) throw Error('目标不符')
    return ok(ctx)
  })
  api.reader.open.mockImplementation(async ({ paperId }) => opened(paperId))
  api.reader.listAnnotations.mockResolvedValue(ok([]))
  unbind = bindReaderNavigation({
    requestFolderNavigation, currentNavigationId, canLeaveEditor,
    activeFolderId: () => useLibraryStore.getState().ctx?.folderId ?? null
  })
  window.addEventListener(OPEN_PAPER_EVENT, collect)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  cancelFolderNavigation()
  unbind()
  store().close()
  window.removeEventListener(OPEN_PAPER_EVENT, collect)
  vi.useRealTimers()
})

async function mount(): Promise<void> { await act(async () => { root.render(<ReaderPage />) }) }
async function flush(ms = 60): Promise<void> { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
async function open(req: OpenPaperRequest): Promise<void> {
  await act(async () => { requestOpenPaperAnchored(req, 'f') })
}

it.each(['挂载前', '挂载后'])('%s从未开篇定位：一次核属、一次打开、一次广播；ready 后才停页并闪烁，重挂不重放', async (when) => {
  const gate = deferred()
  api.reader.open.mockImplementationOnce(async () => { await gate.promise; return opened('a') })
  if (when === '挂载后') await mount()
  await open({ paperId: 'a', anchor })
  if (when === '挂载前') await mount()
  expect(store().tabs.a?.status).toBe('loading')
  expect(store().scrollRequest).toBeNull()
  await act(async () => { gate.release() })
  await flush()
  expect(store().tabs.a?.page).toBe(2)
  expect(host.querySelector('.locate-flash')?.getAttribute('data-annotation-id')).toBe('mark')
  expect(api.reader.open.mock.calls).toEqual([[{ paperId: 'a' }]])
  expect(events).toEqual([{ paperId: 'a', anchor }])
  expect(api.workspaces.folderContext.mock.calls).toEqual([[{ kind: 'select', expected: ctx, targetFolderId: 'f', paperId: 'a' }]])
  expect(takePendingOpenPaper()).toBeNull()
  const seq = store().scrollRequest?.seq
  await act(async () => { root.render(null) })
  await mount()
  await flush()
  expect(store().scrollRequest?.seq).toBe(seq)
  expect(api.reader.open).toHaveBeenCalledTimes(1)
  expect(toastStoreSpy).not.toHaveBeenCalled()
})

it('加载定位尚未返回时改点 B，A 的迟到回包只填原签，不重新申请激活、滚动或提示', async () => {
  const gate = deferred()
  api.reader.open.mockImplementationOnce(async () => { await gate.promise; return opened('a') })
  await mount()
  await open({ paperId: 'a', anchor })
  await open({ paperId: 'b' })
  expect(store().activeId).toBe('b')
  const active: Array<string | null> = []
  const off = useReaderStore.subscribe((s) => { active.push(s.activeId) })
  try {
    await act(async () => { gate.release() })
    await flush(8500)
    expect(store().tabs.a?.status).toBe('ready')
    expect(active.includes('a')).toBe(false)
    expect(api.workspaces.folderContext).toHaveBeenCalledTimes(2)
    expect(store().tabs.b?.page).toBe(6)
    expect(store().scrollRequest).toBeNull()
    expect(toastStoreSpy).not.toHaveBeenCalled()
  } finally { off() }
})

it('显式 null 是篇级，加载后落在首页；缺省锚不重置上次阅读页', async () => {
  const gate = deferred()
  api.reader.open.mockImplementationOnce(async () => { await gate.promise; return opened('a') })
  await mount()
  await open({ paperId: 'a', anchor: null })
  await act(async () => { gate.release() })
  await flush()
  expect(store().tabs.a?.page).toBe(0)
  expect(events).toEqual([{ paperId: 'a', anchor: null }])
  await open({ paperId: 'b' })
  expect(store().tabs.b?.page).toBe(6)
  expect(api.workspaces.folderContext).toHaveBeenCalledTimes(2)
})

it('新签核准早于挂载时再离页，旧锚不能在下一次挂载时领取或提示', async () => {
  await open({ paperId: 'a', anchor })
  cancelFolderNavigation('other')
  await mount()
  await flush(3500)
  expect(store().tabs.a?.page).toBe(6)
  expect(store().scrollRequest).toBeNull()
  expect(api.workspaces.folderContext).toHaveBeenCalledTimes(1)
  expect(toastStoreSpy).not.toHaveBeenCalled()
})

it('同夹两个已打开实例切换时，B 的第一帧也不能沿用 A 的 PDF 正文', async () => {
  const tab = (id: string) => makeTab(id, { folderId: 'f', instanceId: id })
  useReaderStore.setState({ tabs: { a: tab('a'), b: tab('b') }, order: ['a', 'b'], activeId: 'a' })
  await mount()
  expect(frames).toContain('app-file://a|app-file://a')
  await act(async () => { requestReaderTabActivation('b') })
  expect(frames).toContain('app-file://b|app-file://b')
  expect(frames).not.toContain('app-file://b|app-file://a')
})

function installTwoFolders(gate?: ReturnType<typeof deferred>): void {
  api.workspaces.folderWork.mockImplementation(async ({ expected }) => ok({
    source: expected, version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false
  }))
  api.workspaces.folderContext.mockImplementation(async (req: FolderContextSelectRequest) => {
    const expected = req.paperId === 'a' ? 'f' : 'other'
    if (req.targetFolderId !== expected) throw Error('实际归属已变化')
    if (expected === 'other') await gate?.promise
    return ok({ ...req.expected, folderId: expected,
      folderEpoch: req.expected.folderEpoch + Number(expected !== req.expected.folderId) })
  })
}

async function pressTab(id: string): Promise<void> {
  const tab = host.querySelector<HTMLElement>(`[data-tab-id="${id}"]`)
  if (!tab) throw Error('目标标签不在场')
  await act(async () => { tab.click() })
}

it('已换夹的迟到打开不再读取旧标注，不留永久加载；显式回选才重新装载', async () => {
  const load = deferred()
  installTwoFolders()
  api.reader.open.mockImplementationOnce(async () => { await load.promise; return opened('a') })
  await mount()
  await open({ paperId: 'a' })
  expect(store().tabs.a?.status).toBe('loading')
  await act(async () => { requestOpenPaperAnchored({ paperId: 'b' }, 'other') })
  expect(store().activeId).toBe('b')
  await act(async () => { load.release() })
  expect(api.reader.listAnnotations.mock.calls).toEqual([[{ paperId: 'b' }]])
  expect(store().tabs.a?.status).not.toBe('loading')
  expect(host.querySelector('[data-tab-id="a"]')?.textContent).not.toContain('打开失败')
  await pressTab('a')
  expect(store().activeId).toBe('a')
  expect(store().tabs.a?.status).toBe('ready')
  expect(api.reader.open.mock.calls).toEqual([[{ paperId: 'a' }], [{ paperId: 'b' }], [{ paperId: 'a' }]])
  expect(api.reader.listAnnotations.mock.calls).toEqual([[{ paperId: 'b' }], [{ paperId: 'a' }]])
})

it('旧标签交换期间阻止正文、保存和历史命令，但再次点击原标签仍可回选', async () => {
  const gate = deferred()
  const a = makeTab('a', { instanceId: 'one', folderId: 'f', unfinalized: true })
  const b = makeTab('b', { instanceId: 'two', folderId: 'other' })
  useReaderStore.setState({ tabs: { a, b }, order: ['a', 'b'], activeId: 'a' })
  installTwoFolders(gate)
  await mount()
  const active: Array<string | null> = []
  const off = useReaderStore.subscribe((s) => { active.push(s.activeId) })
  const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', {
    key: k, ctrlKey: true, bubbles: true, cancelable: true
  }))
  const search = vi.spyOn(useReaderSearchStore.getState(), 'open')
  try {
    await pressTab('b')
    expect(useLibraryStore.getState().pendingFolderId).toBe('other')
    let saving = false
    let history = false
    await act(async () => {
      key('s')
      key('f')
      saving = finalizeInFlight('a')
      const reverse = runGlobalHistorySurface('undo')
      history = peekGlobalHistorySurfaceFlight() !== null
      await reverse
    })
    const save = host.querySelector<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
    expect({ saving, history, search: search.mock.calls.length, disabled: save?.disabled,
      locked: !!host.querySelector('.textLayer')?.closest('[inert]')
    }).toEqual({ saving: false, history: false, search: 0, disabled: true, locked: true })
    await pressTab('a')
    await act(async () => { gate.release() })
    expect(active.includes('b')).toBe(false)
    expect(store().activeId).toBe('a')
    expect(useLibraryStore.getState().ctx).toEqual({ ...ctx, folderEpoch: 3 })
    expect(store().tabs.a?.unfinalized).toBe(true)
    expect(host.querySelector('.textLayer')?.closest('[inert]') === null).toBe(true)
    await act(async () => { key('f') })
    expect(search).toHaveBeenCalledTimes(1)
  } finally {
    search.mockRestore()
    off()
    await act(async () => { gate.release() })
  }
})

function ReaderWithRail() {
  const { view, changeView, onRailView } = useAppNavigation()
  useEffect(() => { if (view === 'library') changeView('reader') }, [view, changeView])
  return <><Rail view={view} onView={onRailView} />{view === 'reader' && <ReaderPage />}</>
}

it('旧签选择已提交后重按当前阅读器：结算实际夹，隐藏签不再响应保存、查找或滚轮', async () => {
  const gate = deferred()
  installTwoFolders(gate)
  useWorkspaceStore.setState({ currentId: ctx.workspaceId })
  const a = makeTab('a', { instanceId: 'old', folderId: 'f', unfinalized: true })
  const b = makeTab('b', { instanceId: 'new', folderId: 'other' })
  useReaderStore.setState({ activeId: 'a', tabs: { a, b }, order: ['a', 'b'] })
  await act(async () => { root.render(<ReaderWithRail />) })
  const rail = host.querySelector<HTMLButtonElement>('nav.rail [aria-label="阅读器"][aria-current="page"]')
  if (!rail || rail.disabled) throw Error('阅读器当前项不可用')
  await pressTab('b')
  expect(useLibraryStore.getState().pendingFolderId).toBe('other')
  await act(async () => { rail.click(); gate.release() })
  expect(useLibraryStore.getState().ctx?.folderId).toBe('other')
  expect(useLibraryStore.getState().pendingFolderId).toBeNull()
  expect(host.querySelector('.textLayer') === null).toBe(true)
  const search = vi.spyOn(useReaderSearchStore.getState(), 'open')
  try {
    let saving = false
    await act(async () => {
      for (const key of ['s', 'f']) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }))
      }
      saving = finalizeInFlight('a')
      document.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -1, cancelable: true }))
    })
    expect({ saving, zoom: store().tabs.a?.zoom, find: search.mock.calls.length }).toEqual({ saving: false, zoom: 1, find: 0 })
    expect(store().tabs.a?.unfinalized).toBe(true)
    expect(host.querySelectorAll('[role="tab"][aria-selected="true"]').length).toBe(0)
    await pressTab('b')
    expect(store().activeId).toBe('b')
    expect(host.querySelector('.textLayer')?.textContent).toContain('river sediments')
  } finally { search.mockRestore() }
})

function mountTwoReady() {
  const tab = (id: string) => makeTab(id, { folderId: 'f', instanceId: id, page: 1 })
  useReaderStore.setState({ tabs: { a: tab('a'), b: tab('b') }, order: ['a', 'b'], activeId: 'a' })
}

it('切 B 的每次提交均不包含 A 的目录文字', async () => {
  mountTwoReady()
  const commits: string[] = []
  const capture = () => {
    const selected = host.querySelector('[aria-selected="true"][data-tab-id]')?.getAttribute('data-tab-id')
    if (selected === 'b') commits.push(host.querySelector('[data-testid="reader-aside"]')?.textContent ?? '')
  }
  await act(async () => { root.render(<Profiler id="outline" onRender={capture}><ReaderPage /></Profiler>) })
  expect(host.textContent).toContain('目录 app-file://a')
  await pressTab('b')
  expect(commits.some((v) => v.includes('目录 app-file://b'))).toBe(true)
  expect(commits.some((v) => v.includes('目录 app-file://a'))).toBe(false)
})

it('A 书签解析途中切到 B：迟到命名目标零跳页；B 的新点击仍能定位', async () => {
  mountTwoReady()
  await mount()
  const gate = deferred()
  destination.mockImplementationOnce(async () => { await gate.promise; return [8] })
  const bookmark = async (id: string) => {
    const button = host.querySelector<HTMLButtonElement>(`button[title="目录 app-file://${id}"]`)
    if (!button) throw Error('书签未加载')
    await act(async () => { button.click() })
  }
  await bookmark('a')
  expect(destination).toHaveBeenCalledWith('chapter')
  await pressTab('b')
  await act(async () => { gate.release() })
  expect(store().tabs.b?.page).toBe(1)
  expect(store().scrollRequest).toBeNull()
  await bookmark('b')
  expect(store().tabs.b?.page).toBe(3)
})
