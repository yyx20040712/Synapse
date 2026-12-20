// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import {
  activeView, api, armSelectHold, busTotal, clickFolderRow, F_JIA, host, installWorld,
  lastRawScope, MAIN, mountApp, ok, releaseAllGates, releaseSelectHolds, selectCalls,
  selectedFolderIds, stubAppGlobals, unmountApp
} from './active-folder-world'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

const graph = vi.fn()
makeApiStub({
  lineage: { graph },
  notes: { get: vi.fn(async () => ok(null)) },
  ai_sensor: { listByPaper: vi.fn(async () => ok([])) },
  reader: { listAnnotations: vi.fn(async () => ok([])) },
  library: { ...api.library, detail: vi.fn(async () => { throw new Error('详情暂不可用') }) }
})
stubApiEvents({ onFoldersChanged: () => () => undefined })

beforeEach(() => {
  installWorld()
  stubAppGlobals()
  resetReaderHistoryBackendForTests()
  resetLineageSessionsForTests()
  useLineageStore.setState({ folderId: MAIN, status: 'loading', nodes: [], edges: [] })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState({ ...createLibraryStoreInitialState(), detailOpen: false })
})

afterEach(async () => {
  await releaseAllGates()
  await unmountApp()
  resetLineageSessionsForTests()
  vi.unstubAllGlobals()
})

async function click(selector: string) {
  const el = host.querySelector<HTMLElement>(selector)
  if (!el) throw new Error(`未找到目标：${selector}`)
  await act(async () => { el.click() })
}

it.each([[MAIN, 'p-m'], [F_JIA, 'p-a']])('实际侧板从 %s 回库：核实归属后才广播，首读不混列', async (folderId, paperId) => {
  graph.mockResolvedValue(ok({
    nodes: [{ id: 'card', paperId, title: '侧板定位目标', year: 2024, month: 5, slot: 0, x: null, y: null,
      folderId, createdAt: 't', updatedAt: 't' }], edges: []
  }))
  await mountApp()
  if (folderId !== MAIN) await clickFolderRow(folderId)
  // 只构造非首屏偏移。范围、卡片、选中、广播都由真实页面控制。
  act(() => useLibraryStore.setState((s) => ({ query: { ...s.query, offset: 50 } })))
  await click('nav.rail [aria-label="脉络"]')
  expect(host.querySelector('.tl-card')?.textContent).toContain('侧板定位目标')
  await click('.tl-card')
  const target = '[data-testid="card-goto-library"]'
  expect(host.querySelector<HTMLElement>(target)?.title).toBe('在文献库打开所在文件夹并定位')
  const listBefore = api.library.list.mock.calls.length
  const seen: unknown[] = []
  const capture = () => {
    const { query, selectedId } = useLibraryStore.getState()
    seen.push([query.folderScope, query.offset, selectedId])
  }
  window.addEventListener(OPEN_LIBRARY_EVENT, capture)
  armSelectHold()
  try {
    await click(target)
    expect(busTotal()).toBe(0)
    expect(selectCalls().at(-1)?.paperId).toBe(paperId)
    expect(activeView()).toBe('脉络')
    expect(api.library.list.mock.calls.length).toBe(listBefore)
    await releaseSelectHolds()
  } finally {
    window.removeEventListener(OPEN_LIBRARY_EVENT, capture)
  }
  expect(seen).toEqual([[{ kind: 'folder', folderId }, 0, paperId]])
  expect(api.library.list.mock.calls.length).toBe(listBefore + 1)
  expect(lastRawScope()).toEqual({ kind: 'folder', folderId })
  expect(selectedFolderIds()).toEqual([folderId])
  expect(host.querySelectorAll('.lib-row.sel').length).toBe(1)
})

it('主题节点回库在广播前清空旧选中与偏移，不携带篇号，挂载只读一次', async () => {
  graph.mockResolvedValue(ok({
    nodes: [{ id: 'topic', paperId: null, title: '水源地保护', year: 2024, month: 5, slot: 0,
      x: null, y: null, folderId: MAIN, createdAt: 't', updatedAt: 't' }], edges: []
  }))
  await mountApp()
  await click('.lib-row')
  expect(useLibraryStore.getState().selectedId).toBe('p-m')
  // [T6.2] 回库前实据：主题卡原义务=回库零带篇——先断言确曾核 p-m（同夹带篇
  // select 真实发生并落定），次数切片自此起算，只对此后的 select 仍零带篇。
  expect(selectCalls().some((request) => request.paperId === 'p-m'), '回库前确曾核 p-m').toBe(true)
  const verifiedSelects = selectCalls().length
  act(() => useLibraryStore.setState((s) => ({ query: { ...s.query, offset: 50 } })))
  await click('nav.rail [aria-label="脉络"]')
  await click('.tl-card')
  expect(host.querySelector('.tl-card')?.textContent).toContain('水源地保护')
  const seen: unknown[] = []
  const capture = () => {
    const { query, selectedId, pendingFolderId } = useLibraryStore.getState()
    seen.push([query.folderScope, query.offset, selectedId, pendingFolderId])
  }
  window.addEventListener(OPEN_LIBRARY_EVENT, capture)
  try {
    await click('[data-testid="card-goto-library"]')
  } finally {
    window.removeEventListener(OPEN_LIBRARY_EVENT, capture)
  }
  expect(seen).toEqual([[{ kind: 'folder', folderId: MAIN }, 0, null, null]])
  expect(
    selectCalls().slice(verifiedSelects).some((request) => request.paperId !== undefined),
    '回库此后零带篇'
  ).toBe(false)
  expect(api.library.list.mock.calls.length).toBe(2)
  expect(host.querySelectorAll('.lib-row.sel').length).toBe(0)
})
