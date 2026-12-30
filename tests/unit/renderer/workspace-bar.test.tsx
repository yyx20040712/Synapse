// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FOLDER_A, setupW8Keys, teardownW8Keys, seedReaderTab, leaveLineagePage } from './w8-key-routing-fixture'
import { deferred } from '../../utils/reader-note-raw-gates'
import { ViewHost } from '../../../src/renderer/app/ViewHost'
import { getTopicFinalizeView, setTopicFinalizeView } from '../../../src/renderer/app/topic-finalize/result-store'
import * as coordinator from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { useFolderCatalog } from '../../../src/renderer/features/library/folder-catalog.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { writeFailure, writeFailureCleared } from '../../../src/renderer/features/lineage/lineage-write-failure'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { ensureTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { readFolderWork } from '../../../src/renderer/shared/folder-context-client'
import type * as folderClient from '../../../src/renderer/shared/folder-context-client'
import type * as toastStore from '../../../src/renderer/shared/ui/toast-store'
import { ToastHost } from '../../../src/renderer/shared/ui/Toast'
import type { FolderWork } from '../../../src/shared/history/folder-context'

// 只挂库页工具位和真实历史投影，隔离列表读取。实际跨夹检索和在途写由 V08 真窗覆盖。
vi.mock('../../../src/renderer/features/library/LibraryPage', () => ({
  LibraryPage: ({ workspace }: { workspace?: React.ReactNode }) => <>{workspace}<input aria-label="当前页输入" /></>
}))
vi.mock('../../../src/renderer/shared/folder-context-client', async (original) => ({
  ...await original<typeof folderClient>(),
  readFolderWork: vi.fn()
}))

let root: Root
let host: HTMLElement
const bar = () => host.querySelector('.workspace-tools')?.textContent ?? ''
function expectQuietProgress(): void {
  const progress = host.querySelector('.workspace-progress')
  expect(progress?.getAttribute('data-save-state')).toBe('saved')
  expect(progress?.textContent).toBe(progress?.querySelector('.workspace-folder-state')?.textContent)
}
const folder = { id: FOLDER_A, name: '上游断面', position: 0, paperCount: 2 }
async function mount() {
  await act(async () => root.render(<>
    <ViewHost view="library" changeView={() => undefined} guideHidden={false} quitDirty={false} />
    <ToastHost />
  </>))
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  await setupW8Keys()
  leaveLineagePage()
  useFolderCatalog.setState({ folders: [folder] })
  vi.mocked(readFolderWork).mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  setTopicFinalizeView({ kind: 'idle' })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useFolderCatalog.setState({ folders: null })
  vi.restoreAllMocks()
  teardownW8Keys()
})

it('库页只在核实范围后装入一组工具，失去范围时连同错误处理入口一起撤下', async () => {
  seedReaderTab('q', 'inst-q')
  const { tabs } = useReaderStore.getState()
  useReaderStore.setState({ tabs: { q: { ...tabs.q!, title: '枯水期', dirty: true } } })
  await mount()
  const tools = host.querySelector('.workspace-tools')
  expect(tools !== null, '工具组必须位于库页的工作区槽中').toBe(true)
  expect(tools?.querySelector('.workspace-path')?.textContent).toContain('上游断面')
  expect(tools?.querySelector('.workspace-progress')?.textContent).toContain('保存失败')
  expect(tools?.querySelector('[role="alert"]')?.textContent).toContain('枯水期')
  expect(tools?.querySelector('[role="alert"] button')?.textContent).toBe('返回原篇处理')
  expect(tools?.querySelectorAll('.workspace-actions button').length).toBe(3)
  act(() => useLibraryStore.setState({ ctx: null }))
  expect(host.querySelectorAll('.workspace-path, .workspace-actions, .workspace-tools, [role="alert"] button').length).toBe(0)
})

it('核过的目录改名即时更新只读路径；打开未编辑篇不产生待写和额外查夹', async () => {
  seedReaderTab('q', 'inst-q')
  await mount()
  expect(bar()).toContain('上游断面')
  act(() => useFolderCatalog.setState({ folders: [{ ...folder, name: '水位观测' }] }))
  expect(bar()).toContain('水位观测')
  expect(bar()).not.toContain('上游断面')
  expectQuietProgress()
  expect(bar()).not.toContain('未定稿')
  expect(readFolderWork).not.toHaveBeenCalled()
  expect(host.querySelectorAll('[data-testid="folder-finalize"]').length).toBe(1)
  act(() => useLibraryStore.setState({ pendingFolderId: 'new' }))
  expect(host.querySelector<HTMLButtonElement>('[data-testid="folder-finalize"]')?.disabled).toBe(true)
  act(() => useLibraryStore.setState({ pendingFolderId: null }))
})

it('定稿中阻新输入、右键和拖入，不卸载原输入；解除后不重放', async () => {
  await mount()
  const input = host.querySelector('input')!
  input.focus()
  const accepted = (name: string) => input.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }))
  vi.spyOn(coordinator, 'topicFinalizeBusy').mockImplementation(() => getTopicFinalizeView().kind === 'busy')
  act(() => setTopicFinalizeView({ kind: 'busy' }))
  expect(['beforeinput', 'click', 'contextmenu', 'drop'].map(accepted)).toEqual([false, false, false, false])
  expect(document.activeElement === input).toBe(true)
  act(() => setTopicFinalizeView({ kind: 'idle' }))
  expect(accepted('beforeinput')).toBe(true)
})

it('仅余局部重挂资格仍未定稿；双侧空时旧版查验不覆盖新版，查询失败可重试', async () => {
  const session = await ensureTopicHistorySession()
  const initial = session.projection.snapshot!
  const source = useLibraryStore.getState().ctx!
  const work = (version: number, hasRecoverableRemount: boolean): FolderWork => ({
    source, version, hasHistory: false, hasInFlight: false, hasRecoverableRemount
  })
  const prior = deferred()
  vi.mocked(readFolderWork).mockReturnValueOnce(prior.promise.then(() => work(2, false))).mockResolvedValueOnce(work(3, true))
    .mockRejectedValueOnce(new Error('只读复核失败')).mockResolvedValueOnce(work(4, false))
  const advance = async (version: number) => act(async () => session.projection.refresh({
    ...initial, version, currentVersion: version, past: [], future: []
  }))
  await mount()
  await advance(2)
  expect(bar()).toContain('核实中')
  await advance(3)
  expect(bar()).toContain('未定稿')
  await act(async () => prior.release())
  expect(bar()).toContain('未定稿')
  await advance(4)
  expect(bar()).toContain('无法核实')
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="重试核实定稿状态"]')?.click())
  expect(bar()).toContain('无需定稿')
  expect(readFolderWork).toHaveBeenCalledTimes(4)
})

it.each([['history-undo', '撤销'], ['history-redo', '重做']] as const)(
  '离图后仍能看到 %s 的真实错误和原图入口，不能误作普通保存重试', async (source, action) => {
    lineageRegistry.ensure(FOLDER_A)
    await mount()
    act(() => lineageRegistry.update(FOLDER_A, writeFailure('图中目标已变化', source)))
    expect(bar()).toContain(`${action}失败：图中目标已变化`)
    expect(bar()).toContain(`重按${action}`)
    expect(bar()).not.toContain('已保存')
    expect(bar()).not.toContain('重试保存')
    expect(host.querySelector('[role="alert"] button')?.textContent).toBe('返回原图处理')
    act(() => lineageRegistry.update(FOLDER_A, writeFailureCleared()))
    expectQuietProgress()
    expect(bar()).not.toContain('返回原图处理')
  }
)

it('同一批注失败只显示一次原因；通知关闭后原因仍在原篇入口旁', async () => {
  const queue = await vi.importActual<typeof toastStore>('../../../src/renderer/shared/ui/toast-store')
  seedReaderTab('q', 'inst-q')
  const { tabs } = useReaderStore.getState()
  useReaderStore.setState({ tabs: { q: { ...tabs.q!, title: '含沙量', dirty: true } } })
  await mount()
  act(() => queue.showToast('标注写失败', 'error'))
  try {
    expect(host.textContent?.match(/标注写失败/g)?.length).toBe(1)
    expect(bar()).toContain('含沙量')
    expect(bar()).toContain('返回原篇处理')
    expect(host.querySelector('.toast-stack')?.textContent).toContain('标注写失败')
  } finally {
    act(() => queue.getToastItems().forEach((item) => queue.dismiss(item.id)))
  }
  expect(bar()).toContain('标注写失败')
  expect(bar()).toContain('返回原篇处理')
})

it('后台文献失败常显原篇与处理入口；恢复后不再挂错误', async () => {
  seedReaderTab('q', 'inst-q')
  const { tabs } = useReaderStore.getState()
  const tab = { ...tabs.q!, title: '年均流量', dirty: true }
  useReaderStore.setState({ activeId: null, tabs: { q: tab } })
  await mount()
  expect(bar()).toContain('年均流量')
  expect(bar()).toContain('保存失败')
  expect(host.querySelectorAll('.workspace-tools [role="alert"] button').length).toBeGreaterThan(0)
  act(() => useReaderStore.setState({ tabs: { q: { ...tab, dirty: false } } }))
  expect(bar()).not.toContain('保存失败')
  expectQuietProgress()
  expect(useNotesStore.getState().noteByPaper.q?.pending === true).toBe(false)
})

it('R21 本地写入静默与夹状态分开，不改写用户输入的文件夹名', async () => {
  const name = '用户原文：已保存'
  useFolderCatalog.setState({ folders: [{ ...folder, name }] })
  await mount()
  const progress = host.querySelector('.workspace-progress')!
  expect(bar()).toContain(name)
  expect(progress.textContent).toBe('无需定稿')
  expect(progress.getAttribute('data-save-state')).toBe('saved')
  expect(host.querySelector('[data-testid="folder-finalize"]')?.getAttribute('aria-label')).toBe('定稿当前文件夹')
  lineageRegistry.ensure(FOLDER_A)
  act(() => lineageRegistry.update(FOLDER_A, writeFailure('目标不再存在', 'history-undo')))
  expect(bar()).toContain('撤销失败：目标不再存在')
  expect(bar()).toContain('返回原图处理')
  act(() => lineageRegistry.update(FOLDER_A, writeFailureCleared()))
  expect(progress.textContent).toBe('无需定稿')
})
