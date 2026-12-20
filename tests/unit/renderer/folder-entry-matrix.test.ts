// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { OTHER, setupEntryWorld, SOURCE, WITH_HISTORY } from './w6-entry-world'
import { CLEAN_FOLDER_WORK } from './local-entry-fixture'
import { cancelFolderNavigation, requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { blockWorkspaceEntry } from '../../../src/renderer/app/workspace-entry'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { makeTab } from '../../utils/factories'
import { structuralWriteBlocked } from '../../../src/renderer/app/structural-write-gate'

const library = useLibraryStore.getState

afterEach(() => {
  cancelFolderNavigation()
  useReaderStore.getState().close()
  vi.clearAllMocks()
})

it.each(['row', 'picker'] as const)('%s：真实夹 id 一致才豁免，异值有历史拒绝一次，零提前换装', async (kind) => {
  const { folderWork, folderContext, ctx } = setupEntryWorld(WITH_HISTORY)
  const reselect = vi.fn()
  expect(await requestFolderNavigation({ kind, targetFolderId: OTHER, reselect })).toBe('blocked')
  expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  expect(toastStoreSpy).toHaveBeenCalledWith(kind === 'row' ? '请先在文献库、阅读器或脉络图定稿当前文件夹，再切换' : '请先定稿当前文件夹，再切换', 'info')
  expect(library().ctx).toEqual(ctx)
  expect(await requestFolderNavigation({ kind, targetFolderId: `${SOURCE}`, reselect })).toBe('entered')
  expect(reselect).toHaveBeenCalledTimes(kind === 'picker' ? 1 : 0)
  expect(folderWork.mock.calls).toEqual([[{ expected: ctx, target: { targetFolderId: OTHER } }]])
  expect(folderContext).not.toHaveBeenCalled()
  expect(toastStoreSpy).toHaveBeenCalledTimes(1)
})

it('课题与结构门分别判定：同一只读标签可切库但不能用来放行结构写', async () => {
  const { folderWork, ctx } = setupEntryWorld(CLEAN_FOLDER_WORK)
  useReaderStore.setState({ activeId: 'a', order: ['a'], tabs: { a: makeTab('a', { folderId: SOURCE }) } })
  expect(structuralWriteBlocked()).toBe(true)
  expect(await blockWorkspaceEntry('other')).toBe(false)
  expect(folderWork.mock.calls).toEqual([[{ expected: ctx }]])
  expect(toastStoreSpy).not.toHaveBeenCalled()
  folderWork.mockResolvedValueOnce({ ok: true, data: { source: ctx, version: 2, ...WITH_HISTORY } })
  expect(await blockWorkspaceEntry('other')).toBe(true)
  expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  expect(toastStoreSpy).toHaveBeenCalledWith('请先在文献库、阅读器或脉络图定稿当前文件夹，再切换', 'info')
})

it('未核来源不能靠同名目标进入；未知目标不装载，回主图仍须核实真实 id', async () => {
  const { folderWork, folderContext, ctx } = setupEntryWorld(CLEAN_FOLDER_WORK, SOURCE, '__main__')
  library().beginContextVerify()
  expect(await requestFolderNavigation({ kind: 'row', targetFolderId: SOURCE })).toBe('blocked')
  expect(folderWork).not.toHaveBeenCalled()
  library().installActiveContext(ctx)
  expect(await requestFolderNavigation({ kind: 'row', targetFolderId: 'missing' })).toBe('failed')
  expect(library().ctx).toEqual(ctx)
  expect(folderContext).not.toHaveBeenCalled()
  expect(await requestFolderNavigation({ kind: 'row', targetFolderId: '__main__' })).toBe('entered')
  expect(folderContext.mock.calls).toEqual([[{ kind: 'select', expected: ctx, targetFolderId: '__main__' }]])
  expect(library().query.folderScope).toEqual({ kind: 'folder', folderId: '__main__' })
})
