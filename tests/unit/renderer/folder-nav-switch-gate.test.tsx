// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6a] FolderNav 定稿门隔离档组件合约（复审条件 C2——既有
 * folder-nav.test.tsx 零改全绿；隔离档新用例一律新建独立文件，本文件文件级
 * vi.mock(isolation-build)=true＋桥桩＋backend=reader）。
 *
 * 锁面（计划 §2 验收）：三个 FolderNav 用户点（行点击/「全部文献」/右键「在
 * 脉络图中打开」）无凭证被拦——toastStoreSpy 恰一次 W6a 文案、lastPatch null、
 * 零 IPC 零 OPEN_LINEAGE_EVENT；第四点（LineagePage handleCardGotoLibrary）
 * 归 lineage-switch-gate.test.tsx（N6——挂载面不同文件）。豁免与内部收口
 * 零拦（F3——豁免证词全部使用隔离档新用例）：同夹重选放行、useFolderDelete
 * 删夹回退与 folders.changed 选中夹消失回退零 toast。观测面=lastPatch+计数
 * （folder-nav 夹具不驱动 library.store——store 级断言归
 * library-store-switch-gate.test.tsx 真实 store 夹具，F5a）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'

type Folder = { id: string; name: string; position: number; paperCount: number }
const folder = (id: string, name: string, paperCount = 0): Folder => ({
  id,
  name,
  position: 0,
  paperCount
})

let foldersNow: Folder[] = [folder('__main__', '主图', 2), folder('f-1', '调研计划', 1), folder('f-2', '另一领域', 0)]
const stubApi = makeApiStub({
  library: { list: vi.fn() },
  folders: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), delete: vi.fn() },
  lineage: { graph: vi.fn() }
})

let fireFoldersChanged: () => void = () => undefined
stubApiEvents({
  onFoldersChanged: (cb: () => void) => {
    fireFoldersChanged = () => cb()
    return () => undefined
  }
})

import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { FolderNav } from '../../../src/renderer/features/library/FolderNav'
import { OPEN_LINEAGE_EVENT } from '../../../src/renderer/shared/open-lineage-bus'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { makeTab } from '../../utils/factories'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import type { LibraryQuery } from '../../../src/shared/models/paper'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const W6A_TEXT = TOPIC_SWITCH_FINALIZE_REQUIRED

let root: Root | null = null
let host: HTMLDivElement | null = null
let lastPatch: Partial<LibraryQuery> | null = null
let mutatedCalls = 0

const BASE_QUERY: LibraryQuery = { sort: 'added_desc', offset: 0, limit: 50 }

async function render(query: LibraryQuery = BASE_QUERY): Promise<void> {
  lastPatch = null
  await act(async () => {
    root?.render(
      <FolderNav
        query={query}
        onChange={(patch) => {
          lastPatch = patch
        }}
        onMutated={() => {
          mutatedCalls += 1
        }}
      />
    )
  })
  await settle()
}

async function settle(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function navRow(label: string): HTMLButtonElement | undefined {
  return [...(host?.querySelectorAll<HTMLButtonElement>('.lib-fn-row') ?? [])].find((b) =>
    (b.textContent ?? '').startsWith(label)
  )
}

function menuButton(label: string): HTMLButtonElement | undefined {
  return [...(host?.querySelectorAll<HTMLButtonElement>('[data-testid="folder-menu"] button') ?? [])].find(
    (b) => (b.textContent ?? '').includes(label)
  )
}

async function click(el: HTMLElement | undefined): Promise<void> {
  expect(el).toBeDefined()
  await act(async () => {
    el!.click()
  })
}

function rightClick(el: HTMLElement | undefined): void {
  expect(el).toBeDefined()
  act(() => {
    el!.dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 210, clientY: 160, bubbles: true, cancelable: true })
    )
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.library.list.mockReset()
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 1 } })
  stubApi.folders.list.mockReset()
  stubApi.folders.delete.mockReset()
  stubApi.lineage.graph.mockReset()
  foldersNow = [folder('__main__', '主图', 2), folder('f-1', '调研计划', 1), folder('f-2', '另一领域', 0)]
  stubApi.folders.list.mockImplementation(async () => ({ ok: true, data: foldersNow }))
  stubApi.lineage.graph.mockResolvedValue({
    ok: true,
    data: { nodes: [], edges: [], paperMetrics: {}, lineTypes: [], pubNos: {} }
  })
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: null as never } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  // 裁决 13：blocked 判定前提=课题有可定稿对象——seed 一个 reader tab（空课题走豁免直 pass）
  resetTabLanes()
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-w6a-blk': makeTab('p-w6a-blk', { instanceId: 'i1', editRevision: 0 } as never) },
    order: [...s.order, 'p-w6a-blk'],
    activeId: 'p-w6a-blk'
  }))
  toastStoreSpy.mockClear()
  mutatedCalls = 0
  useImportBusyStore.getState().setBusy(false)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  resetLineageSessionsForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W6a 隔离档三个 FolderNav 用户点被拦（无凭证——计划 §2 验收 #1）', () => {
  it('点文件夹行：零 toast 文案恰一次、lastPatch null、零 folders/library IPC', async () => {
    await render(BASE_QUERY)
    const listCalls = stubApi.folders.list.mock.calls.length
    await click(navRow('调研计划'))
    expect(lastPatch).toBeNull()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
    expect(stubApi.folders.list.mock.calls.length).toBe(listCalls)
    expect(stubApi.library.list).not.toHaveBeenCalled()
  })

  it('点「全部文献」（scope=f-1 异值）：lastPatch null+toast（同值豁免见豁免组）', async () => {
    await render({ ...BASE_QUERY, folderScope: { kind: 'folder', folderId: 'f-1' } })
    await click(navRow('全部文献'))
    expect(lastPatch).toBeNull()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
  })

  it('右键「在脉络图中打开」：菜单关闭保留（交互反馈非数据面）+零 onChange 零 OPEN_LINEAGE_EVENT', async () => {
    const seen: string[] = []
    const listener = (): void => {
      seen.push('fired')
    }
    window.addEventListener(OPEN_LINEAGE_EVENT, listener)
    try {
      await render(BASE_QUERY)
      rightClick(navRow('调研计划'))
      await click(menuButton('在脉络图中打开'))
      await settle()
      expect(lastPatch).toBeNull()
      expect(seen, 'open-lineage 总线不派发（零 requestOpenLineage）').toEqual([])
      expect(host?.querySelector('[data-testid="folder-menu"]'), '菜单关闭=交互反馈保留').toBeNull()
      expect(toastStoreSpy).toHaveBeenCalledTimes(1)
      expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
    } finally {
      window.removeEventListener(OPEN_LINEAGE_EVENT, listener)
    }
  })

  it('裁决 12 组合预检：同夹异图右键被拦（目标图≠当前活动图——scope 同值不豁免）', async () => {
    const seen: string[] = []
    const listener = (): void => {
      seen.push('fired')
    }
    window.addEventListener(OPEN_LINEAGE_EVENT, listener)
    try {
      await render({ ...BASE_QUERY, folderScope: { kind: 'folder', folderId: 'f-1' } })
      // 图与库 scope 分叉：当前活动图=f-2（picker 已切），库筛选=f-1——右键 f-1 行
      // 的本次导航终态=同夹但换图（f-1≠f-2）→组合预检拦截（v2 纯值级键会误放行）
      await act(async () => {
        lineageRegistry.ensure('f-2')
        lineageRegistry.activate('f-2')
      })
      rightClick(navRow('调研计划'))
      await click(menuButton('在脉络图中打开'))
      await settle()
      expect(lastPatch, '零 onChange（不清选中不切 scope）').toBeNull()
      expect(seen, '零 requestOpenLineage（零导航零视图切换）').toEqual([])
      expect(toastStoreSpy).toHaveBeenCalledTimes(1)
      expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
    } finally {
      window.removeEventListener(OPEN_LINEAGE_EVENT, listener)
    }
  })

  it('裁决 12 组合豁免：同图且同夹右键放行（两维度均同值→原语义零触）', async () => {
    const seen: string[] = []
    const listener = (): void => {
      seen.push('fired')
    }
    window.addEventListener(OPEN_LINEAGE_EVENT, listener)
    try {
      // 前提：活动会话 f-2 ready+needsReload=0（同图短路态）——放行后挂载效应零门零 IPC
      await act(async () => {
        const entry = lineageRegistry.ensure('f-2')
        entry.data.status = 'ready'
        entry.data.needsReload = false
        lineageRegistry.activate('f-2')
      })
      await render({ ...BASE_QUERY, folderScope: { kind: 'folder', folderId: 'f-2' } })
      rightClick(navRow('另一领域'))
      await click(menuButton('在脉络图中打开'))
      await settle()
      expect(lastPatch).toEqual({ folderScope: { kind: 'folder', folderId: 'f-2' } })
      expect(seen.length, '同图同夹→放行（requestOpenLineage 照常）').toBe(1)
      expect(toastStoreSpy).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener(OPEN_LINEAGE_EVENT, listener)
    }
  })
})

describe('W6a 隔离档豁免与内部收口零拦（F3——隔离档零 toast 用例）', () => {
  it('同夹重选（验收 #5）：零 toast 零拦截，onChange 原语义执行（lastPatch=folderScope 同值）', async () => {
    await render({ ...BASE_QUERY, folderScope: { kind: 'folder', folderId: 'f-1' } })
    await click(navRow('调研计划'))
    expect(lastPatch).toEqual({ folderScope: { kind: 'folder', folderId: 'f-1' } })
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('useFolderDelete 删当前选中夹回退（内部收口——验收 #7）：零 toast、onChange 照常回退全部文献', async () => {
    foldersNow = [folder('__main__', '主图', 2), folder('f-1', '调研计划', 0)]
    await render({ ...BASE_QUERY, folderScope: { kind: 'folder', folderId: 'f-1' } })
    stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
    stubApi.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    foldersNow = [folder('__main__', '主图', 2)]
    rightClick(navRow('调研计划'))
    await click(menuButton('删除文件夹'))
    await settle()
    expect(stubApi.folders.delete).toHaveBeenCalledWith({ id: 'f-1' })
    expect(lastPatch).toEqual({ folderScope: undefined })
    expect(toastStoreSpy, '内部收口回退不消费门').not.toHaveBeenCalled()
  })

  it('folders.changed 选中夹消失回退（内部收口——验收 #7）：零 toast、onChange 照常', async () => {
    await render({ ...BASE_QUERY, folderScope: { kind: 'folder', folderId: 'f-1' } })
    foldersNow = [folder('__main__', '主图', 2)]
    await act(async () => {
      fireFoldersChanged()
    })
    await settle()
    expect(lastPatch).toEqual({ folderScope: undefined })
    expect(mutatedCalls, '回退照常联动 onMutated（内部收口语义零触）').toBeGreaterThan(0)
    expect(toastStoreSpy, '消失回退不消费门').not.toHaveBeenCalled()
  })

  it('全部文献同值重选零门（验收 #7——onChange 直达；真实搜索路径=library-store-switch-gate FilterBar 例）', async () => {
    await render(BASE_QUERY)
    // FolderNav 自身只发 folderScope patch；本例锁 folderScope undefined→undefined
    // 同值重选走同值豁免——门零触、onChange 原语义直达
    await click(navRow('全部文献'))
    expect(lastPatch).toEqual({ folderScope: undefined })
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})
