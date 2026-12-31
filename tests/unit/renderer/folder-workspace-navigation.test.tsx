// @vitest-environment jsdom
/**
 * [UI01] 独立管理页与 Rail 课题钮已撤：课题切换从文献库目录发起，被拦后留在文献库，
 * 目录课题行仍可重选。课题行按 li[data-workspace-id] 定位到 .ws-tree-topic 按钮。
 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import {
  activeView, api, bootToFolderCurrent, currentCtx, F_JIA, host, installWorld,
  ok, releaseAllGates, stubAppGlobals, unmountApp
} from './active-folder-world'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'

const switchWorkspace = vi.fn()
const reload = vi.fn()
makeApiStub({ workspaces: { ...api.workspaces, switch: switchWorkspace } })

/** 清单里的切换目标：乙课题（来源=甲课题 default） */
const TARGET = 'ws-yi'
/** 文献库目录课题行：按 li[data-workspace-id] 定位到 .ws-tree-topic 按钮 */
const topic = (id: string): string => `li[data-workspace-id="${id}"] .ws-tree-topic`

function button(selector: string): HTMLElement {
  const result = host.querySelector<HTMLElement>(selector)
  if (!result) throw new Error(`缺少操作入口：${selector}`)
  return result
}

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  vi.stubGlobal('location', { reload })
  switchWorkspace.mockReset().mockResolvedValue(ok({ ok: true }))
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  useReaderStore.setState({ order: [], tabs: {}, activeId: null })
  await bootToFolderCurrent(F_JIA)
  // 启动段（bootToFolderCurrent 的真实选夹）已查过来源，进入观察段前清零
  api.workspaces.folderWork.mockClear()
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('打开过标签但没有工作，仍经两次来源核实和全量准备才允许切课题', async () => {
  const prepare = vi.spyOn(useNotesStore.getState(), 'flushAllNow')
  const tab = makeTab('p-a', { instanceId: 'a1' })
  act(() => useReaderStore.setState({ order: ['p-a'], activeId: 'p-a', tabs: { 'p-a': tab } }))
  await act(async () => { button(topic(TARGET)).click() })
  const check = api.workspaces.folderWork
  expect(check.mock.calls).toEqual([[{ expected: currentCtx() }], [{ expected: currentCtx() }]])
  expect(prepare).toHaveBeenCalledTimes(1)
  expect(check.mock.invocationCallOrder[0]!).toBeLessThan(prepare.mock.invocationCallOrder[0]!)
  expect(prepare.mock.invocationCallOrder[0]!).toBeLessThan(check.mock.invocationCallOrder[1]!)
  expect(switchWorkspace.mock.calls).toEqual([[{ id: 'ws-yi' }]])
  expect(reload).toHaveBeenCalledTimes(1)
})

it('全量准备后出现新工作时保留原课题和历史，取消后不自动重试', async () => {
  const source = currentCtx()
  const inspect = api.workspaces.folderWork
  const clean = { source, version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false }
  inspect.mockResolvedValueOnce(ok(clean)).mockResolvedValueOnce(ok({ ...clean, version: 1, hasHistory: true }))
  await act(async () => { button(topic(TARGET)).click() })
  expect(inspect).toHaveBeenCalledTimes(2)
  expect(switchWorkspace).not.toHaveBeenCalled()
  await act(async () => { button('[data-testid="folder-navigation-notice"] button').click() })
  expect(reload).not.toHaveBeenCalled()
  expect(currentCtx()).toEqual(source)
  // 被拦后留在文献库，目录课题行仍可重选
  expect(activeView()).toBe('文献库')
  expect(button(topic(TARGET)).hasAttribute('disabled'), '目录课题行仍可重选').toBe(false)
  expect(useWorkspaceStore.getState().currentId).toBe(source.workspaceId)
  expect(inspect).toHaveBeenCalledTimes(2)
})
