// @vitest-environment jsdom
/** [T6.2 R14] 创建、定稿及删除走真实课题链。选择器只替代主进程核夹回包，
 *  编辑器由用户菜单创建，不能手注空行或凭证代替创建确认后的编辑会话。 */
import { act } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api as graphApi, dbNote, FOLDER, FOLDER_B, forwardSubmits, requestIds,
  setupEdgeScope, show, snap, storeNotes, teardownEdgeScope
} from './w9-edge-scope-fixture'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { bindFolderWorkBridge, bindPickerHostBridge, verifyPickerHostFolder } from './lineage-picker-host'
import { api } from '../../../src/renderer/api/client'
import { resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { cancelFolderNavigation, waitForFolderSelection } from '../../../src/renderer/app/folder-navigation'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { fireLineageNoteCommit } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

const folders = [FOLDER, FOLDER_B].map((id, position) => ({ id, name: `图${position}`, position, paperCount: 0 }))
makeApiStub({ folders: { list: vi.fn(async () => ({ ok: true, data: folders })) } })
stubApiEvents({ onFoldersChanged: vi.fn(() => () => undefined) })
let root: Root
let host: HTMLDivElement
let id: string
const editor = () => host.querySelector<HTMLTextAreaElement>('.tl-note-input')
const current = () => useLibraryStore.getState().ctx?.folderId
const selected = () => vi.mocked(api.workspaces.folderContext).mock.calls.filter(([q]) => q.kind === 'select').length
const commands = () => forwardSubmits().map((s) => s.command)

beforeEach(async () => {
  await setupEdgeScope()
  show()
  graphApi.lineage.graph.mockResolvedValue({ ok: true, data: {
    nodes: [], edges: [], floatingNotes: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: []
  } })
  bindPickerHostBridge({ folders: [FOLDER, FOLDER_B], folderId: FOLDER, generation: snap().currentGeneration })
  await verifyPickerHostFolder(FOLDER)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    useLineageViewStore.setState({ mode: 'edit', tool: 'select', navCollapsed: false })
    root.render(<LineagePage />)
  })
  await act(async () => {
    host.querySelector<HTMLElement>('.tl-content')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 600 }))
  })
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="note-anchor-menu"] [role="menuitem"]')!.click()
  })
  id = storeNotes().at(-1)!.id
  expect(commands()).toEqual(['floating-note-add'])
  expect(dbNote(id)?.content).toBe('')
  expect(editor()?.value).toBe('')
  await act(async () => { expect((await runTopicGlobalFinalize()).outcome).toBe('success') })
  expect(snap().past).toHaveLength(0)
  expect(snap().future).toHaveLength(0)
  expect(editor()?.value).toBe('')
  bindFolderWorkBridge()
})

afterEach(async () => {
  cancelFolderNavigation()
  await act(async () => { root.unmount() })
  host.remove()
  resetTopicFinalizeCoordinatorForTests()
  teardownEdgeScope()
})

function pick(folder = FOLDER_B): void {
  act(() => { host.querySelector<HTMLButtonElement>('[data-testid="lineage-nav-graph"]')!.click() })
  act(() => { host.querySelector<HTMLButtonElement>(`[data-folder-id="${folder}"]`)!.click() })
}

function input(value: string): void {
  const ta = editor()!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('已定稿且未再输入的空行切图不删除、不新增历史或定稿请求', async () => {
  const issued = requestIds()
  const version = snap().version
  pick()
  await act(async () => { await waitForFolderSelection() })
  expect(current()).toBe(FOLDER_B)
  expect(useLineageStore.getState().folderId).toBe(FOLDER_B)
  expect(commands()).toEqual(['floating-note-add'])
  expect(requestIds()).toEqual(issued)
  expect(dbNote(id)?.content).toBe('')
  expect(snap().version).toBe(version)
  expect(snap().past).toHaveLength(0)
  expect(snap().future).toHaveLength(0)
})

it('核夹回包离开点击事件后，图页同步重绘不能让旧编辑器重新获得删除权限', async () => {
  const bridge = vi.mocked(api.workspaces.folderContext)
  const select = bridge.getMockImplementation()!
  const work = vi.mocked(api.workspaces.folderWork)
  const read = work.getMockImplementation()!
  // jsdom 可能在异步回包后仍保留 click。真实 IPC 返回时该事件已结束。
  work.mockImplementationOnce(async (req) => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    vi.stubGlobal('event', undefined)
    return read(req)
  })
  let pending: string | null = null
  bridge.mockImplementationOnce(async (req) => {
    // 强制交付外部 store 的同步更新，不让 act 将切夹的两次渲染合成一帧。
    flushSync(() => {})
    pending = useLibraryStore.getState().pendingFolderId
    return select(req)
  })
  try {
    pick()
    await act(async () => { await waitForFolderSelection() })
  } finally {
    vi.unstubAllGlobals()
  }
  expect(pending).toBe(FOLDER_B)
  expect(current()).toBe(FOLDER_B)
  expect(useLineageStore.getState().folderId).toBe(FOLDER_B)
  expect(commands()).toEqual(['floating-note-add'])
  expect(dbNote(id)?.content).toBe('')
  expect(snap().past).toHaveLength(0)
})

it('交付切夹请求时旧收口句柄已不能删除空行，不依赖下一帧卸载', async () => {
  const bridge = vi.mocked(api.workspaces.folderContext)
  const select = bridge.getMockImplementation()!
  let stillPresent = false
  bridge.mockImplementationOnce(async (req) => {
    // 在 select 入桥同一同步段触发旧收口，刻意早于发布及 React 卸载。
    fireLineageNoteCommit()
    stillPresent = storeNotes().some((note) => note.id === id)
    return select(req)
  })
  pick()
  await act(async () => { await waitForFolderSelection() })
  expect(selected()).toBe(1)
  expect(stillPresent).toBe(true)
  expect(commands()).toEqual(['floating-note-add'])
  expect(current()).toBe(FOLDER_B)
})

it('定稿后输入再删回空：仍在原图回收，不能拿旧定稿或删除前的净值切走', async () => {
  input('续写')
  input('')
  pick()
  await act(async () => { await waitForFolderSelection() })
  expect(selected()).toBe(0)
  expect(current()).toBe(FOLDER)
  expect(commands()).toEqual(['floating-note-add', 'floating-note-remove'])
  expect(dbNote(id) === null).toBe(true)
  expect(snap().past.map((unit) => unit.command)).toEqual(['floating-note-remove'])
})

it('查询跨图条件期间输入又改回空：本次不再切图或回收，编辑器仍可继续写', async () => {
  const bridge = vi.mocked(api.workspaces.folderWork)
  const read = bridge.getMockImplementation()!
  const wait = deferred()
  bridge.mockImplementationOnce(async (req) => { await wait.promise; return read(req) })
  try {
    pick()
    expect(bridge).toHaveBeenCalledTimes(1)
    input('变更')
    input('')
  } finally {
    await act(async () => { wait.release(); await waitForFolderSelection() })
  }
  expect(selected()).toBe(0)
  expect(current()).toBe(FOLDER)
  expect(commands()).toEqual(['floating-note-add'])
  input('保留')
  expect(editor()?.value).toBe('保留')
})

it('新建空笔记即使已经定稿，编辑器真实失焦仍在来源图回收一次', async () => {
  const ta = editor()!
  await act(async () => { ta.focus() })
  expect(document.activeElement === ta).toBe(true)
  await act(async () => { ta.blur() })
  expect(current()).toBe(FOLDER)
  expect(commands()).toEqual(['floating-note-add', 'floating-note-remove'])
  expect(dbNote(id) === null).toBe(true)
  expect(snap().past.map((unit) => unit.command)).toEqual(['floating-note-remove'])
})

it('跨图预检期间点回原图，不交付被取代的选择，也不收掉空笔记编辑器', async () => {
  const work = vi.mocked(api.workspaces.folderWork)
  const read = work.getMockImplementation()!
  const wait = deferred()
  work.mockImplementationOnce(async (req) => { await wait.promise; return read(req) })
  const prior = editor()
  try {
    pick()
    expect(work).toHaveBeenCalledTimes(1)
    pick(FOLDER)
  } finally {
    await act(async () => { wait.release(); await waitForFolderSelection() })
  }
  expect(selected()).toBe(0)
  expect(current()).toBe(FOLDER)
  expect(editor() === prior).toBe(true)
  expect(commands()).toEqual(['floating-note-add'])
  expect(dbNote(id)?.content).toBe('')
})
