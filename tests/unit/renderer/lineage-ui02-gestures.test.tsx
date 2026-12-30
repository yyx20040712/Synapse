// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  dbEdge, removeRepoNode, seedEdgeExact, seedFrameNode, seedFramePaper,
  setupEdgeScope, show, snap, teardownEdgeScope
} from './w9-edge-scope-fixture'
import { mockGeometry } from './lineage-drawline-world'
import { LINE_TYPE_COLORS } from '../../../src/shared/models/lineage'
import { useLineageViewStore as view } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore as graph } from '../../../src/renderer/features/lineage/lineage.store'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { useLineageEscapeKey } from '../../../src/renderer/features/lineage/use-lineage-esc'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement
const frames: FrameRequestCallback[] = []
const selected: string[] = []
const opened: string[] = []
const el = (selector: string): HTMLElement => {
  const target = host.querySelector<HTMLElement>(selector)
  if (target === null) throw new Error(`找不到 ${selector}`)
  return target
}
const count = (selector: string): number => host.querySelectorAll(selector).length
const card = (id: string): HTMLElement => el(`.tl-card[data-node-id="${id}"]`)
const preview = '[data-testid="draw-preview"]'
const hint = '[data-testid="draw-anchor-hint"] .snapped'
const handles = '[data-testid="edge-handles"]'

function Canvas(): JSX.Element {
  useLineageEscapeKey()
  const nodes = graph((s) => s.nodes)
  const edges = graph((s) => s.edges)
  return <LineageTimeline nodes={nodes} edges={edges} onNodeClick={(id) => selected.push(id)} onOpenPaper={(id) => opened.push(id)} />
}

function fire(target: EventTarget, type: string, x: number, y: number, pointerId = 1): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  act(() => { target.dispatchEvent(event) })
}

function esc(target: EventTarget = document, isComposing = false): void {
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing })) })
}

function flush(): void {
  act(() => { frames.splice(0).forEach((cb) => cb(0)) })
}

beforeEach(async () => {
  await setupEdgeScope()
  removeRepoNode('n-a')
  removeRepoNode('n-b')
  for (const id of ['A', 'B', 'C']) {
    seedFramePaper(`paper-${id}`)
    seedFrameNode(id, `paper-${id}`, `节点${id}`, 0)
  }
  seedEdgeExact('ac', 'A', 'C', '已有的线', [{ x: 300, y: 136 }])
  show()
  view.setState({ tool: 'draw-dashed', paletteFor: null, zoom: 1, focusSet: [],
    currentLineColor: { solid: LINE_TYPE_COLORS[0], dashed: LINE_TYPE_COLORS[1] } })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root.render(<Canvas />) })
  mockGeometry()
  vi.spyOn(el('.month-frame'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 450))
  flush()
})

afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
  selected.length = opened.length = frames.length = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  teardownEdgeScope()
})

it('UI02 两笔分别钉锚：落空、取消、点卡、返回原图、重复拒绝都不清样式，也不接续上一笔端点', async () => {
  const stroke = async (src: string, x: number, y: number, tx: number, ty: number): Promise<void> => {
    fire(card(src), 'pointermove', x, y)
    expect(count(hint)).toBe(1)
    fire(card(src), 'pointerdown', x, y)
    fire(document, 'pointermove', 164, 336)
    flush()
    expect(count(preview)).toBe(1)
    expect(count('.tl-card.dragging')).toBe(0)
    fire(document, 'pointerup', tx, ty)
    await act(async () => { for (let i = 0; i < 24; i++) await Promise.resolve() })
    expect(view.getState().tool).toBe('draw-dashed')
  }
  await stroke('A', 164, 172, 164, 300)
  fire(card('B'), 'click', 164, 300)
  expect(selected).toEqual([])
  fire(card('C'), 'pointerdown', 464, 136)
  fire(card('C'), 'pointerup', 464, 136)
  fire(card('C'), 'click', 464, 136)
  expect(selected).toEqual(['C'])
  act(() => { view.getState().resetForMount() })
  expect(view.getState().tool).toBe('draw-dashed')
  await stroke('A', 164, 172, 164, 300)
  await stroke('B', 228, 336, 770, 420)
  fire(card('C'), 'pointermove', 464, 172)
  fire(card('C'), 'pointerdown', 464, 172)
  esc()
  fire(document, 'pointerup', 228, 336)
  expect(snap().past.length).toBe(1)
  await stroke('C', 464, 172, 228, 336)
  const edges = graph.getState().edges.filter((e) => e.id !== 'ac')
  expect(edges.map((e) => [e.fromNode, e.toNode])).toEqual([['A', 'B'], ['C', 'B']])
  for (const e of edges) expect(dbEdge(e.id)).toMatchObject({ dashed: true, color: LINE_TYPE_COLORS[1] })
  expect(snap().past.length).toBe(2)
})

it('UI02 空白平移经过卡片和锚点不转手势；其他指针不能带动或提前结束，Esc 只停当前平移', () => {
  const pane = el('.timeline')
  const blank = el('.tl-content')
  fire(blank, 'pointerdown', 610, 408)
  fire(document, 'pointermove', 600, 400)
  fire(document, 'pointermove', 550, 330, 2)
  expect([pane.scrollLeft, pane.scrollTop]).toEqual([0, 0])
  fire(document, 'pointerup', 550, 330, 2)
  fire(card('A'), 'pointermove', 164, 172)
  expect([pane.scrollLeft, pane.scrollTop]).toEqual([436, 228])
  expect(count(`${preview}, ${hint}, .tl-card.dragging`)).toBe(0)
  esc()
  fire(document, 'pointermove', 120, 100)
  expect([pane.scrollLeft, pane.scrollTop]).toEqual([436, 228])
  expect(view.getState().tool).toBe('draw-dashed')
})

it('UI02 选择线型后线身仍可选，端柄不建边；组词和输入框优先，Esc 逐层收色板、选线，不清样式', () => {
  const line = el('.tl-edge-hit[data-edge-id="ac"]')
  fire(line, 'pointerdown', 270, 136)
  fire(line, 'pointerup', 270, 136)
  fire(line, 'click', 270, 136)
  expect(count(handles)).toBe(1)
  const end = el('[data-testid="edge-handle-end"]')
  fire(end, 'pointerdown', 228, 136)
  fire(document, 'pointermove', 164, 300)
  expect(count(preview)).toBe(0)
  fire(document, 'pointercancel', 164, 300)
  expect(snap().past.length).toBe(0)
  fire(line, 'click', 270, 136)
  expect(count(handles)).toBe(1)
  const input = document.createElement('input')
  host.appendChild(input)
  esc(input)
  esc(document, true)
  expect(count(handles)).toBe(1)
  act(() => { view.getState().togglePalette('solid') })
  esc()
  expect(view.getState().paletteFor).toBeNull()
  expect(count(handles)).toBe(1)
  esc()
  expect(count(handles)).toBe(0)
  expect(view.getState().tool).toBe('draw-dashed')
  expect(snap().past.length).toBe(0)
})

it('UI02 只有可见且命中的锚能起笔，星标和卡身不被隐藏锚抢走；移动跨锚不改按下意图', () => {
  const star = el('.c-star')
  fire(star, 'pointerdown', 132, 100)
  fire(document, 'pointermove', 164, 300)
  flush()
  expect(count(`${preview}, .tl-card.dragging`)).toBe(0)
  fire(document, 'pointerup', 164, 300)
  fire(star, 'dblclick', 132, 100)
  expect(opened).toEqual([])
  fire(card('A'), 'pointerdown', 164, 163)
  fire(document, 'pointermove', 164, 300)
  flush()
  expect(count(preview)).toBe(0)
  expect(count('.tl-card.dragging')).toBe(1)
  esc()
  expect(snap().past.length).toBe(0)
})

it('UI02 卡已过拖动阈值但首帧尚未绘制时，Esc 仍能取消，不把迟到的松手当成落位', () => {
  fire(card('A'), 'pointerdown', 164, 136)
  fire(document, 'pointermove', 460, 136)
  const cancel = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  act(() => { document.dispatchEvent(cancel) })
  expect(cancel.defaultPrevented, '已过阈值的拖动必须消费 Esc，不能交给下层去选').toBe(true)
  fire(document, 'pointerup', 460, 136)
  flush()
  expect(count('.tl-card.dragging, .drag-slot')).toBe(0)
  fire(card('A'), 'click', 460, 136)
  expect(selected).toEqual([])
  expect(view.getState().tool).toBe('draw-dashed')
})

it('UI02 空闲 Esc 不退线型，锚点取消后的尾随 click/dblclick 不开篇，独立双击仍打开本卡', () => {
  esc()
  expect(view.getState().tool).toBe('draw-dashed')
  fire(card('A'), 'pointermove', 164, 172)
  fire(card('A'), 'pointerdown', 164, 172)
  expect(count(preview)).toBe(1)
  esc()
  fire(card('A'), 'pointerup', 164, 172)
  fire(card('A'), 'click', 164, 172)
  fire(card('A'), 'dblclick', 164, 172)
  expect([selected.length, opened.length]).toEqual([0, 0])
  fire(card('A'), 'pointerdown', 164, 136)
  fire(card('A'), 'pointerup', 164, 136)
  fire(card('A'), 'click', 164, 136)
  fire(card('A'), 'dblclick', 164, 136)
  expect(selected).toEqual(['A'])
  expect(opened).toEqual(['paper-A'])
})

it('V08d 月框内从卡外快速靠近、换锚、移开：按下前最后一个点就是可见起点', () => {
  vi.useFakeTimers()
  try {
    vi.advanceTimersByTime(100)
    const row = el('.tl-row')
    fire(row, 'pointermove', 230, 100)
    fire(row, 'pointermove', 230, 118)
    expect(count(hint)).toBe(1)
    expect(el(hint).getAttribute('cy')).toBe('118')
    fire(row, 'pointermove', 230, 136)
    expect(el(hint).getAttribute('cy')).toBe('136')
    fire(row, 'pointermove', 241, 136)
    expect(count(hint)).toBe(0)
    fire(row, 'pointermove', 230, 136)
    fire(row, 'pointerdown', 230, 136)
    fire(document, 'pointermove', 98, 336)
    expect(el(`${preview} line`).getAttribute('y1')).toBe('136')
    expect(el(hint).getAttribute('cy')).toBe('336')
    expect(count('.timeline.panning, .tl-card.dragging')).toBe(0)
    esc()
    fire(document, 'pointerup', 98, 336)
    act(() => { vi.advanceTimersByTime(100) })
    expect(count(`${preview}, ${hint}`)).toBe(0)
    expect(snap().past.length).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('V08d 掠出锚点立即按下空白，按下时旧提示已撤且只能平移', () => {
  const row = el('.tl-row')
  fire(row, 'pointermove', 230, 136)
  expect(count(hint)).toBe(1)
  let visibleAtPress = -1
  document.addEventListener('pointerdown', () => { visibleAtPress = count(hint) }, { capture: true, once: true })
  // 两个原生事件之间不等待 React 提交；真窗中这段间隔可能只有几毫秒。
  act(() => {
    fire(row, 'pointermove', 241, 136)
    fire(row, 'pointerdown', 241, 136)
  })
  expect(visibleAtPress).toBe(0)
  fire(document, 'pointermove', 180, 136)
  expect(count('.timeline.panning')).toBe(1)
  expect(count(`${preview}, .tl-card.dragging`)).toBe(0)
  fire(document, 'pointerup', 180, 136)
  expect(snap().past.length).toBe(0)
})

it.each(['待机', '画线', '同卡松手后待机'])('V08d %s中指针不动只缩放，旧锚移开就不再吸附', (phase) => {
  const drawing = phase === '画线'
  fire(card('A'), 'pointermove', 228, 136)
  if (drawing) {
    fire(card('A'), 'pointerdown', 228, 136)
    fire(document, 'pointermove', 100, 336)
  } else if (phase === '同卡松手后待机') {
    fire(card('A'), 'pointerdown', 228, 136)
    fire(document, 'pointermove', 228, 154)
    fire(document, 'pointerup', 228, 154)
    expect(count(preview)).toBe(0)
    expect(el(hint).getAttribute('cy')).toBe('154')
    expect(snap().past.length).toBe(0)
  }
  expect(count(hint)).toBe(1)
  // 模拟内容层以左上角为原点放大，指针仍停在原来的屏幕位置。
  for (const id of ['A', 'B', 'C']) {
    const c = card(id)
    const r = c.getBoundingClientRect()
    vi.spyOn(c, 'getBoundingClientRect').mockReturnValue(new DOMRect(r.x * 1.1, r.y * 1.1, r.width * 1.1, r.height * 1.1))
  }
  act(() => { view.getState().zoomStep(1) })
  flush()
  expect(count(hint)).toBe(0)
  if (drawing) {
    const line = el(`${preview} line`)
    expect(line.getAttribute('x1')).toBe('228')
    expect(Number(line.getAttribute('y2')) * 1.1).toBeCloseTo(336)
    fire(document, 'pointerup', 100, 336)
    expect(snap().past.length).toBe(0)
  }
})

it('V08d 星标按下滑回卡身，浏览器派给共同祖先的点击不选卡或开篇，下一次正常', () => {
  fire(el('.c-star'), 'pointerdown', 112, 112)
  fire(card('A'), 'pointermove', 164, 136)
  fire(card('A'), 'pointerup', 164, 136)
  fire(card('A'), 'click', 164, 136)
  fire(card('A'), 'dblclick', 164, 136)
  expect([selected.length, opened.length]).toEqual([0, 0])
  fire(card('A'), 'pointerdown', 164, 136)
  fire(card('A'), 'pointerup', 164, 136)
  fire(card('A'), 'click', 164, 136)
  fire(card('A'), 'dblclick', 164, 136)
  expect(selected).toEqual(['A'])
  expect(opened).toEqual(['paper-A'])
})
