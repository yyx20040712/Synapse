// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import {
  activeView, api, armSelectHold, bootToFolderCurrent, busTotal, clickFolderRow, F_JIA, F_YI, host,
  installWorld, JIA_TITLES, ok, releaseAllGates, releaseSelectHolds, stubAppGlobals, unmountApp
} from './active-folder-world'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

vi.mock('../../../src/renderer/features/reader/view/ReaderPage', () => ({ ReaderPage: () => <div>已进入阅读器</div> }))
const detail = vi.fn()
const remove = vi.fn()
makeApiStub({ library: { ...api.library, detail }, tags: { list: vi.fn(async () => ok([])) }, papers: { delete: remove } })

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: true })
  await bootToFolderCurrent(F_JIA)
})
afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  vi.unstubAllGlobals()
})

async function selectWithDetail(folderId: string, title: string) {
  const paper = useLibraryStore.getState().papers.find((p) => p.id === 'p-a')
  if (!paper) throw new Error('已核夹内未见来源文献')
  detail.mockResolvedValue(ok({
    ...paper, folderId, title, tags: [], abstract: '', doi: null, arxivId: null, source: 'local',
    enrichStatus: 'pending', fileUrl: 'app-file://p-a', fileName: 'a.pdf', updatedAt: 't'
  }))
  const row = host.querySelector<HTMLButtonElement>('.lib-row')
  if (!row) throw new Error('未渲染来源行')
  await act(async () => { row.click() })
  expect(detail.mock.calls).toEqual([[{ paperId: 'p-a' }]])
}

it('详情同篇但实际归属已变：不展示异夹题名或操作入口', async () => {
  await selectWithDetail(F_YI, '已移到乙夹的新标题')
  expect(host.textContent?.includes('已移到乙夹的新标题')).toBe(false)
  expect(host.querySelector('.lib-dr-actions') === null).toBe(true)
  expect(host.querySelector('.lib-drawer [role="alert"]')?.textContent).toContain('文件夹')
  expect(busTotal()).toBe(0)
})

// 016 后合法业务行恒有实夹。这里特意注入坏回包，不能把缺归属当主图。
it.each([null, F_YI])('普通列表夹杂归属为 %s 的行：整批拒绝，旧行和详情不可操作', async (folderId) => {
  await selectWithDetail(F_JIA, JIA_TITLES[0])
  const prior = useLibraryStore.getState().papers
  const open = host.querySelector<HTMLButtonElement>('.lib-dr-btn-primary')
  const row = host.querySelector<HTMLElement>('.lib-row')
  if (!open || !row) throw new Error('未装配文献行与详情')
  expect(open.disabled).toBe(false)
  api.library.list.mockResolvedValueOnce(ok({ items: [
    { ...prior[0], title: '同批合法新题名' }, { ...prior[1], title: '越域题名', folderId }
  ], total: 2 }))
  await act(async () => { await useLibraryStore.getState().load() })
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('越出当前夹范围')
  expect(host.textContent?.includes('同批合法新题名')).toBe(false)
  expect(host.textContent?.includes('越域题名')).toBe(false)
  expect(useLibraryStore.getState().papers === prior).toBe(true)
  expect(host.querySelector('.lib-dr-title')?.textContent).toBe(JIA_TITLES[0])
  // 动作区使用 fieldset 禁用整组；子按钮自身的 disabled 属性不会随之改变。
  expect(open.matches(':disabled')).toBe(true)
  await act(async () => {
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    open.click()
  })
  expect(host.querySelector('[data-testid="paper-row-menu"]') === null).toBe(true)
  expect(host.querySelector('[role="dialog"]') === null).toBe(true)
  expect(remove.mock.calls.length).toBe(0)
  expect(busTotal()).toBe(0)
})

it('选夹回执在途时旧详情不能打开阅读器，完成后旧详情不复现', async () => {
  await selectWithDetail(F_JIA, JIA_TITLES[0])
  const open = host.querySelector<HTMLButtonElement>('.lib-dr-btn-primary')
  if (!open) throw new Error('未找到阅读器入口')
  expect(open.disabled).toBe(false)
  expect(host.querySelector('.lib-dr-title')?.textContent).toBe(JIA_TITLES[0])
  armSelectHold()
  await clickFolderRow(F_YI)
  expect(useLibraryStore.getState().pendingFolderId).toBe(F_YI)
  await act(async () => { open.click() })
  expect(busTotal()).toBe(0)
  expect(activeView()).toBe('文献库')
  await releaseSelectHolds()
  expect(host.querySelector('.lib-dr-title') === null).toBe(true)
  expect(useLibraryStore.getState().selectedId).toBeNull()
})
