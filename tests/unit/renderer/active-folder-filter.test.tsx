// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, bootToFolderCurrent, busTotal, clickFolderRow, currentCtx, F_JIA, F_YI, host, installWorld,
  JIA_TITLES, listRawScopes, MAIN, mountApp, releaseAllGates, rowTitles, selectCalls, selectedFolderIds,
  stubAppGlobals, unmountApp, waitFor
} from './active-folder-world'
import { makeTab } from '../../utils/factories'
import { installAppWorldFolderWorkFacts } from './w6-navigation-facts'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'

const library = useLibraryStore.getState
const folder = (folderId: string) => ({ kind: 'folder' as const, folderId })

beforeEach(() => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  vi.unstubAllGlobals()
})

it('普通筛选不能切到全库、空范围或其他夹，也不清原夹标签', async () => {
  await bootToFolderCurrent(F_JIA)
  await act(async () => { library().setQuery({ tagIds: ['甲标签'] }) })
  const start = listRawScopes().length
  for (const folderScope of [{ kind: 'all' as const }, undefined, folder(F_YI)]) {
    await act(async () => { library().setQuery({ folderScope }) })
    expect(library().query.folderScope).toEqual(folder(F_JIA))
    expect(library().query.tagIds).toEqual(['甲标签'])
  }
  expect(listRawScopes().slice(start).every((s) => s?.kind === 'folder' && s.folderId === F_JIA)).toBe(true)
  expect(rowTitles()).toEqual(JIA_TITLES)
})

it('首次实核覆盖遗留的全库筛选，首个请求不携带未知域标签', async () => {
  useLibraryStore.setState({ query: { ...library().query, folderScope: { kind: 'all' }, tagIds: ['旧域'] } })
  await mountApp()
  expect(listRawScopes()).toEqual([folder(MAIN)])
  expect(library().query.tagIds).toBeUndefined()
  expect(api.library.list.mock.calls[0]?.[0]?.tagIds).toBeUndefined()
})

it('同夹重选清选择和偏移、保留标签并只读一次，主图与普通夹双向切换清标签', async () => {
  await bootToFolderCurrent(F_JIA)
  await act(async () => { library().setQuery({ tagIds: ['甲标签'], year: 2021 }) })
  act(() => useLibraryStore.setState({ query: { ...library().query, offset: 50 }, selectedId: 'p-a' }))
  const reads = listRawScopes().length
  await clickFolderRow(F_JIA)
  expect(library().query).toMatchObject({ offset: 0, tagIds: ['甲标签'], year: 2021, folderScope: folder(F_JIA) })
  expect(library().selectedId).toBeNull()
  expect(listRawScopes().slice(reads)).toEqual([folder(F_JIA)])
  await clickFolderRow(MAIN)
  expect(library().query.tagIds).toBeUndefined()
  expect(library().query.year).toBe(2021)
  await act(async () => { library().setQuery({ tagIds: ['主图标签'] }) })
  await clickFolderRow(F_JIA)
  expect(library().query.tagIds).toBeUndefined()
  expect(listRawScopes().slice(-3)).toEqual([folder(MAIN), folder(MAIN), folder(F_JIA)])
})

it('真实行拒绝时不改当前夹、非空选中、标签和列表，不请求选夹或广播', async () => {
  await bootToFolderCurrent(F_JIA)
  await act(async () => { library().setQuery({ tagIds: ['甲标签'] }) })
  const el = host.querySelector<HTMLButtonElement>('.lib-row')
  if (!el) throw new Error('来源行未就绪')
  // 同夹选篇经 requestLibrarySelection 异步核篇落定——等真实落定，不做同步假选。
  await act(async () => { el.click() })
  expect(await waitFor(() => library().selectedId === 'p-a'), '同夹核篇后选中未落定').toBe(true)
  // [T6.2] 拦截前提=主端显式未定稿历史事实（完整来源 C CAS+目标实存核）；不以
  // 只读签、灰点或存量冒充工作。
  const tab = makeTab('p-a', { folderId: F_JIA, unfinalized: true, editRevision: 1 })
  act(() => useReaderStore.setState({ tabs: { 'p-a': tab }, activeId: 'p-a', order: ['p-a'] }))
  installAppWorldFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
  const before = library().query
  const ctx = currentCtx()
  const reads = listRawScopes().length
  const requests = selectCalls().length
  toastStoreSpy.mockClear()
  await clickFolderRow(F_YI)
  expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
  expect(library().query).toEqual(before)
  expect(library().selectedId).toBe('p-a')
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(currentCtx()).toEqual(ctx)
  expect(selectedFolderIds()).toEqual([F_JIA])
  expect(listRawScopes()).toHaveLength(reads)
  expect(selectCalls()).toHaveLength(requests)
  expect(busTotal()).toBe(0)
})
