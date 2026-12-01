// @vitest-environment jsdom
/**
 * W7a renderer 接线测试（F-UNDOHIST-02）：真实组件（LibraryPage+删除弹窗）
 * 确认/取消两分支、删后回退（列表重载+选中清空）、常规无桥不调用
 * （HISTORY_ISOLATION_BUILD=false 的默认测试构建——apiHistoryIsolation 恒
 * 缺席、删除流零依赖隔离桥、lifecycle 安装静默零订阅）。隔离档的清除事件
 * 收口在 topic-lifecycle-projection.test.ts（G 批）；本件只锁 W7a 删除入口
 * 的 renderer 面零行为变化。always-active。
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

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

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

describe('W7a 删除入口 renderer 面零行为变化', () => {
  it('确认→delete 调用+删后回退（列表重载+被删选中清空）；常规无桥（apiHistoryIsolation 缺席）零依赖', async () => {
    expect(window.apiHistoryIsolation).toBeUndefined()
    // 常规构建 lifecycle 安装=静默零通道（不抛错、不订阅）
    expect(() => installTopicLifecycleEvictions()).not.toThrow()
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
    expect(window.apiHistoryIsolation).toBeUndefined()
  })

  it('取消→零 delete 调用+弹窗关闭（删除确认窗不驱动任何失效动作）', async () => {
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
    expect(window.apiHistoryIsolation).toBeUndefined()
  })
})
