// @vitest-environment jsdom
/**
 * [T6.2] folder-reader 等强组③：真关 D2 与回调兜底限原实例（renderer-plan §6 行⑤；
 * reader.store.test S2「关 active 收缩序」与 tab-bar 关闭叉收缩断言的承接观察点）。
 *
 * 锁点（旧行为先红）：
 * - 关活动篇：同一次 set 移除并置 activeId=null——绝不临时激活邻篇（瞬时误激活红）；
 * - D2 候选：按原位右侧→左侧近到远，仅核「同夹提示 + 未关闭」实例；每次按当前
 *   C 实核（quietMissing=true），确证缺失/错属换下一个；核不清（blocked/failed）
 *   停止说明原因、不猜另一夹、不回库；
 * - 激活条件：原意图仍在（current）、active 仍空、实例未换——三者任一失守不激活；
 * - 无可用同夹签：按已核 C 回库（requestOpenLibrary），不选主图、不清查询；
 * - 非活动关闭零 D2、activeId 不动；
 * - 回调兜底限原实例：close 允许后按 id 兜底关闭不得命中关闭后重开的同 id 新实例
 *   （scopeHandover 与 .then 兜底都按原实例身份复核）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTab } from '../../utils/factories'
import type { NavigationResult, PaperNavigation } from '../../../src/renderer/app/folder-navigation'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import {
  bindReaderNavigation,
  type ReaderNavPorts
} from '../../../src/renderer/features/reader/reader-navigation'
import type { TabState } from '../../../src/renderer/features/reader/state/reader.store'
import type { FolderContext } from '../../../src/shared/history/folder-context'

const CTX_A: FolderContext = { workspaceId: 'w1', generation: 'g1', folderId: 'f-a', folderEpoch: 1 }

type ScriptEntry = { match: (t: PaperNavigation) => boolean; verdict: NavigationResult }

/** 按脚本裁决候选：enter 仅在 entered 时执行（观察激活条件守卫） */
function scriptedPorts(script: ScriptEntry[]): ReaderNavPorts & { targets: PaperNavigation[] } {
  const targets: PaperNavigation[] = []
  const ports: ReaderNavPorts = {
    requestFolderNavigation: (t) => {
      targets.push(t)
      const hit = script.find((entry) => entry.match(t))
      const verdict = hit?.verdict ?? 'missing'
      if (verdict === 'entered') t.enter(CTX_A, () => true)
      return Promise.resolve(verdict)
    },
    currentNavigationId: () => 1,
    canLeaveEditor: () => true,
    activeFolderId: () => 'f-a'
  }
  return Object.assign(ports, { targets })
}

function mountTabBar(tabs: Record<string, TabState>, order: string[], activeId: string | null): void {
  useReaderStore.setState({ tabs, order, activeId })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<TabBar />)
  })
}

function closeButtons(): HTMLButtonElement[] {
  return [...(host?.querySelectorAll<HTMLButtonElement>('[aria-label^="关闭"]') ?? [])]
}

function seed(paper: string, folderId: string, patch: Partial<TabState> = {}): TabState {
  return makeTab(paper, { folderId, ...patch })
}

let root: Root | null = null
let host: HTMLDivElement | null = null

async function drain(turns = 10): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

beforeEach(() => {
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  vi.restoreAllMocks()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  bindReaderNavigation()()
})

describe('folder-reader ③：真关 D2', () => {
  it('关活动篇：同一次 set 移除并置 activeId=null，绝不临时激活邻篇', () => {
    useReaderStore.setState({
      tabs: { pA: seed('pA', 'f-a'), pB: seed('pB', 'f-a'), pC: seed('pC', 'f-b') },
      order: ['pA', 'pB', 'pC'],
      activeId: 'pA'
    })
    useReaderStore.getState().closeTab('pA')
    const s = useReaderStore.getState()
    expect(s.tabs['pA']).toBeUndefined()
    expect(s.order).toEqual(['pB', 'pC'])
    expect(s.activeId).toBeNull()
  })

  it('D2 右侧近→远核同夹候选：quietMissing 实核；missing 换下一个；entered 激活', async () => {
    const script: ScriptEntry[] = [
      { match: (t) => t.paperId === 'pB', verdict: 'missing' },
      { match: (t) => t.paperId === 'pC', verdict: 'entered' }
    ]
    const h = scriptedPorts(script)
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        { pA: seed('pA', 'f-a'), pB: seed('pB', 'f-a'), pC: seed('pC', 'f-a'), pD: seed('pD', 'f-b') },
        ['pA', 'pB', 'pC', 'pD'],
        'pA'
      )
      await act(async () => {
        closeButtons()[0]?.click()
        await drain()
      })
      // 只核同夹提示候选（pD 异夹被本地筛除）；每笔 quietMissing
      expect(h.targets.map((t) => t.paperId)).toEqual(['pB', 'pC'])
      expect(h.targets.every((t) => t.quietMissing === true)).toBe(true)
      expect(h.targets.every((t) => t.targetFolderId === 'f-a')).toBe(true)
      expect(useReaderStore.getState().activeId).toBe('pC')
    } finally {
      unbind()
    }
  })

  it('D2 右侧耗尽转左侧：左邻同夹候选被核', async () => {
    const script: ScriptEntry[] = [{ match: (t) => t.paperId === 'pL', verdict: 'entered' }]
    const h = scriptedPorts(script)
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        { pL: seed('pL', 'f-a'), pA: seed('pA', 'f-a'), pX: seed('pX', 'f-b') },
        ['pL', 'pA', 'pX'],
        'pA'
      )
      await act(async () => {
        closeButtons()[1]?.click()
        await drain()
      })
      expect(h.targets.map((t) => t.paperId)).toEqual(['pL'])
      expect(useReaderStore.getState().activeId).toBe('pL')
    } finally {
      unbind()
    }
  })

  it('候选核不清（blocked）：停止、不猜下一个、不回库、activeId 保持空', async () => {
    const script: ScriptEntry[] = [{ match: (t) => t.paperId === 'pB', verdict: 'blocked' }]
    const h = scriptedPorts(script)
    const unbind = bindReaderNavigation(h)
    const libEvents: number[] = []
    const onLib = (): void => {
      libEvents.push(1)
    }
    window.addEventListener(OPEN_LIBRARY_EVENT, onLib)
    try {
      mountTabBar(
        { pA: seed('pA', 'f-a'), pB: seed('pB', 'f-a'), pC: seed('pC', 'f-a') },
        ['pA', 'pB', 'pC'],
        'pA'
      )
      await act(async () => {
        closeButtons()[0]?.click()
        await drain()
      })
      expect(h.targets.map((t) => t.paperId)).toEqual(['pB'])
      expect(useReaderStore.getState().activeId).toBeNull()
      expect(libEvents).toHaveLength(0)
    } finally {
      window.removeEventListener(OPEN_LIBRARY_EVENT, onLib)
      unbind()
    }
  })

  it('无可用同夹签：按已核 C 回库（requestOpenLibrary），零判定请求', async () => {
    const h = scriptedPorts([])
    const unbind = bindReaderNavigation(h)
    const libEvents: number[] = []
    const onLib = (): void => {
      libEvents.push(1)
    }
    window.addEventListener(OPEN_LIBRARY_EVENT, onLib)
    try {
      mountTabBar(
        { pA: seed('pA', 'f-a'), pX: seed('pX', 'f-b') },
        ['pA', 'pX'],
        'pA'
      )
      await act(async () => {
        closeButtons()[0]?.click()
        await drain()
      })
      expect(h.targets).toHaveLength(0)
      expect(libEvents).toHaveLength(1)
      expect(useReaderStore.getState().activeId).toBeNull()
    } finally {
      window.removeEventListener(OPEN_LIBRARY_EVENT, onLib)
      unbind()
    }
  })

  it('等待中用户已选别签：意图过期，不抢焦（active 仍空才激活）', async () => {
    let release!: () => void
    const h = scriptedPorts([])
    h.requestFolderNavigation = (t) => {
      h.targets.push(t)
      return new Promise<NavigationResult>((resolve) => {
        release = () => {
          t.enter(CTX_A, () => true)
          resolve('entered')
        }
      })
    }
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        { pA: seed('pA', 'f-a'), pB: seed('pB', 'f-a') },
        ['pA', 'pB'],
        'pA'
      )
      await act(async () => {
        closeButtons()[0]?.click()
        await Promise.resolve()
      })
      expect(h.targets.map((t) => t.paperId)).toEqual(['pB'])
      // 用户在等待窗点了 pB（自身选择优先）
      act(() => {
        useReaderStore.getState().activateTab('pB')
      })
      await act(async () => {
        release()
        await drain()
      })
      // enter 守卫：active 已非空——不覆盖用户选择
      expect(useReaderStore.getState().activeId).toBe('pB')
    } finally {
      unbind()
    }
  })

  it('候选实例已换（关闭后重开同 id）：实例未换守卫拦下激活', async () => {
    let release!: () => void
    const h = scriptedPorts([])
    h.requestFolderNavigation = (t) => {
      h.targets.push(t)
      return new Promise<NavigationResult>((resolve) => {
        release = () => {
          t.enter(CTX_A, () => true)
          resolve('entered')
        }
      })
    }
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        { pA: seed('pA', 'f-a'), pB: seed('pB', 'f-a') },
        ['pA', 'pB'],
        'pA'
      )
      await act(async () => {
        closeButtons()[0]?.click()
        await Promise.resolve()
      })
      // pB 被关闭并重开（新实例身份）
      const fresh = seed('pB', 'f-a', { instanceId: 'pB-new-instance' })
      act(() => {
        useReaderStore.setState({ tabs: { pB: fresh }, order: ['pB'], activeId: null })
      })
      await act(async () => {
        release()
        await drain()
      })
      expect(useReaderStore.getState().activeId).toBeNull()
    } finally {
      unbind()
    }
  })

  it('非活动关闭：零 D2 判定、activeId 不动', async () => {
    const h = scriptedPorts([])
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        { pA: seed('pA', 'f-a'), pB: seed('pB', 'f-a') },
        ['pA', 'pB'],
        'pA'
      )
      await act(async () => {
        closeButtons()[1]?.click()
        await drain()
      })
      expect(h.targets).toHaveLength(0)
      expect(useReaderStore.getState().activeId).toBe('pA')
      expect(useReaderStore.getState().order).toEqual(['pA'])
    } finally {
      unbind()
    }
  })

  it('关闭中的实例不作 D2 候选', async () => {
    const script: ScriptEntry[] = [{ match: (t) => t.paperId === 'pC', verdict: 'entered' }]
    const h = scriptedPorts(script)
    const unbind = bindReaderNavigation(h)
    try {
      mountTabBar(
        {
          pA: seed('pA', 'f-a'),
          pB: seed('pB', 'f-a', { closing: { phase: 'flushing', error: null } }),
          pC: seed('pC', 'f-a')
        },
        ['pA', 'pB', 'pC'],
        'pA'
      )
      await act(async () => {
        closeButtons()[0]?.click()
        await drain()
      })
      expect(h.targets.map((t) => t.paperId)).toEqual(['pC'])
      expect(useReaderStore.getState().activeId).toBe('pC')
    } finally {
      unbind()
    }
  })
})

describe('folder-reader ③：关闭兜底限原实例', () => {
  it('close 允许后同 id 被重开（新实例）：兜底与交接都不得命中新实例', async () => {
    const unbind = bindReaderNavigation(scriptedPorts([]))
    try {
      mountTabBar(
        { pA: seed('pA', 'f-a', { instanceId: 'pA-old' }), pB: seed('pB', 'f-a') },
        ['pA', 'pB'],
        'pA'
      )
      await act(async () => {
        closeButtons()[0]?.click()
        // 允许落地前同 id 重开新实例（订单落库后刷新重开窗口的等价时序）
        useReaderStore.setState({
          tabs: { pA: seed('pA', 'f-a', { instanceId: 'pA-new' }), pB: seed('pB', 'f-a') },
          order: ['pA', 'pB'],
          activeId: 'pA'
        })
        for (let i = 0; i < 16; i++) await Promise.resolve()
      })
      // 原实例允许为真，但现役是新实例——按 id 兜底必须失效
      expect(useReaderStore.getState().tabs['pA']?.instanceId).toBe('pA-new')
      expect(useReaderStore.getState().order).toEqual(['pA', 'pB'])
    } finally {
      unbind()
    }
  })
})
