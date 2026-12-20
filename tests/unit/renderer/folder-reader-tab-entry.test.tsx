// @vitest-environment jsdom
/**
 * [T6.2] folder-reader 等强组②：TabBar 旧同步断言的等强迁移（renderer-plan §6
 * 行⑤；一篇一核无后门——同夹/跨夹/键盘激活一律经统一进入判定实库核篇）。
 *
 * 锁点（旧行为先红）：
 * - 旧签点击/Enter/Space：一律先经 requestFolderNavigation（目标=签自身 folderId，
 *   不从当前夹重新签发）；核准前零激活；entered 才 flush-first 原位激活
 *   （离场篇立存，不等回执）；blocked/cancelled 留在原签；
 * - 缺 folderId 身份：不放行、不发判定（缺失不默认放行跨夹、不从当前夹猜）；
 * - 无已核范围（activeFolderId=null）：仍发判定，main 按 blocked 拒绝——零激活；
 * - 缺端口（未装配）：拒绝且不抛——零激活零判定；
 * - valid 覆盖 closing 相位与重开（关闭中签不是可进入目标）；
 * - roving 焦点面在核准门下不变：ArrowLeft/Right 循环、焦点项 tabIndex=0、
 *   关闭后焦点残留回退。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import type { NavigationResult, PaperNavigation } from '../../../src/renderer/app/folder-navigation'
import {
  bindReaderNavigation,
  requestReaderTabEntry,
  type ReaderNavPorts
} from '../../../src/renderer/features/reader/reader-navigation'
import type { TabState } from '../../../src/renderer/features/reader/state/reader.store'
import type { FolderContext } from '@shared/history/folder-context'

const CTX_B: FolderContext = { workspaceId: 'w1', generation: 'g1', folderId: 'f-b', folderEpoch: 2 }

/** 立即核准端口：记录目标，enter 内完成阅读器效果后回 entered */
function approvePorts(folderId: string | null, verdict: NavigationResult = 'entered'): ReaderNavPorts & {
  targets: PaperNavigation[]
} {
  const targets: PaperNavigation[] = []
  const ports: ReaderNavPorts = {
    requestFolderNavigation: (t) => {
      targets.push(t)
      if (verdict === 'entered') t.enter(CTX_B, () => true)
      return Promise.resolve(verdict)
    },
    currentNavigationId: () => 1,
    canLeaveEditor: () => true,
    activeFolderId: () => folderId
  }
  return Object.assign(ports, { targets })
}

function mountTabBar(tabs: Record<string, TabState>, order: string[], activeId: string): void {
  useReaderStore.setState({ tabs, order, activeId })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<TabBar />)
  })
}

function tabItems(): HTMLElement[] {
  return [...(host?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let realFlushNow: ReturnType<typeof useNotesStore.getState>['flushNow']

beforeEach(() => {
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  realFlushNow = useNotesStore.getState().flushNow
  toastStoreSpy.mockClear()
  vi.restoreAllMocks()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  useNotesStore.setState({ flushNow: realFlushNow })
  bindReaderNavigation()()
})

describe('folder-reader ②：TabBar 旧签激活核准门（一篇一核）', () => {
  it('同夹旧签点击：先核篇（目标=签自身 folderId）；entered 才同步激活+离场 flush-first', async () => {
    const flushSpy = vi.fn(async () => undefined)
    useNotesStore.setState({ flushNow: flushSpy })
    let release!: () => void
    const targets: PaperNavigation[] = []
    const ports: ReaderNavPorts = {
      requestFolderNavigation: (t) => {
        targets.push(t)
        return new Promise<NavigationResult>((resolve) => {
          release = () => {
            t.enter(CTX_B, () => true)
            resolve('entered')
          }
        })
      },
      currentNavigationId: () => 1,
      canLeaveEditor: () => true,
      activeFolderId: () => 'f-a'
    }
    const unbind = bindReaderNavigation(ports)
    try {
      mountTabBar(
        {
          p0: makeTab('p0', { folderId: 'f-a' }),
          p1: makeTab('p1', { folderId: 'f-a' })
        },
        ['p0', 'p1'],
        'p0'
      )
      act(() => {
        tabItems()[1]?.click()
      })
      // 核准前：零激活；目标提示=签自身已核身份
      expect(targets).toHaveLength(1)
      expect(targets[0]).toMatchObject({ kind: 'paper', targetFolderId: 'f-a', paperId: 'p1' })
      expect(useReaderStore.getState().activeId).toBe('p0')
      await act(async () => {
        release()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(useReaderStore.getState().activeId).toBe('p1')
      // 离场篇立存：flush-first 对原活动篇定向触发（不等回执）
      expect(flushSpy).toHaveBeenCalledWith('p0')
      expect(flushSpy).toHaveBeenCalledTimes(1)
    } finally {
      unbind()
    }
  })

  it('跨夹旧签点击：核准前零激活；目标=签自身 folderId；entered 才激活', async () => {
    const h = approvePorts('f-a')
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        {
          p0: makeTab('p0', { folderId: 'f-a' }),
          px: makeTab('px', { folderId: 'f-x' })
        },
        ['p0', 'px'],
        'p0'
      )
      let release!: () => void
      h.targets.length = 0
      // 扣住判定：观察核准前零激活（替换绑定中的同一端口对象方法）
      h.requestFolderNavigation = (t) => {
        h.targets.push(t)
        return new Promise<NavigationResult>((resolve) => {
          release = () => {
            t.enter(CTX_B, () => true)
            resolve('entered')
          }
        })
      }
      act(() => {
        tabItems()[1]?.click()
      })
      expect(useReaderStore.getState().activeId).toBe('p0')
      expect(h.targets[0]).toMatchObject({ kind: 'paper', targetFolderId: 'f-x', paperId: 'px' })
      await act(async () => {
        release()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(useReaderStore.getState().activeId).toBe('px')
    } finally {
      unbind()
    }
  })

  it('跨夹旧签 blocked：留在原签，零激活', async () => {
    const h = approvePorts('f-a', 'blocked')
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        {
          p0: makeTab('p0', { folderId: 'f-a' }),
          px: makeTab('px', { folderId: 'f-x' })
        },
        ['p0', 'px'],
        'p0'
      )
      await act(async () => {
        tabItems()[1]?.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(useReaderStore.getState().activeId).toBe('p0')
    } finally {
      unbind()
    }
  })

  it('缺 folderId 身份：不放行、不发起判定（缺失不默认放行跨夹）', () => {
    const h = approvePorts('f-a')
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        {
          p0: makeTab('p0', { folderId: 'f-a' }),
          legacy: makeTab('legacy')
        },
        ['p0', 'legacy'],
        'p0'
      )
      act(() => {
        tabItems()[1]?.click()
      })
      expect(h.targets).toHaveLength(0)
      expect(useReaderStore.getState().activeId).toBe('p0')
    } finally {
      unbind()
    }
  })

  it('无已核范围（activeFolderId=null）：仍发判定，blocked 即零激活', async () => {
    const h = approvePorts(null, 'blocked')
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        { p0: makeTab('p0', { folderId: 'f-a' }), p1: makeTab('p1', { folderId: 'f-a' }) },
        ['p0', 'p1'],
        'p0'
      )
      await act(async () => {
        tabItems()[1]?.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(h.targets).toHaveLength(1)
      expect(useReaderStore.getState().activeId).toBe('p0')
    } finally {
      unbind()
    }
  })

  it('缺端口（未装配）：拒绝且不抛——零激活零判定', () => {
    mountTabBar(
      { p0: makeTab('p0', { folderId: 'f-a' }), p1: makeTab('p1', { folderId: 'f-a' }) },
      ['p0', 'p1'],
      'p0'
    )
    act(() => {
      tabItems()[1]?.click()
    })
    expect(useReaderStore.getState().activeId).toBe('p0')
    expect(toastStoreSpy).toHaveBeenCalled()
  })

  it('valid 覆盖 closing 相位：关闭中的签不是可进入目标', async () => {
    const unbind = bindReaderNavigation(approvePorts('f-a'))
    try {
      useReaderStore.setState({
        tabs: {
          pC: makeTab('pC', { folderId: 'f-a', closing: { phase: 'flushing', error: null } })
        },
        order: ['pC'],
        activeId: null
      })
      const targets: PaperNavigation[] = []
      const ports: ReaderNavPorts = {
        requestFolderNavigation: (t) => {
          targets.push(t)
          return Promise.resolve(t.valid() ? 'entered' : 'cancelled')
        },
        currentNavigationId: () => 1,
        canLeaveEditor: () => true,
        activeFolderId: () => 'f-a'
      }
      bindReaderNavigation(ports)
      const outcome = await requestReaderTabEntry('pC', 'f-a')
      expect(outcome).toBe('cancelled')
      expect(targets).toHaveLength(1)
    } finally {
      bindReaderNavigation()()
      unbind()
    }
  })

  it('键盘激活 Enter/Space：一律经核准（目标=签自身 folderId；entered 才激活）', async () => {
    const h = approvePorts('f-a')
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        {
          p0: makeTab('p0', { folderId: 'f-a' }),
          p1: makeTab('p1', { folderId: 'f-a' }),
          px: makeTab('px', { folderId: 'f-x' })
        },
        ['p0', 'p1', 'px'],
        'p0'
      )
      const items = tabItems()
      await act(async () => {
        items[1]?.focus()
        items[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(h.targets[0]).toMatchObject({ targetFolderId: 'f-a', paperId: 'p1' })
      expect(useReaderStore.getState().activeId).toBe('p1')
      await act(async () => {
        items[0]?.focus()
        items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(useReaderStore.getState().activeId).toBe('p0')
      await act(async () => {
        items[2]?.focus()
        items[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(h.targets[2]).toMatchObject({ targetFolderId: 'f-x', paperId: 'px' })
      expect(useReaderStore.getState().activeId).toBe('px')
    } finally {
      unbind()
    }
  })
})

describe('folder-reader ②：roving 焦点面在核准门下不变', () => {
  it('ArrowRight/Left 循环移动焦点；焦点项 tabIndex=0（跨夹标签同面）', () => {
    const unbind = bindReaderNavigation(approvePorts('f-a'))
    try {
      mountTabBar(
        {
          p0: makeTab('p0', { folderId: 'f-a' }),
          p1: makeTab('p1', { folderId: 'f-x' }),
          p2: makeTab('p2', { folderId: 'f-a' })
        },
        ['p0', 'p1', 'p2'],
        'p0'
      )
      const items = tabItems()
      expect(items[0]?.tabIndex).toBe(0)
      expect(items[1]?.tabIndex).toBe(-1)
      act(() => {
        items[0]?.focus()
        items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      })
      expect(document.activeElement).toBe(items[1])
      expect(items[1]?.tabIndex).toBe(0)
      act(() => {
        items[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
      })
      expect(document.activeElement).toBe(items[0])
    } finally {
      unbind()
    }
  })

  it('焦点残留守卫：聚焦的非活动签被关闭后，tablist 仍恰一项 tabIndex=0', async () => {
    const unbind = bindReaderNavigation(approvePorts(null))
    try {
      mountTabBar(
        { p0: makeTab('p0', { folderId: 'f-a' }), p1: makeTab('p1', { folderId: 'f-a' }) },
        ['p0', 'p1'],
        'p0'
      )
      const items = tabItems()
      act(() => {
        items[1]?.focus()
      })
      const closeBtn = host?.querySelectorAll<HTMLButtonElement>('[aria-label^="关闭"]')[1]
      await act(async () => {
        closeBtn?.click()
        for (let i = 0; i < 10; i++) await Promise.resolve()
      })
      const remaining = tabItems()
      expect(remaining).toHaveLength(1)
      expect(remaining[0]?.tabIndex).toBe(0)
    } finally {
      unbind()
    }
  })
})
