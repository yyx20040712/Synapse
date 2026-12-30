// @vitest-environment jsdom
/** P3：不以 setPaint 次数代替实际范围、项几何的计算次数。两种内容流共用同一可见文字。 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { mkText, seedRegistry } from '../../utils/factories'
import { stubRangeClientRects, stubRangeGBCR } from '../../utils/geometry'
import * as blank from '../../../src/renderer/features/reader/anchors/anchor-blank-snap'
import * as pageText from '../../../src/renderer/features/reader/anchors/annotation-anchor'
import * as geometry from '../../../src/renderer/features/reader/anchors/pdf-item-geometry'
import * as order from '../../../src/renderer/features/reader/interact/selection-reading-order'
import { selectionText } from '../../../src/renderer/features/reader/interact/selection-effective-range'
import { clearAffinityShortcut } from '../../../src/renderer/features/reader/interact/selection-evaluate'
import { wireSelectionEvents } from '../../../src/renderer/features/reader/interact/selection-events'
import { beginPageText } from '../../../src/renderer/features/reader/interact/selection-page-context'
import {
  clearInterleavedPages, makePage, mismatchRegistry, standardSlots, type InterleavedPage
} from './selection-interleaved-fixture'

makeApiStub({})

function watchCalculation() {
  const snap = vi.spyOn(blank, 'snapBlankBoundary')
  const project = vi.spyOn(order, 'disjointSelection')
  const geometryOf = vi.spyOn(geometry, 'itemSelectionGeometry')
  return () => ({
    boundaries: snap.mock.calls.map(call => call[3]),
    projections: project.mock.calls.length,
    geometry: geometryOf.mock.calls.length
  })
}

function select(page: InterleavedPage, end = 'LEFT C', offset = 4, start = 1): Selection {
  const sel = window.getSelection()!
  sel.setBaseAndExtent(page.spans.get('LEFT A')!, start, page.spans.get(end)!, offset)
  return sel
}

const candidate = (page: InterleavedPage) => page.pending.mock.calls.at(-1)?.[0]?.anchor
const frame = (page: InterleavedPage) => page.paint.mock.calls.at(-1)?.[0]
const once = { boundaries: ['start', 'end'], projections: 1, geometry: 1 }

beforeEach(() => {
  vi.useFakeTimers()
  clearAffinityShortcut()
  const box = { x: 40, y: 84, width: 100, height: 10 }
  const bounds = stubRangeGBCR(() => box)
  const rects = stubRangeClientRects(() => [box])
  return () => {
    bounds.restore()
    rects.restore()
  }
})

afterEach(() => {
  clearInterleavedPages()
  clearAffinityShortcut()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it.each([
  { name: '按栏连续', mixed: false, start: 1, line: 'LEFT C', offset: 4, quote: 'EFT ALEFT BLEFT', boxes: 3 },
  { name: '交错三段', mixed: true, start: 1, line: 'LEFT C', offset: 4, quote: 'EFT ALEFT BLEFT', boxes: 3 },
  { name: '同栏过滤剩一段', mixed: true, start: 6, line: 'LEFT B', offset: 4, quote: 'LEFT', boxes: 1 },
  { name: '两端只夹住对栏，过滤为空', mixed: true, start: 6, line: 'LEFT B', offset: 0, quote: '', boxes: 0 }
])('$name：快帧、停顿、松手只取一次范围，同一文字和矩形落定', ({ mixed, start, line, offset, quote, boxes }) => {
  const page = makePage(mixed)
  const counts = watchCalculation()
  select(page, line, offset, start)
  page.evaluate.visual()
  expect(candidate(page) === undefined).toBe(true)
  const painted = frame(page)?.rects ?? []
  expect(painted.length).toBe(boxes)
  expect(painted.every(r => r.x + r.w < 0.5)).toBe(true)
  expect(counts()).toEqual({ ...once, geometry: boxes ? 1 : 0 })
  page.evaluate.full(false)
  expect(candidate(page)?.quote ?? '').toBe(quote)
  const settled = page.pending.mock.calls.length
  page.evaluate.full(true)
  if (boxes) expect(page.pending.mock.calls.length).toBeGreaterThan(settled)
  expect(candidate(page)?.quote ?? '').toBe(quote)
  expect(candidate(page)?.rects ?? []).toEqual(painted)
  expect(page.paint.mock.calls.length).toBe(1)
  expect(counts()).toEqual({ ...once, geometry: boxes ? 1 : 0 })
})

it('停顿后继续拖动：新一帧撤销旧候选，收空后选回原段重新出条', () => {
  const page = makePage(false)
  const counts = watchCalculation()
  select(page)
  page.evaluate.full(false)
  expect(candidate(page)?.quote).toBe('EFT ALEFT BLEFT')
  const sel = select(page, 'LEFT A', 4)
  page.evaluate.visual()
  expect(candidate(page) === undefined).toBe(true)
  expect(frame(page)?.rects.length).toBe(1)
  page.evaluate.full(false)
  expect(candidate(page)?.quote).toBe('EFT')
  sel.removeAllRanges()
  page.evaluate.visual()
  expect(frame(page) === null).toBe(true)
  expect(candidate(page) === undefined).toBe(true)
  select(page, 'LEFT A', 4)
  page.evaluate.visual()
  page.evaluate.full(false)
  expect(candidate(page)?.quote).toBe('EFT')
  expect(counts().projections).toBe(3)
  expect(counts().geometry).toBe(3)
})

it('松手改写端点只画最终范围一次，下一次真实收回不沿用旧候选', () => {
  const page = makePage(true)
  const counts = watchCalculation()
  select(page)
  page.evaluate.visual()
  select(page, 'LEFT B', 3)
  page.evaluate.full(true)
  expect(candidate(page)?.quote).toBe('EFT ALEF')
  expect(frame(page)?.rects.length).toBe(2)
  page.evaluate.visual()
  expect(page.paint.mock.calls.length).toBe(2)
  select(page, 'LEFT A', 1)
  page.evaluate.visual()
  expect(frame(page) === null).toBe(true)
  expect(candidate(page) === undefined).toBe(true)
  expect(counts().geometry).toBe(2)
})

it('同一端点换页项：对账失败撤下交错原段，不用包围灰块；新页项就绪可再选', () => {
  const page = makePage(true)
  const counts = watchCalculation()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  select(page)
  page.evaluate.full(false)
  expect(candidate(page)?.quote).toBe('EFT ALEFT BLEFT')
  seedRegistry(1, mismatchRegistry())
  page.evaluate.visual()
  page.evaluate.full(false)
  expect(frame(page) === null).toBe(true)
  expect(candidate(page) === undefined).toBe(true)
  expect(warn.mock.calls.some(([s]) => String(s).includes('偏移对账失败'))).toBe(true)
  expect(toastSpy.mock.calls.length).toBe(0)
  page.evaluate.full(true)
  expect(toastSpy.mock.calls[0]?.[0]).toBe('选文无法可靠定位，不能保存为一条标注，仍可复制')
  seedRegistry(1, mkText(standardSlots(true).map(slot => slot.item)))
  page.evaluate.full(false)
  expect(candidate(page)?.quote).toBe('EFT ALEFT BLEFT')
  expect(counts().projections).toBe(3)
  expect(counts().geometry).toBe(2)
})

it('无页项的连续原文仅显示：回退不再次吸附，停顿和松手不重复量测或告警', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    canvas: {}, font: '', measureText: () => ({ width: 10, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: -2 })
  } as unknown as CanvasRenderingContext2D)
  const page = makePage(false, { registry: null })
  const counts = watchCalculation()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  select(page, 'LEFT A', 4)
  page.evaluate.visual()
  expect(frame(page)?.rects.length).toBe(1)
  const reads = vi.spyOn(Range.prototype, 'getClientRects')
  page.evaluate.full(false)
  page.evaluate.full(true)
  expect(candidate(page) === undefined).toBe(true)
  expect(reads.mock.calls.length).toBe(0)
  expect(warn.mock.calls.filter(([s]) => String(s).includes('页项数据缺失')).length).toBe(1)
  expect(counts()).toEqual({ ...once, geometry: 0 })
})

it('跨页先收回上一笔候选，停顿静默、松手提示，原生复制不借上一笔原段', () => {
  const first = makePage(false)
  const next = makePage(false, { pageNo: 2 })
  const counts = watchCalculation()
  const sel = select(first)
  first.evaluate.full(false)
  expect(candidate(first)?.quote).toBe('EFT ALEFT BLEFT')
  sel.setBaseAndExtent(first.spans.get('RIGHT C')!, 5, next.spans.get('LEFT A')!, 4)
  first.evaluate.visual()
  expect(candidate(first) === undefined).toBe(true)
  expect(frame(first) === null).toBe(true)
  first.evaluate.full(false)
  expect(toastSpy.mock.calls.length).toBe(0)
  first.evaluate.full(true)
  expect(toastSpy.mock.calls[0]?.[0]).toBe('选区跨页，不支持创建标注')
  expect(selectionText(sel)).toBe(' CLEFT')
  expect(counts()).toEqual(once)
})

function connect(page: InterleavedPage) {
  return wireSelectionEvents({
    pageRoot: page.root, paperId: 'p-1', toolbarRef: { current: null }, setPaint: page.paint, setPending: page.pending
  })
}

it('首帧前松手：取消排队帧，Escape 收条后仍能只读复制这一次的原段', async () => {
  const page = makePage(true)
  const counts = watchCalculation()
  const events = connect(page)
  try {
    const sel = select(page)
    document.dispatchEvent(new Event('selectionchange'))
    expect(page.paint.mock.calls.length).toBe(0)
    document.dispatchEvent(new MouseEvent('mouseup'))
    expect(candidate(page)?.quote).toBe('EFT ALEFT BLEFT')
    await vi.advanceTimersByTimeAsync(250)
    expect(page.paint.mock.calls.length).toBe(1)
    expect(counts()).toEqual(once)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(candidate(page) === undefined).toBe(true)
    const calls = page.pending.mock.calls.length
    expect(selectionText(sel)).toBe('EFT ALEFT BLEFT')
    expect(counts()).toEqual(once)
    select(page, 'LEFT B', 4)
    expect(selectionText(sel)).toBe('EFT ALEFT')
    expect(counts().projections).toBe(2)
    expect(counts().geometry).toBe(1)
    expect(page.pending.mock.calls.length).toBe(calls)
    expect(page.paint.mock.calls.length).toBe(1)
  } finally {
    events.dispose()
  }
})

it('过滤后只剩一段也要逐段核实：每代页项只对账一次，失配不画包围范围', () => {
  const page = makePage(true)
  const reconcile = vi.spyOn(geometry, 'reconcileItemsWithDom')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const sel = select(page, 'LEFT B', 4, 6)
  expect(sel.toString()).toBe('RIGHT ALEFT')
  page.evaluate.visual()
  page.evaluate.full(false)
  page.evaluate.full(true)
  expect(candidate(page)?.quote).toBe('LEFT')
  expect(candidate(page)?.multiAnchor).toBeUndefined()
  expect(frame(page)?.rects.length).toBe(1)
  const firstCount = reconcile.mock.calls.length

  seedRegistry(1, mismatchRegistry())
  page.evaluate.visual()
  page.evaluate.full(false)
  page.evaluate.full(true)
  expect(selectionText(sel)).toBe('LEFT')
  expect(frame(page) === null).toBe(true)
  expect(candidate(page) === undefined).toBe(true)
  expect(toastSpy.mock.calls.map(([message]) => message)).toEqual(['选文无法可靠定位，不能保存为一条标注，仍可复制'])
  expect(warn.mock.calls.filter(([s]) => String(s).includes('偏移对账失败')).length).toBe(1)
  expect([firstCount, reconcile.mock.calls.length]).toEqual([1, 2])
})

it('交错原段在快帧已确定，停顿和松手不再读取页内全文', () => {
  const page = makePage(true)
  select(page)
  page.evaluate.visual()
  const reads = vi.spyOn(pageText, 'fullTextOf')
  page.evaluate.full(false)
  expect(candidate(page)?.quote).toBe('EFT ALEFT BLEFT')
  page.evaluate.full(true)
  expect(candidate(page)?.multiAnchor?.parts.map(p => p.quoteText)).toEqual(['EFT A', 'LEFT B', 'LEFT'])
  expect(reads.mock.calls.length).toBe(0)
})

it('同一端点换成仍能保存的新页项：撤旧候选，停顿使用新灰块的矩形', () => {
  const page = makePage(false)
  select(page, 'LEFT A', 4)
  page.evaluate.full(false)
  const original = candidate(page)?.rects[0]?.y
  expect(original).toBeDefined()
  seedRegistry(1, mkText(standardSlots(false).map(({ item }) => item)), 0, [0, 0, 612, 802])
  page.evaluate.visual()
  const next = frame(page)?.rects[0]?.y
  expect(next).toBeDefined()
  expect(next).not.toBe(original)
  expect(candidate(page) === undefined).toBe(true)
  page.evaluate.full(false)
  expect(candidate(page)?.quote).toBe('EFT')
  expect(candidate(page)?.rects[0]?.y).toBe(next)
  expect(page.paint.mock.calls.length).toBe(2)
})

it('首帧前复制只读原段，松手沿用这次的范围再计算几何', () => {
  const page = makePage(true)
  const counts = watchCalculation()
  const events = connect(page)
  try {
    const sel = select(page)
    document.dispatchEvent(new Event('selectionchange'))
    expect(selectionText(sel)).toBe('EFT ALEFT BLEFT')
    expect(counts()).toEqual({ ...once, geometry: 0 })
    expect(page.pending.mock.calls.length + page.paint.mock.calls.length).toBe(0)
    document.dispatchEvent(new MouseEvent('mouseup'))
    expect(candidate(page)?.quote).toBe('EFT ALEFT BLEFT')
    expect(page.paint.mock.calls.length).toBe(1)
    expect(counts()).toEqual(once)
  } finally {
    events.dispose()
  }
})

it('重新挂载不能用上次挂载的复制结果，即使节点与两端未变', () => {
  const page = makePage(true)
  const counts = watchCalculation()
  const sel = select(page)
  const first = connect(page)
  try {
    document.dispatchEvent(new MouseEvent('mouseup'))
    expect(selectionText(sel)).toBe('EFT ALEFT BLEFT')
    expect(counts()).toEqual(once)
  } finally {
    first.dispose()
  }
  const next = connect(page)
  try {
    expect(selectionText(sel)).toBe('EFT ALEFT BLEFT')
    expect(counts().projections).toBe(2)
    expect(counts().geometry).toBe(1)
    expect(candidate(page) === undefined).toBe(true)
  } finally {
    next.dispose()
  }
})

it('已写入文字节点但还未就绪：复制不带入对栏，就绪后相同端点只取本栏', () => {
  const page = makePage(true)
  const events = connect(page)
  try {
    const ready = beginPageText(page.layer)
    const sel = select(page, 'LEFT B', 4, 6)
    const counts = watchCalculation()
    expect(sel.toString()).toBe('RIGHT ALEFT')
    expect(selectionText(sel)).toBe('')
    expect(counts().projections).toBe(0)
    ready()
    expect(selectionText(sel)).toBe('LEFT')
    expect(counts()).toEqual({ ...once, geometry: 0 })
    expect(page.pending.mock.calls.length + page.paint.mock.calls.length).toBe(0)
  } finally {
    events.dispose()
  }
})

it('真实清空后再选同一段，首帧前直接复制要重新取原段', async () => {
  const page = makePage(true)
  const counts = watchCalculation()
  const events = connect(page)
  try {
    const sel = select(page)
    document.dispatchEvent(new Event('selectionchange'))
    await vi.advanceTimersByTimeAsync(225)
    expect(candidate(page)?.quote).toBe('EFT ALEFT BLEFT')
    expect(selectionText(sel)).toBe('EFT ALEFT BLEFT')
    expect(counts()).toEqual(once)
    sel.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
    await vi.advanceTimersByTimeAsync(32)
    expect(frame(page) === null).toBe(true)
    expect(candidate(page) === undefined).toBe(true)
    const paints = page.paint.mock.calls.length
    expect(selectionText(select(page))).toBe('EFT ALEFT BLEFT')
    expect(counts().projections).toBe(2)
    expect(counts().geometry).toBe(1)
    expect(page.paint.mock.calls.length).toBe(paints)
  } finally {
    events.dispose()
  }
})
