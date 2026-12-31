// @vitest-environment jsdom
/**
 * [P5 §3 实字证据] selection-text-hit —— 按下/移动实字命中核验。真实 jsdom
 * Text + 实际坐标边界/字符宽度量测桩（仅桩 jsdom 缺失的原生 API——夹具单源）。
 * 正负配对：字界命中/框边贴边、空格区/紧邻实字、行隙/行内、授权所属/越权块、
 * 图注标题非成员、其它层/容器、原生缺失、仅横向命中。断言只取标量与简单对象；
 * 原框比较先转布尔。几何实值（页项 x/y/w、行距、共边缝）经探针实测
 * （scripts-audits/20261229-p5-kernel-probe-a1）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { extractFlowPage, type FlowPage } from '../../utils/pdf-flow-page'
import { flowPoints } from '../../utils/pdf-flow-reference'
import {
  gesturePageOf, makeGesturePage, restoreGestureStubs,
  type GesturePage
} from './selection-flow-gesture-fixture'
import { pageFlowOf } from '../../../src/renderer/features/reader/interact/selection-flow'

afterEach(restoreGestureStubs)

async function columnsPage(): Promise<{ page: FlowPage; gp: GesturePage }> {
  const page = await extractFlowPage('columns')
  return { page, gp: gesturePageOf(page) }
}

describe('P5 实字命中：词内字界与按下授权', () => {
  it('A 词内字界按下：命中成员、实框与 UTF-16 边界', async () => {
    const { gp } = await columnsPage()
    const p = flowPoints.a
    const hit = gp.hitAt(gp.pointOf(p.line, p.offset), gp.blockIdOf(p.line))
    expect(hit).not.toBeNull()
    expect(hit!.offset).toBe(p.offset)
    expect(hit!.box === gp.boxOf(p.line)).toBe(true)
    const member = pageFlowOf(gp.reading).memberOfBox.get(gp.boxOf(p.line))!
    expect(hit!.member.key).toBe(member.key)
    expect(hit!.member.section).toBe(member.section)
  })

  it('同一实点只换已授权块 id：所属块命中、越权块拒绝（按下仅接收已授权块 id）', async () => {
    const { gp } = await columnsPage()
    const point = gp.pointOf('C1 Rain fills the basin.', 10)
    expect(gp.hitAt(point, gp.blockIdOf('C1 Rain fills the basin.'))).not.toBeNull()
    expect(gp.hitAt(point, gp.blockIdOf('A Spring water enters.'))).toBeNull()
  })

  it('独立图注与标题实字不成为端点（memberOfBox 反查不到，授权其块亦拒）', async () => {
    const { gp } = await columnsPage()
    expect(gp.hitAt(gp.pointOf('Fig. 2 Basin level', 5), gp.blockIdOf('Fig. 2 Basin level'))).toBeNull()
    expect(gp.hitAt(gp.pointOf('River flow study', 5), gp.blockIdOf('River flow study'))).toBeNull()
  })
})

describe('P5 实字命中：空格、行隙、字隙与贴边（正负配对）', () => {
  it("长 span 内空格区（'Q = A' 空格位）不命中；紧邻实字（=）命中", async () => {
    const { gp } = await columnsPage()
    expect(gp.hitAt(gp.charPointOf('Q = A', 1), gp.blockIdOf('Q = A'))).toBeNull()
    expect(gp.hitAt(gp.charPointOf('Q = A', 2), gp.blockIdOf('Q = A'))?.offset).toBe(2)
  })

  it('公式独立空格盒（blank 页项）不命中', async () => {
    const { gp } = await columnsPage()
    expect(gp.hitAt(gp.charPointOf(' ', 0), gp.blockIdOf(' '))).toBeNull()
  })

  it('行隙（同栏两行之间）不命中——贴邻吸附后严格内含不成立', async () => {
    const { gp } = await columnsPage()
    const top = gp.boxOf('C1 Rain fills the basin.')
    const bottom = gp.boxOf('Water passes the lock.')
    const gapY = (top.y + top.h + bottom.y) / 2
    expect(gp.hitAt(gp.viewportAt(top.x + top.w / 2, gapY), gp.blockIdOf('C1 Rain fills the basin.'))).toBeNull()
  })

  it('字隙（同行相邻盒共边）不命中——严格内含不成立', async () => {
    const { gp } = await columnsPage()
    const left = gp.boxOf('Q = A')
    const right = gp.boxOf('i')
    expect(left.x + left.w).toBeLessThan(right.x)
    const seamX = (left.x + left.w + right.x) / 2
    expect(gp.hitAt(gp.viewportAt(seamX, left.y + left.h / 2), gp.blockIdOf('Q = A'))).toBeNull()
  })

  it('框边贴边（左右上下四边）不命中；字界内缩命中', async () => {
    const { gp } = await columnsPage()
    const line = 'C1 Rain fills the basin.'
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
      expect(gp.hitAt(gp.edgePointOf(line, edge), gp.blockIdOf(line)), edge).toBeNull()
    }
    expect(gp.hitAt(gp.pointOf(line, 10), gp.blockIdOf(line))).not.toBeNull()
  })
})

describe('P5 实字命中：其它层、容器与原生缺失', () => {
  it('caret 解析到非本页文字节点（其它层）不命中', async () => {
    const { gp } = await columnsPage()
    const foreign = document.createTextNode('other layer text')
    const range = document.createRange()
    range.setStart(foreign, 1)
    range.setEnd(foreign, 1)
    gp.setCaretAnswer(() => range)
    expect(gp.hitAt(gp.pointOf('C1 Rain fills the basin.', 10), gp.blockIdOf('C1 Rain fills the basin.'))).toBeNull()
  })

  it('caret 解析到容器元素（元素槽位）不命中', async () => {
    const { gp } = await columnsPage()
    const range = document.createRange()
    range.setStart(gp.layer, 0)
    range.setEnd(gp.layer, 0)
    gp.setCaretAnswer(() => range)
    expect(gp.hitAt(gp.pointOf('C1 Rain fills the basin.', 10), gp.blockIdOf('C1 Rain fills the basin.'))).toBeNull()
  })

  it('document.caretRangeFromPoint 缺失：不命中（缺失只拒不授权）', async () => {
    const { gp } = await columnsPage()
    restoreGestureStubs()
    expect(gp.hitAt(gp.pointOf('C1 Rain fills the basin.', 10), gp.blockIdOf('C1 Rain fills the basin.'))).toBeNull()
  })
})

describe('P5 实字命中：相邻字形盒横纵核验（合成字符盒偏移）', () => {
  const specs = [
    { text: 'Alpha one.', x: 10, y: 10, w: 80, h: 10 },
    { text: 'Beta two.', x: 10, y: 24, w: 80, h: 10 }
  ] as const

  it('字符盒纵向偏移：仅横向同位不命中（无偏移配对命中）', () => {
    const shifted = makeGesturePage(specs.map((s) => ({ ...s, charDy: -30 })))
    expect(shifted.hitAt(shifted.charPointOf('Alpha one.', 4), shifted.blockIdOf('Alpha one.'))).toBeNull()
    const plain = makeGesturePage(specs)
    expect(plain.hitAt(plain.charPointOf('Alpha one.', 4), plain.blockIdOf('Alpha one.'))?.offset).toBe(4)
  })
})
