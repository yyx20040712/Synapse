// @vitest-environment jsdom
/**
 * [V08i、INV-178] 把双页 171% 的公式页折算到字高 10。左栏正文 x=14..90、
 * 右栏 x=143..235，行距 15，右栏错开 4。分子、分母靠近栏尾，编号在栏缝左半侧。
 * 若误判为全宽，拖入编号时会投影到空白项，右栏复制时又会夹入编号。
 * 编号应按同行实字归栏，但只授权自身实框；真正跨栏或归属不明的文字仍单列。
 * 行首行末不贡献字符的情况另见 selection-column-endpoints。
 * api-client-mock 须先于装配真实阅读器的夹具加载。
 */
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import '../../utils/api-client-mock'
import { mkItem } from '../../utils/factories'
import { clearInterleavedPages, makePage, type InterleavedPage, type PageSlot } from './selection-interleaved-fixture'
import { createSelectionDragController, type SelectionDragHandle } from '../../../src/renderer/features/reader/interact/selection-drag-controller'
import { authorizeBlockPoint, detectBlockLayout } from '../../../src/renderer/features/reader/interact/selection-block-layout'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'
import { selectionText } from '../../../src/renderer/features/reader/interact/selection-effective-range'

interface Frag extends LineBox {
  id: string
  text: string
}
const frag = (id: string, text: string, x: number, w: number, y: number, h = 10): Frag =>
  ({ id, text, x, w, y, h, blank: text.trim().length === 0 })

const LA = frag('La', 'La plank', 14, 76, 10)
const LB = frag('Lb', 'Lb crest', 14, 76, 25)
const LC = frag('Lc', 'Lc shore', 14, 76, 40)
const LD = frag('Ld', 'Ld basin', 14, 76, 70)
const LE = frag('Le', 'Le reach', 14, 76, 85)
const RA = frag('Ra', 'Ra alpine', 143, 92, 14)
const RB = frag('Rb', 'Rb loess drift', 143, 92, 29)
const RC = frag('Rc', 'Rc loam', 143, 92, 44)
const RD = frag('Rd', 'Rd silt bed', 143, 92, 74)
const RE = frag('Re', 'Re bank', 143, 92, 89)

// 编号在 (95,116.5) 内，距 u/v 约 22，距右栏约 35。空白项不能支撑归栏。
const Q = frag('Q', 'Q =', 14, 16.4, 55)
// 文字框顶相对 Q 的实测位置：分子 -2.53、分母 +7.45。PDF 基线差不能当作框顶差；
// 分母底到下一行净空约 0.55，公式和下一行属于同一正文段。
const U = frag('u', 'u', 70, 3.9, 52.47, 7)
const V = frag('v', 'v', 70, 3.5, 62.45, 7)
const N5 = frag('N5', '(5)', 96, 12.2, 55)
const H = frag('H', 'H =', 143, 15.8, 59)
const EQ_LEFT = [
  Q, frag('A', 'A', 41, 6.7, 55), frag('n', 'n', 49, 3.9, 60.45, 7), U, V,
  frag('b1', ' ', 73.5, 22.5, 55), N5, frag('b2', ' ', 108.2, 34.8, 55)
]
const EQ_RIGHT = [H, frag('S6', '(6)', 225, 12.2, 59)]
const FULL = frag('FULL', 'Wide banner', 14, 221, 104)
const MID = frag('MID', 'mid', 110, 14, 119) // 跨缝中线
const ORPHAN = frag('NOSUP', 'orphan', 100, 12, 134) // 缺同行正文
const LS = frag('LS', 'ls', 60, 9, 149)
const AMB = frag('AMB', 'amb', 100, 12, 149) // 到左侧实字和右栏边界的距离都是 31
const RS = frag('RS', 'rs', 120, 12, 149) // 右侧无同行正文，不能让候选互相支撑
const INTERLEAVED = [LA, RA, LB, RB, LC, RC, ...EQ_LEFT, ...EQ_RIGHT, LD, RD, LE, RE, FULL, MID, ORPHAN, LS, AMB, RS]
// 按栏存放时公式后面不是右栏，PDF.js 不在两栏之间插入分隔空格 b2。
const ORDERED = [LA, LB, LC, ...EQ_LEFT.slice(0, -1), LD, LE, FULL, MID, ORPHAN, LS, AMB, RA, RB, RC, ...EQ_RIGHT, RD, RE, RS]
const N9 = frag('N9', 'ix', 124.8, 12.2, 55) // 镜像改用无括号的短文字
const MIRROR = [
  LA, RA, LB, RB, LC, RC, Q, U, V, frag('b1m', ' ', 73.5, 51.3, 55),
  N9, frag('b2m', ' ', 137, 6, 55), ...EQ_RIGHT, LD, RD
]

const slotOf = (g: Frag): PageSlot => ({
  key: g.id,
  text: g.text,
  item: mkItem(g.text, g.x, g.y),
  box: { left: g.x, right: g.x + g.w, top: g.y, bottom: g.y + g.h }
})
const makeFormulaPage = (order: readonly Frag[]) => makePage(true, { slots: order.map(slotOf) })
const textOf = (page: InterleavedPage, id: string): Text => page.spans.get(id)!

function dragPage() {
  const page = makeFormulaPage(INTERLEAVED)
  const ctl = createSelectionDragController({ pageRoot: page.root })
  onTestFinished(() => ctl.dispose())
  return { page, ctl, sel: window.getSelection()! }
}

function down(ctl: SelectionDragHandle, target: Element, x: number, y: number): MouseEvent {
  const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x, clientY: y })
  target.dispatchEvent(ev)
  ctl.onMouseDown(ev)
  return ev
}
function move(x: number, y: number): void {
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y }))
}

afterEach(clearInterleavedPages)

describe('V08i 栏缝内的附属文字', () => {
  it('左侧编号只在实框内授权本栏，编号前和其他行的空缝仍拒绝，归属不明的文字仍单列', () => {
    const layout = detectBlockLayout(INTERLEAVED)
    const blockOf = (box: LineBox) => layout.blocks.find(b => b.boxes.includes(box))
    const row = blockOf(Q)
    const number = blockOf(N5)
    expect(row !== undefined).toBe(true)
    expect(number?.kind).toBe('flow')
    expect(number?.column).toBe('left')
    expect(number?.id).toBe(row?.id)
    expect(row?.x1).toBe(90)
    expect(authorizeBlockPoint(layout, { x: 100, y: 60 })).toEqual({ authorized: true, blockId: row?.id })
    for (const [x, y] of [[92, 60], [100, 32], [100, 76]] as const) {
      expect(authorizeBlockPoint(layout, { x, y })).toEqual({ authorized: false, reason: 'in-gutter' })
    }
    for (const box of [FULL, MID, ORPHAN, AMB, RS]) expect(blockOf(box)?.kind).toBe('full-span')
  })

  it('镜像短文字归入右栏本行，右侧空缝不能起拖', () => {
    const layout = detectBlockLayout(MIRROR)
    expect(layout.gutters[0]).toMatchObject({ left: 90, right: 143 })
    const right = layout.blocks.find(b => b.boxes.includes(H))
    const number = layout.blocks.find(b => b.boxes.includes(N9))
    expect(right !== undefined).toBe(true)
    expect(number?.kind).toBe('flow')
    expect(number?.column).toBe('right')
    expect(number?.id).toBe(right?.id)
    expect(authorizeBlockPoint(layout, { x: 130, y: 60 })).toEqual({ authorized: true, blockId: right?.id })
    expect(authorizeBlockPoint(layout, { x: 140, y: 60 })).toEqual({ authorized: false, reason: 'in-gutter' })
  })

  it('正拖至编号偏移 2 保留分母 v 与部分编号 (5，不把焦点改到空白节点', () => {
    const { page, ctl, sel } = dragPage()
    for (const [x, y] of [[92, 60], [100, 32], [100, 76]] as const) {
      expect(down(ctl, page.layer, x, y).defaultPrevented).toBe(true)
    }
    expect(down(ctl, textOf(page, 'Q').parentElement!, 20, 60).defaultPrevented).toBe(false)
    move(100, 60)
    sel.setBaseAndExtent(textOf(page, 'Q'), 0, textOf(page, 'N5'), 2)
    ctl.onSelectionChange()
    expect(sel.focusNode === textOf(page, 'N5')).toBe(true)
    expect(sel.focusOffset).toBe(2)
    expect(selectionText(sel)).toBe('Q =Anuv (5')
  })

  it('编号起拖，拖回本栏正文时焦点不被拉回编号', () => {
    const { page, ctl, sel } = dragPage()
    expect(down(ctl, textOf(page, 'N5').parentElement!, 100, 60).defaultPrevented).toBe(false)
    move(20, 60)
    sel.setBaseAndExtent(textOf(page, 'N5'), 2, textOf(page, 'Q'), 1)
    ctl.onSelectionChange()
    expect(sel.anchorNode === textOf(page, 'N5')).toBe(true)
    expect(sel.anchorOffset).toBe(2)
    expect(sel.focusNode === textOf(page, 'Q')).toBe(true)
    expect(sel.focusOffset).toBe(1)
  })

  it('下行反拖入编号，焦点不被异块投影', () => {
    const { page, ctl, sel } = dragPage()
    expect(down(ctl, textOf(page, 'Ld').parentElement!, 30, 75).defaultPrevented).toBe(false)
    move(100, 60)
    sel.setBaseAndExtent(textOf(page, 'Ld'), 3, textOf(page, 'N5'), 2)
    ctl.onSelectionChange()
    expect(sel.anchorNode === textOf(page, 'Ld')).toBe(true)
    expect(sel.anchorOffset).toBe(3)
    expect(sel.focusNode === textOf(page, 'N5')).toBe(true)
    expect(sel.focusOffset).toBe(2)
  })

  it('按栏和逐行交错时，跨行复制都只在左栏保留左栏编号', () => {
    const sel = window.getSelection()!
    for (const order of [ORDERED, INTERLEAVED]) {
      const page = makeFormulaPage(order)
      sel.setBaseAndExtent(textOf(page, 'Rb'), 3, textOf(page, 'Rd'), 7)
      expect(selectionText(sel)).toBe('loess driftRc loamH =(6)Rd silt')
      sel.setBaseAndExtent(textOf(page, 'La'), 3, textOf(page, 'Le'), 8)
      expect(selectionText(sel)).toBe('plankLb crestLc shoreQ =Anuv (5)Ld basinLe reach')
    }
  })
})
