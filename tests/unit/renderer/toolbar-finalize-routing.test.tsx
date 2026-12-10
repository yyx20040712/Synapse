// @vitest-environment jsdom
/**
 * W11 片 F 入口范围路由：隔离档图**主保存钮**（LineageSaveButton 槽位）取代
 * W5 薄钮旁路——title/sr-only/清双侧说明明示「定稿课题」全课题范围、无 IO 也
 * 可显式定稿（不依赖图 ready/Q/U、不以两侧空禁用）、busy/quit 冻结禁用、点击
 * 恰一次 finalize IPC 且零 saveActiveFolder 落库；图页 Ctrl+S（含悬浮笔记框内）
 * 与主钮同一单飞。reader「定稿本篇」可见实字仅在隔离档出现、命令仍为本篇
 * finalizeTab；常规 reader/off 两域无 W5 文案、图主钮保持四态原语义、图 Ctrl+S
 * 保留原 fireCommit+saveActiveFolder 语义、结果行不渲染、W5 薄钮退役不渲染。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
const mocks = vi.hoisted(() => ({
  fireCommit: vi.fn(),
  patchNode: vi.fn(() => Promise.resolve({ ok: true as const, data: { id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-save', x: 2, y: 0, createdAt: '', updatedAt: '' } }))
}))
/** 类型仅取 actual 的形状（运行时经 importOriginal 返回同模块）。 */
type LineageNoteDraftModule = {
  fireLineageNoteCommit: (...args: unknown[]) => void
}
vi.mock('../../../src/renderer/features/lineage/lineage-note-draft', async (importOriginal) => {
  const actual = await importOriginal<LineageNoteDraftModule & Record<string, unknown>>()
  return { ...actual, fireLineageNoteCommit: (...args: unknown[]) => mocks.fireCommit(...args) }
})

import { makeApiStub } from '../../utils/api-client-mock'
makeApiStub({ lineage: { patchNode: mocks.patchNode } })

import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests, getTopicFinalizeView, setTopicFinalizeView } from '../../../src/renderer/app/topic-finalize/result-store'
import { LineageFinalizeResultLine } from '../../../src/renderer/features/lineage/lineage-finalize-ui'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import type { LineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'
import { ReaderToolbarCommands } from '../../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { useLineageHistoryShortcuts } from '../../../src/renderer/features/lineage/use-lineage-history-shortcuts'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { makeTab } from '../../utils/factories'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'

const generation = 'w5-toolbar:1'
let submitted: unknown[] = []

let bridgeVersion = 0

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) => topicHistorySnapshotSchema.parse({
    status: 'active', generation, version, past: [], future: [],
    currentGeneration: generation, currentVersion: version
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: snapshotOf(0) } }),
    submit: async (req: { request: { requestId: number } }) => {
      submitted.push(req)
      bridgeVersion = Math.max(bridgeVersion, 1)
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: 1,
          currentGeneration: generation, currentVersion: 1
        })
      }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

let root: Root | null = null
let host: HTMLDivElement | null = null

/** 工具栏注入面（lineage-toolbar-session 同形状——本件不测开关行为） */
const PANES: LineagePaneControls = {
  navCollapsed: false,
  toggleNav: () => undefined,
  sidebar: {
    width: 252,
    collapsed: false,
    onResizeStart: () => undefined,
    onResizeKey: () => undefined,
    collapse: () => undefined,
    expand: () => undefined
  }
}

beforeEach(() => {
  mocks.fireCommit.mockClear()
  mocks.patchNode.mockClear()
  submitted = []
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  resetLineageSessionsForTests()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  host?.remove()
  root = null
  resetLineageSessionsForTests()
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  setQuitClosing(false)
  delete window.apiHistoryIsolation
})

async function render(ui: React.ReactElement): Promise<void> {
  await act(async () => {
    root?.render(ui)
  })
}

/** 无 IO 无脏工作态（saved 且图未 ready——常规档必禁用；隔离档仍可显式定稿） */
function setIdleCleanNotReady(): void {
  act(() => {
    useLineageStore.setState({
      status: 'loading', saveStatus: 'clean', lastWriteError: null,
      queue: [], inflight: null, unfinalized: false, undoStack: [], redoStack: [], nodes: []
    })
  })
}

async function mountToolbar(): Promise<void> {
  await render(<LineageToolbar graphName="主图" panes={PANES} />)
}

function saveButton(): HTMLButtonElement {
  const el = host!.querySelector<HTMLButtonElement>('[data-testid="lineage-save-btn"]')
  if (el === null) throw new Error('主保存钮未渲染')
  return el
}

function ShortcutHost(): JSX.Element {
  useLineageHistoryShortcuts()
  return <div />
}

describe('W11 片 F 隔离档：图主保存钮=全课题定稿入口（取代 W5 薄钮旁路）', () => {
  it('主钮 title/sr-only=定稿课题＋清双侧说明可发现；W5 薄钮退役零在场；saved 且图未 ready 仍可点', async () => {
    setIdleCleanNotReady()
    await mountToolbar()
    const button = saveButton()
    expect(button.getAttribute('title')).toBe('定稿课题')
    expect(button.textContent).toContain('定稿课题')
    expect(button.querySelector('span.sr-only')?.textContent).toBe('定稿课题')
    // 范围明示（一个清楚标明范围的图命令/结果行）：清双侧说明=accessible description
    const descId = button.getAttribute('aria-describedby')
    expect(descId).not.toBeNull()
    expect(document.getElementById(descId!)?.textContent).toContain('清空本课题的全局撤销和重做')
    // 无 IO 仍可显式定稿：saved 且 !canSave 不禁用（不依赖图 ready/Q/U/tab）
    expect(button.disabled, 'saved 且图未 ready 不禁用（显式全局清两侧）').toBe(false)
    // W5 薄钮退役（本片使命——既有存在锁迁主钮后的负锚）
    expect(host!.querySelector('[data-testid="lineage-finalize-btn"]')).toBeNull()
  })

  it('busy（定稿单飞在途投影）禁用；quit 冻结禁用；解除后恢复可点', async () => {
    setIdleCleanNotReady()
    await mountToolbar()
    expect(saveButton().disabled).toBe(false)
    act(() => {
      setTopicFinalizeView({ kind: 'busy' })
    })
    expect(saveButton().disabled, '定稿 flight 在途禁用').toBe(true)
    act(() => {
      setTopicFinalizeView({ kind: 'idle' })
    })
    expect(saveButton().disabled).toBe(false)
    act(() => {
      setQuitClosing(true)
    })
    expect(saveButton().disabled, 'quit 冻结禁用（退出收口门）').toBe(true)
    act(() => {
      setQuitClosing(false)
    })
    expect(saveButton().disabled).toBe(false)
  })

  it('点击主钮=恰一次 finalize IPC 且零 saveActiveFolder 落库；结果行呈现成功', async () => {
    setIdleCleanNotReady()
    await mountToolbar()
    await act(async () => {
      saveButton().dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {
      await vi.waitFor(() => expect(getTopicFinalizeView().kind === 'busy' ? null : getTopicFinalizeView()).not.toBeNull(), { timeout: 3000, interval: 10 })
    })
    expect(submitted).toHaveLength(1)
    expect(mocks.patchNode, '零 saveActiveFolder 落库（分档旁路退役）').not.toHaveBeenCalled()
    await render(<LineageFinalizeResultLine />)
    const line = host!.querySelector('[data-testid="lineage-finalize-result"]')
    expect(line).not.toBeNull()
    expect(line!.textContent).toContain('课题已定稿')
  })

  it('图页 Ctrl+S（含悬浮笔记框内）同达课题定稿：恰一次 IPC 且零 fireCommit', async () => {
    await render(<ShortcutHost />)
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)
    const sendCtrlS = (target: HTMLElement): void => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    }
    await act(async () => {
      sendCtrlS(document.body)
    })
    await act(async () => {
      await vi.waitFor(() => expect(submitted).toHaveLength(1), { timeout: 2000, interval: 10 })
    })
    expect(mocks.fireCommit).not.toHaveBeenCalled()
    // 悬浮笔记框内同命令（editable 目标不拦 Ctrl+S 的定稿分流）
    await act(async () => {
      sendCtrlS(textarea)
    })
    await act(async () => {
      await vi.waitFor(() => expect(submitted).toHaveLength(2), { timeout: 2000, interval: 10 })
    })
    expect(mocks.fireCommit).not.toHaveBeenCalled()
    textarea.remove()
  })

  it('reader「定稿本篇」仅在隔离档以 title+sr-only 承载且命令仍为本篇保存', async () => {
    useReaderStore.setState({
      tabs: { 'p-1': makeTab('p-1', { status: 'ready' }) },
      order: ['p-1'],
      activeId: 'p-1'
    })
    await render(<ReaderToolbarCommands />)
    const button = host!.querySelector('[data-testid="reader-toolbar-save"]')
    expect(button).not.toBeNull()
    expect(button!.getAttribute('title')).toBe('定稿本篇')
    expect(button!.textContent).toContain('定稿本篇')
    expect(button!.querySelector('span.sr-only')?.textContent).toBe('定稿本篇')
  })
})

describe('W11 片 F 常规构建负向（backend off=隔离门关闭）', () => {
  beforeEach(() => {
    configureReaderHistoryBackend('off')
  })

  it('W5 薄钮退役零在场；图主钮无定稿文案（四态 title 不变）；结果行不渲染', async () => {
    await render(<LineageFinalizeResultLine />)
    expect(host!.querySelector('[data-testid="lineage-finalize-result"]')).toBeNull()
    useReaderStore.setState({
      tabs: { 'p-1': makeTab('p-1', { status: 'ready' }) },
      order: ['p-1'],
      activeId: 'p-1'
    })
    await render(<ReaderToolbarCommands />)
    const button = host!.querySelector('[data-testid="reader-toolbar-save"]')
    expect(button).not.toBeNull()
    expect(button!.getAttribute('title')).not.toContain('定稿本篇')
    expect(button!.textContent).not.toContain('定稿本篇')
  })

  it('图页 Ctrl+S 保留原语义：fireCommit 先行、真实 saveActiveFolder 落库（redo 清账）且零隔离 submit', async () => {
    // 可保存的真实目标：活动会话 ready+待写队列+未定稿标记+redo 项
    const registry = (await import('../../../src/renderer/features/lineage/lineage-session-registry')).lineageRegistry
    const entry = registry.ensure('graph-save')
    entry.data.status = 'ready'
    entry.data.unfinalized = true
    entry.data.redoStack = [{ id: 'h-1', folderId: 'graph-save', command: 'moveNode', changes: [] }]
    entry.data.floatingNotes = []
    entry.data.nodes = [{
      id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0,
      folderId: 'graph-save', x: 1, y: 0, createdAt: '', updatedAt: ''
    }]
    registry.activate('graph-save')
    mocks.patchNode.mockResolvedValueOnce({ ok: true as const, data: { id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-save', x: 2, y: 0, createdAt: '', updatedAt: '' } })
    entry.lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 2 } })
    await render(<ShortcutHost />)
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    // 真实保存链执行：显式保存=drain 落库（patchNode 被调）+清 redo/U
    await act(async () => {
      await vi.waitFor(() => expect(mocks.patchNode).toHaveBeenCalledTimes(1), { timeout: 2000, interval: 10 })
    })
    expect(mocks.fireCommit).toHaveBeenCalled()
    // 调用顺序：先 commit 草稿（fireCommit）再落库（patchNode——invocation 序）
    const commitOrder = mocks.fireCommit.mock.invocationCallOrder[0]
    const patchOrder = mocks.patchNode.mock.invocationCallOrder.at(-1)
    expect(commitOrder).toBeDefined()
    expect(patchOrder).toBeDefined()
    expect(commitOrder).toBeLessThan(patchOrder as number)
    // 显式保存清账（B8 语义：redo 清、U 清——旧保存真实发生的落库+清账证据）
    expect(entry.data.redoStack).toHaveLength(0)
    expect(entry.data.unfinalized).toBe(false)
    expect(entry.data.queue).toHaveLength(0)
    expect(submitted).toHaveLength(0)
  })
})
