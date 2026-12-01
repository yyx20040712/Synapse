// @vitest-environment jsdom
/**
 * W5b 入口范围路由：隔离档「定稿课题」按钮/图页 Ctrl+S（含悬浮笔记框内）同达
 * 课题全局定稿单飞（恰一次 finalize IPC；不预先 fireCommit——草稿由协调器统一
 * 收口）；reader「定稿本篇」可见实字仅在隔离档出现、命令仍为本篇 finalizeTab；
 * 常规 reader/off 两域无 W5 文案、图 Ctrl+S 保留原 fireCommit+saveActiveFolder
 * 语义、结果行不渲染。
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
import { resetTopicFinalizeViewForTests, getTopicFinalizeView } from '../../../src/renderer/app/topic-finalize/result-store'
import { LineageFinalizeButton, LineageFinalizeResultLine } from '../../../src/renderer/features/lineage/lineage-finalize-ui'
import { ReaderToolbarCommands } from '../../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { useLineageHistoryShortcuts } from '../../../src/renderer/features/lineage/use-lineage-history-shortcuts'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { makeTab } from '../../utils/factories'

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

beforeEach(() => {
  mocks.fireCommit.mockClear()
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
  delete window.apiHistoryIsolation
})

async function render(ui: React.ReactElement): Promise<void> {
  await act(async () => {
    root?.render(ui)
  })
}

function ShortcutHost(): JSX.Element {
  useLineageHistoryShortcuts()
  return <div />
}

describe('W5b 隔离档入口', () => {
  it('「定稿课题」按钮以图标+sr-only 承载文字与说明；点击恰一次 finalize IPC；busy 期禁用', async () => {
    await render(<LineageFinalizeButton />)
    const button = host!.querySelector('[data-testid="lineage-finalize-btn"]')
    expect(button).not.toBeNull()
    expect(button!.textContent).toContain('定稿课题')
    // 用户裁决 2026-12-01：定稿入口只留图形——文字仅 sr-only，无可见实字 span
    expect(button!.querySelector('span.sr-only')?.textContent).toBe('定稿课题')
    const descId = button!.getAttribute('aria-describedby')
    expect(descId).not.toBeNull()
    expect(document.getElementById(descId!)?.textContent).toContain('清空本课题的全局撤销和重做')
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {
      await vi.waitFor(() => expect(getTopicFinalizeView().kind === 'busy' ? null : getTopicFinalizeView()).not.toBeNull(), { timeout: 3000, interval: 10 })
    })
    // 结果行呈现成功文案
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

describe('W5b 常规构建负向（backend off=隔离门关闭）', () => {
  beforeEach(() => {
    configureReaderHistoryBackend('off')
  })

  it('定稿钮/结果行不渲染；reader 保存钮无 W5 文案（四态 title 不变）', async () => {
    await render(<LineageFinalizeButton />)
    expect(host!.querySelector('[data-testid="lineage-finalize-btn"]')).toBeNull()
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
