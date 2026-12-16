// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import {
  api, armListHold, bootToFolderCurrent, busTotal, clickFolderRow, F_JIA, F_YI, fail, folderRow,
  host, installWorld, JIA_TITLES, libLoading, listScopes, MAIN, ok, releaseAllGates, releaseListHold,
  rowTitles, stubAppGlobals, unmountApp, waitFor
} from './active-folder-world'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { PAPER_DRAG_MIME, useLibraryDnd } from '../../../src/renderer/features/library/library-dnd.store'

const detail = vi.fn()
const { papers } = makeApiStub({
  library: { ...api.library, detail },
  papers: { moveFolder: vi.fn(), setStarred: vi.fn(), delete: vi.fn() }
})

function row(index: number): HTMLElement {
  const el = host.querySelectorAll<HTMLElement>('.lib-row')[index]
  if (!el || el.querySelector('.lib-r-title')?.textContent !== JIA_TITLES[index]) throw new Error('来源篇未就绪')
  return el
}

async function openMenu(el: HTMLElement): Promise<void> {
  await act(async () => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
}

function drag(el: HTMLElement, type: string): void {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', {
    value: { types: [PAPER_DRAG_MIME], setData: vi.fn(), setDragImage: vi.fn() }
  })
  el.dispatchEvent(event)
}

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
  detail.mockReset()
  papers.delete.mockReset().mockResolvedValue(ok({ ok: true }))
  papers.moveFolder.mockReset().mockResolvedValue(ok({ ok: true }))
  papers.setStarred.mockReset().mockResolvedValue(ok({ ok: true }))
  await bootToFolderCurrent(F_JIA)
  expect(rowTitles()).toEqual(JIA_TITLES)
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  useLibraryDnd.getState().end()
  vi.unstubAllGlobals()
})

it('换夹后的目标列表还在加载，不能用原行打开菜单或触发星标、选择和打开', async () => {
  const old = row(0)
  const star = old.querySelector<HTMLElement>('[data-testid="lib-row-star"]')
  if (!star) throw new Error('来源篇缺少星标')
  await openMenu(old)
  expect(host.querySelector('[data-testid="paper-row-menu"]') !== null).toBe(true)
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(host.querySelector('[data-testid="paper-row-menu"]') === null).toBe(true)
  armListHold(F_YI)
  await clickFolderRow(F_YI)
  expect(await waitFor(() => libLoading() && listScopes().at(-1) === F_YI)).toBe(true)
  await openMenu(old)
  await act(async () => {
    star.click()
    old.click()
  })
  expect(papers.setStarred.mock.calls.length).toBe(0)
  expect(host.querySelector('[data-testid="paper-row-menu"]') === null).toBe(true)
  expect(useLibraryStore.getState().selectedId).toBeNull()
  await act(async () => { old.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
  expect(busTotal()).toBe(0)
})

it('拖拽期间换夹，原行被撤下即使没收到 dragend 也不保留拖影和移动目标', async () => {
  const target = folderRow(MAIN)
  if (!target) throw new Error('缺少可移入的目标夹')
  act(() => { drag(row(0), 'dragstart'); drag(target, 'dragover') })
  expect(useLibraryDnd.getState().drag?.paperId).toBe('p-a')
  expect(useLibraryDnd.getState().over?.folderId).toBe(MAIN)
  await clickFolderRow(F_YI)
  expect(listScopes().at(-1)).toBe(F_YI)
  expect(useLibraryDnd.getState().drag === null).toBe(true)
  expect(useLibraryDnd.getState().over === null).toBe(true)
  await act(async () => { drag(target, 'drop') })
  expect(papers.moveFolder.mock.calls.length).toBe(0)
})

it('加载失败保留筛选，但不能从旧列表拖动文献写入另一夹', async () => {
  const old = row(0)
  const target = folderRow(MAIN)
  if (!target) throw new Error('缺少移动目标')
  armListHold(F_JIA, fail('筛选读取失败'))
  await act(async () => { useLibraryStore.getState().setQuery({ year: 2021 }) })
  expect(libLoading()).toBe(true)
  await releaseListHold()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('筛选读取失败')
  expect(useLibraryStore.getState().query.year).toBe(2021)
  act(() => { drag(old, 'dragstart') })
  await act(async () => { drag(target, 'drop') })
  expect(papers.moveFolder.mock.calls.length).toBe(0)
  expect(useLibraryDnd.getState().drag === null).toBe(true)
})

it('删除预检期间已切到另一夹，原夹的迟到结果不能继续静默删除', async () => {
  const read = deferred()
  const source = useLibraryStore.getState().papers.find((p) => p.id === 'p-a')
  if (!source) throw new Error('缺少预检来源篇')
  detail.mockImplementationOnce(async () => { await read.promise; return ok({ ...source, lineage: undefined }) })
  try {
    await openMenu(row(0))
    const button = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="paper-row-menu"] [role="menuitem"]')]
      .find((el) => el.textContent?.includes('删除文献'))
    if (!button) throw new Error('未找到删除入口')
    await act(async () => { button.click() })
    expect(detail.mock.calls).toEqual([[{ paperId: 'p-a' }]])
    expect(papers.delete.mock.calls.length).toBe(0)
    await clickFolderRow(F_YI)
    expect(await waitFor(() => listScopes().at(-1) === F_YI && !libLoading())).toBe(true)
  } finally {
    await act(async () => { read.release() })
  }
  expect(papers.delete.mock.calls.length).toBe(0)
  expect(host.querySelector('[role="dialog"]') === null).toBe(true)
  expect(listScopes().at(-1)).toBe(F_YI)
})

it('移动已受理后继续选择同夹旁篇，原篇移出后的回执不清旁篇选择', async () => {
  const held = deferred()
  const b = useLibraryStore.getState().papers.find((p) => p.id === 'p-b')
  if (!b) throw new Error('缺少同夹旁篇')
  papers.moveFolder.mockImplementationOnce(async () => { await held.promise; return ok({ ok: true }) })
  api.library.list.mockResolvedValueOnce(ok({ items: [b], total: 1 }))
  await act(async () => { row(0).click() })
  expect(useLibraryStore.getState().selectedId).toBe('p-a')
  try {
    await openMenu(row(0))
    const menu = host.querySelector('[data-testid="paper-row-menu"]')
    const move = [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]
      .find((el) => el.textContent?.includes('移动到文件夹'))
    if (!move) throw new Error('移动菜单未打开')
    act(() => { move.click() })
    const dest = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="paper-move-sub"] [role="menuitem"]')]
      .find((el) => el.textContent?.includes('乙'))
    if (!dest) throw new Error('未列出乙夹')
    await act(async () => { dest.click() })
    expect(papers.moveFolder.mock.calls).toEqual([[{ paperId: 'p-a', toFolderId: F_YI }]])
    await act(async () => { row(1).click() })
    expect(useLibraryStore.getState().selectedId).toBe('p-b')
  } finally {
    await act(async () => { held.release() })
  }
  expect(rowTitles()).toEqual([JIA_TITLES[1]])
  expect(useLibraryStore.getState().selectedId).toBe('p-b')
  expect(host.querySelector('.lib-row.sel .lib-r-title')?.textContent).toBe(JIA_TITLES[1])
})
