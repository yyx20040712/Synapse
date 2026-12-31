// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { toastSpy } from '../../utils/api-client-mock'
import { stubRangeGBCR } from '../../utils/geometry'
import { selectionText } from '../../../src/renderer/features/reader/interact/selection-effective-range'
import { clearInterleavedPages, makePage } from './selection-interleaved-fixture'

afterEach(clearInterleavedPages)

it.each(['LEFT', 'RIGHT'])('UI04 %s 同栏交错原文不画、不复制对栏，也不提供伪连续引文保存', side => {
  const range = stubRangeGBCR(() => ({ x: 40, y: 84, width: 380, height: 38 }))
  const sel = window.getSelection()!
  const expected = side === 'LEFT' ? 'EFT ALEFT BLEFT' : 'IGHT ARIGHT BRIGHT'
  const choose = (spans: Map<string, Text>) => {
    const start = spans.get(`${side} A`)!
    const end = spans.get(`${side} C`)!
    if (side === 'LEFT') sel.setBaseAndExtent(start, 1, end, side.length)
    else sel.setBaseAndExtent(end, side.length, start, 1)
  }
  try {
    const ordered = makePage(false)
    choose(ordered.spans)
    ordered.evaluate.full(true)
    expect(ordered.pending.mock.calls.at(-1)?.[0]?.anchor.quote).toBe(expected)
    expect(selectionText(sel)).toBe(expected)
    ordered.layer.parentElement!.remove()

    const mixed = makePage(true)
    choose(mixed.spans)
    const wrong = side === 'LEFT' ? 'RIGHT' : 'LEFT'
    expect(sel.toString()).toContain(wrong)
    mixed.evaluate.visual()
    expect(selectionText(sel)).toBe(expected)
    expect(mixed.pending.mock.calls.at(-1)?.[0]).toBeNull()
    mixed.evaluate.full(false)
    expect(toastSpy).not.toHaveBeenCalled()
    mixed.evaluate.full(true)
    const anchor = mixed.pending.mock.calls.at(-1)?.[0]?.anchor
    expect(anchor?.quote).toBe(expected)
    expect(anchor?.multiAnchor?.parts.map(p => [p.startOffset, p.endOffset])).toEqual(
      side === 'LEFT' ? [[1, 6], [13, 19], [26, 30]] : [[7, 13], [19, 26], [32, 37]]
    )
    expect(anchor?.end).toBe(side === 'LEFT' ? 6 : 13)
    expect(toastSpy).not.toHaveBeenCalled()
    for (const [frame] of mixed.paint.mock.calls) {
      expect(frame?.rects.length).toBe(3)
      expect(frame?.rects.every(r => side === 'LEFT' ? r.x + r.w < 0.5 : r.x > 0.5)).toBe(true)
    }
    expect(mixed.paint.mock.calls.length).toBeGreaterThan(0)
    expect(selectionText(sel)).toBe(expected)
    // 同一个文字层替换节点后，不得沿用上一笔过滤结果。
    const next = mixed.layer.cloneNode(true) as HTMLElement
    mixed.layer.replaceWith(next)
    const text = next.querySelector('span')!.firstChild!
    sel.setBaseAndExtent(text, 0, text, 4)
    expect(selectionText(sel)).toBe('LEFT')
  } finally {
    range.restore()
  }
})
