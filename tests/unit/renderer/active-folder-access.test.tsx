// @vitest-environment jsdom
/**
 * [UI01] 独立管理页与 Rail 课题钮已撤：课题切换从文献库目录发起。课题行按
 * li[data-workspace-id] 定位到 .ws-tree-topic 按钮（名称 .ws-tree-name）；已核实的
 * 当前课题行带 aria-current="location"。
 *
 * - 故障面目录（App 组合根 workspace-boot 内）：首核失败时只读、只能
 *   重试，不挂载正文、不开放历史键；清单当前项以 .ws-tree-record 的
 *   「清单记录：…（未核实）」列出，不标 aria-current。
 * - 实际装配失败卸载业务：原身份保留、正文不误露、不重取、历史不改签；刷新清单后
 *   坏库目标不可点，原库可回选，回选成功才重载。
 * - 核实期间离页的落点是真实的设置页（从库查看设置不换工作范围）。
 */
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

/** 清单里的两个课题：来源甲课题与切换目标乙课题 */
const SOURCE = 'default'
const TARGET = 'ws-yi'
/** 文献库目录课题行：按 li[data-workspace-id] 定位到 .ws-tree-topic 按钮 */
const topic = (id: string): string => `li[data-workspace-id="${id}"] .ws-tree-topic`
/** 已核实的当前课题行 */
const CURRENT = '.ws-tree-topic[aria-current="location"]'
/** 故障面目录（App 组合根 workspace-boot 内；装配失败后作回选面） */
const BOOT = '.workspace-boot '
/** 业务正文挂载点（任一在场=业务页已挂载） */
const BODY = '.lib-page,.lib-row,.lib-fn-row,.workspace-bar,.workspace-tools,.workspace-actions,.workspace-path'

function button(selector: string): HTMLButtonElement {
  const el = host.querySelector<HTMLButtonElement>(selector)
  if (!el) throw new Error(`没有找到入口：${selector}`)
  return el
}

async function navigate(name: string): Promise<void> {
  await act(async () => { button(`nav.rail button[aria-label="${name}"]`).click() })
}

async function clickTopic(id: string): Promise<void> {
  await act(async () => { button(topic(id)).click() })
}

/** 已核实当前课题行的名称（先等目录在场再读） */
async function currentTopicName(): Promise<string | undefined> {
  await waitFor(() => host.querySelector(CURRENT) !== null)
  return host.querySelector(`${CURRENT} .ws-tree-name`)?.textContent ?? undefined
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

it('清单已到而首核失败：故障面目录只读列出课题、只能重试，不挂载正文、不开放历史键', async () => {
  folderContext.mockResolvedValue(fail('主图读取失败'))
  await mountApp()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('主图读取失败')
  // 故障面目录只读：清单当前项以「清单记录」列出，课题行全部禁用（只能重试），
  // 不标 aria-current
  expect(host.querySelector(`${BOOT}.ws-tree-record`)?.textContent).toBe('清单记录：甲课题（未核实）')
  expect(host.querySelector(`${BOOT}${topic(SOURCE)} .ws-tree-name`)?.textContent).toBe('甲课题')
  expect(host.querySelectorAll(`${BOOT}.ws-tree-topic:not(:disabled)`).length, '首核失败目录只读').toBe(0)
  expect(host.querySelector(CURRENT) === null, '恢复目录不标 aria-current').toBe(true)
  expect(host.querySelectorAll(BODY).length, '正文未挂载').toBe(0)
  expect(button('nav.rail button[aria-label="文献库"]').disabled).toBe(true)
  const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
  document.dispatchEvent(ev)
  expect(ev.defaultPrevented).toBe(false)
  expect(api.library.list.mock.calls.length).toBe(0)
})

it('切库装配失败：卸载业务保留原身份，重拉清单不改签历史，回选原库成功才重载', async () => {
  await mountApp()
  expect(await currentTopicName(), '文献库目录未就绪').toBe('甲课题')
  const reads = api.library.list.mock.calls.length
  switchLibrary.mockResolvedValueOnce(fail('新课题库装配失败'))
  folderContext.mockResolvedValue(fail('课题库尚未就绪'))
  await clickTopic(TARGET)
  expect(switchLibrary.mock.calls).toEqual([[{ id: 'ws-yi' }]])
  expect(reload.mock.calls.length).toBe(0)
  // 实际装配失败卸载业务：原身份保留、正文不误露、不重取。
  expect(host.querySelectorAll(BODY).length, '业务正文已卸载').toBe(0)
  expect(host.querySelector(`${BOOT}[role="alert"]`)?.textContent).toContain('课题库尚未就绪')
  expect(useLibraryStore.getState().ctx?.workspaceId, '原身份保留').toBe(SOURCE)
  expect(currentReaderHistoryWorkspaceId()).toBe(SOURCE)
  expect(api.library.list.mock.calls.length).toBe(reads)
  // 恢复目录不标 aria-current；清单当前项以「清单记录」列出，刷新前原课题仍不可回选
  expect(host.querySelector(CURRENT) === null, '恢复目录不标 aria-current').toBe(true)
  expect(host.querySelector(`${BOOT}.ws-tree-record`)?.textContent).toBe('清单记录：甲课题（未核实）')
  expect(button(`${BOOT}${topic(SOURCE)}`).disabled, '刷新前只读').toBe(true)
  await navigate('文献库')
  expect(host.querySelectorAll(BODY).length, '业务页不开放').toBe(0)
  expect(api.library.list.mock.calls.length).toBe(reads)
  await navigate('设置')
  expect(host.querySelectorAll(BODY).length, '不带业务正文').toBe(0)
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('课题库尚未就绪')
  api.workspaces.list.mockResolvedValue(ok({
    currentId: 'ws-yi', items: [
      { id: 'default', name: '甲课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 5 },
      { id: 'ws-yi', name: '乙课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 1 }
    ]
  }))
  await act(async () => { button(`${BOOT}[aria-label="刷新课题清单"]`).click() })
  expect(
    host.querySelector(`${BOOT}.ws-tree-record`)?.textContent,
    '坏库指针经清单刷新可见'
  ).toBe('清单记录：乙课题（未核实）')
  expect(currentReaderHistoryWorkspaceId()).toBe('default')
  expect(api.library.list.mock.calls.length).toBe(reads)
  expect(button(`${BOOT}${topic(TARGET)}`).disabled, '坏库目标不可点').toBe(true)
  expect(button(`${BOOT}${topic(SOURCE)}`).disabled, '原库可回选').toBe(false)
  switchLibrary.mockResolvedValueOnce(ok({ ok: true }))
  await act(async () => { button(`${BOOT}${topic(SOURCE)}`).click() })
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
    // 离页落点=真实的设置页（从库查看设置不换工作范围）
    await navigate('设置')
    expect(activeView()).toBe('设置')
  } finally {
    await act(async () => { release() })
  }
  expect(activeView()).toBe('设置')
  // 从设置页回文献库：延迟意图不重放，仍停在文献库
  await navigate('文献库')
  expect(activeView()).toBe('文献库')
  await navigate('阅读器')
  expect(await waitFor(() => activeView() === '阅读器')).toBe(true)
  expect(useReaderStore.getState().activeId).toBe('p-a')
})
