// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import {
  api, bootToFolderCurrent, CATALOG, clickFolderRow, currentCtx, C_TITLE, F_JIA, F_YI, fail, folderContext,
  folderRow, host, installWorld, JIA_TITLES, listRawScopes, MAIN, ok, releaseAllGates, resolveCalls,
  fallbackAfterCurrentDelete, rowTitles, selectCalls, selectedFolderIds, stubAppGlobals, unmountApp
} from './active-folder-world'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useFolderCatalog } from '../../../src/renderer/features/library/folder-catalog.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

const changed = new Set<() => void>()
stubApiEvents({ onFoldersChanged(fn: () => void) { changed.add(fn); return () => changed.delete(fn) } })
const remove = vi.fn()
const graph = vi.fn(async () => ok({ nodes: [], edges: [] }))
makeApiStub({ folders: { ...api.folders, delete: remove }, lineage: { graph } })
const remaining = CATALOG.filter((f) => f.id !== F_JIA)

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
  remove.mockReset()
  await bootToFolderCurrent(F_JIA)
  expect(rowTitles()).toEqual(JIA_TITLES)
})
afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  vi.unstubAllGlobals()
})

async function deleteFromMenu() {
  const target = folderRow(F_JIA)
  if (!target) throw new Error('未找到来源夹')
  await act(async () => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
  const action = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="folder-menu"] [role="menuitem"]')]
    .find((el) => el.textContent?.includes('删除文件夹'))
  if (!action) throw new Error('未找到删除文件夹入口')
  await act(async () => { action.click() })
  expect(graph).toHaveBeenCalledWith({ folderId: F_JIA })
  expect(api.library.list).toHaveBeenCalledWith({ folderScope: { kind: 'folder', folderId: F_JIA }, limit: 1 })
}

function acceptDelete() {
  api.folders.list.mockResolvedValue(ok(remaining))
  folderContext.mockResolvedValue(ok({ ...currentCtx(), folderId: MAIN, folderEpoch: 2 }))
  return ok({ ok: true })
}

function expectMain() {
  expect(selectedFolderIds()).toEqual([MAIN])
  expect(rowTitles()).toEqual(['总览导言'])
  expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN })
  expect(folderRow(F_JIA) === null).toBe(true)
  expect(listRawScopes().every((s) => s?.kind === 'folder')).toBe(true)
}

it('失效后目录重取失败不提前回退，随后成功发现当前夹消失才核主图并读一次', async () => {
  const before = useLibraryStore.getState().query
  api.folders.list.mockResolvedValueOnce(fail('目录重取失败'))
  expect(changed.size).toBeGreaterThan(0)
  await act(async () => { for (const fn of [...changed]) fn() })
  expect(useFolderCatalog.getState().error).toBe('目录重取失败')
  expect(useFolderCatalog.getState().folders).toEqual(CATALOG)
  expect(useLibraryStore.getState().query).toEqual(before)
  expect(rowTitles()).toEqual(JIA_TITLES)
  const reads = listRawScopes().length
  const checks = resolveCalls().length
  acceptDelete()
  await act(async () => { await useFolderCatalog.getState().load() })
  expectMain()
  expect(resolveCalls()).toHaveLength(checks + 1)
  expect(listRawScopes().slice(reads)).toEqual([{ kind: 'folder', folderId: MAIN }])
})

it('目录快照仍有篇数，实时三项皆空静默删除：只读核实后的主图，不读已删除夹', async () => {
  api.library.list.mockResolvedValueOnce(ok({ items: [], total: 0 }))
  remove.mockImplementationOnce(async () => acceptDelete())
  const reads = listRawScopes().length
  await deleteFromMenu()
  expect(remove.mock.calls).toEqual([[{ id: F_JIA }]])
  expect(document.querySelector('[role="dialog"]') === null).toBe(true)
  expectMain()
  expect(listRawScopes().slice(reads + 1)).toEqual([{ kind: 'folder', folderId: MAIN }])
})

it('确认删除前保留原列表，确认后重核主图且仍可看到其他夹的准确计数', async () => {
  remove.mockImplementationOnce(async () => acceptDelete())
  await deleteFromMenu()
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.textContent).toContain('将永久删除该文件夹内的 2 篇文献')
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(remove.mock.calls.length).toBe(0)
  const confirm = [...(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    .find((el) => el.textContent === '删除文件夹')
  if (!confirm) throw new Error('缺少最终确认钮')
  const reads = listRawScopes().length
  await act(async () => { confirm.click() })
  expect(remove.mock.calls).toEqual([[{ id: F_JIA }]])
  expectMain()
  expect(folderRow(F_YI)?.querySelector('.lib-fn-ct')?.textContent).toBe('1')
  expect(listRawScopes().slice(reads)).toEqual([{ kind: 'folder', folderId: MAIN }])
})

it('静默删夹未完成不能切走；手动选乙后，迟到的目录刷新不抢回主图', async () => {
  const write = deferred()
  const catalog = deferred()
  const before = selectCalls().length
  api.library.list.mockResolvedValueOnce(ok({ items: [], total: 0 }))
  remove.mockImplementationOnce(async () => {
    await write.promise
    fallbackAfterCurrentDelete()
    api.folders.list.mockImplementation(async () => {
      await catalog.promise
      return ok(remaining)
    })
    return ok({ ok: true })
  })
  try {
    await deleteFromMenu()
    expect(remove.mock.calls).toEqual([[{ id: F_JIA }]])
    await clickFolderRow(F_YI)
    expect(selectCalls()).toHaveLength(before)
    expect(selectedFolderIds()).toEqual([F_JIA])
    expect(rowTitles()).toEqual(JIA_TITLES)

    await act(async () => { write.release() })
    expect(selectCalls()).toHaveLength(before)
    expect(rowTitles()).toEqual(['总览导言'])
    await clickFolderRow(F_YI)
    expect(selectCalls()).toHaveLength(before + 1)
    expect(rowTitles()).toEqual([C_TITLE])
    expect(folderRow(F_JIA) !== null).toBe(true)
  } finally {
    await act(async () => { write.release(); catalog.release() })
  }
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(rowTitles()).toEqual([C_TITLE])
  expect(folderRow(F_JIA) === null).toBe(true)
  expect(selectCalls()).toHaveLength(before + 1)
})
