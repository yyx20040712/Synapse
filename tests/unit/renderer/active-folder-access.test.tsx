// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTab } from '../../utils/factories'
import { makeApiStub } from '../../utils/api-client-mock'
import {
  activeView, api, bootToFolderCurrent, currentCtx, fail, F_JIA, folderContext, host, installWorld,
  JIA_TITLES, mountApp, ok, releaseAllGates, rowTitles, selectCalls, stubAppGlobals, unmountApp, waitFor
} from './active-folder-world'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { currentReaderHistoryWorkspaceId, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

// 只观察阅读器是否被挂载。PDF 内容、图卡与数据库另由真窗验证。
vi.mock('../../../src/renderer/features/reader/view/ReaderPage', () => ({ ReaderPage: () => <div>阅读器正文区</div> }))
const switchLibrary = vi.fn()
const reload = vi.fn()
makeApiStub({ workspaces: { ...api.workspaces, switch: switchLibrary } })

function button(selector: string): HTMLButtonElement {
  const el = host.querySelector<HTMLButtonElement>(selector)
  if (!el) throw new Error(`没有找到入口：${selector}`)
  return el
}

async function navigate(name: string): Promise<void> {
  await act(async () => { button(`nav.rail button[aria-label="${name}"]`).click() })
}

beforeEach(() => {
  installWorld()
  stubAppGlobals()
  vi.stubGlobal('location', { reload })
  switchLibrary.mockReset()
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  vi.unstubAllGlobals()
})

it('清单已到而首核失败：可进课题管理回选，不挂载正文、不开放历史键', async () => {
  folderContext.mockResolvedValue(fail('主图读取失败'))
  await mountApp()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('主图读取失败')
  await navigate('课题')
  expect(host.querySelector('.ws-page h2')?.textContent).toBe('课题管理')
  expect(host.querySelector('.ws-card.on .nm')?.textContent).toBe('甲课题')
  expect(button('nav.rail button[aria-label="文献库"]').disabled).toBe(true)
  const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
  document.dispatchEvent(ev)
  expect(ev.defaultPrevented).toBe(false)
  expect(api.library.list.mock.calls.length).toBe(0)
})

it('切库装配失败：保留当前卡，重拉清单不改签历史，回选原库成功才重载', async () => {
  await mountApp()
  await navigate('课题')
  const card = button('.ws-card.on')
  expect(card.querySelector('.nm')?.textContent).toBe('甲课题')
  const reads = api.library.list.mock.calls.length
  switchLibrary.mockResolvedValueOnce(fail('新课题库装配失败'))
  folderContext.mockResolvedValue(fail('课题库尚未就绪'))
  await act(async () => { button('.ws-card:not(.on)').click() })
  expect(switchLibrary.mock.calls).toEqual([[{ id: 'ws-yi' }]])
  expect(reload.mock.calls.length).toBe(0)
  expect(host.querySelector('.ws-card.on') === card).toBe(true)
  await navigate('文献库')
  expect(activeView()).toBe('课题')
  expect(api.library.list.mock.calls.length).toBe(reads)
  await navigate('设置')
  expect(host.querySelector('.ws-page') === null).toBe(true)
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('课题库尚未就绪')
  api.workspaces.list.mockResolvedValue(ok({
    currentId: 'ws-yi', items: [
      { id: 'default', name: '甲课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 5 },
      { id: 'ws-yi', name: '乙课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 1 }
    ]
  }))
  await navigate('课题')
  expect(button('.ws-card.on').querySelector('.nm')?.textContent).toBe('乙课题')
  expect(currentReaderHistoryWorkspaceId()).toBe('default')
  switchLibrary.mockResolvedValueOnce(ok({ ok: true }))
  await act(async () => { button('.ws-card:not(.on)').click() })
  expect(switchLibrary.mock.calls).toEqual([[{ id: 'ws-yi' }], [{ id: 'default' }]])
  expect(reload.mock.calls.length).toBe(1)
})

it('裸侧栏不能恢复异夹旧标签正文，也不能误关原标签或改变当前夹', async () => {
  await bootToFolderCurrent(F_JIA)
  const source = currentCtx()
  const active = makeTab('p-m', { instanceId: 'main-tab' })
  act(() => useReaderStore.setState({ order: ['p-m'], activeId: 'p-m', tabs: { 'p-m': active } }))
  folderContext.mockResolvedValueOnce(fail('文献不在目标文件夹中'))
  await navigate('阅读器')
  expect(activeView()).toBe('文献库')
  expect(selectCalls().at(-1)).toEqual({ kind: 'select', expected: source, targetFolderId: F_JIA, paperId: 'p-m' })
  expect(host.textContent?.includes('阅读器正文区')).toBe(false)
  expect(useReaderStore.getState().tabs['p-m']?.instanceId).toBe('main-tab')
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(currentCtx()).toEqual(source)
})

it('裸侧栏恢复本夹原标签时先核实目标，核实期间离开不重放延迟意图', async () => {
  await bootToFolderCurrent(F_JIA)
  const active = makeTab('p-a', { instanceId: 'current-tab' })
  act(() => useReaderStore.setState({ order: ['p-a'], activeId: 'p-a', tabs: { 'p-a': active } }))
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  folderContext.mockImplementationOnce(async () => { await held; return ok(currentCtx()) })
  try {
    await navigate('阅读器')
    expect(activeView()).toBe('文献库')
    expect(selectCalls().at(-1)?.paperId).toBe('p-a')
    await navigate('课题')
    expect(activeView()).toBe('课题')
  } finally {
    await act(async () => { release() })
  }
  expect(activeView()).toBe('课题')
  await navigate('阅读器')
  expect(await waitFor(() => activeView() === '阅读器')).toBe(true)
  expect(useReaderStore.getState().activeId).toBe('p-a')
})
