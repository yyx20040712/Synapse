// @vitest-environment jsdom
/**
 * [T6.2] folder-reader 独审反例补充（renderer-plan §4 / CURRENT 第21行①③）：
 * 真 TabBar 关活动篇的 D2 候选顺序、逐次 active 订阅与等待中离页/取消。
 *
 * 锁点（当前实现先红）：
 * - 真实 TabBar 关闭 [A,B,C,D] 的 C：按原位右侧→左侧由近到远核 D、B、A
 *   （经真实 app/folder-navigation 与主端同夹带篇 select 边界）；D missing 时
 *   先核 B，D/B 均 missing 时再核 A；真实 reader.store 订阅每次 active 只出现
 *   C→null→最终候选，不临时激活邻篇或跳序候选；
 * - 末候选等待中真正离页（真实 useAppNavigation 换到脉络视图并卸载 TabBar）或
 *   取消导航（真实 cancelFolderNavigation）后迟到 missing 零回库零激活；
 * - 保留真实 TabBar、真实 reader.store、真实 folder-navigation；文件桥只做
 *   显式请求分派，缺/错请求一律失败，不设全局默认成功。
 */
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import type {
  FolderContext,
  FolderContextRequest,
  FolderContextSelectRequest
} from '../../../src/shared/history/folder-context'

const CTX_A: FolderContext = { workspaceId: 'w1', generation: 'g1', folderId: 'f-a', folderEpoch: 1 }
const TAB_IDS = ['pA', 'pB', 'pC', 'pD'] as const

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

type BridgeResult =
  | { ok: true; data: FolderContext }
  | { ok: false; error: { code: string; message: string } }

function ok(data: FolderContext): BridgeResult {
  return { ok: true, data }
}

function fail(message: string, code = 'DB_ERROR'): BridgeResult {
  return { ok: false, error: { code, message } }
}

let missingPapers = new Set<string>()
let presentPapers = new Set<string>()
let holdPaper: string | null = null
let heldReply: Promise<unknown> | null = null
let pendingGate: Deferred<unknown> | null = null

function sameContext(ctx: FolderContext): boolean {
  return (
    ctx.workspaceId === CTX_A.workspaceId &&
    ctx.generation === CTX_A.generation &&
    ctx.folderId === CTX_A.folderId &&
    ctx.folderEpoch === CTX_A.folderEpoch
  )
}

/** 主端 folderContext 单函数桥：只接受来源 C 下的同夹带篇 select；缺篇返回 NOT_FOUND */
const folderContextBridge = vi.fn(async (req: FolderContextRequest): Promise<unknown> => {
  if (req.kind !== 'select') return fail('意外的 folderContext 非 select 请求')
  if (!sameContext(req.expected) || req.targetFolderId !== CTX_A.folderId) {
    return fail('folderContext 请求与已核来源不符')
  }
  const paperId = req.paperId
  if (paperId === undefined) return fail('篇级 select 缺 paperId 提示')
  if (holdPaper === paperId && heldReply !== null) return heldReply
  if (missingPapers.has(paperId) || !presentPapers.has(paperId)) {
    return fail('篇不在当前文件夹', 'NOT_FOUND')
  }
  return ok({ ...CTX_A })
})

makeApiStub({ workspaces: { folderContext: folderContextBridge } })

import { useAppNavigation } from '../../../src/renderer/app/useAppNavigation'
import {
  cancelFolderNavigation,
  canLeaveEditor,
  currentNavigationId,
  requestFolderNavigation,
  setWorkspaceNavigationPending
} from '../../../src/renderer/app/folder-navigation'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import {
  createLibraryStoreInitialState,
  useLibraryStore
} from '../../../src/renderer/features/library/library.store'
import {
  bindReaderNavigation,
  type ReaderNavPorts
} from '../../../src/renderer/features/reader/reader-navigation'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import { makeTab } from '../../utils/factories'

let root: Root | null = null
let host: HTMLDivElement | null = null
let libraryEvents = 0

const onLibraryEvent = (): void => {
  libraryEvents += 1
}

function realPorts(): ReaderNavPorts {
  return {
    requestFolderNavigation,
    currentNavigationId,
    canLeaveEditor,
    activeFolderId: () => useLibraryStore.getState().ctx?.folderId ?? null
  }
}

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

function seedTabs(ids: readonly string[], activeId: string): void {
  const tabs: Record<string, ReturnType<typeof makeTab>> = {}
  for (const id of ids) {
    tabs[id] = makeTab(id, { folderId: CTX_A.folderId, instanceId: `inst-${id}` })
  }
  useReaderStore.setState({
    tabs,
    order: [...ids],
    activeId,
    noteHighlight: null,
    scrollRequest: null
  })
}

function closeButton(paperId: string): HTMLButtonElement {
  const button = host?.querySelector<HTMLButtonElement>(`[data-tab-id="${paperId}"] .rdr-tab-close`)
  if (!button) throw new Error(`未找到关闭按钮：${paperId}`)
  return button
}

function selectRequests(): FolderContextSelectRequest[] {
  return folderContextBridge.mock.calls
    .map((call) => call[0] as FolderContextRequest)
    .filter((req): req is FolderContextSelectRequest => req.kind === 'select')
}

function traceActive(): { trace: Array<string | null>; stop(): void } {
  const trace: Array<string | null> = [useReaderStore.getState().activeId]
  const stop = useReaderStore.subscribe((state, prev) => {
    if (state.activeId !== prev.activeId) trace.push(state.activeId)
  })
  return { trace, stop }
}

async function settle(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function waitFor(pred: () => boolean, turns = 80): Promise<boolean> {
  for (let i = 0; i < turns; i += 1) {
    if (pred()) return true
    await settle(1)
  }
  return pred()
}

/** 真实 App 导航离页面：进入阅读器后点离页控件走 onRailView('lineage')，阅读器子树卸载 */
function LeaveHost(): JSX.Element {
  const { view, changeView, onRailView } = useAppNavigation()
  useEffect(() => {
    if (view === 'library') changeView('reader')
  }, [view, changeView])
  return (
    <div>
      <button type="button" data-testid="leave-reader" onClick={() => onRailView('lineage')}>
        离开阅读器
      </button>
      {view === 'reader' && <TabBar />}
    </div>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  libraryEvents = 0
  window.addEventListener(OPEN_LIBRARY_EVENT, onLibraryEvent)
  bindReaderNavigation()()
  cancelFolderNavigation()
  setWorkspaceNavigationPending(false)
  useReaderStore.setState({
    tabs: {},
    order: [],
    activeId: null,
    noteHighlight: null,
    scrollRequest: null
  })
  useNotesStore.setState({ noteByPaper: {} })
  useLibraryStore.setState({
    ...createLibraryStoreInitialState(),
    ctx: { ...CTX_A },
    ctxState: 'ready',
    ctxError: null,
    query: {
      sort: 'added_desc',
      offset: 0,
      limit: 50,
      folderScope: { kind: 'folder', folderId: CTX_A.folderId }
    }
  })
  useLibraryStore.getState().takeDeferredLoad()
  missingPapers = new Set()
  presentPapers = new Set()
  holdPaper = null
  heldReply = null
  pendingGate = null
  folderContextBridge.mockClear()
})

afterEach(async () => {
  window.removeEventListener(OPEN_LIBRARY_EVENT, onLibraryEvent)
  if (pendingGate !== null) {
    pendingGate.resolve(fail('测试清理', 'NOT_FOUND'))
    pendingGate = null
    await settle(4)
  }
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  bindReaderNavigation()()
  cancelFolderNavigation()
  setWorkspaceNavigationPending(false)
})

describe('folder-reader 独审反例：真关活动篇 D2 候选顺序与逐次 active', () => {
  it('真实 TabBar 关 [A,B,C,D] 的 C：D missing 时先核 B 并激活；active 每次只 C→null→B', async () => {
    presentPapers = new Set(['pA', 'pB', 'pC', 'pD'])
    missingPapers = new Set(['pD'])
    bindReaderNavigation(realPorts())
    seedTabs(TAB_IDS, 'pC')
    mount(<TabBar />)
    const { trace, stop } = traceActive()
    try {
      act(() => {
        closeButton('pC').click()
      })
      expect(
        await waitFor(
          () =>
            useReaderStore.getState().tabs['pC'] === undefined &&
            useReaderStore.getState().activeId !== null &&
            useReaderStore.getState().activeId !== 'pC'
        )
      ).toBe(true)
      await settle(4)
      expect(selectRequests().map((req) => req.paperId)).toEqual(['pD', 'pB'])
      expect(trace).toEqual(['pC', null, 'pB'])
      expect(useReaderStore.getState().activeId).toBe('pB')
      expect(libraryEvents).toBe(0)
    } finally {
      stop()
    }
  })

  it('真实 TabBar 关 [A,B,C,D] 的 C：D、B 均 missing 时再核 A；active 每次只 C→null→A', async () => {
    presentPapers = new Set(['pA', 'pB', 'pC', 'pD'])
    missingPapers = new Set(['pD', 'pB'])
    bindReaderNavigation(realPorts())
    seedTabs(TAB_IDS, 'pC')
    mount(<TabBar />)
    const { trace, stop } = traceActive()
    try {
      act(() => {
        closeButton('pC').click()
      })
      expect(
        await waitFor(
          () =>
            useReaderStore.getState().tabs['pC'] === undefined &&
            useReaderStore.getState().activeId !== null &&
            useReaderStore.getState().activeId !== 'pC'
        )
      ).toBe(true)
      await settle(4)
      expect(selectRequests().map((req) => req.paperId)).toEqual(['pD', 'pB', 'pA'])
      expect(trace).toEqual(['pC', null, 'pA'])
      expect(useReaderStore.getState().activeId).toBe('pA')
      expect(libraryEvents).toBe(0)
    } finally {
      stop()
    }
  })
})

describe('folder-reader 独审反例：末候选等待中离页/取消后 missing 零回库零激活', () => {
  it('末候选等待中真正离页（切到脉络视图卸载阅读器）：迟到 missing 零回库零激活', async () => {
    presentPapers = new Set(['pC', 'pD'])
    const gate = deferred<unknown>()
    holdPaper = 'pD'
    heldReply = gate.promise
    pendingGate = gate
    bindReaderNavigation(realPorts())
    seedTabs(['pC', 'pD'], 'pC')
    mount(<LeaveHost />)
    expect(
      await waitFor(() => host !== null && host.querySelector('[data-tab-id="pC"]') !== null)
    ).toBe(true)
    const leave = host?.querySelector<HTMLButtonElement>('[data-testid="leave-reader"]')
    if (!leave) throw new Error('未找到离页控件')
    const { trace, stop } = traceActive()
    try {
      act(() => {
        closeButton('pC').click()
      })
      expect(await waitFor(() => selectRequests().length === 1)).toBe(true)
      act(() => {
        leave.click()
      })
      expect(host?.querySelector('[role="tablist"]') === null).toBe(true)
      await act(async () => {
        gate.resolve(fail('篇不在当前文件夹', 'NOT_FOUND'))
        await Promise.resolve()
      })
      await settle(10)
      expect(selectRequests().map((req) => req.paperId)).toEqual(['pD'])
      expect(libraryEvents).toBe(0)
      expect(useReaderStore.getState().activeId).toBeNull()
      expect(trace).toEqual(['pC', null])
    } finally {
      stop()
    }
  })

  it('末候选等待中取消导航：迟到 missing 零回库零激活', async () => {
    presentPapers = new Set(['pC', 'pD'])
    const gate = deferred<unknown>()
    holdPaper = 'pD'
    heldReply = gate.promise
    pendingGate = gate
    bindReaderNavigation(realPorts())
    seedTabs(['pC', 'pD'], 'pC')
    mount(<TabBar />)
    const { trace, stop } = traceActive()
    try {
      act(() => {
        closeButton('pC').click()
      })
      expect(await waitFor(() => selectRequests().length === 1)).toBe(true)
      act(() => {
        cancelFolderNavigation()
      })
      await act(async () => {
        gate.resolve(fail('篇不在当前文件夹', 'NOT_FOUND'))
        await Promise.resolve()
      })
      await settle(10)
      expect(selectRequests().map((req) => req.paperId)).toEqual(['pD'])
      expect(libraryEvents).toBe(0)
      expect(useReaderStore.getState().activeId).toBeNull()
      expect(trace).toEqual(['pC', null])
    } finally {
      stop()
    }
  })
})
