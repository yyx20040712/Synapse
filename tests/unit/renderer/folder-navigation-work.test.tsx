// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { makeTab } from '../../utils/factories'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { structuralWriteBlocked } from '../../../src/renderer/app/structural-write-gate'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import type { FolderWork } from '../../../src/shared/history/folder-context'
import {
  api, bootToFolderCurrent, busTotal, clickFolderRow, currentCtx, F_BING, F_JIA, F_YI, host,
  installWorld, JIA_TITLES, listScopes, ok, releaseAllGates, rowTitles, selectCalls,
  selectedFolderIds, settleTurns, stubAppGlobals, unmountApp
} from './active-folder-world'

const inspect = api.workspaces.folderWork
const notice = () => host.querySelector('[data-testid="folder-navigation-notice"]')
const facts = (overrides: Partial<FolderWork> = {}): FolderWork => ({
  source: currentCtx(), version: 4, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false, ...overrides
})

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  resetReaderHistoryBackendForTests()
  await bootToFolderCurrent(F_JIA)
  expect(rowTitles()).toEqual(JIA_TITLES)
  inspect.mockClear()
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  useReaderStore.setState({ order: [], activeId: null, tabs: {} })
  useNotesStore.setState({ noteByPaper: {} })
  vi.unstubAllGlobals()
})

it.each(['hasHistory', 'hasRecoverableRemount'] as const)('%s 单独在场就地取消，不修改查询、选中、历史或发选择', async (field) => {
  const expected = currentCtx()
  const before = useLibraryStore.getState()
  const calls = selectCalls().length
  const reads = listScopes()
  inspect.mockResolvedValueOnce(ok(facts({ [field]: true })))
  await clickFolderRow(F_YI)
  expect(inspect.mock.calls).toEqual([[{ expected, target: { targetFolderId: F_YI } }]])
  expect(notice()?.textContent).toContain('甲')
  expect(notice()?.textContent).toContain('重做')
  const cancel = notice()?.querySelector('button')
  expect(cancel?.textContent).toBe('取消')
  await act(async () => { cancel?.click() })
  await settleTurns()
  expect(notice() === null).toBe(true)
  expect(selectCalls()).toHaveLength(calls)
  expect(listScopes()).toEqual(reads)
  expect(currentCtx()).toEqual(expected)
  const after = useLibraryStore.getState()
  expect(after.query).toEqual(before.query)
  expect(after.selectedId).toBe(before.selectedId)
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(busTotal()).toBe(0)
  await clickFolderRow(F_YI)
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(inspect).toHaveBeenCalledTimes(2)
})

it('主端非终态或查询失败仍在来源，既不按空历史直入也不预占目标列表', async () => {
  inspect.mockResolvedValueOnce(ok(facts({ hasInFlight: true }))).mockRejectedValueOnce(new Error('未能读历史'))
  const calls = selectCalls().length
  for (const id of [F_YI, F_BING]) {
    await clickFolderRow(id)
    expect(selectedFolderIds()).toEqual([F_JIA])
    expect(rowTitles()).toEqual(JIA_TITLES)
    expect(useLibraryStore.getState().pendingFolderId).toBeNull()
    expect(selectCalls()).toHaveLength(calls)
  }
  expect(inspect).toHaveBeenCalledTimes(2)
})

it('核查进行中点回甲：不先发乙，不改变原范围，迟到的乙反馈不能弹出', async () => {
  const held = deferred()
  const before = currentCtx()
  const calls = selectCalls().length
  inspect.mockImplementationOnce(async () => {
    await held.promise
    return ok(facts({ hasHistory: true }))
  })
  try {
    await clickFolderRow(F_YI)
    expect(inspect).toHaveBeenCalledTimes(1)
    expect(selectCalls()).toHaveLength(calls)
    await clickFolderRow(F_JIA)
  } finally {
    await act(async () => { held.release() })
  }
  expect(selectCalls()).toHaveLength(calls)
  expect(currentCtx()).toEqual(before)
  expect(notice() === null).toBe(true)
  expect(rowTitles()).toEqual(JIA_TITLES)
})

it('主端返回净值前出现新的总评输入，不能拿旧净值提交选择或补发保存', async () => {
  const held = deferred()
  inspect.mockImplementationOnce(async () => {
    const reply = ok(facts())
    await held.promise
    return reply
  })
  try {
    await clickFolderRow(F_YI)
    expect(inspect).toHaveBeenCalledTimes(1)
    await act(async () => {
      useNotesStore.setState({ noteByPaper: {
        'p-a': { pending: true, contentMd: '后来内容', saving: false, savedAt: null, saveFailed: false }
      } })
    })
  } finally {
    await act(async () => { held.release() })
  }
  expect(useNotesStore.getState().noteByPaper['p-a']?.pending).toBe(true)
  expect(currentCtx().folderId).toBe(F_JIA)
  expect(selectCalls().some((request) => request.targetFolderId === F_YI)).toBe(false)
  expect(rowTitles()).toEqual(JIA_TITLES)
})

it('只读旧标签和单独灰点不拦导航，结构写仍受原保护', async () => {
  await act(async () => {
    useReaderStore.setState({ order: ['p-a'], activeId: 'p-a', tabs: {
      'p-a': makeTab('p-a', { instanceId: 'tab-a', unfinalized: true, editRevision: 2 })
    } })
  })
  expect(structuralWriteBlocked()).toBe(true)
  await clickFolderRow(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(structuralWriteBlocked()).toBe(true)
  expect(useReaderStore.getState().tabs['p-a']?.unfinalized).toBe(true)
})
