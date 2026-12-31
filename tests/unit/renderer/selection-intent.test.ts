// @vitest-environment jsdom
/** P5②：固定原生范围，单独改变经实字核实的两端；不以程序化端点代签入栏。 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { mkText, seedRegistry } from '../../utils/factories'
import { stubRangeClientRects, stubRangeGBCR, stubRectOf } from '../../utils/geometry'
import * as geometry from '../../../src/renderer/features/reader/anchors/pdf-item-geometry'
import * as flow from '../../../src/renderer/features/reader/interact/selection-flow-range'
import { clearAffinityShortcut, createEvaluate } from '../../../src/renderer/features/reader/interact/selection-evaluate'
import { registerSelectionScope, selectionText } from '../../../src/renderer/features/reader/interact/selection-effective-range'
import { pageFlowOf } from '../../../src/renderer/features/reader/interact/selection-flow'
import { readSelectionPage } from '../../../src/renderer/features/reader/interact/selection-page-context'
import { readPageLayout } from '../../../src/renderer/features/reader/interact/selection-page-layout'
import { makePage, clearInterleavedPages, standardSlots } from './selection-interleaved-fixture'

makeApiStub({})
let release: (() => void) | undefined
let zero = false
beforeEach(() => {
  clearAffinityShortcut()
  zero = false
  const box = { x: 40, y: 84, width: 100, height: 10 }
  const bounds = stubRangeGBCR(() => zero ? { x: 0, y: 0, width: 0, height: 0 } : box)
  const rects = stubRangeClientRects(() => [box])
  return () => { bounds.restore(); rects.restore() }
})
afterEach(() => {
  release?.()
  clearInterleavedPages()
  vi.restoreAllMocks()
})

function makeIntentPage(slots = standardSlots(true)) {
  const page = makePage(true, { slots })
  stubRectOf(page.root, { left: 0, top: 0, right: 612, bottom: 792 })
  const handle = registerSelectionScope(page.root)
  release = handle.release
  const { scope } = handle
  const evaluate = createEvaluate({ pageRoot: page.root, paperId: 'p-1', scope, setPaint: page.paint, setPending: page.pending })
  const context = readSelectionPage(page.layer)!
  const reading = readPageLayout(page.layer)!
  const sel = window.getSelection()!
  const node = (line: string) => page.spans.get(line)!
  const box = (line: string) => reading.items.find(item => item.text === node(line))!.box
  const endpoint = (line: string, offset: number) => ({ box: box(line), offset })
  expect(pageFlowOf(reading).memberOfBox.get(box('RIGHT A'))?.section).toBe(0)
  const bind = (left = 0, right = 7) => scope.intent.bind(sel, context, reading, endpoint('LEFT B', left), endpoint('RIGHT A', right))
  const select = () => sel.setBaseAndExtent(node('LEFT B'), 0, node('RIGHT A'), 4)
  const candidate = () => page.pending.mock.calls.at(-1)?.[0]
  const frame = () => page.paint.mock.calls.at(-1)?.[0]
  select()
  return { ...page, evaluate, select, bind, scope, sel, node, box, reading, context, endpoint, frame, candidate }
}

const across = 'LEFT BLEFT CRIGHT A'

it('同一 Range 同一签名：资格和逻辑端点单独变化也撤旧候选、换灰块、重取引文', () => {
  const p = makeIntentPage()
  const native = p.sel.getRangeAt(0)
  p.evaluate.full(true)
  expect(selectionText(p.sel)).toBe('T A')
  p.bind()
  p.evaluate.visual()
  expect(p.frame()?.bound?.length).toBe(3)
  expect(p.candidate() == null).toBe(true)
  p.evaluate.full(false)
  expect(p.candidate()?.anchor.quote).toBe(across)
  p.bind(2, 4)
  p.evaluate.full(true)
  expect(p.sel.getRangeAt(0) === native).toBe(true)
  expect(p.candidate()?.anchor.quote).toBe('FT BLEFT CRIGH')
  expect(selectionText(p.sel)).toBe('FT BLEFT CRIGH')
  p.scope.intent.clear()
  expect(selectionText(p.sel)).toBe('T A')
})

it.each([false, true])('S6：原生两端页内偏移都是 13、零盒，先复制再画只求一次（实际折叠=%s）', collapsed => {
  const p = makeIntentPage()
  const solve = vi.spyOn(flow, 'flowRangeOf')
  const measure = vi.spyOn(geometry, 'itemSelectionGeometry')
  zero = true
  if (collapsed) p.sel.collapse(p.node('LEFT B'), 0)
  else p.sel.setBaseAndExtent(p.node('RIGHT A'), 7, p.node('LEFT B'), 0)
  expect(p.sel.toString()).toBe('')
  p.bind()
  expect(selectionText(p.sel)).toBe(across)
  expect(measure.mock.calls.length).toBe(0)
  expect(p.paint.mock.calls.length).toBe(0)
  expect(p.pending.mock.calls.length).toBe(0)
  p.evaluate.visual()
  expect(p.frame()?.bound?.length).toBe(3)
  p.bind()
  p.evaluate.full(false)
  p.evaluate.full(true)
  const candidate = p.candidate()
  expect(candidate?.anchor.quote).toBe(across)
  expect(candidate?.anchor.multiAnchor?.version).toBe(2)
  expect(candidate?.anchor.multiAnchor?.parts.map(x => [x.startOffset, x.endOffset])).toEqual([[13, 19], [26, 32], [6, 13]])
  expect(candidate?.x).toBeGreaterThan(0)
  expect(candidate?.y).toBeGreaterThan(0)
  expect(solve.mock.calls.length).toBe(1)
  expect(measure.mock.calls.length).toBe(2)
  expect(p.paint.mock.calls.length).toBe(1)
  p.sel.removeAllRanges()
  p.evaluate.visual()
  expect(selectionText(p.sel)).toBe('')
  expect(p.frame() == null && p.candidate() == null).toBe(true)
})

it('逻辑两端在换栏处相接：原生范围有字也必须清空，不能复制或保存包围区间', () => {
  const p = makeIntentPage()
  p.evaluate.full(true)
  expect(p.sel.toString()).toBe('T A')
  p.scope.intent.bind(p.sel, p.context, p.reading, p.endpoint('LEFT C', 6), p.endpoint('RIGHT A', 0))
  expect(selectionText(p.sel)).toBe('')
  p.evaluate.visual()
  p.evaluate.full(true)
  expect(p.candidate() == null && p.frame() == null).toBe(true)
})

it('中间原框缺跨度：不复制部分选文，不用原生范围画灰块或保存', () => {
  const p = makeIntentPage()
  p.bind()
  p.reading.offsets.delete(p.box('LEFT C'))
  expect(selectionText(p.sel)).toBe('')
  p.evaluate.full(true)
  expect(p.candidate() == null && p.frame() == null).toBe(true)
})

it('右栏缺项盒时保留核实的原段供复制，不能以单侧几何提供保存候选', () => {
  const slots = standardSlots(true).map(slot => slot.text === 'RIGHT A' ? { ...slot, item: { ...slot.item, width: 0 } } : slot)
  const p = makeIntentPage(slots)
  p.bind()
  p.evaluate.full(false)
  expect(selectionText(p.sel)).toBe(across)
  expect(p.candidate() == null && p.frame() == null).toBe(true)
})

it('同栏间断按版本 1 取原段，跨栏只剩一侧有字时仍用连续锚', () => {
  const p = makeIntentPage()
  p.scope.intent.bind(p.sel, p.context, p.reading, p.endpoint('LEFT B', 2), p.endpoint('LEFT C', 4))
  p.evaluate.full(true)
  expect(selectionText(p.sel)).toBe('FT BLEFT')
  expect(p.candidate()?.anchor.multiAnchor?.version).toBe(1)
  p.scope.intent.bind(p.sel, p.context, p.reading, p.endpoint('LEFT C', 1), p.endpoint('RIGHT A', 0))
  p.evaluate.full(true)
  expect(selectionText(p.sel)).toBe('EFT C')
  expect(p.candidate()?.anchor.quote).toBe('EFT C')
  expect(p.candidate()?.anchor.multiAnchor).toBeUndefined()
})

it.each(['替换原生范围', '原范围改端点', '页项更换', '版面重建', '卸载'])('%s 后不能借用原手势，同签名也不恢复', change => {
  const p = makeIntentPage()
  p.bind()
  p.evaluate.full(true)
  expect(selectionText(p.sel)).toBe(across)
  if (change === '替换原生范围') {
    const old = p.sel.getRangeAt(0)
    p.select()
    expect(p.sel.getRangeAt(0) !== old).toBe(true)
  } else if (change === '原范围改端点') {
    const range = p.sel.getRangeAt(0)
    range.setStart(p.node('RIGHT A'), 3)
    expect(selectionText(p.sel)).toBe('HT A')
    range.setStart(p.node('RIGHT A'), 4)
  } else if (change === '页项更换') {
    seedRegistry(1, mkText(standardSlots(true).map(s => s.item)))
  } else if (change === '版面重建') {
    stubRectOf(p.layer, { left: 0, top: 0, right: 720, bottom: 792 })
    expect(readPageLayout(p.layer) !== p.reading).toBe(true)
  } else release?.()
  expect(selectionText(p.sel)).toBe('T A')
  p.evaluate.full(true)
  expect(p.candidate()?.anchor.quote).toBe('T A')
})
