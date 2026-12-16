// @vitest-environment jsdom
/**
 * W7a renderer 接线测试（F-UNDOHIST-02；W12-E2 02a 翻转——§5.1 row 5）：
 * 真实组件（LibraryPage+删除弹窗）确认/取消两分支、删后回退（列表重载+选中
 * 清空）。无桥安装静默→缺桥独立失败（明确抛）；正常装配（完整桥）后删除流
 * 原语义保留（确认恰一、清选、重载），事件面订退配对，坏帧/无绑定不额外写。
 * 隔离档清除事件的投影收口在 topic-lifecycle-projection.test.ts（G 批）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import type { PaperDetail, PaperSummary } from '../../../src/shared/models/paper'

const stubApi = makeApiStub({
  library: { list: vi.fn(), detail: vi.fn() },
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn(), delete: vi.fn() },
  tags: { list: vi.fn() }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

import { LibraryPage } from '../../../src/renderer/features/library/LibraryPage'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { installTopicLifecycleEvictions, unbindTopicLifecycleEvictions } from '../../../src/renderer/shared/history/topic-lifecycle-client'
import type { TopicHistoryIsolationApi } from '../../../src/shared/history/topic-isolation-surface'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 完整桥夹具（七方法；snapshot/onEvicted 可观察——订退配对与零拉取断言面）。 */
function installFullBridge(): {
  snapshotCalls: () => number
  subscribeCount: () => number
  unsubscribeCount: () => number
  fireEvicted: (raw: unknown) => void
} {
  let snapshotCalls = 0
  let subscribeCount = 0
  let unsubscribeCount = 0
  let forward: ((e: unknown, raw: unknown) => void) | null = null
  const bridge: TopicHistoryIsolationApi = {
    start: async () => { throw new Error('本件不触 start') },
    submit: async () => { throw new Error('本件不触 submit') },
    snapshot: async () => {
      snapshotCalls += 1
      throw new Error('本件不触 snapshot 读')
    },
    acknowledge: async () => { throw new Error('本件不触 acknowledge') },
    cancel: async () => { throw new Error('本件不触 cancel') },
    scopeBoundary: async () => { throw new Error('本件不触 scopeBoundary') },
    onEvicted: (listener) => {
      subscribeCount += 1
      forward = (_e: unknown, raw: unknown) => listener(raw as never)
      return () => {
        unsubscribeCount += 1
        forward = null
      }
    }
  }
  window.apiHistoryIsolation = bridge
  return {
    snapshotCalls: () => snapshotCalls,
    subscribeCount: () => subscribeCount,
    unsubscribeCount: () => unsubscribeCount,
    fireEvicted: (raw: unknown) => forward?.(undefined, raw)
  }
}

function summary(id: string, folderId: string): PaperSummary {
  return {
    id, title: `论文${id}`, authors: [], year: 2024, venue: '', doi: null, tagNames: [],
    annotationCount: 0, noteCount: 0, lastReadPage: 0, addedAt: 't', folderId,
    impactFactor: null, isStarred: false
  }
}

function detailBody(id: string, folderId: string, lineage?: { edgeCount: number }): PaperDetail {
  const { lineage: _drop, ...rest } = summary(id, folderId)
  const d: PaperDetail = {
    ...rest, abstract: '', arxivId: null, source: 'local', enrichStatus: 'pending',
    fileUrl: `app-file://${id}`, fileName: `${id}.pdf`, updatedAt: 't', tags: []
  }
  return lineage === undefined ? d : { ...d, lineage: { year: 2024, month: null, edgeCount: lineage.edgeCount } }
}

let listNow: PaperSummary[] = []
let root: Root | null = null
let host: HTMLDivElement | null = null

async function render(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<LibraryPage />)
  })
  await settle()
}

async function settle(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function row(id: string): HTMLElement | undefined {
  return [...(host?.querySelectorAll<HTMLElement>('.lib-row') ?? [])].find(
    (r) => r.querySelector('.lib-r-title')?.textContent === `论文${id}`
  )
}

function dialogButton(label: string): HTMLButtonElement | undefined {
  return [...(host?.querySelectorAll<HTMLButtonElement>('[role="dialog"] button') ?? [])].find(
    (b) => (b.textContent ?? '').trim() === label
  )
}

async function clickDeleteMenu(id: string): Promise<void> {
  const r = row(id)
  if (r === undefined) throw new Error(`行缺失：${id}`)
  await act(async () => {
    r.dispatchEvent(new MouseEvent('contextmenu', { clientX: 220, clientY: 160, bubbles: true, cancelable: true }))
  })
  const item = [...(host?.querySelectorAll<HTMLButtonElement>('[data-testid="paper-row-menu"] button') ?? [])].find(
    (b) => (b.textContent ?? '').trim() === '删除文献'
  )
  if (item === undefined) throw new Error('菜单删除项缺失')
  await act(async () => {
    item.click()
  })
  await settle()
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined
  vi.clearAllMocks()
  delete window.apiHistoryIsolation
  listNow = [summary('p1', 'f-1'), summary('p2', '__main__')]
  stubApi.library.list.mockImplementation(async () => ({ ok: true, data: { items: listNow, total: listNow.length } }))
  stubApi.library.detail.mockImplementation(async (q: { paperId: string }) => ({
    ok: true, data: detailBody(q.paperId, 'f-1', q.paperId === 'p1' ? { edgeCount: 3 } : undefined)
  }))
  stubApi.folders.list.mockResolvedValue({
    ok: true, data: [{ id: '__main__', name: '主图', position: 0, paperCount: 1 }, { id: 'f-1', name: '调研计划', position: 1, paperCount: 1 }]
  })
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.papers.delete.mockResolvedValue({ ok: true, data: { ok: true } })
  useLibraryStore.setState({
    papers: listNow, total: listNow.length, selectedId: null,
    query: { sort: 'added_desc', offset: 0, limit: 50 }, loading: false, error: null
  })
})

afterEach(async () => {
  unbindTopicLifecycleEvictions()
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('W7a 删除入口 renderer 面（缺桥独立失败＋正常装配删除流）', () => {
  it('缺桥：lifecycle 安装明确抛（静默零订阅退役）、零订阅', () => {
    expect(window.apiHistoryIsolation).toBeUndefined()
    expect(() => installTopicLifecycleEvictions()).toThrow('课题历史隔离传输不可用')
    expect(window.apiHistoryIsolation).toBeUndefined()
  })

  it('正常装配后：确认→delete 恰一+删后回退（列表重载+被删选中清空）；事件面订退配对', async () => {
    const bridge = installFullBridge()
    installTopicLifecycleEvictions()
    expect(bridge.subscribeCount()).toBe(1)
    await render()
    await act(async () => {
      useLibraryStore.setState({ selectedId: 'p1' })
    })
    await clickDeleteMenu('p1')
    expect(host?.querySelector('[role="dialog"]')).not.toBeNull()
    // 确认后列表重载为无 p1 的真值（删后回退）
    listNow = [summary('p2', '__main__')]
    await act(async () => {
      dialogButton('删除文献')!.click()
    })
    await settle()
    expect(stubApi.papers.delete).toHaveBeenCalledWith({ paperId: 'p1' })
    expect(useLibraryStore.getState().selectedId).toBeNull()
    expect(stubApi.library.list.mock.calls.length).toBeGreaterThan(0)
    // 订退成对：退订恰一次释放同一条订阅
    unbindTopicLifecycleEvictions()
    expect(bridge.unsubscribeCount()).toBe(1)
  })

  it('坏帧/未绑定：事件到达零拉取零写（库面/删除面零额外动作）', async () => {
    const bridge = installFullBridge()
    installTopicLifecycleEvictions()
    await render()
    const listCallsBefore = stubApi.library.list.mock.calls.length
    bridge.fireEvicted({ broken: true })
    bridge.fireEvicted({ generation: 'gen-x:1', version: 9 }) // 未绑定会话（无 start）
    await settle()
    expect(bridge.snapshotCalls()).toBe(0)
    expect(stubApi.library.list.mock.calls.length).toBe(listCallsBefore)
    expect(stubApi.papers.delete).not.toHaveBeenCalled()
  })

  it('取消→零 delete 调用+弹窗关闭（删除确认窗不驱动任何失效动作）', async () => {
    installFullBridge()
    installTopicLifecycleEvictions()
    await render()
    await clickDeleteMenu('p1')
    expect(host?.querySelector('[role="dialog"]')).not.toBeNull()
    const listCallsBefore = stubApi.library.list.mock.calls.length
    await act(async () => {
      dialogButton('取消')!.click()
    })
    await settle()
    expect(stubApi.papers.delete).not.toHaveBeenCalled()
    expect(host?.querySelector('[role="dialog"]')).toBeNull()
    expect(stubApi.library.list.mock.calls.length).toBe(listCallsBefore)
  })
})
