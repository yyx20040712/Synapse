// @vitest-environment jsdom
/**
 * [RW1/RW2] selection-layout-readback —— 页层量测复用的回归（selection-page-
 * layout 的 readPageLayout）。
 *
 * 选区发生与松手后的复制读同一页的文字盒与块归属；同页层内容与尺寸不变
 * 期间只量测、分栏一次，内容或尺寸变了必须重新量测。
 *
 * 回归面（全部经 readPageLayout；该读取口为本轮新增接口）：
 *  ① 同元素、同内容、同尺寸重复读取返回同一批对象（盒、块表、索引）；
 *     items 的盒就是各块的成员盒。
 *  ② 失效：层内文本节点被替换（数量与全文长度都不变）→ 重量测重分栏；
 *     层盒尺寸变化（缩放）→ 重量测；层盒位置变化（滚动）→ 复用。
 *  ③ 连续两次按下复用同一次量测（控制器的手势路径经同一读取口）。
 *  ④ 方向合成：整页 /Rotate 90/270 写在页层容器上（TextLayer 的
 *     rotatedContainerBox 或 PDF.js 的 data-main-rotation），span 的 dir 仍是
 *     ltr 但实际竖向——整页进竖排伪块，不产生错乱的正文块；不旋转与旋转
 *     180°（倒置）仍按横排。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { stubRectOf } from '../../utils/geometry'
import { createSelectionDragController } from '../../../src/renderer/features/reader/interact/selection-drag-controller'
import { readPageLayout } from '../../../src/renderer/features/reader/interact/selection-page-layout'

interface Spec {
  id: string
  text: string
  box: { left: number; right: number; top: number; bottom: number }
  /** 模拟 PDF.js 写入 span 的 dir 属性 */
  dir?: 'ltr' | 'rtl' | 'ttb'
}

/** 页层容器自身的样式（整页旋转写在容器上） */
interface LayerStyle {
  transform?: string
  mainRotation?: string
}

function makeLayer(specs: readonly Spec[], layerStyle: LayerStyle = {}): {
  page: HTMLElement
  layer: HTMLElement
  spanOf: (id: string) => HTMLSpanElement
} {
  const page = document.createElement('div')
  page.dataset.pageRoot = '1'
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  stubRectOf(layer, { left: 0, top: 0, right: 300, bottom: 120 })
  if (layerStyle.transform !== undefined) layer.setAttribute('style', `transform: ${layerStyle.transform}`)
  if (layerStyle.mainRotation !== undefined) layer.setAttribute('data-main-rotation', layerStyle.mainRotation)
  const els = new Map<string, HTMLSpanElement>()
  for (const s of specs) {
    const el = document.createElement('span')
    el.textContent = s.text
    if (s.dir !== undefined) el.dir = s.dir
    stubRectOf(el, s.box)
    layer.append(el)
    els.set(s.id, el)
  }
  page.append(layer)
  document.body.append(page)
  return { page, layer, spanOf: (id) => els.get(id)! }
}

const row = (id: string, text: string, left: number, right: number, top: number): Spec => (
  { id, text, box: { left, right, top, bottom: top + 10 } }
)
const twoColumns = (): Spec[] => [
  row('L1', 'LEFT ONE', 10, 90, 10), row('L2', 'LEFT TWO', 10, 90, 26), row('L3', 'LEFT THREE', 10, 90, 42),
  row('R1', 'RIGHT ONE', 210, 290, 10), row('R2', 'RIGHT TWO', 210, 290, 26), row('R3', 'RIGHT THREE', 210, 290, 42)
]

/** 在 target 上派发事件（e.target 取真实元素形态） */
const fire = (type: string, target: Element, x: number, y: number): MouseEvent => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
  target.dispatchEvent(ev)
  return ev
}

afterEach(() => {
  document.body.replaceChildren()
  window.getSelection()!.removeAllRanges()
})

describe('RW1/RW2 页层量测复用与方向合成', () => {
  it('① 同元素重复读取返回同一批对象；盒即块成员', () => {
    const f = makeLayer(twoColumns())
    const first = readPageLayout(f.layer)!
    const second = readPageLayout(f.layer)!
    // 身份判断先取布尔再断言：失败时不展开量测对象与 DOM
    expect(second === first).toBe(true)
    expect(second.items === first.items).toBe(true)
    expect(second.layout === first.layout).toBe(true)
    expect(second.member === first.member).toBe(true)
    const allBoxes = second.layout.blocks.flatMap((b) => b.boxes)
    for (const it of second.items) {
      expect(allBoxes.includes(it.box)).toBe(true)
      expect(second.member.has(it.box)).toBe(true)
    }
    expect(second.items.map((it) => it.text.data)).toEqual(['LEFT ONE', 'LEFT TWO', 'LEFT THREE', 'RIGHT ONE', 'RIGHT TWO', 'RIGHT THREE'])
  })

  it('② 失效：换文本节点、改层尺寸都重量测；层位置变化（滚动）复用', () => {
    const f = makeLayer(twoColumns())
    const first = readPageLayout(f.layer)!
    // 滚动：层盒整体下移，尺寸不变
    stubRectOf(f.layer, { left: 0, top: 40, right: 300, bottom: 160 })
    expect(readPageLayout(f.layer) === first).toBe(true)
    // 换节点：数量与全文长度不变，中间一行被同文本的新 span 取代
    const stale = f.spanOf('L2')
    const fresh = document.createElement('span')
    fresh.textContent = stale.textContent
    stubRectOf(fresh, { left: 10, top: 26, right: 90, bottom: 36 })
    stale.replaceWith(fresh)
    const replaced = readPageLayout(f.layer)!
    expect(replaced !== first).toBe(true)
    expect(replaced.items.some((it) => it.text.parentElement === stale)).toBe(false)
    expect(replaced.items.some((it) => it.text.parentElement === fresh)).toBe(true)
    // 改尺寸（缩放）：行盒随之变化，重新分栏
    stubRectOf(f.layer, { left: 0, top: 40, right: 600, bottom: 240 })
    for (const el of [...f.layer.children]) {
      const b = el.getBoundingClientRect()
      stubRectOf(el as HTMLElement, { left: b.left * 2, top: b.top * 2, right: b.right * 2, bottom: b.bottom * 2 })
    }
    const zoomed = readPageLayout(f.layer)!
    expect(zoomed !== replaced).toBe(true)
    expect(zoomed.items[0]!.box.w).toBeCloseTo(160, 5)
    const zoomGutter = zoomed.layout.gutters[0]
    expect(zoomGutter !== undefined && zoomGutter.left === 180 && zoomGutter.right === 420).toBe(true)
    expect(zoomed.layout.blocks.filter((b) => b.column === 'left')).toHaveLength(1)
  })

  it('③ 两次按下之间层未变：会话复用同一次量测的盒对象', () => {
    const f = makeLayer(twoColumns())
    const ctl = createSelectionDragController({ pageRoot: f.page })
    ctl.onMouseDown(fire('mousedown', f.spanOf('L1'), 20, 15))
    ctl.endSession()
    const before = readPageLayout(f.layer)!
    ctl.onMouseDown(fire('mousedown', f.spanOf('R2'), 250, 31))
    ctl.endSession()
    expect(readPageLayout(f.layer) === before).toBe(true)
  })

  it('④ 整页旋转 90° 写在页层容器上：dir=ltr 的 span 实际竖向，整页进竖排伪块', () => {
    // 横排文字被容器旋转 90° 后的视口盒：长行高远大于宽，短行宽高相近
    const rotated: Spec[] = [
      { id: 'R1', text: 'ROTATED ROW ONE', box: { left: 100, right: 112, top: 10, bottom: 190 }, dir: 'ltr' },
      { id: 'R2', text: 'NO', box: { left: 116, right: 128, top: 10, bottom: 30 }, dir: 'ltr' },
      { id: 'R3', text: 'SHORT', box: { left: 132, right: 144, top: 10, bottom: 46 }, dir: 'ltr' }
    ]
    const byTransform = makeLayer(rotated, { transform: 'rotate(90deg) translateY(-100%)' })
    expect(readPageLayout(byTransform.layer)!.layout.blocks.map((b) => b.kind)).toEqual(['rotated'])
    const byAttribute = makeLayer(rotated, { mainRotation: '270' })
    expect(readPageLayout(byAttribute.layer)!.layout.blocks.map((b) => b.kind)).toEqual(['rotated'])
    // 对照：页层不旋转时同样的盒按 span 自身方向判定（dir=ltr=横排）
    const upright = makeLayer(rotated)
    expect(readPageLayout(upright.layer)!.layout.blocks.some((b) => b.kind === 'rotated')).toBe(false)
    // 对照：页层旋转 180°（倒置）仍是横排
    const flipped = makeLayer(rotated, { transform: 'rotate(180deg) translate(-100%, -100%)' })
    expect(readPageLayout(flipped.layer)!.layout.blocks.some((b) => b.kind === 'rotated')).toBe(false)
  })
})
