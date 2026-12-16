// @vitest-environment jsdom
/**
 * [B6 返工 4] 工具栏按钮 Space 归原生按钮激活，不冒泡为 PDF 空格滚动。
 * jsdom 不产生原生 keyup→click，这里显式分开模拟浏览器默认动作。
 * [W12-E2 02d] 撤/重按钮的键盘激活/点击=唯一课题头恰一次（runGlobalHistory 同
 * 一入场槽计数 spy 承接接线面；undoActiveTab/redoActiveTab 两旧入口=0）。入场
 * 槽执行链端到端强度由 w11-u-toolbar-topic-history 承载。
 */
import { act, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab, makeAnnotation } from '../../utils/factories'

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
import { useReaderShortcutHandlers } from '../../../src/renderer/features/reader/view/reader-shortcut-handlers'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { clearStack, pushUndo, settleUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { setReaderHistoryWorkspaceId, configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import {
  ensureTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'
configureReaderHistoryBackend('reader')
setReaderHistoryWorkspaceId('ws-02b-unpin') // [W12-E1②] 过渡期缺省已改 lineage；档位不再参与键面——显式钉住维持可复现装配

const GENERATION = 'p-key-topic:1'
/** 手建快照装桥（schema 真解析——投影派生面真实；执行面由 surface spy 承接） */
function installSnapshotBridge(past: unknown[], future: unknown[]): void {
  const snapshotOf = (): unknown => ({
    status: 'active', generation: GENERATION, version: 1, past, future,
    currentGeneration: GENERATION, currentVersion: 1
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'ws-02b-unpin', acknowledgedRequestId: 0, snapshot: topicHistorySnapshotSchema.parse(snapshotOf()) } }),
    submit: async () => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(snapshotOf()) }),
    snapshot: async () => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(snapshotOf()) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation: GENERATION, requestId: 1, status: 'cancelled' as const, currentGeneration: GENERATION, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}
function createUnit(unitId: string): unknown {
  return {
    unitId, domain: 'reader', scopeId: ['p-key'], command: 'annotation-create',
    forward: { kind: 'annotation-create', workspaceId: 'ws-02b-unpin', paperId: 'p-key', input: {} },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

const stubApi = makeApiStub({ reader: {}, notes: { get: vi.fn(), save: vi.fn() } })
void stubApi

let root: Root | null = null
let host: HTMLDivElement | null = null

function ReaderShell(): JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useReaderShortcutHandlers(scrollRef)
  return (
    <div ref={scrollRef} data-testid="pdf-scroll">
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
    </div>
  )
}

function button(testId: string): HTMLButtonElement {
  const el = host?.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (el === null || el === undefined) throw new Error(`${testId} 不在场`)
  return el
}

function annotation(comment: string) {
  return { ...makeAnnotation(comment), paperId: 'p-key' }
}

function assertNativeSpace(el: HTMLButtonElement, scrollBy: ReturnType<typeof vi.fn>): void {
  const keydown = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
  const keyup = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })
  act(() => {
    el.focus()
    el.dispatchEvent(keydown)
    el.dispatchEvent(keyup)
  })
  expect(keydown.defaultPrevented).toBe(false)
  expect(keyup.defaultPrevented).toBe(false)
  expect(scrollBy).not.toHaveBeenCalled()
}

beforeEach(() => {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  useReaderStore.setState({ tabs: { 'p-key': makeTab('p-key', { instanceId: 'inst-key' }) }, order: ['p-key'], activeId: 'p-key' })
  useReaderStore.getState().markTabUnfinalized('p-key')
  host = document.createElement('div')
  document.body.appendChild(host)
  act(() => {
    root = createRoot(host!)
    root.render(<ReaderShell />)
  })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  clearStack('p-key')
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  host?.remove()
  host = null
  root = null
  resetTopicHistoryClientForTests()
  delete window.apiHistoryIsolation
})

describe('B6 工具栏键盘路由', () => {
  it('Enter/Space 激活保存；Space 不触发 PDF 滚动', async () => {
    const scroll = host!.querySelector<HTMLDivElement>('[data-testid="pdf-scroll"]')!
    const scrollBy = vi.fn()
    scroll.scrollBy = scrollBy
    const save = button('reader-toolbar-save')
    expect(save.disabled).toBe(false)
    assertNativeSpace(save, scrollBy)
    act(() => {
      save.click()
    })
    expect(mocks.finalizeActiveTab).toHaveBeenCalledTimes(1)
    // jsdom 不合成 Enter 默认 click；原生 keydown 与浏览器默认 click 分开模拟。
    act(() => {
      save.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      save.click()
    })
    expect(mocks.finalizeActiveTab).toHaveBeenCalledTimes(2)
  })

  it('Undo 的 Space 保持默认动作并激活启用按钮，不触发 PDF 滚动；点击=唯一课题头一次', async () => {
    installSnapshotBridge([createUnit('u-key-undo')], [])
    await ensureTopicHistorySession()
    const scroll = host!.querySelector<HTMLDivElement>('[data-testid="pdf-scroll"]')!
    const scrollBy = vi.fn()
    scroll.scrollBy = scrollBy
    const undo = button('reader-toolbar-undo')
    expect(undo.disabled).toBe(false) // 课题撤销顶在场
    assertNativeSpace(undo, scrollBy)
    act(() => {
      undo.click()
    })
    expect(surfaceMocks.run).toHaveBeenCalledTimes(1)
    expect(surfaceMocks.run).toHaveBeenNthCalledWith(1, 'undo')
    expect(mocks.undoActiveTab).toHaveBeenCalledTimes(0) // 旧入口零
  })

  it('Redo 的 Space 保持默认动作并激活启用按钮，不触发 PDF 滚动；点击=唯一课题头一次', async () => {
    installSnapshotBridge([], [createUnit('u-key-redo')])
    await ensureTopicHistorySession()
    const scroll = host!.querySelector<HTMLDivElement>('[data-testid="pdf-scroll"]')!
    const scrollBy = vi.fn()
    scroll.scrollBy = scrollBy
    act(() => {
      pushUndo('p-key', { kind: 'create', annotation: annotation('key redo 旧栈占位') })
      settleUndo('p-key', pushUndo('p-key', { kind: 'create', annotation: annotation('key redo') }))
    })
    const redo = button('reader-toolbar-redo')
    expect(redo.disabled).toBe(false) // 课题重做顶在场（B8 旧栈不参与钮态）
    assertNativeSpace(redo, scrollBy)
    act(() => {
      redo.click()
    })
    expect(surfaceMocks.run).toHaveBeenCalledTimes(1)
    expect(surfaceMocks.run).toHaveBeenNthCalledWith(1, 'redo')
    expect(mocks.redoActiveTab).toHaveBeenCalledTimes(0) // 旧入口零
  })
})
