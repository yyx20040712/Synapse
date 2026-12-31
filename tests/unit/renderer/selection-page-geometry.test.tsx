// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation } from '../../utils/factories'
import { domRect, stubRectOf } from '../../utils/geometry'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { itemSelectionGeometry } from '../../../src/renderer/features/reader/anchors/pdf-item-geometry'
import { matchBand } from '../../../src/renderer/features/reader/anchors/annotation-resolve'
import { resolveAnnotationRectsLayered } from '../../../src/renderer/features/reader/anchors/annotation-resolve-layered'
import { usePageItemsStore, type PageItemEntry } from '../../../src/renderer/features/reader/anchors/page-items.store'
import type { PdfTextItem } from '../../../src/renderer/features/reader/anchors/geometry-types'

makeApiStub({ reader: {} })
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const styles = { f: { fontFamily: 'serif', ascent: 0.8, descent: -0.2, vertical: false } }
function makeItem(str: string, x: number, y: number, size: number, width: number): PdfTextItem {
  return { str, dir: 'ltr', width, height: size, fontName: 'f', hasEOL: false, transform: [size, 0, 0, size, x, y] }
}

function makeEntry(items: PdfTextItem[], rotate = 0): PageItemEntry {
  return {
    page: 1, text: { items, styles, lang: 'en' }, geometry: { rotate, view: [0, 0, 612, 792] },
    box: rotate === 90 ? { w: 792, h: 612 } : { w: 612, h: 792 }
  }
}

function makeLayer(entry: PageItemEntry): HTMLElement {
  const page = document.createElement('div')
  page.dataset.pageRoot = '1'
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  stubRectOf(layer, { top: 0, left: 0, bottom: entry.box.h, right: entry.box.w })
  for (const item of entry.text.items) {
    const span = document.createElement('span')
    span.textContent = item.str
    layer.append(span)
  }
  page.append(layer)
  document.body.append(page)
  return layer
}

function makeHighlight(quote: string) {
  return { ...makeAnnotation(), page: 0, startOffset: 0, endOffset: quote.length, quoteText: quote, prefixText: '', suffixText: '' }
}

afterEach(() => {
  usePageItemsStore.getState().clear()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it('UI04 横页上两个连续段间距 32px 超过 24px，归一化后不重新涂满间隙', () => {
  const items = [makeItem('left', 64, 400, 16, 96), makeItem('right', 192, 400, 16, 96)]
  const result = itemSelectionGeometry({
    items, styles, start: 0, end: 9, viewport: { rotate: 0, scale: 1, view: [0, 0, 1024, 512] },
    base: { x: 0, y: 0, w: 1024, h: 512 }
  })!
  expect(result.rects.map(r => [r.x * 1024, r.w * 1024])).toEqual([[64, 96], [192, 96]])
  expect(result.bands.length).toBe(2)
})

it('UI04 五行密排的高符号不能将第四行错绑到第五行，末块不落入正文下方', () => {
  const items = Array.from({ length: 5 }, (_, n) => [
    makeItem('body', 72, 692 - 10 * n, 8, 60), makeItem('H', 136, 692 - 10 * n, 14, 8)
  ]).flat()
  const result = itemSelectionGeometry({
    items, styles, start: 0, end: 25, viewport: { rotate: 0, scale: 1, view: [0, 0, 612, 792] },
    base: { x: 0, y: 0, w: 612, h: 792 }
  })!
  expect(result.rects.length).toBe(5)
  for (const [i, rect] of result.rects.entries()) {
    const band = matchBand(result.bands, rect)
    const y = (band?.top ?? rect.y) * 792
    const bottom = (band?.bottom ?? rect.y + rect.h) * 792
    const baseline = 100 + 10 * i
    expect(y).toBeLessThan(baseline)
    expect(bottom).toBeGreaterThan(baseline - 4)
    expect(bottom).toBeLessThanOrEqual(baseline + 3)
    if (i > 0) {
      const prev = result.rects[i - 1]!
      expect(rect.y).toBeGreaterThanOrEqual(prev.y + prev.h - 1e-10)
    }
  }
})

it('UI04 旋转页重开后三条竖向正文仍分别显示，不二次合并为横向高亮', async () => {
  const entry = makeEntry([makeItem('A', 72, 632, 10, 40), makeItem('B', 72, 660, 10, 40), makeItem('C', 72, 688, 10, 40)], 90)
  const layer = makeLayer(entry)
  const host = document.createElement('div')
  document.body.append(host)
  const app = createRoot(host)
  usePageItemsStore.getState().setEntry(entry)
  try {
    await act(async () => {
      app.render(<AnnotationLayer annotations={[makeHighlight('ABC')]} page={0} pageRoot={layer.parentElement} onChanged={vi.fn()} />)
    })
    const rects = Array.from(host.querySelectorAll<HTMLElement>('[data-testid="annotation-rect"]'))
    expect(rects.map(el => el.dataset.source)).toEqual(['item', 'item', 'item'])
    expect(rects.map(el => Math.round(parseFloat(el.style.width) * 7.92))).toEqual([10, 10, 10])
  } finally {
    act(() => { app.unmount() })
  }
})

it('UI04 变宽文字按真实连续字符量测校正，重开时只高亮 iiii 而不盖住 W', () => {
  const entry = makeEntry([makeItem('iiiiWWWW', 20, 680, 14, 80)])
  const layer = makeLayer(entry)
  stubRectOf(layer.firstElementChild as HTMLElement, { top: 101, bottom: 115, left: 20, right: 100 })
  const previous = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect')
  const cuts = [20, 24, 28, 32, 36, 52, 68, 84, 100]
  Range.prototype.getBoundingClientRect = function (this: Range) {
    return domRect(cuts[this.startOffset]!, 101, cuts[this.endOffset]! - cuts[this.startOffset]!, 14)
  }
  try {
    const a = makeHighlight('iiii')
    const result = resolveAnnotationRectsLayered({ textLayer: layer, annotations: [a], page: 0, entry })[a.id]!
    expect(result.source).toBe('item')
    expect(result.rects[0]!.w * 612).toBeCloseTo(16, 4)
    expect(result.bands?.[0]?.x1).toBeCloseTo(36 / 612, 8)
  } finally {
    if (previous) Object.defineProperty(Range.prototype, 'getBoundingClientRect', previous)
    else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  }
})
