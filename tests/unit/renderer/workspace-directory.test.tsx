// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import {
  activeView, api, currentCtx, fail, F_JIA, folderContext, host, installWorld, MAIN,
  mountApp, ok, releaseAllGates, rowTitles, selectCalls, stubAppGlobals, unmountApp
} from './active-folder-world'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { currentReaderHistoryWorkspaceId, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import * as history from '../../../src/renderer/app/topic-history/global-history-surface'

const switchLibrary = vi.fn()
const reload = vi.fn()
makeApiStub({ workspaces: { ...api.workspaces, switch: switchLibrary } })
const source = '[data-workspace-id="default"]'
const target = '[data-workspace-id="ws-yi"]'
const topic = (item: string) => `${item} .ws-tree-topic`
const folder = (id: string) => `.lib-fn-row[data-folder-id="${id}"]`
const path = () => host.querySelector('.workspace-path')?.textContent

function button(selector: string): HTMLButtonElement {
  const node = host.querySelector<HTMLButtonElement>(selector)
  if (!node) throw new Error(`文献库缺少目录入口：${selector}`)
  return node
}

async function click(selector: string): Promise<void> {
  await act(async () => { button(selector).click() })
}

beforeEach(() => {
  installWorld()
  stubAppGlobals()
  vi.stubGlobal('location', { reload })
  switchLibrary.mockReset()
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('只展开当前课题，折叠和异课题右键不读异库、不换范围；选夹后才更新归属', async () => {
  await mountApp()
  const before = currentCtx()
  const reads = api.folders.list.mock.calls.length
  expect(button(topic(source)).textContent).toContain('甲课题')
  expect(button(topic(source)).getAttribute('aria-expanded')).toBe('true')
  expect(host.querySelectorAll(`${source} .lib-fn-row`).length).toBe(4)
  expect(host.querySelectorAll(`${target} .lib-fn-row`).length).toBe(0)
  await click(topic(source))
  expect(button(topic(source)).getAttribute('aria-expanded')).toBe('false')
  expect(button(folder(MAIN)).closest('[hidden]') !== null).toBe(true)
  await act(async () => {
    button(topic(target)).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  })
  expect(host.querySelector('[role="menu"]')?.getAttribute('aria-label')).toContain('乙课题')
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(host.querySelector('[role="menu"]') === null).toBe(true)
  expect(button(topic(source)).getAttribute('aria-expanded')).toBe('false')
  await click(topic(source))
  expect(selectCalls()).toEqual([])
  expect(currentCtx()).toEqual(before)
  expect(api.folders.list.mock.calls.length).toBe(reads)
  expect(switchLibrary).not.toHaveBeenCalled()
  expect(path()).toBe('甲课题总览')
  await click(folder(F_JIA))
  expect(currentCtx().folderId).toBe(F_JIA)
  expect(path()).toBe('甲课题甲')
})

it('已折叠当前课题时点新建文件夹，展开本课题并聚焦输入，不隐式选夹', async () => {
  await mountApp()
  await click(topic(source))
  expect(button(topic(source)).getAttribute('aria-expanded')).toBe('false')
  await click('.lib-fnav-head [aria-label="新建文件夹"]')
  const input = host.querySelector<HTMLInputElement>('input[aria-label="新文件夹名"]')
  expect(button(topic(source)).getAttribute('aria-expanded')).toBe('true')
  expect(input?.closest('[hidden]') === null).toBe(true)
  expect(document.activeElement === input).toBe(true)
  expect(selectCalls()).toEqual([])
  expect(switchLibrary).not.toHaveBeenCalled()
})

it('未定稿时拒绝跨课题，取消不续切、不展开目标；工作结束后需手动重选', async () => {
  await mountApp()
  const original = rowTitles()
  api.workspaces.folderWork.mockResolvedValueOnce(ok({
    source: currentCtx(), version: 1, hasHistory: true, hasRecoverableRemount: false, hasInFlight: false
  }))
  await click(topic(target))
  expect(host.querySelector('[data-testid="folder-navigation-notice"]')?.textContent).toContain('尚未切换')
  await click('[data-testid="folder-navigation-notice"] button')
  expect(switchLibrary).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
  expect(button(topic(source)).getAttribute('aria-expanded')).toBe('true')
  expect(host.querySelectorAll(`${target} .lib-fn-row`).length).toBe(0)
  expect(rowTitles()).toEqual(original)
  switchLibrary.mockResolvedValueOnce(ok({ ok: true }))
  await click(topic(target))
  expect(switchLibrary.mock.calls).toEqual([[{ id: 'ws-yi' }]])
  expect(reload).toHaveBeenCalledTimes(1)
})

it('实际切库在途不接受新建夹、输入、拖放、历史键或离页；拒绝后原地恢复，不重放', async () => {
  await mountApp()
  const gate = deferred()
  const dispatch = vi.spyOn(history, 'runGlobalHistorySurface').mockResolvedValue(false)
  switchLibrary.mockImplementationOnce(async () => { await gate.promise; return fail('目标不可用') })
  try {
    await click(topic(target))
    expect(switchLibrary).toHaveBeenCalledTimes(1)
    const input = host.querySelector<HTMLInputElement>('.lib-main input')!
    for (const type of ['beforeinput', 'drop']) {
      const event = new Event(type, { bubbles: true, cancelable: true })
      input.dispatchEvent(event)
      expect(event.defaultPrevented, type).toBe(true)
    }
    await click('.lib-fnav-head [aria-label="新建文件夹"]')
    await click('.rail [aria-label="阅读器"]')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(dispatch).not.toHaveBeenCalled()
    expect(activeView()).toBe('文献库')
    expect(host.querySelector('[aria-label="新文件夹名"]') === null).toBe(true)
  } finally {
    await act(async () => { gate.release() })
  }
  expect(reload).not.toHaveBeenCalled()
  expect(activeView()).toBe('文献库')
  expect(path()).toBe('甲课题总览')
  expect(host.querySelector('[aria-label="新文件夹名"]') === null).toBe(true)
  await click('.lib-fnav-head [aria-label="新建文件夹"]')
  expect(host.querySelector('[aria-label="新文件夹名"]') !== null).toBe(true)
})

it('清单失败可重试；首核失败不开放跨库、正文或历史键，重试核实后才挂目录子树', async () => {
  api.workspaces.list.mockResolvedValueOnce(fail('清单暂不可用'))
  folderContext.mockResolvedValueOnce(fail('主图核实失败'))
  await mountApp()
  expect(host.textContent).toContain('清单暂不可用')
  expect(folderContext).not.toHaveBeenCalled()
  await click('[role="alert"] [aria-label="重试"]')
  expect(host.textContent).toContain('主图核实失败')
  expect(button(topic(target)).disabled).toBe(true)
  expect(api.library.list).not.toHaveBeenCalled()
  expect(api.folders.list).not.toHaveBeenCalled()
  expect(host.querySelectorAll('.lib-fn-row,.workspace-bar,.workspace-tools,.workspace-actions').length).toBe(0)
  const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true, bubbles: true })
  document.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  await click('[role="alert"] [aria-label="重试"]')
  expect(path()).toBe('甲课题总览')
  expect(button(topic(target)).disabled).toBe(false)
  expect(button(folder(MAIN)).getAttribute('aria-current')).toBe('true')
  expect(switchLibrary).not.toHaveBeenCalled()
})

it('切库装配失败后刷新清单只可回选原库，不冒认新库正文或改签历史', async () => {
  await mountApp()
  const reads = api.library.list.mock.calls.length
  switchLibrary.mockResolvedValueOnce(fail('新课题装配失败'))
  folderContext.mockResolvedValue(fail('原课题已关闭'))
  await click(topic(target))
  expect(host.textContent).toContain('原课题已关闭')
  expect(host.querySelectorAll('.lib-fn-row,.workspace-bar,.workspace-tools,.workspace-actions,.lib-row').length).toBe(0)
  expect(reload).not.toHaveBeenCalled()
  api.workspaces.list.mockResolvedValue(ok({ currentId: 'ws-yi', items: useWorkspaceStore.getState().items }))
  await click('[aria-label="刷新课题清单"]')
  expect(currentReaderHistoryWorkspaceId()).toBe('default')
  expect(api.library.list.mock.calls.length).toBe(reads)
  expect(button(topic(target)).disabled).toBe(true)
  expect(button(topic(source)).disabled).toBe(false)
  await act(async () => {
    button(topic(source)).dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }))
  })
  expect(host.querySelector('input[aria-label="课题名称"]') === null, '回选按钮不能触发改名').toBe(true)
  switchLibrary.mockResolvedValueOnce(ok({ ok: true }))
  await click(topic(source))
  expect(switchLibrary.mock.calls).toEqual([[{ id: 'ws-yi' }], [{ id: 'default' }]])
  expect(reload).toHaveBeenCalledTimes(1)
})
