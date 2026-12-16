// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import {
  activeView, api, armSelectHold, bootToFolderCurrent, busTotal, clickFolderRow, currentCtx, fail,
  folderContext, folderRow, F_BING, F_JIA, F_YI, host, installWorld, listScopes, MAIN, mountApp, ok,
  releaseAllGates, releaseSelectHolds, resolveCalls, selectCalls, selectedFolderIds, stubAppGlobals, unmountApp
} from './active-folder-world'
import { deferred } from '../../utils/reader-note-raw-gates'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import * as finalize from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import * as history from '../../../src/renderer/app/topic-history/global-history-surface'

const graph = vi.fn(async (_req: { folderId: string }): Promise<unknown> => ok({ nodes: [], edges: [] }))
const changed = new Set<() => void>()
makeApiStub({ lineage: { graph } })
stubApiEvents({ onFoldersChanged(fn: () => void) {
  changed.add(fn)
  return () => { changed.delete(fn) }
} })

async function click(selector: string): Promise<void> {
  const button = host.querySelector<HTMLButtonElement>(selector)
  if (!button) throw new Error(`缺少入口 ${selector}`)
  await act(async () => { button.click() })
}

async function pick(id: string): Promise<void> {
  await click('[data-testid="lineage-nav-graph"]')
  await click(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`)
}

beforeEach(() => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  resetLineageSessionsForTests()
  useLineageStore.setState({ folderId: MAIN, status: 'loading', nodes: [], edges: [] })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  resetLineageSessionsForTests()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('切图期间不从原图按钮或 Ctrl+S 定稿，仍可继续选图；只激活最终图', async () => {
  await mountApp()
  await click('nav.rail [aria-label="脉络"]')
  expect(host.querySelector('[data-testid="lineage-graph-title"]')?.textContent).toBe('总览')
  const save = vi.spyOn(finalize, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
  const activate = vi.spyOn(lineageRegistry, 'activate')
  armSelectHold()
  await pick(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  expect(activate.mock.calls.length).toBe(0)
  expect(graph.mock.calls.map(([r]) => r.folderId)).toEqual([MAIN])
  await click('[data-testid="lineage-save-btn"]')
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })) })
  expect(save.mock.calls.length).toBe(0)
  await pick(F_BING)
  expect(selectCalls()).toHaveLength(1)
  await releaseSelectHolds()
  expect(selectCalls().map((r) => r.targetFolderId)).toEqual([F_YI, F_BING])
  expect(activate.mock.calls.map(([id]) => id)).toEqual([F_BING])
  expect(graph.mock.calls.map(([r]) => r.folderId)).toEqual([MAIN, F_BING])
  expect(host.querySelector('[data-testid="lineage-graph-title"]')?.textContent).toBe('丙')
  await click('[data-testid="lineage-save-btn"]')
  expect(save.mock.calls.length).toBe(1)
})

it('右键进图尚未回执又点普通夹行：新选择不继承进图效果', async () => {
  await bootToFolderCurrent(F_JIA)
  const target = folderRow(F_YI)
  if (!target) throw new Error('乙夹不可见')
  armSelectHold()
  await act(async () => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
  const action = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .find((el) => el.textContent?.trim() === '在脉络图中打开')
  if (!action) throw new Error('右键菜单不可见')
  await act(async () => { action.click() })
  expect(currentCtx().folderId).toBe(F_YI)
  await clickFolderRow(F_BING)
  await releaseSelectHolds()
  expect(busTotal()).toBe(0)
  expect(activeView()).toBe('文献库')
  expect(selectedFolderIds()).toEqual([F_BING])
  expect(listScopes().at(-1)).toBe(F_BING)
  expect(graph.mock.calls.length).toBe(0)
})

it('首个目标已删除：实核来源后仍处理后来选择，不重发失败目标', async () => {
  await bootToFolderCurrent(F_JIA)
  const hold = deferred()
  folderContext.mockImplementationOnce(async () => { await hold.promise; return fail('目标文件夹已删除') })
  try {
    await clickFolderRow(F_YI)
    expect(selectCalls().at(-1)?.targetFolderId).toBe(F_YI)
    await clickFolderRow(F_BING)
  } finally {
    await act(async () => { hold.release() })
  }
  expect(selectCalls().map((r) => r.targetFolderId)).toEqual([F_JIA, F_YI, F_BING])
  expect(selectedFolderIds()).toEqual([F_BING])
  expect(listScopes().includes(F_YI)).toBe(false)
})

it('退出冻结又取消：已交付的选择按实核值落定，不重放第二次点击或冻结中的选择', async () => {
  await bootToFolderCurrent(F_JIA)
  armSelectHold()
  await clickFolderRow(F_YI)
  await clickFolderRow(F_BING)
  try {
    act(() => setQuitClosing(true))
    await clickFolderRow(MAIN)
  } finally {
    act(() => setQuitClosing(false))
  }
  await releaseSelectHolds()
  expect(selectCalls().map((r) => r.targetFolderId)).toEqual([F_JIA, F_YI])
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(listScopes().at(-1)).toBe(F_YI)
  expect(busTotal()).toBe(0)
})

it.each([false, true])('图页选乙未回时点侧栏回库：只读最终夹一次，回库后另选丙=%s', async (selectAgain) => {
  await mountApp()
  await click('nav.rail [aria-label="脉络"]')
  armSelectHold()
  await pick(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  const before = listScopes().length
  await click('nav.rail [aria-label="文献库"]')
  expect(activeView()).toBe('文献库')
  if (selectAgain) await clickFolderRow(F_BING)
  expect(listScopes()).toHaveLength(before)
  await releaseSelectHolds()
  const folder = selectAgain ? F_BING : F_YI
  expect(listScopes().slice(before)).toEqual([folder])
  expect(selectedFolderIds()).toEqual([folder])
  expect(host.querySelector('.lib-row .lib-r-title')?.textContent).toBe(selectAgain ? '滇池浮游植物季度演替' : '长江口沉积序列重构')
  expect(busTotal()).toBe(0)
})

it('切到课题管理即丢弃未提交选择，返回文献库只读已受理的实夹', async () => {
  await bootToFolderCurrent(F_JIA)
  armSelectHold()
  await clickFolderRow(F_YI)
  await clickFolderRow(F_BING)
  await click('nav.rail [aria-label="课题"]')
  const reads = listScopes().length
  await releaseSelectHolds()
  expect(activeView()).toBe('课题')
  expect(selectCalls().map((r) => r.targetFolderId)).toEqual([F_JIA, F_YI])
  expect(listScopes()).toHaveLength(reads)
  await click('nav.rail [aria-label="文献库"]')
  expect(listScopes().slice(reads)).toEqual([F_YI])
  expect(selectedFolderIds()).toEqual([F_YI])
})

it('切夹时不执行全局撤销；解除等待与公布实夹是一笔可观察的变更', async () => {
  await bootToFolderCurrent(F_JIA)
  const run = vi.spyOn(history, 'runGlobalHistorySurface').mockResolvedValue(false)
  const settled: string[] = []
  const off = useLibraryStore.subscribe((next, before) => {
    if (before.pendingFolderId !== null && next.pendingFolderId === null && next.ctx) {
      settled.push(next.ctx.folderId)
    }
  })
  try {
    armSelectHold()
    await clickFolderRow(F_YI)
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })) })
    expect(run.mock.calls.length).toBe(0)
    await releaseSelectHolds()
    expect(settled).toEqual([F_YI])
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })) })
    expect(run.mock.calls.length).toBe(1)
  } finally {
    off()
  }
})

it('目录通知后核夹失败：保留悬浮笔记编辑框与输入，按钮和 Ctrl+S 直到重试成功才可用', async () => {
  graph.mockResolvedValueOnce(ok({ nodes: [], edges: [], floatingNotes: [
    { id: 'memo', folderId: MAIN, x: 100, y: 100, content: '原文', createdAt: 't', updatedAt: 't' }
  ] }))
  await mountApp()
  await click('nav.rail [aria-label="脉络"]')
  await click('[data-testid="lineage-mode-edit"]')
  const note = host.querySelector('.tl-note[data-note-id="memo"]')
  if (!note) throw new Error('未显示主图笔记')
  act(() => { note.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
  const input = note.querySelector('textarea')
  if (!input) throw new Error('未打开悬浮笔记编辑框')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '待核实的输入')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const save = vi.spyOn(finalize, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
  folderContext.mockResolvedValueOnce(fail('目录读取失败'))
  await act(async () => { for (const fn of [...changed]) fn() })
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('目录读取失败')
  await click('[data-testid="lineage-save-btn"]')
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })) })
  expect(save.mock.calls.length).toBe(0)
  expect(input.isConnected).toBe(true)
  expect(input.value).toBe('待核实的输入')
  await click('.ws-retry')
  expect(host.querySelector('.tl-note textarea') === input).toBe(true)
  expect(input.value).toBe('待核实的输入')
  await click('[data-testid="lineage-save-btn"]')
  expect(save.mock.calls.length).toBe(1)
})

it('没有在途选夹的纯视图切换不触发额外范围读取', async () => {
  await mountApp()
  expect(resolveCalls()).toHaveLength(1)
  await click('nav.rail [aria-label="课题"]')
  expect(host.querySelector('.ws-page h2')?.textContent).toBe('课题管理')
  await click('nav.rail [aria-label="文献库"]')
  expect(resolveCalls()).toHaveLength(1)
  expect(api.library.list.mock.calls.length).toBe(2)
})
