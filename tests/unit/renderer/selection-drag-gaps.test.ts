// @vitest-environment jsdom
/** [F-FOLDERFLOW-01 / UX4] 原生拖选在字间返回 Text，在行间可能连续返回
 *  textLayer 槽位和 (span, 0)。只替换 jsdom 缺少的排版与命中，走真实接线、
 *  回写、快帧和全量锚定。两行等宽，但同一 x 的字符偏移不同。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubRangeGBCR, stubRectOf } from '../../utils/geometry'
import { usePageItemsStore } from '../../../src/renderer/features/reader/anchors/page-items.store'
import { wireSelectionEvents, type SelectionEventsHandle } from '../../../src/renderer/features/reader/interact/selection-events'

let events: SelectionEventsHandle
let rangeBox: ReturnType<typeof stubRangeGBCR>

beforeEach(() => {
  vi.useFakeTimers()
  rangeBox = stubRangeGBCR(() => ({ x: 120, y: 60, width: 60, height: 10 }))
})

afterEach(() => {
  events.dispose()
  window.getSelection()!.removeAllRanges()
  document.body.replaceChildren()
  Reflect.deleteProperty(document, 'caretRangeFromPoint')
  rangeBox.restore()
  usePageItemsStore.getState().clear()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function fixture() {
  const page = document.createElement('div')
  page.dataset.pageRoot = '1'
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  page.append(layer)
  document.body.append(page)
  for (const el of [page, layer]) stubRectOf(el, { left: 100, top: 50, right: 420, bottom: 170 })
  function row(text: string, left: number, top: number): Text {
    const span = document.createElement('span')
    span.textContent = text
    layer.append(span)
    stubRectOf(span, { left, top, right: left + 100, bottom: top + 10 })
    return span.firstChild as Text
  }
  const a = row('Wide first', 110, 60)
  const b = row('II next row', 110, 76)
  const c = row('Right first', 300, 60)
  const d = row('Right next', 300, 76)
  seedRegistry(1, mkText([
    mkItem(a.data, 10, 102), mkItem(b.data, 10, 86),
    mkItem(c.data, 200, 102), mkItem(d.data, 200, 86)
  ]), 0, [0, 0, 320, 120])
  document.caretRangeFromPoint = (x, y) => {
    if (x !== 154 || (y !== 65 && y !== 81)) return null
    const r = document.createRange()
    r.setStart(y === 65 ? a : b, y === 65 ? 4 : 6)
    r.collapse(true)
    return r
  }
  const paints: number[][] = []
  const quotes: (string | null)[] = []
  events = wireSelectionEvents({
    pageRoot: page, paperId: 'gap', toolbarRef: { current: null },
    setPaint: (p) => paints.push(p?.rects.map((rect) => rect.x) ?? []),
    setPending: (p) => quotes.push(p?.anchor.quote ?? null)
  })
  const sel = window.getSelection()!
  function mouse(type: string, target: Node, x: number, y: number): void {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
  }
  const change = (): void => { document.dispatchEvent(new Event('selectionchange')) }
  return { a, b, c, d, page, layer, paints, quotes, sel, mouse, change }
}

describe('UI04 行间的原生端点和灰块', () => {
  it('第一行向下移动：上半间隙不闪空，下半间隙不全选，进入下一行不回跳', () => {
    const { a, b, layer, mouse, sel, change } = fixture()
    mouse('mousedown', a.parentElement!, 110, 65)
    const text: string[] = []
    for (const [y, node, offset] of [[65, a, 4], [72, layer, 3], [74, layer, 3], [75, b.parentElement!, 0], [81, b, 6]] as const) {
      mouse('mousemove', document, 154, y)
      sel.setBaseAndExtent(a, 0, node, offset)
      change()
      text.push(sel.toString())
    }
    expect(text).toEqual(['Wide', 'Wide', 'Wide firstII nex', 'Wide firstII nex', 'Wide firstII nex'])
    mouse('mousemove', document, 110, 65)
    sel.setBaseAndExtent(a, 0, a, 0)
    change()
    expect(sel.isCollapsed).toBe(true)
  })

  it('反拖经过同块 span 槽位，按原 x 选字，不借用别栏或覆盖合法字符', () => {
    const { a, b, c, mouse, sel, change, quotes } = fixture()
    mouse('mousedown', b.parentElement!, 209, 81)
    mouse('mousemove', document, 154, 75)
    sel.setBaseAndExtent(b, b.length, b.parentElement!, 0)
    change()
    expect(sel.toString()).toBe('t row')
    sel.setBaseAndExtent(b, b.length, b, 3)
    change()
    expect(sel.focusOffset).toBe(3)
    document.caretRangeFromPoint = () => {
      const r = document.createRange()
      r.setStart(c, 3)
      return r
    }
    sel.setBaseAndExtent(b, b.length, b.parentElement!, 0)
    change()
    expect(sel.focusNode === b.parentElement).toBe(true)
    mouse('mousemove', document, 145, 65)
    sel.setBaseAndExtent(b, b.length, a, 2)
    mouse('mouseup', document, 145, 65)
    expect(quotes.at(-1)).toBe('de firstII next row')
  })

  it('反拖在行上方的间隙误落 Text:0 时取中线字符，真实行首及正向行首不动', () => {
    const { a, b, mouse, sel, change, quotes } = fixture()
    mouse('mousedown', b.parentElement!, 209, 81)
    const text: string[] = []
    for (const [x, y] of [[154, 75], [110, 81], [154, 81], [154, 72]] as const) {
      mouse('mousemove', document, x, y)
      sel.setBaseAndExtent(b, b.length, b, 0)
      change()
      text.push(sel.toString())
    }
    expect(text).toEqual(['t row', b.data, b.data, b.data])
    mouse('mousemove', document, 154, 75)
    sel.setBaseAndExtent(a, 0, b, 0)
    change()
    expect(sel.toString()).toBe(a.data)
    sel.setBaseAndExtent(b, b.length, b, 0)
    mouse('mouseup', document, 154, 75)
    expect(quotes.at(-1)).toBe('t row')
  })

  it('页列滚动后在第一行下方松手，以当前页原点计算焦点，按下的字符不变', () => {
    const { a, layer, mouse, sel, quotes } = fixture()
    mouse('mousedown', a.parentElement!, 112, 65)
    stubRectOf(layer, { left: 100, top: 82, right: 420, bottom: 202 })
    stubRectOf(a.parentElement!, { left: 110, top: 92, right: 210, bottom: 102 })
    document.caretRangeFromPoint = (x, y) => {
      if (x !== 154 || y !== 97) return null
      const r = document.createRange()
      r.setStart(a, 4)
      r.collapse(true)
      return r
    }
    mouse('mousemove', document, 154, 104)
    sel.setBaseAndExtent(a, 0, layer, 3)
    mouse('mouseup', document, 154, 104)
    expect(sel.toString()).toBe('Wide')
    expect(quotes.at(-1)).toBe('Wide')
  })

  it('上一笔移动排的快帧先于下一次 selectionchange：只画右栏，按新端点停顿后出条', () => {
    const { c, layer, mouse, change, sel, paints, quotes } = fixture()
    // jsdom 用零时延 timer 派发选区变化；先交付已排帧，再让新事件到达。
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame))
    mouse('mousedown', c.parentElement!, 300, 65)
    mouse('mousemove', document, 350, 65)
    sel.setBaseAndExtent(c, 0, c, 5)
    change()
    vi.advanceTimersByTime(12)
    mouse('mousemove', document, 405, 65)
    sel.setBaseAndExtent(c, 0, layer, 1)
    frames.shift()!(performance.now())
    expect(sel.toString()).toBe('Right first')
    expect(paints.length).toBe(1)
    expect(paints[0]?.length).toBe(1)
    expect(paints[0]?.[0]).toBeGreaterThan(0.6)
    change()
    vi.advanceTimersByTime(191)
    expect(quotes).toEqual([])
    vi.advanceTimersByTime(9)
    expect(quotes).toEqual(['Right first'])
    expect(paints.length).toBe(1)
  })
})
