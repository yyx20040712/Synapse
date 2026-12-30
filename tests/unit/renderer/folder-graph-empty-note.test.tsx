// @vitest-environment jsdom
/** [T6.2 R13/R14、V02c] 空行经菜单创建、真实课题链定稿；图页交稿卸载后才发目录请求。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api as graphApi, dbNote, FOLDER, FOLDER_B, forwardSubmits, requestIds,
  setupEdgeScope, show, snap, storeNotes, teardownEdgeScope
} from './w9-edge-scope-fixture'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { bindFolderWorkBridge, bindGraphFolderBridge, verifyGraphFolder } from './lineage-folder-bridge'
import { api } from '../../../src/renderer/api/client'
import { resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { cancelFolderNavigation, requestFolderNavigation, waitForFolderSelection } from '../../../src/renderer/app/folder-navigation'
import { switchViewWithFlush } from '../../../src/renderer/app/view-flush'
import { prepareLineageDeparture } from '../../../src/renderer/features/lineage/lineage-note-navigation'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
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
  bindGraphFolderBridge({ folders: [FOLDER, FOLDER_B], folderId: FOLDER, generation: snap().currentGeneration })
  await verifyGraphFolder(FOLDER)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    useLineageViewStore.setState({ tool: 'select', navCollapsed: false })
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

async function returnToLibrary(): Promise<void> {
  const leave = vi.fn(() => root.render(null))
  await act(async () => { switchViewWithFlush('lineage', 'library', leave) })
  expect(leave).toHaveBeenCalledWith('library')
  expect(editor() === null).toBe(true)
}

function input(value: string): void {
  const ta = editor()!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it.each(['未再输入', '续写又恢复原空文'])('已定稿空行：%s，离图后从目录进乙，不删除、不新增历史或定稿请求', async (edit) => {
  const issued = requestIds()
  const version = snap().version
  if (edit === '续写又恢复原空文') {
    input('续写')
    input('')
  }
  await returnToLibrary()
  expect(await requestFolderNavigation({ kind: 'lineage', targetFolderId: FOLDER_B })).toBe('entered')
  await act(async () => { root.render(<LineagePage />) })
  expect(selected()).toBe(1)
  expect(current()).toBe(FOLDER_B)
  expect(useLineageStore.getState().folderId).toBe(FOLDER_B)
  expect(commands()).toEqual(['floating-note-add'])
  expect(requestIds()).toEqual(issued)
  expect(dbNote(id)?.content).toBe('')
  expect(snap().version).toBe(version)
  expect(snap().past).toHaveLength(0)
  expect(snap().future).toHaveLength(0)
})

it('定稿后失焦并重开空行：两次结束编辑都不写入，原行和定稿后的历史不变', async () => {
  const sealed = snap()
  const first = editor()!
  await act(async () => { first.focus() })
  expect(document.activeElement === first).toBe(true)
  await act(async () => { first.blur() })
  expect(editor() === null).toBe(true)
  expect(dbNote(id)?.content).toBe('')
  const row = host.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"] .tl-note-text`)!
  await act(async () => { row.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  expect(editor()?.value).toBe('')
  await act(async () => { editor()!.blur() })
  expect(editor() === null).toBe(true)
  expect(current()).toBe(FOLDER)
  expect(commands()).toEqual(['floating-note-add'])
  expect(dbNote(id)?.content).toBe('')
  expect(snap().version).toBe(sealed.version)
  expect(snap().past).toHaveLength(0)
  expect(snap().future).toHaveLength(0)
})

// 图域交接合约：只测原编辑器，不假设目录可与它同时操作。
it('原编辑器收到新输入又改回空，旧的离图交接不能收走它或回收空行', () => {
  const leave = prepareLineageDeparture(FOLDER)
  input('变更')
  input('')
  act(() => { expect(leave()).toBe(false) })
  expect(current()).toBe(FOLDER)
  expect(commands()).toEqual(['floating-note-add'])
  input('保留')
  expect(editor()?.value).toBe('保留')
})

it('回库预检乙时点回原夹：迟到的净值不提交乙，原图空行保留', async () => {
  await returnToLibrary()
  const work = vi.mocked(api.workspaces.folderWork)
  const read = work.getMockImplementation()!
  const wait = deferred()
  work.mockImplementationOnce(async (req) => { await wait.promise; return read(req) })
  try {
    void requestFolderNavigation({ kind: 'lineage', targetFolderId: FOLDER_B })
    expect(work).toHaveBeenCalledTimes(1)
    void requestFolderNavigation({ kind: 'row', targetFolderId: FOLDER })
  } finally {
    await act(async () => { wait.release(); await waitForFolderSelection() })
  }
  expect(selected()).toBe(0)
  expect(current()).toBe(FOLDER)
  expect(commands()).toEqual(['floating-note-add'])
  expect(dbNote(id)?.content).toBe('')
})
