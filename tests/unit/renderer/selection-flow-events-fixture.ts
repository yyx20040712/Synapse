/** P5③：按 PDF.js 页内顺序挂载交错文字层，指针定位、页项和原生范围共用同一批节点。 */
import { expect, vi } from 'vitest'
import { mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubRangeClientRects, stubRectOf } from '../../utils/geometry'
import { extractFlowPage } from '../../utils/pdf-flow-page'
import { flowPoints } from '../../utils/pdf-flow-reference'
import { makeGesturePage, restoreGestureStubs, type ViewportPoint } from './selection-flow-gesture-fixture'
import { clearInterleavedPages } from './selection-interleaved-fixture'
import { wireSelectionEvents, type SelectionEventsHandle } from '../../../src/renderer/features/reader/interact/selection-events'
import { clearAffinityShortcut, type PaintSelection, type PendingSelection } from '../../../src/renderer/features/reader/interact/selection-evaluate'
import { selectionText } from '../../../src/renderer/features/reader/interact/selection-effective-range'

const { d2 } = flowPoints
type At = { line: string; offset: number }
let events: SelectionEventsHandle | undefined
let clientRects: ReturnType<typeof stubRangeClientRects> | undefined
export function disposeFlowEvents(): void {
  events?.dispose()
  clientRects?.restore()
  restoreGestureStubs()
  clearInterleavedPages()
  clearAffinityShortcut()
  vi.useRealTimers()
  vi.restoreAllMocks()
}

export async function mountFlowEvents(variant: 'body' | 'right' = 'body') {
  const page = await extractFlowPage('interleaved', variant)
  const boxes = page.layout.blocks.flatMap(block => block.boxes)
    .sort((x, y) => page.spanOf(x).start - page.spanOf(y).start)
  const gp = makeGesturePage(boxes.map(box => ({ ...box, text: page.textOf(box) })))
  const root = document.createElement('div')
  root.dataset.pageRoot = '1'
  document.body.append(root)
  root.append(gp.layer)
  expect(gp.layer.textContent).toBe(page.raw)
  root.getBoundingClientRect = () => gp.layer.getBoundingClientRect()
  const top = gp.layer.getBoundingClientRect().top
  const items = gp.reading.items.map(({ box: { x, y, w, h }, text }) => {
    const span = text.parentElement!
    span.dir = 'ltr'
    stubRectOf(span, { left: x, top: top + y, right: x + w, bottom: top + y + h })
    return { ...mkItem(text.data, x, 396 - y - h * 0.8), width: w, height: h,
      transform: [h, 0, 0, h, x, 396 - y - h * 0.8] }
  })
  seedRegistry(1, mkText(items), 0, [0, 0, 306, 396])
  clientRects = stubRangeClientRects(() => [{ x: 30, y: 90, width: 50, height: 10 }])
  vi.useFakeTimers()
  const toolbar = document.createElement('div')
  root.append(toolbar)
  const paint = vi.fn<(p: PaintSelection | null) => void>()
  const pending = vi.fn<(p: PendingSelection | null) => void>()
  events = wireSelectionEvents({ pageRoot: root, paperId: 'p-1', toolbarRef: { current: toolbar }, setPaint: paint, setPending: pending })
  const node = (at: At) => gp.reading.items.find(item => item.text.data === at.line)!.text
  const point = (at: At) => gp.pointOf(at.line, at.offset)
  const sel = window.getSelection()!
  const change = () => document.dispatchEvent(new Event('selectionchange'))
  const native = (start: At, end: At) => {
    sel.setBaseAndExtent(node(start), start.offset, node(end), end.offset)
    change()
  }
  function mouse(type: string, at: At | ViewportPoint, target?: Element, shiftKey = false) {
    const coords = 'line' in at ? point(at) : at
    const el = target ?? ('line' in at ? node(at).parentElement! : gp.layer)
    return el.dispatchEvent(new MouseEvent(type, { ...coords, bubbles: true, cancelable: true, shiftKey }))
  }
  const press = (at: At, shift = false) => mouse('mousedown', at, undefined, shift)
  const move = (at: At | ViewportPoint) => mouse('mousemove', at)
  const up = (at: At | ViewportPoint) => mouse('mouseup', at)
  const drag = (start: At, end: At) => { press(start); move(end); native(start, end) }
  const frame = () => paint.mock.calls.at(-1)?.[0]
  const candidate = () => pending.mock.calls.at(-1)?.[0]?.anchor
  const text = () => selectionText(sel)
  const gap = { clientX: 150, clientY: point(d2).clientY }
  return { gp, root, sel, node, point, mouse, press, move, up, drag, change, native, frame, paint, candidate, text, gap, toolbar }
}
