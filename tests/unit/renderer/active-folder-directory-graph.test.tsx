// @vitest-environment jsdom
/** [UI01] 用文献库目录和侧栏进入图页。只观察已核范围、实际命令与页面正文，
 * 不从图内菜单操作或读取图名。主图已改名为「总览」，且不是清单首项。 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import {
  activeView, api, armResolveHold, armSelectHold, busTotal, CATALOG, clickFolderRow, currentCtx, C_TITLE, D_TITLE,
  fail, fallbackAfterCurrentDelete, folderRow, folderRowIds, F_BING, F_JIA, F_YI, GEN, host, installWorld, JIA_TITLES,
  listScopes, MAIN, mountApp, ok, releaseAllGates, releaseResolveHold, releaseSelectHolds, resolveCalls, rowTitles,
  selectCalls, selectedFolderIds, stubAppGlobals, unmountApp, WS_ID
} from './active-folder-world'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { publishGraphWork } from './folder-finalize-work-fixture'
import { noteDraftSnapshot, setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import * as finalize from '../../../src/renderer/app/topic-finalize/finalize-coordinator'

const cards: Record<string, [string, string]> = {
  [MAIN]: ['p-m', '总览导言'], [F_JIA]: ['p-a', JIA_TITLES[0]],
  [F_YI]: ['p-c', C_TITLE], [F_BING]: ['p-d', D_TITLE]
}
const graph = vi.fn(async ({ folderId }: { folderId: string }) => {
  const [paperId, title] = cards[folderId]!
  return ok({ nodes: [{ id: `n-${paperId}`, folderId, paperId, title, year: 2024, month: 9,
    slot: 0, x: null, y: null, createdAt: 't', updatedAt: 't' }], edges: [] })
})
const changed = new Set<() => void>()
makeApiStub({ lineage: { graph } })
stubApiEvents({ onFoldersChanged(fn: () => void) { changed.add(fn); return () => changed.delete(fn) } })

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  resetLineageSessionsForTests()
  useLineageStore.setState({ folderId: MAIN, status: 'loading', nodes: [], edges: [] })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
  await mountApp()
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  resetLineageSessionsForTests()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const graphReads = () => graph.mock.calls.map(([r]) => r.folderId)
const folderPath = () => host.querySelector('.workspace-path span:last-child')?.textContent
const graphTitle = () => host.querySelector('[data-testid="lineage-graph-title"]')?.textContent

function button(selector: string): HTMLButtonElement {
  const el = host.querySelector<HTMLButtonElement>(selector)
  if (!el) throw new Error(`缺少入口：${selector}`)
  return el
}

async function view(name: '脉络' | '文献库') {
  await act(async () => { button(`nav.rail [aria-label="${name}"]`).click() })
  expect(activeView()).toBe(name)
}

async function enterGraph(id: string) {
  const row = folderRow(id)
  if (!row) throw new Error(`目录缺少 ${id}`)
  await act(async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
  const menu = host.querySelector('[data-testid="folder-menu"]')
  const action = [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])]
    .find((item) => item.textContent?.trim() === '在脉络图中打开')
  if (!action) throw new Error('缺少进图命令')
  await act(async () => { action.click() })
  expect(host.querySelector('[data-testid="folder-menu"]') === null).toBe(true)
}

async function visitMain() {
  await view('脉络')
  expect(graphTitle()).toBe('总览')
  expect(host.querySelector('.tl-card')?.textContent).toContain('总览导言')
  await view('文献库')
  expect(selectedFolderIds()).toEqual([MAIN])
}

it('目录连续指定乙图和丙图：以乙的新序号继续，只有丙广播、激活和显示', async () => {
  await visitMain()
  const activate = vi.spyOn(lineageRegistry, 'activate')
  const published: string[] = []
  const off = useLibraryStore.subscribe(({ ctx }, prev) => {
    if (ctx && ctx.folderId !== prev.ctx?.folderId) published.push(ctx.folderId)
  })
  try {
    armSelectHold()
    await enterGraph(F_YI)
    expect(currentCtx().folderId).toBe(F_YI)
    await enterGraph(F_BING)
    expect(selectCalls()).toHaveLength(1)
    expect(busTotal()).toBe(0)
    expect(activeView()).toBe('文献库')
    expect(selectedFolderIds()).toEqual([MAIN])
    expect(activate.mock.calls.length).toBe(0)
    expect(graphReads()).toEqual([MAIN])
    await releaseSelectHolds()
    expect(selectCalls()).toEqual([
      { kind: 'select', expected: { workspaceId: WS_ID, generation: GEN, folderId: MAIN, folderEpoch: 0 }, targetFolderId: F_YI },
      { kind: 'select', expected: { workspaceId: WS_ID, generation: GEN, folderId: F_YI, folderEpoch: 1 }, targetFolderId: F_BING }
    ])
    expect(published).toEqual([F_BING])
    expect(busTotal()).toBe(1)
    expect(activate.mock.calls.map(([id]) => id)).toEqual([F_BING])
    expect(graphReads()).toEqual([MAIN, F_BING])
    expect(listScopes()).not.toContain(F_YI)
    expect(activeView()).toBe('脉络')
    expect(folderPath()).toBe('丙')
    expect(graphTitle()).toBe('丙')
    expect(host.querySelector('.tl-card')?.textContent).toContain(D_TITLE)
    expect(host.textContent).not.toContain(C_TITLE)
    await view('文献库')
    expect(selectedFolderIds()).toEqual([F_BING])
    expect(rowTitles()).toEqual([D_TITLE])
  } finally {
    off()
  }
})

it('目录选乙尚未回执时侧栏回图：原图按钮和 Ctrl+S 不定稿；乙图就绪无工作仍原生禁用，有工作两路可用', async () => {
  await visitMain()
  const save = vi.spyOn(finalize, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
  const saveButton = () => button('[data-testid="lineage-save-btn"]')
  const ctrlS = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }))
  armSelectHold()
  await clickFolderRow(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  await view('脉络')
  expect(graphTitle()).toBe('总览')
  expect(graphReads()).toEqual([MAIN])
  expect(saveButton().disabled).toBe(true)
  act(() => { saveButton().click(); ctrlS() })
  expect(save.mock.calls.length).toBe(0)
  await releaseSelectHolds()
  expect(graphReads()).toEqual([MAIN, F_YI])
  expect(graphTitle()).toBe('乙')
  expect(folderPath()).toBe('乙')
  expect(host.querySelector('.tl-card')?.textContent).toContain(C_TITLE)
  expect(save.mock.calls.length).toBe(0)
  // [RW4/V08h] 拒切解除、乙图就绪：范围恢复，但只读就绪无工作＝原生禁用、零发令
  expect(saveButton().disabled, '乙图就绪且无工作：原生禁用').toBe(true)
  act(() => { saveButton().click(); ctrlS() })
  expect(save.mock.calls.length).toBe(0)
  // 真实图修改工作到达（按原会话发布）：主钮与 Ctrl+S 两路均可用
  publishGraphWork(F_YI)
  expect(saveButton().disabled, '有图修改工作：可用').toBe(false)
  act(() => { saveButton().click() })
  expect(save.mock.calls.length).toBe(1)
  act(() => { ctrlS() })
  expect(save.mock.calls.length).toBe(2)
})

it.each([false, true])('目录选乙还未返回时看图再回库：只读最终夹一次，回库后另选丙=%s', async (selectAgain) => {
  await visitMain()
  armSelectHold()
  await enterGraph(F_YI)
  expect(currentCtx().folderId).toBe(F_YI)
  const before = listScopes().length
  await view('脉络')
  expect(graphTitle()).toBe('总览')
  await view('文献库')
  if (selectAgain) await clickFolderRow(F_BING)
  expect(listScopes()).toHaveLength(before)
  await releaseSelectHolds()
  const folder = selectAgain ? F_BING : F_YI
  expect(listScopes().slice(before)).toEqual([folder])
  expect(selectedFolderIds()).toEqual([folder])
  expect(rowTitles()).toEqual([selectAgain ? D_TITLE : C_TITLE])
  expect(activeView()).toBe('文献库')
  expect(graphReads()).toEqual([MAIN])
  expect(busTotal()).toBe(0)
})

it('目录进甲图后改名：图名、只读路径和回库行名同步，不换夹', async () => {
  await enterGraph(F_JIA)
  expect(graphTitle()).toBe('甲')
  const source = currentCtx()
  api.folders.list.mockResolvedValue(ok(CATALOG.map((f) => f.id === F_JIA ? { ...f, name: '甲上游' } : f)))
  await act(async () => { for (const fn of [...changed]) fn() })
  expect(graphTitle()).toBe('甲上游')
  expect(folderPath()).toBe('甲上游')
  expect(useLibraryStore.getState().ctx).toEqual(source)
  await view('文献库')
  expect(selectedFolderIds()).toEqual([F_JIA])
  expect(folderRow(F_JIA)?.textContent).toContain('甲上游')
  expect(selectCalls()).toHaveLength(1)
})

it('目录进甲图后收到删夹通知：实核回退总览，不提交替代选择，主图只重读一次', async () => {
  await visitMain()
  await enterGraph(F_JIA)
  expect(graphTitle()).toBe('甲')
  const checks = resolveCalls().length
  const reads = graphReads().length
  // App 先按通知核夹，目录随后落定。分开交付才能区分通知重核和清单缺夹重核。
  const catalog = deferred()
  api.folders.list.mockImplementation(async () => {
    await catalog.promise
    return ok(CATALOG.filter((f) => f.id !== F_JIA))
  })
  fallbackAfterCurrentDelete()
  try {
    await act(async () => { for (const fn of [...changed]) fn() })
    expect(resolveCalls()).toHaveLength(checks + 1)
    expect(useLibraryStore.getState().ctx?.folderId).toBe(MAIN)
    expect(lineageRegistry.entry(F_JIA) !== undefined).toBe(true)
  } finally {
    await act(async () => { catalog.release() })
  }
  expect(resolveCalls()).toHaveLength(checks + 1)
  expect(selectCalls()).toHaveLength(1)
  expect(useLibraryStore.getState().ctx).toEqual({ workspaceId: WS_ID, generation: GEN, folderId: MAIN, folderEpoch: 2 })
  expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN })
  expect(graphReads().slice(reads).filter((id) => id === MAIN)).toEqual([MAIN])
  expect(lineageRegistry.entry(F_JIA) === undefined).toBe(true)
  expect(graphTitle()).toBe('总览')
  expect(folderPath()).toBe('总览')
  expect(host.querySelector('.tl-card')?.textContent).toContain('总览导言')
})

it('目录仍有甲时回图：图页首拉发现缺甲，核实前不清会话，核实后只显示驻留主图', async () => {
  await visitMain()
  await enterGraph(F_JIA)
  await view('文献库')
  expect(selectedFolderIds()).toEqual([F_JIA])
  const original = lineageRegistry.entry(F_JIA)
  if (!original) throw new Error('未建立甲图会话')
  const lists = api.folders.list.mock.calls.length
  const checks = resolveCalls().length
  const source = currentCtx()
  api.folders.list.mockResolvedValue(ok(CATALOG.filter((f) => f.id !== F_JIA)))
  fallbackAfterCurrentDelete()
  armResolveHold()
  try {
    await view('脉络')
    expect(api.folders.list.mock.calls.length).toBe(lists + 1)
    expect(resolveCalls()).toHaveLength(checks + 1)
    expect(useLibraryStore.getState().ctx).toEqual(source)
    expect(lineageRegistry.entry(F_JIA) === original).toBe(true)
    expect(lineageRegistry.activeFolder()).toBe(F_JIA)
    expect(selectCalls()).toHaveLength(1)
  } finally {
    await releaseResolveHold()
  }
  expect(useLibraryStore.getState().ctx).toEqual({ ...source, folderId: MAIN, folderEpoch: 2 })
  expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN })
  expect(lineageRegistry.entry(F_JIA) === undefined).toBe(true)
  expect(lineageRegistry.activeFolder()).toBe(MAIN)
  expect(graphTitle()).toBe('总览')
  expect(host.querySelector('.tl-card')?.textContent).toContain('总览导言')
  expect(api.folders.list.mock.calls.length).toBe(lists + 1)
  expect(resolveCalls()).toHaveLength(checks + 1)
  expect(selectCalls()).toHaveLength(1)
  expect(graphReads()).toEqual([MAIN, F_JIA])
})

// [B4 L2 E4] 不发送 folders.changed。清单与主端回执分开控制；单独缺行不证明删除。
async function missingOnReturn() {
  await visitMain()
  await enterGraph(F_JIA)
  expect(graphTitle()).toBe('甲')
  expect(graphReads()).toEqual([MAIN, F_JIA])
  const original = lineageRegistry.entry(F_JIA)
  if (!original) throw new Error('未建立甲图会话')
  api.folders.list.mockResolvedValue(ok(CATALOG.filter((f) => f.id !== F_JIA)))
  return {
    original, checks: resolveCalls().length, lists: api.folders.list.mock.calls.length,
    source: currentCtx(), selects: selectCalls().length
  }
}

it('无通知删甲后回库：新清单只读一次，重核前不清原图，核成即处置且不重取驻留主图', async () => {
  const before = await missingOnReturn()
  fallbackAfterCurrentDelete()
  armResolveHold()
  await view('文献库')
  expect(api.folders.list.mock.calls.length).toBe(before.lists + 1)
  expect(folderRowIds()).toEqual([MAIN, F_YI, F_BING])
  expect(resolveCalls()).toHaveLength(before.checks + 1)
  expect(useLibraryStore.getState().ctx).toEqual(before.source)
  expect(lineageRegistry.entry(F_JIA) === before.original).toBe(true)
  expect(lineageRegistry.activeFolder()).toBe(F_JIA)
  expect(selectCalls()).toHaveLength(before.selects)
  await releaseResolveHold()
  expect(useLibraryStore.getState().ctx).toEqual({ ...before.source, folderId: MAIN, folderEpoch: 2 })
  expect(selectedFolderIds()).toEqual([MAIN])
  expect(rowTitles()).toEqual(['总览导言'])
  expect(lineageRegistry.entry(F_JIA) === undefined).toBe(true)
  expect(lineageRegistry.activeFolder()).toBe(MAIN)
  expect(resolveCalls()).toHaveLength(before.checks + 1)
  expect(selectCalls()).toHaveLength(before.selects)
  expect(api.folders.list.mock.calls.length).toBe(before.lists + 1)
  expect(graphReads()).toEqual([MAIN, F_JIA])
  await view('脉络')
  expect(graphTitle()).toBe('总览')
  expect(host.querySelector('.tl-card')?.textContent).toContain('总览导言')
  expect(graphReads()).toEqual([MAIN, F_JIA])
})

it('回库首读失败不消费缺夹检查，点目录重试后按实库保留仍在的甲图', async () => {
  const before = await missingOnReturn()
  api.folders.list.mockResolvedValueOnce(fail('本次目录未读到'))
  await view('文献库')
  expect(host.querySelector('.directory-load-error')?.textContent).toContain('本次目录未读到')
  expect(resolveCalls()).toHaveLength(before.checks)
  expect(selectedFolderIds()).toEqual([F_JIA])
  await act(async () => { button('.directory-load-error button').click() })
  expect(folderRowIds()).not.toContain(F_JIA)
  expect(resolveCalls()).toHaveLength(before.checks + 1)
  expect(useLibraryStore.getState().ctx).toEqual(before.source)
  expect(lineageRegistry.entry(F_JIA) === before.original).toBe(true)
  expect(graphReads()).toEqual([MAIN, F_JIA])
  expect(rowTitles()).toEqual(JIA_TITLES)
})

it('回库缺甲且核夹失败：保留原图，点重试确认删除后才清会话，不预读未访问的主图', async () => {
  await enterGraph(F_JIA)
  expect(graphTitle()).toBe('甲')
  const source = currentCtx()
  const original = lineageRegistry.entry(F_JIA)
  expect(original !== undefined).toBe(true)
  const checks = resolveCalls().length
  api.folders.list.mockResolvedValue(ok(CATALOG.filter((f) => f.id !== F_JIA)))
  api.workspaces.folderContext.mockResolvedValueOnce(fail('无法确认甲是否存在'))
  await view('文献库')
  expect(resolveCalls()).toHaveLength(checks + 1)
  expect(host.querySelector('.workspace-boot-error')?.textContent ?? '').toContain('无法确认甲是否存在')
  expect(useLibraryStore.getState().ctx).toEqual(source)
  expect(lineageRegistry.entry(F_JIA) === original).toBe(true)
  expect(graphReads()).toEqual([F_JIA])
  fallbackAfterCurrentDelete()
  await act(async () => { button('.ws-retry').click() })
  expect(resolveCalls()).toHaveLength(checks + 2)
  expect(selectCalls()).toHaveLength(1)
  expect(lineageRegistry.entry(F_JIA) === undefined).toBe(true)
  expect(selectedFolderIds()).toEqual([MAIN])
  expect(rowTitles()).toEqual(['总览导言'])
  expect(graphReads()).toEqual([F_JIA])
  await view('脉络')
  expect(graphReads()).toEqual([F_JIA, MAIN])
  expect(host.querySelector('.tl-card')?.textContent).toContain('总览导言')
})

it('目录暂缺甲，重核期间主动选总览：按甲的原序号选走，不能把切换当删除', async () => {
  const before = await missingOnReturn()
  armResolveHold()
  await view('文献库')
  expect(resolveCalls()).toHaveLength(before.checks + 1)
  await clickFolderRow(MAIN)
  expect(selectCalls()).toHaveLength(before.selects)
  await releaseResolveHold()
  expect(selectCalls().slice(before.selects)).toEqual([{ kind: 'select', expected: before.source, targetFolderId: MAIN }])
  expect(selectedFolderIds()).toEqual([MAIN])
  expect(rowTitles()).toEqual(['总览导言'])
  expect(lineageRegistry.entry(F_JIA) === before.original).toBe(true)
  expect(graphReads()).toEqual([MAIN, F_JIA])
})

it('无通知删甲且原稿未决：重核回总览也不能清掉原会话或把稿投给主图', async () => {
  const before = await missingOnReturn()
  fallbackAfterCurrentDelete()
  armResolveHold()
  await view('文献库')
  expect(resolveCalls()).toHaveLength(before.checks + 1)
  // 在会话处置边界构造尚未交付的来源稿，不把库页当作可以输入图笔记的入口。
  const draft = { noteId: 'memo', text: '甲图未交付正文' }
  try {
    act(() => { setNoteDraftSnapshot(draft) })
    await releaseResolveHold()
    expect(selectedFolderIds()).toEqual([MAIN])
    expect(lineageRegistry.entry(F_JIA) === before.original).toBe(true)
    expect(lineageRegistry.activeFolder()).toBe(F_JIA)
    expect(noteDraftSnapshot()).toEqual(draft)
    expect(graphReads()).toEqual([MAIN, F_JIA])
  } finally {
    act(() => { setNoteDraftSnapshot(null) })
  }
})
