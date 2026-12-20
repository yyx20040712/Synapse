// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import {
  activeView, api, bootToFolderCurrent, busTotal, currentCtx, F_JIA, F_YI, folderRow,
  host, installWorld, JIA_TITLES, MAIN, ok, rowTitles, selectCalls, selectedFolderIds,
  stubAppGlobals, unmountApp, waitFor
} from './active-folder-world'
import { installAppWorldFolderWorkFacts } from './w6-navigation-facts'
import { makeTab } from '../../utils/factories'
import { deferred } from '../../utils/reader-note-raw-gates'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'

const graphNode = (folderId: string, paperId: string, title: string) => ({
  id: `n-${paperId}`, folderId, paperId, title, year: 2021, x: null, y: null,
  month: 9, slot: 0, createdAt: 't', updatedAt: 't'
})
const graphData = (folderId: string) => ok({ nodes: [graphNode(folderId, 'p-a', JIA_TITLES[0])], edges: [] })
const graph = vi.fn(async ({ folderId }: { folderId: string }) => graphData(folderId))
makeApiStub({ lineage: { graph } })
stubApiEvents({ onFoldersChanged: () => () => undefined })

async function openInGraph(id: string): Promise<void> {
  const row = folderRow(id)
  if (!row) throw new Error(`没有目标行：${id}`)
  await act(async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
  const action = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .find((b) => b.textContent?.trim() === '在脉络图中打开')
  if (!action) throw new Error('未找到在脉络图中打开')
  await act(async () => { action.click() })
}

// 通过文件夹行进入甲，尚未看过图。缓存仍指向主图，不代表用户要跨夹。
beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  resetLineageSessionsForTests()
  // 清空会话不改活动键。每题从未取数的主图开始，不能沿用上题已激活的甲图。
  useLineageStore.setState({ folderId: MAIN, status: 'loading', nodes: [], edges: [] })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  await bootToFolderCurrent(F_JIA)
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(lineageRegistry.activeFolder()).toBe(MAIN)
  expect(graph).not.toHaveBeenCalled()
  const paper = host.querySelector<HTMLElement>('.lib-row')
  if (!paper) throw new Error('甲夹文献不可见')
  await act(async () => { paper.click() })
  expect(useLibraryStore.getState().selectedId).toBe('p-a')
  // 受控构造同夹在场实例（各格后断言实例不被清）；不调用定稿，不向库查询手工
  // 写入目标夹。跨夹拦截前提由各负格显式装配的主端工作事实承担，不以实例灰点
  // 或存量冒充工作。
  act(() => {
    const tab = makeTab('p-a', { instanceId: 'opened-a', unfinalized: true, editRevision: 1 })
    useReaderStore.setState({ tabs: { 'p-a': tab }, order: ['p-a'], activeId: 'p-a' })
  })
  toastStoreSpy.mockClear()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await unmountApp()
  resetLineageSessionsForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  vi.unstubAllGlobals()
})

it.each([MAIN, F_YI])('右键进入异夹 %s 被拒，即使目标是缓存图也不清选或提前读图', async (target) => {
  // [T6.2] 拦截前提=主端显式未定稿历史事实（完整来源 C CAS+目标实存核）。
  installAppWorldFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
  const before = useLibraryStore.getState().query
  const source = currentCtx()
  const selects = selectCalls().length
  const lists = api.library.list.mock.calls.length
  const activated = vi.spyOn(lineageRegistry, 'activate')
  await openInGraph(target)
  expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
  expect(activeView()).toBe('文献库')
  expect(useLibraryStore.getState().query).toEqual(before)
  expect(useLibraryStore.getState().selectedId).toBe('p-a')
  expect(selectedFolderIds()).toEqual([F_JIA])
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(currentCtx()).toEqual(source)
  expect(selectCalls().length).toBe(selects)
  expect(api.library.list.mock.calls.length).toBe(lists)
  expect(busTotal()).toBe(0)
  expect(graph).not.toHaveBeenCalled()
  expect(activated).not.toHaveBeenCalled()
  expect(useReaderStore.getState().tabs['p-a']?.unfinalized).toBe(true)
})

it('侧栏打开本夹图时，旧图卡从首帧起不可见；本夹读回后重挂不重取', async () => {
  const old = '不应出现的旧图标题'
  // 仅构造上次访问留下的图缓存；当前范围及非空选中由真实文件夹和文献行产生。
  act(() => useLineageStore.setState({
    status: 'ready', folderId: MAIN, nodes: [graphNode(MAIN, 'p-m', old)], needsReload: false
  }))
  expect(useLineageStore.getState().nodes[0]?.title).toBe(old)
  const held = deferred()
  graph.mockImplementationOnce(async ({ folderId }) => {
    await held.promise
    return graphData(folderId)
  })
  let sawOld = false
  const observer = new MutationObserver((changes) => {
    for (const change of changes) {
      if ([...change.addedNodes].some((node) => node.textContent?.includes(old))) sawOld = true
    }
  })
  const openView = async (name: string) => {
    const entry = host.querySelector<HTMLButtonElement>(`nav.rail button[aria-label="${name}"]`)
    if (!entry) throw new Error(`缺少侧栏入口：${name}`)
    await act(async () => { entry.click() })
  }
  observer.observe(host, { childList: true, subtree: true })
  try {
    await openView('脉络')
    expect(sawOld || Boolean(host.textContent?.includes(old))).toBe(false)
    expect(graph.mock.calls.map(([r]) => r.folderId)).toEqual([F_JIA])
    expect(host.querySelectorAll('.tl-card').length).toBe(0)
  } finally {
    await act(async () => { held.release() })
    observer.disconnect()
  }
  expect(sawOld).toBe(false)
  expect(host.querySelector('.tl-card')?.textContent).toContain(JIA_TITLES[0])
  await openView('文献库')
  await openView('脉络')
  expect(host.querySelector('.tl-card')?.textContent).toContain(JIA_TITLES[0])
  expect(graph.mock.calls.map(([r]) => r.folderId)).toEqual([F_JIA])
})

it('右键显示本夹图不因旧投影误拦，仅广播和激活一次，不清本夹工作', async () => {
  const activated = vi.spyOn(lineageRegistry, 'activate')
  await openInGraph(F_JIA)
  expect(toastStoreSpy).not.toHaveBeenCalled()
  expect(activeView()).toBe('脉络')
  expect(await waitFor(() => (host.querySelector('.tl-card')?.textContent ?? '').includes(JIA_TITLES[0]))).toBe(true)
  expect(graph.mock.calls.map(([r]) => r.folderId)).toEqual([F_JIA])
  expect(currentCtx().folderId).toBe(F_JIA)
  expect(busTotal()).toBe(1)
  expect(activated).toHaveBeenCalledTimes(1)
  expect(lineageRegistry.activeFolder()).toBe(F_JIA)
  expect(useReaderStore.getState().tabs['p-a']?.unfinalized).toBe(true)
})
