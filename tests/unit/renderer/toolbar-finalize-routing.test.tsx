// @vitest-environment jsdom
/**
 * W11 片 F 入口范围路由（W12-E2 02d 起=唯一语义，无档位分域）：图**主保存钮**
 * （LineageSaveButton 槽位）取代 W5 薄钮旁路——title/sr-only/清双侧说明明示
 * 「定稿当前文件夹」全课题范围；[RW4] 有工作时不依赖图 ready/Q/U、不以两侧空
 * 追加禁用（正控=按原会话发布的图修改工作；初空原生禁用与核实不授权=
 * v08h-finalize-toolbar-empty 专测）、busy/quit 冻结禁用、点击恰一次 finalize IPC
 * 且零 saveActiveFolder 落库；图页 Ctrl+S（含悬浮笔记框内）与主钮同一单飞（已有
 * 待写先 drain 成功再恰一 finalize——成功清双侧/队列/U 按修订，零旧
 * fireCommit+saveActiveFolder）。
 * reader「保存本篇」可见实字恒在、命令仍为本篇 finalizeTab；结果行按真实结果
 * 渲染（idle/busy 不渲染）、W5 薄钮退役不渲染。backend off 不再产生旧语义
 * （第二 describe 以 off 世界锁唯一语义）。
 */
import { installCommandFolder } from './folder-command-fixture'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

// [RW4] 工作正控夹具须在 makeApiStub 之后 import（其传递依赖会拉入注册表→
// api/client——先于此处登记 mock 会捕获真 api，注册表写链走不到桩）。
import { publishGraphWork } from './folder-finalize-work-fixture'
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
/** 收口→发令顺序（drain 成功先于 finalize 提交——invocation 真实序） */
const commandOrder: string[] = []

let bridgeVersion = 0

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) => topicHistorySnapshotSchema.parse({
    status: 'active', generation, version, past: [], future: [],
    currentGeneration: generation, currentVersion: version
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(0) } }),
    submit: async (req: { request: { requestId: number } }) => {
      submitted.push(req)
      commandOrder.push('finalize')
      // [RW4] 每次成功封口版本递增：第二发的回包与新投影同版，不落「异版结果未知」
      bridgeVersion += 1
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
          currentGeneration: generation, currentVersion: bridgeVersion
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
  commandOrder.length = 0
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installCommandFolder('default', generation, '__main__')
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

/** 无普通写在途（saved 且图未 ready）但按原会话有图修改工作——[RW4] 正控：
 *  可用性不依赖图 ready/Q/U/普通写队列；每次成功后由用例再造新工作。 */
function setIdleCleanNotReady(): void {
  act(() => {
    useLineageStore.setState({
      status: 'loading', saveStatus: 'clean', lastWriteError: null,
      queue: [], inflight: null, unfinalized: false, undoStack: [], redoStack: [], nodes: []
    })
  })
  publishGraphWork('__main__')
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
  it('主钮 title/sr-only=定稿当前文件夹＋清双侧说明可发现；W5 薄钮退役零在场；saved 且图未 ready 仍可点', async () => {
    setIdleCleanNotReady()
    await mountToolbar()
    const button = saveButton()
    expect(button.getAttribute('title')).toBe('定稿当前文件夹')
    expect(button.textContent).toContain('定稿当前文件夹')
    expect(button.querySelector('span.sr-only')?.textContent).toBe('定稿当前文件夹')
    // 范围明示（一个清楚标明范围的图命令/结果行）：清双侧说明=accessible description
    const descId = button.getAttribute('aria-describedby')
    expect(descId).not.toBeNull()
    expect(document.getElementById(descId!)?.textContent).toContain('清空当前文件夹的撤销和重做')
    // [RW4] 有图修改工作时无普通写且图未 ready 不禁用（不依赖图 ready/Q/U/tab）
    expect(button.disabled, 'saved 且图未 ready 不禁用（有图修改工作）').toBe(false)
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
    expect(line!.textContent).toContain('当前文件夹已定稿')
  })

  it('图页 Ctrl+S（含悬浮笔记框内）同达课题定稿：恰一次 IPC 且零 fireCommit', async () => {
    await render(<ShortcutHost />)
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)
    const sendCtrlS = (target: HTMLElement): void => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    }
    publishGraphWork('__main__') // [RW4] 真实工作正控：无工作零发令
    await act(async () => {
      sendCtrlS(document.body)
    })
    await act(async () => {
      await vi.waitFor(() => expect(submitted).toHaveLength(1), { timeout: 2000, interval: 10 })
    })
    expect(mocks.fireCommit).not.toHaveBeenCalled()
    // 悬浮笔记框内同命令（editable 目标不拦 Ctrl+S 的定稿分流）；成功后再造新工作
    publishGraphWork('__main__')
    await act(async () => {
      sendCtrlS(textarea)
    })
    await act(async () => {
      await vi.waitFor(() => expect(submitted).toHaveLength(2), { timeout: 2000, interval: 10 })
    })
    expect(mocks.fireCommit).not.toHaveBeenCalled()
    textarea.remove()
  })

  it('reader「保存本篇」恒以 title+sr-only 承载且命令仍为本篇保存', async () => {
    useReaderStore.setState({
      tabs: { 'p-1': makeTab('p-1', { status: 'ready' }) },
      order: ['p-1'],
      activeId: 'p-1'
    })
    await render(<ReaderToolbarCommands />)
    const button = host!.querySelector('[data-testid="reader-toolbar-save"]')
    expect(button).not.toBeNull()
    expect(button!.getAttribute('title')).toBe('保存本篇')
    expect(button!.textContent).toContain('保存本篇')
    expect(button!.querySelector('span.sr-only')?.textContent).toBe('保存本篇')
  })

  it('[Task 8] 图主钮与图页 Ctrl+S 经同一真实链路各发出一次定稿；已被其他监听消费的 Ctrl+S 零发令', async () => {
    setIdleCleanNotReady()
    await render(<><LineageToolbar graphName="主图" panes={PANES} /><ShortcutHost /></>)
    const waitSubmitted = async (count: number): Promise<void> => {
      await act(async () => {
        await vi.waitFor(() => expect(submitted).toHaveLength(count), { timeout: 2000, interval: 10 })
      })
      await act(async () => {
        await vi.waitFor(() => expect(getTopicFinalizeView().kind).not.toBe('busy'), { timeout: 3000, interval: 10 })
      })
    }
    await act(async () => {
      saveButton().dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await waitSubmitted(1)
    // [RW4] 每次成功后造新工作——已消费键的零发令也须在有工作下观察（无工作的零请求不是拦截证据）
    publishGraphWork('__main__')
    const consumed = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })
    consumed.preventDefault()
    await act(async () => {
      document.body.dispatchEvent(consumed)
    })
    expect(submitted, '已消费的 Ctrl+S 不发令').toHaveLength(1)
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    await waitSubmitted(2)
    expect(mocks.fireCommit, '两路均不预提交草稿').not.toHaveBeenCalled()
  })
})

describe('W12-E2 02d：off 世界同唯一语义（档位不再分域）', () => {
  beforeEach(() => {
    configureReaderHistoryBackend('off')
  })

  it('结果行按真实结果渲染（idle 不渲染）；W5 薄钮零在场；reader「保存本篇」恒在', async () => {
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
    expect(button!.getAttribute('title')).toBe('保存本篇')
    expect(button!.textContent).toContain('保存本篇')
    expect(host!.querySelector('[data-testid="lineage-finalize-btn"]')).toBeNull()
  })

  it('图页 Ctrl+S=课题定稿单飞：已有待写先 drain 成功再恰一 finalize；零旧 fire/主保存', async () => {
    // 可收口的真实目标：活动会话 ready+待写队列+未定稿标记（定稿参与者统一收口）
    const registry = (await import('../../../src/renderer/features/lineage/lineage-session-registry')).lineageRegistry
    const entry = registry.ensure('graph-save')
    entry.data.status = 'ready'
    entry.data.unfinalized = true
    entry.data.floatingNotes = []
    entry.data.nodes = [{
      id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0,
      folderId: 'graph-save', x: 1, y: 0, createdAt: '', updatedAt: ''
    }]
    installCommandFolder('default', generation, 'graph-save')
    registry.activate('graph-save')
    const drainOrder: string[] = []
    mocks.patchNode.mockImplementation(async () => {
      drainOrder.push('patch')
      commandOrder.push('patch')
      return { ok: true as const, data: { id: 'n', paperId: 'p', title: '图卡', year: 2026, month: 1, slot: 0, folderId: 'graph-save', x: 2, y: 0, createdAt: '', updatedAt: '' } }
    })
    entry.lane.enqueue({ kind: 'patch-node', id: 'n', patch: { x: 2 } })
    await render(<ShortcutHost />)
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    // 已有待写先 drain 成功再恰一 finalize（invocation 真实序=patch→finalize）
    await act(async () => {
      await vi.waitFor(() => expect(submitted).toHaveLength(1), { timeout: 2000, interval: 10 })
    })
    expect(mocks.patchNode).toHaveBeenCalledTimes(1)
    expect(mocks.fireCommit).not.toHaveBeenCalled() // 零旧预提交
    expect(commandOrder).toEqual(['patch', 'finalize'])
    // 成功凭证与清双侧：队列清、U 按修订清（B8 redo 不属本命令面）
    expect(entry.data.queue).toHaveLength(0)
    expect(entry.data.unfinalized).toBe(false)
  })
})
