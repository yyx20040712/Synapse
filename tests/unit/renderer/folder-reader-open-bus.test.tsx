// @vitest-environment jsdom
/**
 * [T6.2] folder-reader 等强组①：open-paper-bus 核准发布链（renderer-plan §6 行③
 * reader 侧新观察点；F-FOLDERFLOW-01 统一进入判定）。
 *
 * 锁点（旧行为先红）：
 * - 未装配发布端口=请求被拒绝：零广播、零闩锁（计划 §1「未装配就拒绝，绝不退回
 *   直接广播」——旧 requestOpenPaperAnchored 直接 window 派发的合约退役）；
 * - 请求经端口转统一进入判定：核准前零 tab 准备、零激活、零事件；核准提交段
 *   （enter 同步段）才 openPaper/activateTab 准备目标并广播已核准事件；
 * - 已核准事件标识（isApprovedPaperEvent）只认发布端派发的事件；人工事件非核准；
 * - 闩锁按同一请求对象领取一次（consumePendingOpenPaper 身份比对）；
 * - error 旧签重试携带已核身份（tab.folderId 作目标提示——缺提示不猜）；
 * - 真关撤销闩锁：closeOne 撤同篇、closeAll 全撤、revoke 条件面。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NavigationResult, PaperNavigation } from '../../../src/renderer/app/folder-navigation'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'

makeApiStub({
  reader: {
    open: vi.fn(async () => ({ ok: true as const, data: { fileUrl: 'u', fileName: 'p.pdf', title: '题', lastReadPage: 0 } })),
    listAnnotations: vi.fn(async () => ({ ok: true as const, data: [] }))
  }
})

import {
  OPEN_PAPER_EVENT,
  consumePendingOpenPaper,
  dispatchApprovedOpenPaper,
  isApprovedPaperEvent,
  requestOpenPaper,
  requestOpenPaperAnchored,
  revokePendingOpenPaper,
  takePendingOpenPaper,
  type OpenPaperRequest
} from '../../../src/renderer/shared/open-paper-bus'
import {
  bindReaderNavigation,
  type ReaderNavPorts
} from '../../../src/renderer/features/reader/reader-navigation'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { makeTab } from '../../utils/factories'
import type { FolderContext } from '../../../src/shared/history/folder-context'

const CTX_A: FolderContext = { workspaceId: 'w1', generation: 'g1', folderId: 'f-a', folderEpoch: 1 }

interface Harness {
  ports: ReaderNavPorts
  targets: PaperNavigation[]
  release(): void
}

/** 可扣住的核准端口：请求记录后扣住，release() 才 enter+entered（观察核准前零副作用） */
function heldPorts(overrides?: Partial<ReaderNavPorts>): Harness {
  const targets: PaperNavigation[] = []
  let release: (() => void) | null = null
  const base: ReaderNavPorts = {
    requestFolderNavigation: (t) => {
      targets.push(t)
      return new Promise<NavigationResult>((resolve) => {
        release = () => {
          t.enter(CTX_A, () => true)
          resolve('entered')
        }
      })
    },
    currentNavigationId: () => 1,
    canLeaveEditor: () => true,
    activeFolderId: () => 'f-a'
  }
  const ports: ReaderNavPorts = Object.assign(base, overrides ?? {})
  return { ports, targets, release: () => release?.() }
}

function watchEvents(): { reqs: Array<OpenPaperRequest | null>; approved: boolean[]; off(): void } {
  const reqs: Array<OpenPaperRequest | null> = []
  const approved: boolean[] = []
  const handler = (e: Event): void => {
    const d = (e as CustomEvent<OpenPaperRequest>).detail
    reqs.push(typeof d?.paperId === 'string' ? d : null)
    approved.push(isApprovedPaperEvent(e))
  }
  window.addEventListener(OPEN_PAPER_EVENT, handler)
  return { reqs, approved, off: () => window.removeEventListener(OPEN_PAPER_EVENT, handler) }
}

async function drain(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

beforeEach(() => {
  takePendingOpenPaper()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null, noteHighlight: null, scrollRequest: null })
  toastStoreSpy.mockClear()
})

afterEach(() => {
  bindReaderNavigation()() // 解绑（幂等——未绑定为空操作）
})

describe('folder-reader ①：open-paper-bus 核准发布链', () => {
  it('未装配发布端口：请求被拒绝，零广播零闩锁（不退回直接广播）', () => {
    const ev = watchEvents()
    try {
      expect(() => requestOpenPaper('p1')).toThrow()
      expect(() => requestOpenPaperAnchored({ paperId: 'p1' })).toThrow()
      expect(ev.reqs).toHaveLength(0)
      expect(takePendingOpenPaper()).toBeNull()
    } finally {
      ev.off()
    }
  })

  it('核准链：核准前零副作用；提交段同步准备目标并广播已核准事件', async () => {
    const h = heldPorts()
    const unbind = bindReaderNavigation(h.ports)
    const ev = watchEvents()
    try {
      requestOpenPaper('p1', 'f-a')
      // 核准前：判定目标已收口，但零 tab、零激活、零事件、零闩锁
      expect(h.targets).toHaveLength(1)
      expect(h.targets[0]).toMatchObject({ kind: 'paper', targetFolderId: 'f-a', paperId: 'p1' })
      expect(useReaderStore.getState().tabs['p1']).toBeUndefined()
      expect(useReaderStore.getState().activeId).toBeNull()
      expect(ev.reqs).toHaveLength(0)
      expect(takePendingOpenPaper()).toBeNull()
      h.release()
      await drain()
      // 提交段：同步 loading 准备（旧 activeId 不先渲染）+身份落 tab+已核准广播
      expect(useReaderStore.getState().activeId).toBe('p1')
      expect(useReaderStore.getState().tabs['p1']?.folderId).toBe('f-a')
      expect(ev.reqs).toHaveLength(1)
      expect(ev.approved[0]).toBe(true)
      const latched = takePendingOpenPaper()
      expect(latched?.paperId).toBe('p1')
      expect(latched).toBe(ev.reqs[0])
    } finally {
      ev.off()
      unbind()
    }
  })

  it('核准后加载完成：ready + folderId 身份保留', async () => {
    const h = heldPorts()
    const unbind = bindReaderNavigation(h.ports)
    try {
      requestOpenPaper('p1', 'f-a')
      h.release()
      await drain()
      expect(useReaderStore.getState().tabs['p1']?.status).toBe('ready')
      expect(useReaderStore.getState().tabs['p1']?.folderId).toBe('f-a')
    } finally {
      unbind()
    }
  })

  it('blocked：拒绝后零广播、零 tab 准备、零激活', async () => {
    const h = heldPorts({
      requestFolderNavigation: (t) => {
        h.targets.push(t)
        return Promise.resolve('blocked')
      }
    })
    const unbind = bindReaderNavigation(h.ports)
    const ev = watchEvents()
    try {
      requestOpenPaperAnchored({ paperId: 'p2', anchor: { quoteText: 'q', prefixText: '', suffixText: '' } }, 'f-a')
      await drain()
      expect(h.targets).toHaveLength(1)
      expect(ev.reqs).toHaveLength(0)
      expect(useReaderStore.getState().tabs['p2']).toBeUndefined()
      expect(useReaderStore.getState().activeId).toBeNull()
      expect(takePendingOpenPaper()).toBeNull()
    } finally {
      ev.off()
      unbind()
    }
  })

  it('缺提示不猜：无 tab 且未传夹 → 不发起判定、提示、零广播', () => {
    const h = heldPorts()
    const unbind = bindReaderNavigation(h.ports)
    const ev = watchEvents()
    try {
      requestOpenPaper('pX')
      expect(h.targets).toHaveLength(0)
      expect(ev.reqs).toHaveLength(0)
      expect(takePendingOpenPaper()).toBeNull()
      expect(toastStoreSpy).toHaveBeenCalled()
    } finally {
      ev.off()
      unbind()
    }
  })

  it('error 旧签重试：携带 tab.folderId 已核身份；重试保留身份', async () => {
    useReaderStore.setState({
      tabs: { pE: makeTab('pE', { status: 'error', folderId: 'f-b' }) },
      order: ['pE'],
      activeId: null
    })
    const h = heldPorts()
    const unbind = bindReaderNavigation(h.ports)
    try {
      requestOpenPaper('pE')
      expect(h.targets).toHaveLength(1)
      expect(h.targets[0]?.targetFolderId).toBe('f-b')
      h.release()
      await drain()
      expect(useReaderStore.getState().tabs['pE']?.status).toBe('ready')
      expect(useReaderStore.getState().tabs['pE']?.folderId).toBe('f-b')
    } finally {
      unbind()
    }
  })

  it('闩锁按同一请求对象领取一次；外来请求不清闩锁', () => {
    const req: OpenPaperRequest = { paperId: 'p1' }
    dispatchApprovedOpenPaper(req)
    consumePendingOpenPaper({ paperId: 'p1' }) // 同形不同对象=外来请求——不动闩锁
    expect(takePendingOpenPaper()).toBe(req)
    consumePendingOpenPaper(req)
    expect(takePendingOpenPaper()).toBeNull()
  })

  it('真关撤销闩锁：closeOne 撤同篇；revoke 条件面/全撤', () => {
    useReaderStore.setState({
      tabs: { p1: makeTab('p1') },
      order: ['p1'],
      activeId: 'p1'
    })
    dispatchApprovedOpenPaper({ paperId: 'p1' })
    useReaderStore.getState().closeTab('p1')
    expect(takePendingOpenPaper()).toBeNull()
    dispatchApprovedOpenPaper({ paperId: 'p9' })
    revokePendingOpenPaper('p1') // 异篇不清
    expect(takePendingOpenPaper()?.paperId).toBe('p9')
    revokePendingOpenPaper('p9')
    expect(takePendingOpenPaper()).toBeNull()
    dispatchApprovedOpenPaper({ paperId: 'p9' })
    useReaderStore.setState({ tabs: { p2: makeTab('p2') }, order: ['p2'], activeId: 'p2' })
    useReaderStore.getState().close() // closeAll 全撤
    expect(takePendingOpenPaper()).toBeNull()
  })

  it('人工派发的同形事件不是已核准事件', () => {
    const ev = watchEvents()
    try {
      window.dispatchEvent(new CustomEvent(OPEN_PAPER_EVENT, { detail: { paperId: 'p1' } }))
      expect(ev.reqs).toHaveLength(1)
      expect(ev.approved[0]).toBe(false)
    } finally {
      ev.off()
    }
  })
})
