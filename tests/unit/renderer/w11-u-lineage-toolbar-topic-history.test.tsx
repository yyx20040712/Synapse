// @vitest-environment jsdom
/**
 * [W11 片 U] 隔离档 lineage 工具栏撤销/重做与 W8 键面同头（课题级方向可执行态）。
 * 契约面：点击走 runGlobalHistory 同一入场槽（不触 B8 store().undo/redo）；无
 * 可见图/无顶如实禁用；跨域顶（reader 顶）同样可点可执行——焦点不决定业务头；
 * 冻结禁用；常规档照旧 store undo/redo 课题层零接触（负锚）。装配沿 w8-key-
 * routing-fixture（先 import 夹具、后 import 被测模块——vi.mock 顺序契约）。
 */
import { vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
makeApiStub({ reader: {}, notes: { get: vi.fn(), save: vi.fn() } })

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  FOLDER_A, forwardEdgeLabel, leaveLineagePage, publishedReaderTop,
  seedReaderTab, setupW8Keys, spyLineageHistory, teardownW8Keys
} from './w8-key-routing-fixture'
import { counters } from './w8-key-routing-steps'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import type { LineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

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

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(async () => {
  await setupW8Keys()
  useLineageViewStore.setState({ mode: 'edit' })
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  setQuitClosing(false)
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownW8Keys()
})

function mountLineageToolbar(): void {
  act(() => {
    root = createRoot(host!)
    root.render(<LineageToolbar graphName="主图" panes={PANES} />)
  })
}

function button(testId: string): HTMLButtonElement {
  const b = host!.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (b === null) throw new Error(`${testId} 不在场`)
  return b
}

const settle = async (): Promise<void> => {
  await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })
}

it('隔离档 lineage 撤销/重做钮与键面同头：有顶可点、点击走唯一课题头、B8 store undo 零触发', async () => {
  await forwardEdgeLabel(FOLDER_A, '边A改') // 课题顶=lineage/edge-label（可见图=folder-a）
  mountLineageToolbar()
  expect(button('lineage-undo').disabled).toBe(false) // 有顶可点（可见图同图）
  expect(button('lineage-redo').disabled).toBe(true)
  const spies = spyLineageHistory()
  try {
    const c = counters()
    await act(async () => { button('lineage-undo').click() })
    await settle()
    expect(c.submitDelta()).toBe(1) // 同一入场槽恰好一逆写
    expect(c.reverse()).toMatchObject({ direction: 'undo' })
    expect(spies.undo).not.toHaveBeenCalled() // 不触 B8 域头
    await vi.waitFor(() => expect(useLineageStore.getState().edges.find((e) => e.id === 'e-a')!.label).toBe('边A')) // 回显真实落 store（夹具种子名「边A」——undo 复原）
    await vi.waitFor(() => { // 落账后钮态立即更新：撤销无顶禁、重做有顶可点
      expect(button('lineage-undo').disabled).toBe(true)
      expect(button('lineage-redo').disabled).toBe(false)
    })
    const c2 = counters()
    await act(async () => { button('lineage-redo').click() })
    await settle()
    expect(c2.submitDelta()).toBe(1)
    expect(c2.reverse()).toMatchObject({ direction: 'redo' })
    await vi.waitFor(() => expect(useLineageStore.getState().edges.find((e) => e.id === 'e-a')!.label).toBe('边A改'))
    await vi.waitFor(() => expect(button('lineage-redo').disabled).toBe(true))
  } finally { spies.restore() }
})

it('无可见图（离图）：图顶不代发——撤销钮如实禁用', async () => {
  await forwardEdgeLabel(FOLDER_A, '边A改')
  leaveLineagePage() // R12：无可见本图的界面对图顶零写拒绝——钮态如实禁用
  mountLineageToolbar()
  expect(button('lineage-undo').disabled).toBe(true)
  expect(button('lineage-redo').disabled).toBe(true)
})

it('跨域顶：lineage 工具栏可点 reader 顶并经同一头执行（焦点不决定业务头）', async () => {
  await forwardEdgeLabel(FOLDER_A, '边A改') // past=[edge-label]
  seedReaderTab('q', 'inst-q')
  await publishedReaderTop() // 课题顶=reader annotation-create（tab q 在场）
  mountLineageToolbar()
  expect(button('lineage-undo').disabled).toBe(false) // reader 顶+原 tab 在场=可执行
  const c = counters()
  await act(async () => { button('lineage-undo').click() })
  await settle()
  expect(c.submitDelta()).toBe(1)
  expect(c.reverse()).toMatchObject({ direction: 'undo' })
})

it('冻结（quit closing）：两方向钮禁用；解除后按课题态恢复', async () => {
  await forwardEdgeLabel(FOLDER_A, '边A改')
  mountLineageToolbar()
  expect(button('lineage-undo').disabled).toBe(false)
  act(() => { setQuitClosing(true) })
  expect(button('lineage-undo').disabled).toBe(true)
  expect(button('lineage-redo').disabled).toBe(true)
  act(() => { setQuitClosing(false) })
  expect(button('lineage-undo').disabled).toBe(false)
})

it('常规档（隔离关）：按钮照旧走 store undo/redo，课题层零接触', async () => {
  const { isolationOn } = await import('./w8-key-routing-fixture')
  isolationOn(false)
  await forwardEdgeLabel(FOLDER_A, '边A改') // 常规档=B8 recorder 入栈
  mountLineageToolbar()
  const c = counters()
  expect(button('lineage-undo').disabled).toBe(false) // B8 栈深驱动（口径不变）
  const spies = spyLineageHistory()
  try {
    await act(async () => { button('lineage-undo').click() })
    await settle()
    expect(spies.undo).toHaveBeenCalledTimes(1) // B8 命令入口原样
    expect(c.submitDelta()).toBe(0) // 课题层零接触
    expect(c.snapshotDelta()).toBe(0)
  } finally { spies.restore() }
})
