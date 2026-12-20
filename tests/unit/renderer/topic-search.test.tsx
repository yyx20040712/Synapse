// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { makeDetail } from '../../utils/factories'
import {
  api, bootToFolderCurrent, busTotal, clickFolderRow, currentCtx, F_JIA, F_YI, fail, host,
  installWorld, JIA_TITLES, ok, rowTitles, selectCalls, stubAppGlobals, unmountApp
} from './active-folder-world'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import type { LibraryQuery } from '../../../src/shared/models/paper'

const library = useLibraryStore.getState
const list = api.library.list
const detail = vi.fn()
const attach = vi.fn()
const tag = { id: 't-1', name: '径流', color: null }
makeApiStub({
  library: { ...api.library, detail },
  tags: { list: vi.fn(async () => ok([])), upsert: vi.fn(async () => ok(tag)), attach }
})
const hit = makeDetail({ id: 'p-c', folderId: F_YI, title: '乙夹流量记录', authors: ['甲作者'] })
const result = ok({ items: [hit], total: 1 })
const allReads = () => list.mock.calls.map(([q]) => q as LibraryQuery).filter(q => q.folderScope?.kind === 'all')
const results = '[role="listbox"][aria-label="课题检索结果"]'
const options = () => [...host.querySelectorAll<HTMLElement>(`${results} [role="option"]`)]
const selected = () => options().find(el => el.getAttribute('aria-selected') === 'true')?.textContent
const input = () => element<HTMLInputElement>('input[aria-label="搜索文献"]')

function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = host.querySelector<T>(selector)
  if (!el) throw new Error(`未找到 ${selector}`)
  return el
}

async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(el => (el.getAttribute('aria-label') ?? el.textContent) === label)
  expect(button !== undefined, `缺少按钮：${label}`).toBe(true)
  await act(async () => { button?.click() })
}

async function type(text: string, target = input()) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, text)
    target.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function key(el: HTMLElement, name: string, isComposing = false) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, isComposing, bubbles: true, cancelable: true }))
  })
}

async function flushInput() {
  await act(async () => { await vi.advanceTimersByTimeAsync(350) })
}

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
  await bootToFolderCurrent(F_JIA)
  api.workspaces.folderWork.mockClear()
  vi.useFakeTimers()
})

afterEach(async () => {
  await unmountApp()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('范围切换接走防抖中的文字，检索按年份和排序跨夹读，不污染原筛选、偏移或选篇', async () => {
  await act(async () => { library().setQuery({ tagIds: ['甲标签'], sort: 'year_desc', year: 2024 }) })
  act(() => useLibraryStore.setState({ selectedId: 'p-a', query: { ...library().query, offset: 50 } }))
  const before = library()
  const n = list.mock.calls.length
  await type('  径流记录  ')
  await click('课题检索')
  await flushInput()
  expect(input().maxLength).toBe(200)
  expect(list.mock.calls.slice(n)).toEqual([[{
    search: '径流记录', year: 2024, sort: 'year_desc', offset: 0, limit: 50, folderScope: { kind: 'all' }
  }]])
  expect(host.querySelector('.lib-dd-btn') === null).toBe(true)
  await act(async () => {
    const sort = element<HTMLSelectElement>('[aria-label="排序方式"]')
    sort.value = 'title_asc'
    sort.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await flushInput()
  expect(allReads().at(-1)?.sort).toBe('title_asc')
  await type('')
  await flushInput()
  expect(input().value).toBe('')
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(library().query).toEqual(before.query)
  expect(library().selectedId).toBe('p-a')
  expect(list.mock.calls.length).toBe(n + 2)
})

it('初切范围和空白不请求全集，组词 Esc 不退出，按 Esc 或切回恢复原词', async () => {
  await click('课题检索')
  await flushInput()
  expect(rowTitles()).toEqual([])
  await type('   ')
  await flushInput()
  expect(allReads()).toHaveLength(0)
  await key(input(), 'Escape', true)
  expect(input().value).toBe('   ')
  await key(input(), 'Escape')
  expect(rowTitles()).toEqual(JIA_TITLES)
  await type('冰川')
  await flushInput()
  expect(library().query.search).toBe('冰川')
  await click('课题检索')
  await type('另一个词')
  await click('返回当前文件夹')
  await flushInput()
  expect(input().value).toBe('冰川')
  expect(allReads()).toHaveLength(0)
})

it('键盘聚焦范围图标时，提示中的 Esc 也能返回原夹，不继续发送查询', async () => {
  await click('课题检索')
  await type('流量')
  const toggle = element('button[aria-label="返回当前文件夹"]')
  toggle.focus()
  expect(toggle.querySelector('[role="tooltip"]')?.textContent).toContain('Esc')
  await key(toggle, 'Escape')
  await flushInput()
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(allReads()).toHaveLength(0)
})

it('新词生效前就废弃旧读，迟到失败不覆盖新结果，换夹不恢复旧检索', async () => {
  const first = deferred()
  const second = deferred()
  list.mockImplementationOnce(async () => { await first.promise; return result })
    .mockImplementationOnce(async () => { await second.promise; return fail('旧读取失败') })
    .mockResolvedValueOnce(ok({ items: [], total: 0 }))
  await click('课题检索')
  await type('长江')
  await flushInput()
  await type('黄河')
  await act(async () => { first.release() })
  expect(options()).toHaveLength(0)
  await flushInput()
  await type('松花江')
  await flushInput()
  await act(async () => { second.release() })
  expect(allReads().map(q => q.search)).toEqual(['长江', '黄河', '松花江'])
  expect(host.textContent).toContain('未找到相关文献')
  expect(host.textContent).not.toContain('旧读取失败')
  await clickFolderRow(F_YI)
  expect(input().value).toBe('')
  expect(rowTitles()).toHaveLength(1)
})

it('翻页失败重试保留本页条件，翻回和换词从首批取，不带旧选择', async () => {
  act(() => useLibraryStore.setState({ query: { ...library().query, limit: 1 } }))
  const page = ok({ items: [hit], total: 2 })
  list.mockResolvedValueOnce(page).mockResolvedValueOnce(fail('第二页读取失败'))
    .mockResolvedValueOnce(ok({ items: [{ ...hit, id: 'p-d', title: '第二篇记录' }], total: 2 }))
    .mockResolvedValueOnce(page).mockResolvedValueOnce(result)
  await click('课题检索')
  await type('记录')
  await flushInput()
  await act(async () => { options()[0]!.click() })
  expect(selected()).toContain(hit.title)
  await click('下一页')
  await flushInput()
  expect(host.textContent).toContain('第二页读取失败')
  await click('重试')
  await flushInput()
  expect(options()[0]?.textContent).toContain('第二篇记录')
  expect(selected()).toBeUndefined()
  await click('上一页')
  await flushInput()
  expect(options()[0]?.textContent).toContain(hit.title)
  await type('流量')
  expect(options()).toHaveLength(0)
  await flushInput()
  expect(allReads().map(q => [q.search, q.offset, q.limit])).toEqual([
    ['记录', 0, 1], ['记录', 1, 1], ['记录', 1, 1], ['记录', 0, 1], ['流量', 0, 1]
  ])
})

it.each(['双击', '键盘', '右键', '详情'])('%s打开只交给统一导航；被拦后取消不丢选中项，不打开或写入', async via => {
  const before = currentCtx()
  const selects = selectCalls().length
  list.mockResolvedValueOnce(result)
  await click('课题检索')
  await type('流量')
  await flushInput()
  const row = element(`${results} [role="option"]`)
  expect(row.textContent).toContain('甲作者')
  expect(row.textContent).toContain('乙')
  expect(row.draggable).toBe(false)
  await act(async () => { row.click() })
  expect(library().selectedId).toBeNull()
  expect(detail).not.toHaveBeenCalled()
  expect(rowTitles()).toEqual([])
  await key(row, 'Enter', true)
  expect(api.workspaces.folderWork).not.toHaveBeenCalled()
  api.workspaces.folderWork.mockResolvedValueOnce(ok({
    source: before, version: 1, hasHistory: true, hasInFlight: false, hasRecoverableRemount: false
  }))
  if (via === '键盘') await key(row, 'Enter')
  if (via === '双击') await act(async () => { row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
  if (via === '右键') {
    await act(async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
    expect(element('[role="menu"]').textContent).toBe('在阅读器中打开')
    await act(async () => { element('[role="menuitem"]').click() })
  }
  if (via === '详情') await act(async () => { element('[aria-label="检索结果详情"] button').click() })
  expect(api.workspaces.folderWork.mock.calls).toEqual([[{ expected: before, target: { targetFolderId: F_YI, paperId: 'p-c' } }]])
  await act(async () => { element('[data-testid="folder-navigation-notice"] button').click() })
  expect(selectCalls()).toHaveLength(selects)
  expect(busTotal()).toBe(0)
  expect(currentCtx()).toEqual(before)
  expect(input().value).toBe('流量')
  expect(selected()).toContain(hit.title)
})

it('从原篇标签失焦切到检索，挂接失败后离夹受阻，退出仍可重试原输入', async () => {
  detail.mockResolvedValue(ok(makeDetail({ id: 'p-a', folderId: F_JIA, title: JIA_TITLES[0] })))
  act(() => library().setDetailOpen(true))
  await act(async () => { element('.lib-row').click() })
  const field = element<HTMLInputElement>('[aria-label="新增标签"]')
  const pending = deferred()
  attach.mockImplementationOnce(async () => { await pending.promise; return fail('挂接失败') })
  field.focus()
  await type(tag.name, field)
  await act(async () => { field.blur() })
  await click('课题检索')
  await act(async () => { pending.release() })
  expect(attach.mock.calls).toEqual([[{ paperId: 'p-a', tagId: tag.id }]])
  expect(field.isConnected && !!field.closest('[hidden]')).toBe(true)
  await clickFolderRow(F_YI)
  expect(currentCtx().folderId).toBe(F_JIA)
  await act(async () => { element('[data-testid="folder-navigation-notice"] button').click() })
  await click('返回当前文件夹')
  expect(element<HTMLInputElement>('[aria-label="新增标签"]').value).toBe(tag.name)
})
