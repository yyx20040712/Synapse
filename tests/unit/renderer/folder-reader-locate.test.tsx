// @vitest-environment jsdom
/**
 * [T6.2] folder-reader 等强组④：定位/打开的先核准（renderer-plan §6 行③ reader 侧；
 * anchor-locate 跨视图打开链的承接观察点——INV-20 三层防线语义零变，仅加核准门）。
 *
 * 锁点（旧行为先红）：
 * - 跨夹 ready 签定位：核准（目标=签自身 folderId）前零激活零设页；entered 后
 *   才按原三层防线 exact/page/paper；blocked 返回 paper 且留在原签；
 * - 无提示缺签不猜：absent tab 无 folderId → 不发打开请求、零广播、'paper'；
 * - error 旧签重试：waitOpen 重发携带 tab.folderId 身份（经核准链重开）；
 * - 历史定位不重开：dispatchReaderHistoryLocate 对已关/关闭中/error 实例零请求；
 *   仍在场的实例经核准链落地（闩锁+已核准事件）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NavigationResult, PaperNavigation } from '../../../src/renderer/app/folder-navigation'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'

makeApiStub({
  reader: {
    // open 挂起不回（本组观察 loading 准备与身份，不观察装载完成；后到定位链不依赖装载）
    open: vi.fn(() => new Promise<never>(() => undefined)),
    listAnnotations: vi.fn(async () => ({ ok: true as const, data: [] }))
  }
})

import { locateAnchor } from '../../../src/renderer/features/reader/anchors/anchor-locate'
import { dispatchReaderHistoryLocate } from '../../../src/renderer/features/reader/anchors/topic-history-locate'
import {
  bindReaderNavigation,
  type ReaderNavPorts
} from '../../../src/renderer/features/reader/reader-navigation'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { OPEN_PAPER_EVENT, isApprovedPaperEvent, takePendingOpenPaper, type OpenPaperRequest } from '../../../src/renderer/shared/open-paper-bus'
import { readerPageMounted, readerPageUnmounted } from '../../../src/renderer/features/reader/view/reader-page-presence'
import { makeTab } from '../../utils/factories'
import type { FolderContext } from '../../../src/shared/history/folder-context'

const CTX_A: FolderContext = { workspaceId: 'w1', generation: 'g1', folderId: 'f-a', folderEpoch: 1 }

const anchorOf = (quote: string, page: number) => ({
  quoteText: quote,
  prefixText: '',
  suffixText: '',
  anchorPage: page
})

function mountTextLayer(text: string): void {
  const root = document.createElement('div')
  root.innerHTML = `<div class="textLayer"><span>${text}</span></div>`
  document.body.appendChild(root)
}

function readyTab(paper: string, folderId: string, page = 0): TabState {
  return makeTab(paper, { folderId, page })
}

import type { TabState } from '../../../src/renderer/features/reader/state/reader.store'

interface HeldHarness {
  ports: ReaderNavPorts
  targets: PaperNavigation[]
  release(): void
}

function heldPorts(folderId: string | null): HeldHarness {
  const targets: PaperNavigation[] = []
  const pending: Array<() => void> = []
  const ports: ReaderNavPorts = {
    requestFolderNavigation: (t) => {
      targets.push(t)
      return new Promise<NavigationResult>((resolve) => {
        pending.push(() => {
          t.enter(CTX_A, () => true)
          resolve('entered')
        })
      })
    },
    currentNavigationId: () => 1,
    canLeaveEditor: () => true,
    activeFolderId: () => folderId
  }
  return { ports, targets, release: () => pending.shift()?.() }
}

function watchEvents(): { reqs: OpenPaperRequest[]; approved: boolean[]; off(): void } {
  const reqs: OpenPaperRequest[] = []
  const approved: boolean[] = []
  const handler = (e: Event): void => {
    const d = (e as CustomEvent<OpenPaperRequest>).detail
    if (typeof d?.paperId === 'string') reqs.push(d)
    approved.push(isApprovedPaperEvent(e))
  }
  window.addEventListener(OPEN_PAPER_EVENT, handler)
  return { reqs, approved, off: () => window.removeEventListener(OPEN_PAPER_EVENT, handler) }
}

async function drain(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  takePendingOpenPaper()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null, noteHighlight: null, scrollRequest: null })
  toastStoreSpy.mockClear()
})

afterEach(() => {
  bindReaderNavigation()()
  readerPageUnmounted()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('folder-reader ④：定位先核准（INV-20 门）', () => {
  it('跨夹 ready 签：核准前零激活零设页；entered 后按原防线 exact', async () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    mountTextLayer('target quote here')
    try {
      useReaderStore.setState({
        tabs: { p0: readyTab('p0', 'f-a'), p1: readyTab('p1', 'f-x') },
        order: ['p0', 'p1'],
        activeId: 'p0'
      })
      let verdict: string | null = null
      const pending = locateAnchor({ paperId: 'p1', anchor: anchorOf('target quote', 0) }).then((r) => {
        verdict = r
        return r
      })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      // 核准前：零激活、零设页
      expect(h.targets).toHaveLength(1)
      expect(h.targets[0]).toMatchObject({ kind: 'paper', targetFolderId: 'f-x', paperId: 'p1' })
      expect(useReaderStore.getState().activeId).toBe('p0')
      expect(useReaderStore.getState().tabs['p1']?.page).toBe(0)
      h.release()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(await pending).toBe('exact')
      expect(useReaderStore.getState().activeId).toBe('p1')
      expect(useReaderStore.getState().tabs['p1']?.page).toBe(0)
      expect(verdict).toBe('exact')
    } finally {
      unbind()
    }
  })

  it('跨夹 ready 签 blocked：留在原签、零设页、结果 paper', async () => {
    const targets: PaperNavigation[] = []
    const ports: ReaderNavPorts = {
      requestFolderNavigation: (t) => {
        targets.push(t)
        return Promise.resolve('blocked')
      },
      currentNavigationId: () => 1,
      canLeaveEditor: () => true,
      activeFolderId: () => 'f-a'
    }
    const unbind = bindReaderNavigation(ports)
    try {
      useReaderStore.setState({
        tabs: { p0: readyTab('p0', 'f-a'), p1: readyTab('p1', 'f-x') },
        order: ['p0', 'p1'],
        activeId: 'p0'
      })
      const r = await locateAnchor({ paperId: 'p1', anchor: anchorOf('any quote', 4) })
      expect(r).toBe('paper')
      expect(targets).toHaveLength(1)
      expect(useReaderStore.getState().activeId).toBe('p0')
      expect(useReaderStore.getState().tabs['p1']?.page).toBe(0)
    } finally {
      unbind()
    }
  })

  it('无提示缺签不猜：absent 无 folderId → 不发打开、零广播、paper', async () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    const ev = watchEvents()
    try {
      const r = await locateAnchor({ paperId: 'pX', anchor: anchorOf('cross view', 0) })
      expect(r).toBe('paper')
      expect(h.targets).toHaveLength(0)
      expect(ev.reqs).toHaveLength(0)
      expect(takePendingOpenPaper()).toBeNull()
    } finally {
      ev.off()
      unbind()
    }
  })

  it('error 旧签重试：waitOpen 重发携带 tab.folderId；经核准链重开保留身份', async () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    mountTextLayer('retry quote here')
    try {
      useReaderStore.setState({
        tabs: { pE: makeTab('pE', { status: 'error', folderId: 'f-a' }) },
        order: ['pE'],
        activeId: null
      })
      const pending = locateAnchor({ paperId: 'pE', anchor: anchorOf('retry quote', 0) })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60)
      })
      // 重发已带身份；核准在途时 error 不再被视作打开失败（等待核准落地）
      expect(h.targets).toHaveLength(1)
      expect(h.targets[0]).toMatchObject({ targetFolderId: 'f-a', paperId: 'pE' })
      expect(useReaderStore.getState().tabs['pE']?.status).toBe('error')
      await act(async () => {
        h.release() // 重发核准：enter 重开为 loading
        await vi.advanceTimersByTimeAsync(60)
      })
      // enter 已重开为 loading 且身份保留
      expect(useReaderStore.getState().tabs['pE']?.status).toBe('loading')
      expect(useReaderStore.getState().tabs['pE']?.folderId).toBe('f-a')
      await act(async () => {
        useReaderStore.setState((s) => ({
          tabs: { ...s.tabs, pE: makeTab('pE', { status: 'ready', folderId: 'f-a' }) },
          order: [...s.order],
          activeId: 'pE'
        }))
        await vi.advanceTimersByTimeAsync(120)
      })
      // ready 后的激活门又是一笔核准（一篇一核）——放行后走原防线
      expect(h.targets).toHaveLength(2)
      expect(h.targets[1]).toMatchObject({ targetFolderId: 'f-a', paperId: 'pE' })
      await act(async () => {
        h.release()
        await vi.advanceTimersByTimeAsync(120)
      })
      expect(await pending).toBe('exact')
      expect(useReaderStore.getState().activeId).toBe('pE')
    } finally {
      unbind()
    }
  })

  it('同夹 ready 签：一篇一核——经核准（目标=签自身 folderId）后按原防线 exact', async () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    mountTextLayer('same folder quote')
    try {
      useReaderStore.setState({
        tabs: { p0: readyTab('p0', 'f-a'), p1: readyTab('p1', 'f-a') },
        order: ['p0', 'p1'],
        activeId: 'p0'
      })
      const pending = locateAnchor({ paperId: 'p1', anchor: anchorOf('same folder quote', 0) })
      // 同夹也先实库核篇（无后门）
      expect(h.targets).toHaveLength(1)
      expect(h.targets[0]).toMatchObject({ kind: 'paper', targetFolderId: 'f-a', paperId: 'p1' })
      h.release()
      await drain()
      expect(await pending).toBe('exact')
      expect(useReaderStore.getState().activeId).toBe('p1')
    } finally {
      unbind()
    }
  })

  it('缺端口（未装配）：定位拒绝直达——不激活目标、零设页，不抛', async () => {
    mountTextLayer('no port quote')
    useReaderStore.setState({
      tabs: { p0: readyTab('p0', 'f-a'), p1: readyTab('p1', 'f-a') },
      order: ['p0', 'p1'],
      activeId: 'p0'
    })
    const r = await locateAnchor({ paperId: 'p1', anchor: anchorOf('no port quote', 0) })
    expect(r).toBe('paper')
    // 旧直通行为会把 p1 激活并设页——本判据锁定缺端口一律拒绝
    expect(useReaderStore.getState().activeId).toBe('p0')
    expect(useReaderStore.getState().tabs['p1']?.page).toBe(0)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})

describe('folder-reader ④：历史定位不重开', () => {
  it('已关实例（absent）+ 页未挂：零请求零广播零判定', () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    const ev = watchEvents()
    try {
      expect(() => dispatchReaderHistoryLocate({ paperId: 'pGone', anchor: null })).not.toThrow()
      expect(h.targets).toHaveLength(0)
      expect(ev.reqs).toHaveLength(0)
      expect(takePendingOpenPaper()).toBeNull()
    } finally {
      ev.off()
      unbind()
    }
  })

  it('关闭中/error 实例：零请求（不得借定位重开）', () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    const ev = watchEvents()
    try {
      useReaderStore.setState({
        tabs: {
          pC: readyTab('pC', 'f-a'),
          pE: makeTab('pE', { status: 'error', folderId: 'f-a' })
        },
        order: ['pC', 'pE'],
        activeId: 'pC'
      })
      useReaderStore.getState().setTabClosing('pC', { phase: 'flushing', error: null })
      dispatchReaderHistoryLocate({ paperId: 'pC', anchor: null })
      dispatchReaderHistoryLocate({ paperId: 'pE', anchor: null })
      expect(h.targets).toHaveLength(0)
      expect(ev.reqs).toHaveLength(0)
    } finally {
      ev.off()
      unbind()
    }
  })

  it('仍在场实例 + 页未挂：经核准链落地（闩锁+已核准事件）', async () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    const ev = watchEvents()
    try {
      useReaderStore.setState({
        tabs: { pO: readyTab('pO', 'f-a') },
        order: ['pO'],
        activeId: null
      })
      dispatchReaderHistoryLocate({ paperId: 'pO', anchor: null })
      // 核准提交段同步：enter 已激活并广播已核准事件（闩锁承载 anchor）
      expect(h.targets).toHaveLength(1)
      expect(h.targets[0]).toMatchObject({ targetFolderId: 'f-a', paperId: 'pO' })
      h.release()
      await drain()
      expect(useReaderStore.getState().activeId).toBe('pO')
      expect(ev.reqs).toHaveLength(1)
      expect(ev.approved[0]).toBe(true)
      expect(ev.reqs[0]?.anchor).toBeNull()
      expect(takePendingOpenPaper()).toBe(ev.reqs[0])
    } finally {
      ev.off()
      unbind()
    }
  })

  it('页已挂：直达 locateAnchor 仍先核篇（目标=签自身 folderId）；零闩锁', async () => {
    const h = heldPorts('f-a')
    const unbind = bindReaderNavigation(h.ports)
    try {
      readerPageMounted()
      useReaderStore.setState({
        tabs: { pO: readyTab('pO', 'f-a', 7) },
        order: ['pO'],
        activeId: 'pO'
      })
      dispatchReaderHistoryLocate({ paperId: 'pO', anchor: null })
      // 已挂直达定位同样一篇一核（无后门）；闩锁不落
      expect(h.targets).toHaveLength(1)
      expect(h.targets[0]).toMatchObject({ targetFolderId: 'f-a', paperId: 'pO' })
      expect(takePendingOpenPaper()).toBeNull()
      h.release()
      // 篇级定位=activate+setPage(0)（anchorPage 缺省）——真实落页可观察
      await drain()
      expect(useReaderStore.getState().tabs['pO']?.page).toBe(0)
    } finally {
      unbind()
    }
  })
})
