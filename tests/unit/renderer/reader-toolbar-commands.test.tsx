// @vitest-environment jsdom
/**
 * [B6] 阅读器工具栏命令入口与单排顺序锁定。
 * [W12-E2 02d] 撤销/重做钮唯一课题头：按钮启用态=课题级方向可执行态（同代只读
 * 投影派生——B8 旧栈不再引回钮态），点击/激活=runGlobalHistory 同一入场槽恰一
 * 次；undoActiveTab/redoActiveTab 两旧入口=0（零调用哨兵）。工具顺序与保存两
 * 次锁定原样（保存命令=finalizeActiveTab 不变）。入场槽执行链的端到端强度由
 * w11-u-toolbar-topic-history（真实 surface→真实 submit→回显）承载——本件以计
 * 数 spy 锁接线归属，不重复端到端。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'

const mocks = vi.hoisted(() => ({
  finalizeActiveTab: vi.fn(() => Promise.resolve(true)),
  undoActiveTab: vi.fn(() => Promise.resolve(true)),
  redoActiveTab: vi.fn(() => Promise.resolve(true))
}))
vi.mock('../../../src/renderer/features/reader/state/reader-save-coordinator', async (importOriginal) => ({
  ...await importOriginal(),
  finalizeActiveTab: mocks.finalizeActiveTab,
  undoActiveTab: mocks.undoActiveTab,
  redoActiveTab: mocks.redoActiveTab
}))

/** 入场槽计数（点击归属面——本件锁「恰一次＋旧入口零」；执行链强度在 w11-u） */
const surfaceMocks = vi.hoisted(() => ({
  run: vi.fn((_direction: 'undo' | 'redo') => Promise.resolve(true))
}))
vi.mock('../../../src/renderer/app/topic-history/global-history-surface', async (importOriginal) => {
  const actual = await importOriginal<object>()
  return {
    ...actual,
    runGlobalHistorySurface: (direction: 'undo' | 'redo') => surfaceMocks.run(direction),
    peekGlobalHistorySurfaceFlight: () => null,
    subscribeGlobalHistorySurface: () => () => undefined
  }
})

import { ReaderToolbar } from '../../../src/renderer/features/reader/view/ReaderToolbar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  clearStack,
  pushUndo
} from '../../../src/renderer/features/reader/state/annotation-undo'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import {
  ensureTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'

const stubApi = makeApiStub({ reader: {}, notes: { get: vi.fn(), save: vi.fn() } })
void stubApi

let root: Root | null = null
let host: HTMLDivElement | null = null

const GENERATION = 'p1-toolbar:1'
/** 手建快照装桥（schema 真解析——投影派生面真实；执行面由 surface spy 承接） */
function installSnapshotBridge(past: unknown[], future: unknown[]): void {
  const snapshotOf = (): unknown => ({
    status: 'active', generation: GENERATION, version: 1, past, future,
    currentGeneration: GENERATION, currentVersion: 1
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'ws-dual-mode', acknowledgedRequestId: 0, snapshot: topicHistorySnapshotSchema.parse(snapshotOf()) } }),
    submit: async () => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(snapshotOf()) }),
    snapshot: async () => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(snapshotOf()) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation: GENERATION, requestId: 1, status: 'cancelled' as const, currentGeneration: GENERATION, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 课题顶单元（annotation-create/reader/p1——开放命令集成员；schema 真形） */
function createUnit(unitId: string): unknown {
  return {
    unitId, domain: 'reader', scopeId: ['p1'], command: 'annotation-create',
    forward: { kind: 'annotation-create', workspaceId: 'ws-dual-mode', paperId: 'p1', input: {} },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

function mount(): void {
  act(() => {
    root = createRoot(host!)
    root.render(
      <ReaderToolbar
        page={0}
        totalPages={1}
        zoom={1}
        color="yellow"
        onNavigate={() => undefined}
        onZoom={() => undefined}
        onColor={() => undefined}
        outlineOpen
        onToggleOutline={() => undefined}
        researchOpen
        onToggleResearch={() => undefined}
      />
    )
  })
}

function button(testId: string): HTMLButtonElement {
  const b = host!.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (b === null) throw new Error(`${testId} 不在场`)
  return b
}

beforeEach(async () => {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-dual-mode')
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  useReaderStore.setState({
    tabs: { p1: makeTab('p1', { instanceId: 'inst-p1' }) },
    order: ['p1'],
    activeId: 'p1'
  })
  useReaderStore.getState().markTabUnfinalized('p1')
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(async () => {
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  act(() => {
    root?.unmount()
  })
  clearStack('p1')
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  host?.remove()
  host = null
  root = null
  delete window.apiHistoryIsolation
})

describe('B6 阅读器工具栏命令', () => {
  it('保存/撤销/重做位于目录开关与翻页之间；保存两次接线活动 tab；撤/重点击=唯一课题头各一次、两旧入口零', async () => {
    installSnapshotBridge([createUnit('u-1')], [createUnit('u-2')])
    await ensureTopicHistorySession() // 绑定同代投影（撤销/重做两侧各一顶）
    mount()
    const outline = host!.querySelector('button[aria-label="展开或收起目录侧栏"]')!
    const save = button('reader-toolbar-save')
    const undo = button('reader-toolbar-undo')
    const redo = button('reader-toolbar-redo')
    const page = host!.querySelector('input[aria-label="跳转到页"]')!
    const research = host!.querySelector('button[aria-label="展开或收起研究面板"]')!
    const order: Array<[Element, Element]> = [
      [outline, save],
      [save, undo],
      [undo, redo],
      [redo, page],
      [page, research]
    ]
    for (const [before, after] of order) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(save.disabled).toBe(false)
    expect(undo.disabled).toBe(false) // 课题撤销顶在场
    expect(redo.disabled).toBe(false) // 课题重做顶在场

    await act(async () => {
      save.click()
      await Promise.resolve()
    })
    expect(mocks.finalizeActiveTab).toHaveBeenCalledTimes(1)

    // [B6 返工] 原生 type=button 是键盘激活载体；jsdom 不派发 Enter 默认
    // click，本锚显式补派浏览器默认动作并锁定可聚焦/可点状态。
    act(() => {
      save.focus()
      save.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      save.click()
    })
    expect(mocks.finalizeActiveTab).toHaveBeenCalledTimes(2)

    await act(async () => {
      undo.click()
    })
    expect(surfaceMocks.run).toHaveBeenCalledTimes(1)
    expect(surfaceMocks.run).toHaveBeenNthCalledWith(1, 'undo')
    expect(mocks.undoActiveTab).toHaveBeenCalledTimes(0) // 旧入口零
    await act(async () => {
      redo.click()
    })
    expect(surfaceMocks.run).toHaveBeenCalledTimes(2)
    expect(surfaceMocks.run).toHaveBeenNthCalledWith(2, 'redo')
    expect(mocks.redoActiveTab).toHaveBeenCalledTimes(0) // 旧入口零
    expect(host!.querySelector('.rdr-toolbar-scroll')).not.toBeNull()
  })

  it('保存钮恒载定稿范围实字（唯一档）；B8 旧栈不驱动撤/重钮态', async () => {
    mount()
    const save = button('reader-toolbar-save')
    expect(save.getAttribute('title')).toBe('定稿本篇')
    expect(save.textContent).toContain('定稿本篇')
    expect(save.querySelector('span.sr-only')?.textContent).toBe('定稿本篇')
    // 课题空（未绑定会话）→撤/重如实禁用；B8 旧栈入项不改钮态
    expect(button('reader-toolbar-undo').disabled).toBe(true)
    expect(button('reader-toolbar-redo').disabled).toBe(true)
    await act(async () => {
      pushUndo('p1', { kind: 'create', annotation: { ...makeAnnotation('旧栈值'), paperId: 'p1' } })
      await Promise.resolve()
    })
    expect(button('reader-toolbar-undo').disabled).toBe(true) // 旧栈不引回钮态
  })
})
