// @vitest-environment jsdom
/**
 * [T6.2] folder-reader 独审反例补充（renderer-plan §3 发布 / CURRENT 第21行③）：
 * 核准发布早于真实 ReaderPage 挂载，且首次真实 reader.open 失败。
 *
 * 锁点（当前实现先红）：
 * - 无锚打开经真实 requestOpenPaper 发布端口、真实 app/folder-navigation 核准
 *   与真实 reader-navigation 提交段（loading+已核准事件）落地；核准发布发生在
 *   ReaderPage 尚未挂载之前；
 * - 首次 api.reader.open 失败只产生一次核准、一次调用与一次失败提示；
 * - 随后挂载真实 ReaderPage：只接未消费流程，不得因无锚闩锁消费再次触发核准、
 *   reader.open 或失败提示；
 * - 只有显式重新发起打开意图才允许第二次核准与第二次 reader.open，并成功落 ready；
 * - 保留真实 open-paper-bus、真实 ReaderPage 挂载、真实 reader.store；仅隔离
 *   重型 PDF 渲染依赖与 API/IPC 边界，不替换 store/总线为静态替身。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
import type {
  FolderContext,
  FolderContextRequest,
  FolderContextSelectRequest
} from '../../../src/shared/history/folder-context'

const CTX_A: FolderContext = { workspaceId: 'w1', generation: 'g1', folderId: 'f-a', folderEpoch: 1 }

interface Gate {
  promise: Promise<void>
  open(): void
}

function gate(): Gate {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } }

function ok<T>(data: T): ApiResult<T> {
  return { ok: true, data }
}

function fail(message: string, code = 'DB_ERROR'): ApiResult<never> {
  return { ok: false, error: { code, message } }
}

let firstGate: Gate | null = null
let retryAllowed = false
let openCalls = 0
const approvedEvents: Array<{ paperId: string; approved: boolean }> = []

const folderContextBridge = vi.fn(async (req: FolderContextRequest): Promise<unknown> => {
  if (req.kind !== 'select') return fail('意外的 folderContext 非 select 请求')
  if (req.targetFolderId !== CTX_A.folderId || req.paperId !== 'p1') {
    return fail('folderContext 目标不符')
  }
  if (
    req.expected.workspaceId !== CTX_A.workspaceId ||
    req.expected.generation !== CTX_A.generation ||
    req.expected.folderId !== CTX_A.folderId ||
    req.expected.folderEpoch !== CTX_A.folderEpoch
  ) {
    return fail('folderContext expected 与来源不符')
  }
  return ok({ ...CTX_A })
})

/** 真实 reader.open IPC 边界：首次显式失败；未经显式重试的标志前任何补发也失败 */
const openReader = vi.fn(async (_req: { paperId: string }): Promise<unknown> => {
  openCalls += 1
  const callNo = openCalls
  if (callNo === 1) {
    const currentGate = firstGate
    if (currentGate !== null) await currentGate.promise
    return fail('首次打开失败')
  }
  if (!retryAllowed) return fail('首次打开失败')
  return ok({ fileUrl: 'app-file://p1', fileName: 'p1.pdf', title: '重试论文', lastReadPage: 0 })
})

const listAnnotations = vi.fn(async (_req: { paperId: string }): Promise<unknown> => ok([]))
const saveProgress = vi.fn(async (): Promise<unknown> => ok(null))

makeApiStub({
  workspaces: { folderContext: folderContextBridge },
  reader: { open: openReader, listAnnotations, saveProgress }
})

vi.mock('../../../src/renderer/features/reader/state/PdfDocProvider', () => ({
  PdfDocProvider: () => null
}))

vi.mock('../../../src/renderer/features/reader/view/PageColumn', () => ({
  PageColumn: () => null,
  nearestPage: () => 0
}))

import { ReaderPage } from '../../../src/renderer/features/reader/view/ReaderPage'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  createLibraryStoreInitialState,
  useLibraryStore
} from '../../../src/renderer/features/library/library.store'
import {
  cancelFolderNavigation,
  canLeaveEditor,
  currentNavigationId,
  requestFolderNavigation,
  setWorkspaceNavigationPending
} from '../../../src/renderer/app/folder-navigation'
import { bindReaderNavigation } from '../../../src/renderer/features/reader/reader-navigation'
import {
  OPEN_PAPER_EVENT,
  isApprovedPaperEvent,
  requestOpenPaper,
  takePendingOpenPaper,
  type OpenPaperRequest
} from '../../../src/renderer/shared/open-paper-bus'

let root: Root | null = null
let host: HTMLDivElement | null = null

const onPaperEvent = (event: Event): void => {
  const detail = (event as CustomEvent<OpenPaperRequest>).detail
  approvedEvents.push({
    paperId: typeof detail?.paperId === 'string' ? detail.paperId : '',
    approved: isApprovedPaperEvent(event)
  })
}

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

function selectRequests(): FolderContextSelectRequest[] {
  return folderContextBridge.mock.calls
    .map((call) => call[0] as FolderContextRequest)
    .filter((req): req is FolderContextSelectRequest => req.kind === 'select')
}

function selectPaperIds(): string[] {
  return selectRequests().map((req) => req.paperId ?? '')
}

function openPaperIds(): string[] {
  return openReader.mock.calls.map((call) => {
    const arg = call[0] as { paperId?: unknown } | undefined
    return typeof arg?.paperId === 'string' ? arg.paperId : ''
  })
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

beforeEach(() => {
  vi.clearAllMocks()
  toastStoreSpy.mockClear()
  approvedEvents.length = 0
  firstGate = null
  retryAllowed = false
  openCalls = 0
  window.addEventListener(OPEN_PAPER_EVENT, onPaperEvent)
  bindReaderNavigation()()
  cancelFolderNavigation()
  setWorkspaceNavigationPending(false)
  takePendingOpenPaper()
  useReaderStore.setState({
    tabs: {},
    order: [],
    activeId: null,
    noteHighlight: null,
    scrollRequest: null,
    researchOpen: false
  })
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
})

afterEach(async () => {
  if (firstGate !== null) {
    firstGate.open()
    firstGate = null
    await settle(4)
  }
  window.removeEventListener(OPEN_PAPER_EVENT, onPaperEvent)
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  takePendingOpenPaper()
  bindReaderNavigation()()
  cancelFolderNavigation()
  setWorkspaceNavigationPending(false)
})

describe('folder-reader 独审反例：核准发布早于 ReaderPage 挂载且首次 open 失败', () => {
  it('一次核准、一次真实 reader.open、一次失败提示；真实 ReaderPage 挂载不重发，显式重试才第二次', async () => {
    firstGate = gate()
    bindReaderNavigation({
      requestFolderNavigation,
      currentNavigationId,
      canLeaveEditor,
      activeFolderId: () => useLibraryStore.getState().ctx?.folderId ?? null
    })
    requestOpenPaper('p1', 'f-a')

    // 核准发布已落地并同步准备 loading（真实 ReaderPage 尚未挂载）
    expect(await waitFor(() => openReader.mock.calls.length === 1)).toBe(true)
    expect(selectPaperIds()).toEqual(['p1'])
    expect(openPaperIds()).toEqual(['p1'])
    expect(approvedEvents.map((event) => event.approved)).toEqual([true])
    expect(useReaderStore.getState().tabs['p1']?.status).toBe('loading')
    expect(useReaderStore.getState().tabs['p1']?.folderId).toBe('f-a')
    expect(useReaderStore.getState().activeId).toBe('p1')

    // 首次 reader.open 在 ReaderPage 挂载前失败：恰一次失败提示
    await act(async () => {
      firstGate?.open()
      await Promise.resolve()
    })
    expect(await waitFor(() => useReaderStore.getState().tabs['p1']?.status === 'error')).toBe(true)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith('首次打开失败', 'error')

    // 真实 ReaderPage 挂载：不得消费闩锁再次核准/打开/提示
    mount(<ReaderPage />)
    await settle(12)
    expect(openReader.mock.calls.length).toBe(1)
    expect(selectPaperIds()).toEqual(['p1'])
    expect(approvedEvents.length).toBe(1)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(useReaderStore.getState().tabs['p1']?.status).toBe('error')
    expect(useReaderStore.getState().activeId).toBe('p1')
    expect(host?.textContent ?? '').toContain('打开文献失败')

    // 显式重试（重新发起打开意图）才允许第二次核准与第二次真实 reader.open
    retryAllowed = true
    await act(async () => {
      requestOpenPaper('p1', 'f-a')
      await Promise.resolve()
    })
    expect(await waitFor(() => useReaderStore.getState().tabs['p1']?.status === 'ready')).toBe(true)
    await settle(4)
    expect(selectPaperIds()).toEqual(['p1', 'p1'])
    expect(openPaperIds()).toEqual(['p1', 'p1'])
    expect(approvedEvents.map((event) => event.approved)).toEqual([true, true])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(useReaderStore.getState().tabs['p1']?.title).toBe('重试论文')
    expect(useReaderStore.getState().tabs['p1']?.folderId).toBe('f-a')
    expect(useReaderStore.getState().activeId).toBe('p1')
  })
})
