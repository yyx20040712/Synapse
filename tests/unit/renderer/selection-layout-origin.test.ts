// @vitest-environment jsdom
/**
 * [RW1/RW2] selection-layout-origin —— 合块与多碎片行的槽位投影回归。
 *
 * 修前的缺陷（经正式 createSelectionDragController 与 projectCaretTo 复现）：
 * 两栏并在一块时短行缝处的焦点退回首行；起始盒在当前行反推，被吸到对栏
 * 近缘；同一行的多个碎片拖到末端只剩第一片段；跨行的高盒把上下两行连成
 * 一条投影行；行内独立窄字被当成竖排后，拖过它时焦点被钳回前一个盒。
 *
 * jsdom 无原生拖选扩展：每步把浏览器已解析的端点经 setBaseAndExtent 预置
 * （落字=文本位；行内空白与中缝=容器槽位 (textLayer, k)），
 * 再直调 onSelectionChange 触发核对。盒经 stubRectOf 逐 span 打桩，坐标=
 * textLayer 本地（层原点 (0,0)）。
 *
 * 回归面（①③④⑤⑤b⑥⑦⑧⑨⑩⑩b 经 createSelectionDragController，② 经 projectCaretTo）：
 *  ① 左右错行的双栏页（证据 PDF 第二页按控制器量测口径换算）：从 L1 选到
 *     短行 L3，再到同一行、距右栏左界 4px 的缝内——焦点停在 L3 行尾，不退回
 *     L1，也不进右栏。
 *  ② 起始盒取自按下所在行，不在当前行反推：目标行含对栏盒时（经正式
 *     projectCaretTo），缝内的指针停在按下侧的盒，不吸到对栏近缘；指针明确
 *     落入对栏盒仍入栏。
 *  ③ 同一行多个横排碎片：拖到最后片段以外的空白，焦点落在最后片段尾，
 *     不吸回第一片段。
 *  ④ 高项不桥接：跨两行的高盒不把上下两行连成一条投影行；高盒自身仍可
 *     被指针命中。
 *  ⑤ 行内独立窄字（PDF.js 写入 dir=ltr）确证横排：拖过它时焦点留在该字，
 *     不被当作另一块钳制回前一个盒；⑤b dir=ttb 的盒即使不瘦也自成一块。
 *  ⑥ onMouseDown 的返回值：被拒绝的按下（标注矩形、缝带、零块，均已
 *     preventDefault）返回 false，未处理与已授权返回 true——事件接线据此
 *     放弃该次按下的松手评估，Esc 后从中缝按下不会在松手时改写旧选区。
 *  ⑦ 会话失效：按下后页层重渲染整体换掉文本节点（同一 textLayer），或整页
 *     被回收（⑧），按下时的节点脱离——下一次核对不向脱离节点投影，旧会话
 *     结束、data-selection-drag 撤销；⑨ 对照——滚动（节点未换）不结束会话。
 *  ⑩ 紧凑双栏（缝 12px、字高 10px、两栏对齐）：拖到栏缝右缘焦点停在左栏
 *     行尾，不越栏；⑩b 缝内按下不授权。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubRectOf } from '../../utils/geometry'
import { createSelectionDragController } from '../../../src/renderer/features/reader/interact/selection-drag-controller'
import { detectBlockLayout } from '../../../src/renderer/features/reader/interact/selection-block-layout'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'
import { projectCaretTo, type SlotItem } from '../../../src/renderer/features/reader/interact/selection-slot-projection'

interface Spec {
  id: string
  text: string
  /** 层本地盒 [left,right]×[top,bottom] */
  box: { left: number; right: number; top: number; bottom: number }
  /** 模拟 PDF.js 写入 span 的方向属性；缺省不写（无方向证据） */
  dir?: 'ltr' | 'rtl' | 'ttb'
}

function makeLayer(specs: readonly Spec[], size = { left: 0, top: 0, right: 620, bottom: 340 }): {
  page: HTMLElement
  layer: HTMLElement
  spanOf: (id: string) => HTMLSpanElement
  textOf: (id: string) => Text
  boxes: LineBox[]
} {
  const page = document.createElement('div')
  page.dataset.pageRoot = '1'
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  stubRectOf(layer, size)
  const boxes: LineBox[] = []
  const els = new Map<string, HTMLSpanElement>()
  for (const s of specs) {
    const el = document.createElement('span')
    el.id = s.id
    el.textContent = s.text
    if (s.dir !== undefined) el.dir = s.dir
    stubRectOf(el, s.box)
    layer.append(el)
    els.set(s.id, el)
    boxes.push({ x: s.box.left, y: s.box.top, w: s.box.right - s.box.left, h: s.box.bottom - s.box.top })
  }
  page.append(layer)
  document.body.append(page)
  return {
    page,
    layer,
    // 按本夹具内的元素引用查找（同一用例可并存两个夹具，id 不唯一）
    spanOf: (id) => els.get(id)!,
    textOf: (id) => els.get(id)!.firstChild as Text,
    boxes
  }
}

const down = (ctl: { onMouseDown(e: MouseEvent): boolean }, target: Element, x: number, y: number): MouseEvent => {
  const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x, clientY: y })
  target.dispatchEvent(ev)
  ctl.onMouseDown(ev)
  return ev
}
const move = (x: number, y: number): void => {
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y }))
}
const sel = (): Selection => window.getSelection()!

afterEach(() => {
  document.body.replaceChildren()
  sel().removeAllRanges()
})

/** 证据 PDF 第二页（createEvidencePdf('columns')）的 PDF.js 实测提取项，
 *  按「盒顶=340−(基线+0.8×字号)、盒高=字号」换算；空串行尾项不入 DOM。 */
const PAGE_H = 340
const ASCENT = 0.8
function pdfRow(id: string, text: string, x: number, baseline: number, w: number, fs = 10): Spec {
  const top = PAGE_H - (baseline + ASCENT * fs)
  return { id, text, box: { left: x, right: x + w, top, bottom: top + fs }, dir: 'ltr' }
}
const evidencePage = (): Spec[] => [
  pdfRow('L1', 'L1 flow upstream', 14, 284, 76.14), pdfRow('L2', 'L2 water depth', 14, 271, 66.15),
  pdfRow('L3', 'L3 end.', 14, 258, 33.36), pdfRow('L4', 'L4 open channel', 14, 245, 73.94),
  pdfRow('L5', 'L5 narrow inlet', 14, 232, 65.58),
  pdfRow('R1', 'R1 outside area', 143, 278, 70.59), pdfRow('R2', 'R2 unselected', 143, 265, 63.92),
  pdfRow('R3', 'R3 right bank', 143, 252, 59.47), pdfRow('R4', 'R4 other paper', 143, 239, 66.70),
  pdfRow('R5', 'R5 left out', 143, 226, 45.58)
]

/** 紧凑双栏页：字高 10、两栏对齐、每侧 200px 正文，栏缝 12px（不足栏缝下限
 *  max(1.5×字高, 2%×宽度)=15，不低于紧凑下限 max(1.0×字高, 2%×宽度)=10） */
const compactPage = (): Spec[] => [0, 1, 2, 3, 4].flatMap((i): Spec[] => [
  { id: `L${i + 1}`, text: `LEFT ROW ${i + 1}`, box: { left: 54, right: 254, top: 100 + i * 16, bottom: 110 + i * 16 }, dir: 'ltr' },
  { id: `R${i + 1}`, text: `RIGHT ROW ${i + 1}`, box: { left: 266, right: 466, top: 100 + i * 16, bottom: 110 + i * 16 }, dir: 'ltr' }
])

describe('RW1/RW2 槽位投影 —— 合块与多碎片行', () => {
  it('① 左右错行双栏：L1 起选，经 L2、短行 L3，停在 L3 同行距右栏左界 4px 的缝内——焦点=L3 行尾', () => {
    const f = makeLayer(evidencePage())
    const ctl = createSelectionDragController({ pageRoot: f.page })
    const l1 = f.spanOf('L1').getBoundingClientRect()
    const l2 = f.spanOf('L2').getBoundingClientRect()
    const l3 = f.spanOf('L3').getBoundingClientRect()
    const r1 = f.spanOf('R1').getBoundingClientRect()
    // 前置：两栏行确实错开（右行低于左行半个行距），短行右缘远在缝左
    expect(r1.top - l1.top).toBeCloseTo(6, 5)
    expect(l3.right).toBeLessThan(r1.left - 40)
    expect(down(ctl, f.spanOf('L1'), l1.left + 11, l1.top + 5).defaultPrevented).toBe(false)
    // 中段：L2 第 6 字
    move(l2.left + 33, l2.top + 5)
    sel().setBaseAndExtent(f.textOf('L1'), 2, f.textOf('L2'), 6)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('L2')).toBe(true)
    // 短行：L3 第 2 字
    move(l3.left + 11, l3.top + 5)
    sel().setBaseAndExtent(f.textOf('L1'), 2, f.textOf('L3'), 2)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('L3')).toBe(true)
    // 缝内：与 L3 同一行、距右栏左界 4px——浏览器给容器槽位
    move(Math.floor(r1.left - 4), l3.top + 5)
    sel().setBaseAndExtent(f.textOf('L1'), 2, f.layer, 10)
    expect(ctl.onSelectionChange()).toBe(false)
    expect(sel().focusNode === f.textOf('L3')).toBe(true)
    expect(sel().focusOffset).toBe(f.textOf('L3').data.length)
    expect(sel().anchorNode === f.textOf('L1')).toBe(true)
    expect(sel().anchorOffset).toBe(2)
    expect(sel().toString().replace(/\s+/g, '')).toBe('flowupstreamL2waterdepthL3end.')
    // 折返：回到短行 L3 第 2 字，焦点随指针回去（已选内容不被本会话扣留）
    move(l3.left + 11, l3.top + 5)
    sel().setBaseAndExtent(f.textOf('L1'), 2, f.textOf('L3'), 2)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('L3')).toBe(true)
    expect(sel().focusOffset).toBe(2)
  })

  it('② 起始盒取自按下所在行：目标行含对栏盒时，缝内的指针不吸到对栏近缘', () => {
    // 两栏并在一块时的块内形态（单条双栏带不足以立缝的页面同此）：按下行
    // 是左长行+对栏行，下一行是左短行+对栏行
    const item = (text: string, left: number, right: number, top: number, bottom: number): SlotItem => ({
      box: { x: left, y: top, w: right - left, h: bottom - top },
      text: document.createTextNode(text)
    })
    const lb2 = item('END.', 20, 90, 58, 68)
    const rb2 = item('RIGHT ROW TWO', 320, 580, 58, 68)
    const items = [
      item('LEFT LONG ROW ONE', 20, 280, 42, 52), item('RIGHT ROW ONE', 320, 580, 42, 52), lb2, rb2
    ]
    // 投影结果压成标量「项下标:偏移」（节点不在项内为 -1）：失败时不展开 DOM 节点
    const caretOf = (x: number, y: number, ox: number, oy: number): string => {
      const r = projectCaretTo(items, x, y, { x: ox, y: oy })
      return r === null ? 'none' : `${items.findIndex((it) => it.text === r.node)}:${r.offset}`
    }
    // 按下点在左长行右端 (270,47)；指针在下一行左短行右侧、距对栏 34px 的缝内
    expect(caretOf(286, 63, 270, 47)).toBe('2:4')
    // 对照：指针明确落入对栏盒内——入栏
    expect(caretOf(400, 63, 270, 47)).toBe('3:0')
    // 对照：按下行内、指针仍在按下盒里靠右——该盒行尾
    expect(caretOf(270, 47, 60, 47)).toBe('0:17')
    // 对照：越过中缝停到对栏之外的空白——停在按下侧（与已分块时投回锚块同一结果）
    expect(caretOf(600, 47, 60, 47)).toBe('0:17')
    // 对照：按下在右栏、指针回到缝内——停在右栏近缘盒的行首
    expect(caretOf(310, 63, 500, 47)).toBe('3:0')
  })

  it('③ 同一行多个横排碎片：拖到最后片段以外的空白——焦点在最后片段尾，不吸回第一片段', () => {
    const f = makeLayer([
      { id: 'P1', text: 'R(t)=', box: { left: 10, right: 40, top: 10, bottom: 20 } },
      { id: 'P2', text: 'n', box: { left: 50, right: 80, top: 10, bottom: 20 } },
      { id: 'P3', text: 'k+1', box: { left: 90, right: 120, top: 10, bottom: 20 } },
      { id: 'P4', text: 'i', box: { left: 130, right: 160, top: 10, bottom: 20 } },
      { id: 'B1', text: 'LINE ONE BODY', box: { left: 10, right: 200, top: 26, bottom: 36 } },
      { id: 'B2', text: 'LINE TWO BODY', box: { left: 10, right: 200, top: 42, bottom: 52 } }
    ])
    // 前置自证：四枚碎片与下方正文同块（间隙 10px 是行内间隙，不是栏缝）
    expect(detectBlockLayout(f.boxes).blocks).toHaveLength(1)
    const ctl = createSelectionDragController({ pageRoot: f.page })
    expect(down(ctl, f.spanOf('P1'), 20, 15).defaultPrevented).toBe(false)
    move(190, 15)
    sel().setBaseAndExtent(f.textOf('P1'), 1, f.layer, 0)
    expect(ctl.onSelectionChange()).toBe(false)
    expect(sel().focusNode === f.textOf('P4')).toBe(true)
    expect(sel().focusOffset).toBe(1)
    expect(sel().toString()).toBe('(t)=nk+1i')
  })

  it('④ 高项不桥接：跨两行的高盒不把两行连成一条投影行；高盒自身仍可被命中', () => {
    const f = makeLayer([
      { id: 'A', text: 'AAAA', box: { left: 10, right: 110, top: 10, bottom: 20 } },
      { id: 'T', text: 'T', box: { left: 200, right: 215, top: 8, bottom: 32 } },
      { id: 'B', text: 'BBBB', box: { left: 10, right: 110, top: 26, bottom: 36 } },
      { id: 'C', text: 'CCCC', box: { left: 10, right: 110, top: 42, bottom: 52 } }
    ])
    // 前置自证：四枚盒同块（块边界不因高项改变）
    expect(detectBlockLayout(f.boxes).blocks).toHaveLength(1)
    const ctl = createSelectionDragController({ pageRoot: f.page })
    expect(down(ctl, f.spanOf('B'), 20, 31).defaultPrevented).toBe(false)
    move(150, 31)
    sel().setBaseAndExtent(f.textOf('B'), 1, f.layer, 2)
    expect(ctl.onSelectionChange()).toBe(false)
    expect(sel().focusNode === f.textOf('B')).toBe(true)
    expect(sel().focusOffset).toBe(4)
    // 对照：指针落在高盒字形上（x∈T、y 在上下两行之间），高盒仍是目标
    move(212, 24)
    sel().setBaseAndExtent(f.textOf('B'), 1, f.layer, 2)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('T')).toBe(true)
  })

  it('⑤ 行内独立窄字（dir=ltr）确证横排：拖过它时焦点留在该字，不被钳制回前一个盒', () => {
    const f = makeLayer([
      { id: 'AA', text: 'AA', box: { left: 10, right: 60, top: 10, bottom: 20 }, dir: 'ltr' },
      { id: 'I', text: 'i', box: { left: 70, right: 72, top: 10, bottom: 20 }, dir: 'ltr' },
      { id: 'BB', text: 'BB', box: { left: 10, right: 60, top: 26, bottom: 36 }, dir: 'ltr' }
    ])
    const ctl = createSelectionDragController({ pageRoot: f.page })
    expect(down(ctl, f.spanOf('AA'), 20, 15).defaultPrevented).toBe(false)
    // 浏览器已把焦点解析到窄字尾部
    move(100, 15)
    sel().setBaseAndExtent(f.textOf('AA'), 1, f.textOf('I'), 1)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('I')).toBe(true)
    expect(sel().focusOffset).toBe(1)
    expect(sel().toString()).toBe('Ai')
  })

  it('⑤b 真竖排（dir=ttb）即使盒不瘦也自成一块：拖到它的焦点钳回前一个盒', () => {
    const f = makeLayer([
      { id: 'AA', text: 'AA', box: { left: 10, right: 60, top: 10, bottom: 20 }, dir: 'ltr' },
      { id: 'V', text: '水', box: { left: 70, right: 84, top: 8, bottom: 28 }, dir: 'ttb' },
      { id: 'BB', text: 'BB', box: { left: 10, right: 60, top: 26, bottom: 36 }, dir: 'ltr' }
    ])
    const ctl = createSelectionDragController({ pageRoot: f.page })
    down(ctl, f.spanOf('AA'), 20, 15)
    move(100, 15)
    sel().setBaseAndExtent(f.textOf('AA'), 1, f.textOf('V'), 1)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('AA')).toBe(true)
    expect(sel().focusOffset).toBe(2)
  })

  it('⑥ 按下返回值：被拒绝的按下（已 preventDefault）返回 false，未处理与授权返回 true', () => {
    const f = makeLayer(evidencePage())
    const rect = document.createElement('div')
    rect.setAttribute('data-testid', 'annotation-rect')
    f.page.append(rect)
    const ctl = createSelectionDragController({ pageRoot: f.page })
    // 标注矩形、缝带：拒绝
    for (const [target, x, y] of [[rect, 150, 100], [f.layer, 120, 79]] as const) {
      const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x, clientY: y })
      target.dispatchEvent(ev)
      expect(ctl.onMouseDown(ev)).toBe(false)
      expect(ev.defaultPrevented).toBe(true)
    }
    // 非左键、目标不在 textLayer：未处理、不拦
    const rightButton = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 20, clientY: 53, button: 2 })
    f.spanOf('L1').dispatchEvent(rightButton)
    expect(ctl.onMouseDown(rightButton)).toBe(true)
    expect(rightButton.defaultPrevented).toBe(false)
    const outside = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 160, clientY: 300 })
    f.page.dispatchEvent(outside)
    expect(ctl.onMouseDown(outside)).toBe(true)
    expect(outside.defaultPrevented).toBe(false)
    // 授权：左栏行内
    const granted = down(ctl, f.spanOf('L1'), 20, 53)
    expect(granted.defaultPrevented).toBe(false)
    // 零块（空层）与无布局量测（层盒四零）：按零块口径拒绝
    const empty = makeLayer([])
    const noBlocks = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 })
    empty.layer.dispatchEvent(noBlocks)
    expect(createSelectionDragController({ pageRoot: empty.page }).onMouseDown(noBlocks)).toBe(false)
    expect(noBlocks.defaultPrevented).toBe(true)
    const blind = makeLayer(evidencePage())
    blind.layer.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect
    const unmeasured = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 })
    blind.layer.dispatchEvent(unmeasured)
    expect(createSelectionDragController({ pageRoot: blind.page }).onMouseDown(unmeasured)).toBe(false)
    expect(unmeasured.defaultPrevented).toBe(true)
  })

  it('⑦ 按下后页层重渲染换掉文本节点（同一 textLayer 整体替换）：下一次核对不向脱离节点投影，旧会话结束并撤销标记', () => {
    const f = makeLayer(evidencePage())
    const ctl = createSelectionDragController({ pageRoot: f.page })
    expect(down(ctl, f.spanOf('L1'), 20, 53).defaultPrevented).toBe(false)
    expect(f.page.hasAttribute('data-selection-drag')).toBe(true)
    // 页层重渲染：同一 textLayer 换上一批新节点，文字与位置不变
    const stale = f.textOf('L3')
    f.layer.replaceChildren()
    for (const spec of evidencePage()) {
      const el = document.createElement('span')
      el.textContent = spec.text
      stubRectOf(el, spec.box)
      f.layer.append(el)
    }
    expect(stale.isConnected).toBe(false)
    // 浏览器把端点解析到容器槽位（层仍在文档里；旧会话的量测指向已脱离的节点）
    move(139, 79)
    sel().setBaseAndExtent(f.layer, 0, f.layer, 10)
    // 核对不得向脱离节点投影：观察是否发生选区写（jsdom 对脱离节点的写静默
    // 丢弃，选区本身看不出投影——写入次数才是直接证据）
    const writes = vi.spyOn(sel(), 'setBaseAndExtent')
    ctl.onSelectionChange()
    const writeCount = writes.mock.calls.length
    writes.mockRestore()
    expect(writeCount).toBe(0)
    expect(sel().focusNode === f.layer && sel().focusOffset === 10).toBe(true)
    expect(f.page.hasAttribute('data-selection-drag')).toBe(false)
    // 会话已结束：其后的容器槽位不再被改写
    sel().setBaseAndExtent(f.layer, 2, f.layer, 3)
    expect(ctl.enforce()).toBe(false)
    expect(sel().focusNode === f.layer && sel().focusOffset === 3).toBe(true)
  })

  it('⑧ 按下后整页被回收（页元素移出文档）：下一次核对结束旧会话、撤销标记，不向脱离节点投影', () => {
    const f = makeLayer(evidencePage())
    const ctl = createSelectionDragController({ pageRoot: f.page })
    expect(down(ctl, f.spanOf('L1'), 20, 53).defaultPrevented).toBe(false)
    const stale = f.textOf('L3')
    f.page.remove()
    expect(f.layer.isConnected === false && stale.isConnected === false).toBe(true)
    move(139, 79)
    // 选区设不进已移出的页：用页外仍连接的节点承载随后的选区变化
    const outside = document.createElement('p')
    document.body.append(outside)
    sel().setBaseAndExtent(outside, 0, outside, 0)
    const writes = vi.spyOn(sel(), 'setBaseAndExtent')
    ctl.onSelectionChange()
    const writeCount = writes.mock.calls.length
    writes.mockRestore()
    expect(writeCount).toBe(0)
    expect(f.page.hasAttribute('data-selection-drag')).toBe(false)
    // 会话已结束：其后不再有任何选区写
    expect(ctl.enforce()).toBe(false)
    expect(sel().focusNode === outside).toBe(true)
  })

  it('⑨ 对照——页层滚动（节点未换、层盒下移）不结束会话：核对照常投影到原节点', () => {
    const f = makeLayer(evidencePage())
    const ctl = createSelectionDragController({ pageRoot: f.page })
    expect(down(ctl, f.spanOf('L1'), 20, 53).defaultPrevented).toBe(false)
    stubRectOf(f.layer, { left: 0, top: 40, right: 620, bottom: 380 })
    move(139, 119)
    sel().setBaseAndExtent(f.textOf('L1'), 2, f.layer, 10)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('L3') && sel().focusOffset === f.textOf('L3').data.length).toBe(true)
    expect(f.page.hasAttribute('data-selection-drag')).toBe(true)
  })

  it('⑩ 紧凑双栏（缝 12px、字高 10px、两栏对齐）拖到栏缝右缘：焦点停在左栏行尾，不越栏', () => {
    const f = makeLayer(compactPage())
    const ctl = createSelectionDragController({ pageRoot: f.page })
    expect(down(ctl, f.spanOf('L1'), 60, 105).defaultPrevented).toBe(false)
    // 指针在 L3 行中线、缝内距右栏左界 1px；浏览器把端点解析到容器槽位
    move(265, 137)
    sel().setBaseAndExtent(f.textOf('L1'), 2, f.layer, 5)
    ctl.onSelectionChange()
    expect(sel().focusNode === f.textOf('L3') && sel().focusOffset === f.textOf('L3').data.length).toBe(true)
    expect(sel().anchorNode === f.textOf('L1') && sel().anchorOffset === 2).toBe(true)
  })

  it('⑩b 紧凑双栏的缝内按下不授权（与宽缝同一口径）', () => {
    const f = makeLayer(compactPage())
    const ctl = createSelectionDragController({ pageRoot: f.page })
    const ev = down(ctl, f.layer, 260, 137)
    expect(ev.defaultPrevented).toBe(true)
    expect(f.page.hasAttribute('data-selection-drag')).toBe(false)
  })
})
