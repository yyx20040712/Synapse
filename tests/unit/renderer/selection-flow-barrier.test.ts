/**
 * [P2b §2.3-1] selection-flow-barrier —— 已核实双栏区域内，通栏/未解横幅的
 * 每一实字行按纵向范围分隔上下子区域（先分开，再分别做本栏相邻与每个子
 * 区域至多一次换栏）。跨缝实字行不当正文或端点；同块另一远处的行、伪块
 * 总包络不代替当前位置的实字（原块表零变）。无横幅保留整链（原状绿）。
 *
 * 几何为行盒直构（detectBlockLayout 真实入口）；断言取标量，不展开对象。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { detectBlockLayout } from '../../../src/renderer/features/reader/interact/selection-block-layout'
import { buildPageFlow, type PageFlow } from '../../../src/renderer/features/reader/interact/selection-flow'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'

const texts = new Map<LineBox, string>()
const row = (x: number, y: number, w: number, str: string): LineBox => {
  const box: LineBox = { x, y, w, h: 10, vertical: false }
  texts.set(box, str)
  return box
}
const textOf = (b: LineBox): string => texts.get(b) ?? ''
const flowOf = (boxes: readonly LineBox[]): PageFlow =>
  buildPageFlow(detectBlockLayout(boxes), textOf)

afterEach(() => texts.clear())

describe('P2b 同带通栏实字行：按行纵向分隔上下子区域', () => {
  it('无横幅：两栏四块连成一板块（原状保留）', () => {
    const ys = [10, 26, 42, 72, 88, 104] as const
    const left = ys.map((y, i) => row(12, y, 100, `Left section ${i}`))
    const right = ys.map((y, i) => row(162, y, 100, `Right section ${i}`))
    void left[1]; void right[1]
    const flow = flowOf([...left, ...right])
    expect(flow.memberOfBox.get(left[0]!)!.section).toBe(flow.memberOfBox.get(left[3]!)!.section)
    expect(flow.memberOfBox.get(right[0]!)!.section).toBe(flow.memberOfBox.get(right[3]!)!.section)
    expect(flow.memberOfBox.get(left[3]!)!.section).toBe(flow.memberOfBox.get(right[0]!)!.section)
  })

  it('插入横幅：上下子区域各自换栏，跨横幅不串接；通栏行不当正文或端点', () => {
    const ys = [10, 26, 42, 72, 88, 104] as const
    const left = ys.map((y, i) => row(12, y, 100, `Left section ${i}`))
    const right = ys.map((y, i) => row(162, y, 100, `Right section ${i}`))
    void left[1]; void right[1]
    const banner = row(12, 57, 250, 'Seasonal changes')
    const flow = flowOf([...left, ...right, banner])
    // 同一带（横幅行不裂带）
    expect(detectBlockLayout([...left, ...right, banner]).bands).toHaveLength(1)
    // 通栏实字行是未解伪块：不进板块、不作端点
    expect(flow.memberOfBox.get(banner)).toBeUndefined()
    const upperLeft = flow.memberOfBox.get(left[0]!)!
    const lowerLeft = flow.memberOfBox.get(left[3]!)!
    const upperRight = flow.memberOfBox.get(right[0]!)!
    const lowerRight = flow.memberOfBox.get(right[3]!)!
    // 上子区域换栏：左上=右上；下子区域换栏：左下=右下
    expect(upperLeft.section).toBe(upperRight.section)
    expect(lowerLeft.section).toBe(lowerRight.section)
    // 横幅分隔：上与下不同板块
    expect(upperLeft.section).not.toBe(lowerLeft.section)
    expect(upperRight.section).not.toBe(lowerRight.section)
    // 拒绝理由可查：按行纵向的 barrier
    expect(flow.links.some((link) => link.reason === 'barrier' && !link.connected)).toBe(true)
  })

  it('同一伪块两条相隔很远的通栏行：中间带正文不被总包络阻断，三个子区域各自换栏', () => {
    const left = [10, 26, 42, 72, 88, 104, 120, 136, 168, 184, 204, 220].map(
      (y, i) => row(12, y, 100, `Left ${i}`))
    const right = [18, 34, 50, 78, 94, 110, 126, 142, 174, 190, 210, 226].map(
      (y, i) => row(162, y, 100, `Right ${i}`))
    const barrierTop = row(12, 57, 250, 'Barrier top')
    const barrierBottom = row(12, 152, 250, 'Barrier bottom')
    const flow = flowOf([...left, ...right, barrierTop, barrierBottom])
    // 两条跨缝行都不是成员
    expect(flow.memberOfBox.get(barrierTop)).toBeUndefined()
    expect(flow.memberOfBox.get(barrierBottom)).toBeUndefined()
    // 三个子区域：上/中/下——各子区域左=右
    const upperL = flow.memberOfBox.get(left[0]!)!
    const upperR = flow.memberOfBox.get(right[0]!)!
    const midL = flow.memberOfBox.get(left[3]!)!
    const midR = flow.memberOfBox.get(right[3]!)!
    const lowerL = flow.memberOfBox.get(left[8]!)!
    const lowerR = flow.memberOfBox.get(right[8]!)!
    expect(upperL.section).toBe(upperR.section)
    expect(midL.section).toBe(midR.section)
    expect(lowerL.section).toBe(lowerR.section)
    expect(upperL.section).not.toBe(midL.section)
    expect(midL.section).not.toBe(lowerL.section)
    // 中间带正文未被总包络阻断：中间左右成员在一板块
    expect(midL.section).toBe(midR.section)
  })
})

describe('P2b 同带通栏行与图注：按行纵向范围核间隔（含图注范围）', () => {
  // 三版对照：none 正常跳连；outside 同伪块远行（57/231，均在前后文间隔
  // 之外）不阻断；inside 增加 120 行（落在间隔内含图注范围）阻断
  for (const [mode, spanYs] of [['none', []], ['outside', [57, 231]], ['inside', [57, 120, 231]]] as const) {
    it(`同带通栏实字与图注 ${mode}`, () => {
      const ys = [10, 26, 42, 72, 88, 104, 120, 136, 152, 168, 184, 200, 216, 246, 262, 278]
      const left = ys.map((y) => row(12, y, 110, `Left text ${y}`))
      const right = ys.filter((y) => y <= 104 || y >= 184).map((y) => row(162, y, 100, `Right text ${y}`))
      const captions = [row(162, 136, 45, 'Fig. 1 Basin'), row(162, 152, 35, 'at the weir.')]
      const span = spanYs.map((y) => row(12, y, 250, `Across ${y}`))
      const layout = detectBlockLayout([...left, ...right, ...captions, ...span])
      const flow = buildPageFlow(layout, textOf)
      const full = layout.blocks.filter((b) => b.kind === 'full-span')
      // 图注相邻的右栏正文候选（right 行序 y=104 与 y=184）
      const upper = flow.memberOfBox.get(right[5]!)?.section
      const lower = flow.memberOfBox.get(right[6]!)?.section
      const reason = flow.links.filter((link) => link.reason === 'caption').length
      if (mode !== 'none') {
        expect(layout.bands).toHaveLength(1)
        expect(full).toHaveLength(1)
        // 同一伪块的行数与各行纵向位置（top）逐行核对
        expect(full[0]!.rows!.map((r) => Math.min(...r.core.map((b) => b.y)))).toEqual(spanYs)
      }
      expect(upper !== undefined && lower !== undefined).toBe(true)
      // outside：远行（57/231）在前后文间隔之外，不阻断图注跳连
      expect(upper === lower).toBe(mode !== 'inside')
      expect(reason).toBe(mode === 'inside' ? 0 : 1)
      // 通栏行不当正文或端点：图注之外的每个原框都不在成员表中
      for (const box of [...captions, ...span]) expect(flow.memberOfBox.has(box)).toBe(false)
    })
  }
})
