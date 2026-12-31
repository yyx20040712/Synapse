/**
 * [P2b §2.3] selection-flow-region —— 换栏行数、段距阈值两侧、同字号独立
 * 编号标题保护、跨缝实际行阻断与同伪块同侧行不阻断（计划新版 P2b：跨段
 * 累计三条常规行与两条常规行加独立公式分开验证，独立公式不计常规行；段距
 * 候选上限 2×主字高界内外；同字号独立编号标题不判正文，保护仅本栏断开及
 * 另一栏连续；横跨公共缝的实际行阻断，伪块内同侧行不把总包络内的正文全部
 * 阻断。）
 *
 * 几何为合成分块（detectBlockLayout 真实分割入口），文本经 textOf 注入；
 * 断言取标量与角色枚举，不展开对象。几何域=阅读向（y 向下顶边）。
 * 合成带结构（各用例自洽）：左 12..132 / 右 162..262，栏缝证据成对。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { detectBlockLayout } from '../../../src/renderer/features/reader/interact/selection-block-layout'
import { buildPageFlow, type PageFlow } from '../../../src/renderer/features/reader/interact/selection-flow'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'

const texts = new Map<LineBox, string>()
const row = (x: number, y: number, w: number, h = 10, text = ''): LineBox => {
  const box: LineBox = { x, y, w, h }
  if (text !== '') texts.set(box, text)
  return box
}
const textOf = (b: LineBox): string => texts.get(b) ?? ''
const flowOf = (boxes: readonly LineBox[]): PageFlow =>
  buildPageFlow(detectBlockLayout(boxes), textOf)
/** 左/右正文行（栏缝证据成对） */
const leftRow = (y: number, w = 110, text = ''): LineBox => row(12, y, w, 10, text || `L${y}`)
const rightRow = (y: number): LineBox => row(162, y, 100, 10, `R${y}`)
/** 公式行（行尾编号+上下标矮盒附着，行域 [y-3, y+10]） */
const formula = (y: number): LineBox[] => [
  row(46, y, 26, 10, 'Q = A'), row(74, y - 3, 3, 7, 'i'), row(80, y, 6, 10, 'v'),
  row(86, y + 3, 4, 7, '2'), row(107, y, 17, 10, '(5)')
]
const switchLinkOf = (flow: PageFlow) => {
  const link = flow.links.find((l) => l.reason === 'switch' || l.reason === 'switch-rows')
  expect(link, '换栏判定缺失').toBeDefined()
  return link!
}

afterEach(() => texts.clear())

describe('P2b 换栏行数：独立公式不计常规行', () => {
  it('左栏 1 条常规行+公式+1 条常规行（合计 2 条）→switch-rows 拒绝', () => {
    const r18 = rightRow(18)
    const boxes = [
      leftRow(10), r18, ...formula(36), rightRow(40),
      leftRow(60), leftRow(76, 30), rightRow(66), rightRow(82)
    ]
    const flow = flowOf(boxes)

    const link = switchLinkOf(flow)
    expect(link.connected).toBe(false)
    expect(link.reason).toBe('switch-rows')
    // 公式已是左栏链内成员（角色 formula），但常规行仍只有 2 条
    const qMember = flow.memberOfBox.get(formula(36)[0]!) ?? undefined
    expect(qMember === undefined || qMember.role.role === 'formula').toBe(true)
  })

  it('左栏跨段累计 3 条常规行（1+公式 0+2）→换栏成立', () => {
    const boxes = [
      leftRow(10), rightRow(18), rightRow(34), rightRow(50), ...formula(36),
      rightRow(66), leftRow(60), leftRow(66, 30), leftRow(88, 30), leftRow(104),
      rightRow(82), rightRow(98)
    ]
    const flow = flowOf(boxes)
    const link = switchLinkOf(flow)
    expect(link.connected).toBe(true)
    expect(link.reason).toBe('switch')
  })
})

describe('P2b 段距候选上限两侧（2×主字高）', () => {
  it('段距恰为 2H：跨段接续，左栏累计 3 条常规行→换栏成立（界内）', () => {
    const boxes = [
      leftRow(10), leftRow(26), rightRow(18), rightRow(34),
      leftRow(56), leftRow(72, 30), rightRow(50), rightRow(66), rightRow(82)
    ]
    const flow = flowOf(boxes)
    const link = switchLinkOf(flow)
    expect(link.connected).toBe(true)
    expect(link.reason).toBe('switch')
  })

  it('段距 2H+ε：链断裂，左栏末链仅 1 条常规行→换栏拒绝（界外）', () => {
    const boxes = [
      leftRow(10), leftRow(26), rightRow(18), rightRow(34),
      leftRow(57), leftRow(73, 30), rightRow(50), rightRow(66), rightRow(82)
    ]
    const flow = flowOf(boxes)
    const link = switchLinkOf(flow)
    expect(link.connected).toBe(false)
    expect(link.reason).toBe('switch-rows')
  })
})

describe('P2b 同字号独立编号标题：本栏断开，另一栏连续', () => {
  it('单行行首编号标题→independent，不进板块；对栏正文连续不受影响', () => {
    const l42 = leftRow(42)
    const l104 = leftRow(104)
    const r18 = rightRow(18)
    const r34 = rightRow(34)
    const r50 = rightRow(50)
    const r66 = rightRow(66)
    const r82 = rightRow(82)
    const r98 = rightRow(98)
    const r114 = rightRow(114)
    const r130 = rightRow(130)
    const boxes = [
      leftRow(10), leftRow(26), l42, r18, r34, r50,
      leftRow(70, 60, '2 Methods'), r66, r82,
      l104, leftRow(120), r98, r114, r130
    ]
    const layout = detectBlockLayout(boxes)
    const headingBlock = layout.blocks.find((b) => b.boxes.some((box) => textOf(box) === '2 Methods'))!
    const flow = flowOf(boxes)
    expect(flow.roles.get(headingBlock.id)).toEqual({ role: 'independent', cause: 'heading' })
    expect(flow.sections.some((section) => section.members.some((member) =>
      member.boxes.some((box) => textOf(box) === '2 Methods')))).toBe(false)
    // 本栏断开：标题前后的左栏正文分属不同板块
    const before = flow.memberOfBox.get(l42)!
    const after = flow.memberOfBox.get(l104)!
    expect(before.section).not.toBe(after.section)
    // 另一栏连续：右栏成员全部同一板块
    const rights = [r18, r34, r50, r66, r82, r98, r114, r130].map((b) => flow.memberOfBox.get(b)!)
    expect(new Set(rights.map((member) => member.section)).size).toBe(1)
  })
})

describe('P2b 阻断按实际行：跨缝行阻断，伪块内同侧行不阻断', () => {
  it('伪块内同侧的多行（各实字行不跨公共缝）：不阻断图注跳连', () => {
    const boxes = [
      leftRow(10), leftRow(26), leftRow(42), rightRow(18), rightRow(34), rightRow(50),
      leftRow(70), leftRow(84), leftRow(98),
      row(162, 70, 45, 10, 'Fig. 1 Basin'), row(162, 82, 35, 10, 'at the weir.'),
      leftRow(150), leftRow(164), leftRow(178), rightRow(166), rightRow(180)
    ]
    const flow = flowOf(boxes)
    const captionLink = flow.links.find((link) => link.reason === 'caption')
    expect(captionLink, '跳连缺失').toBeDefined()
    expect(captionLink!.connected).toBe(true)
    const above = flow.memberOfBox.get(boxes.find((b) => textOf(b) === 'R18')!)!
    const below = flow.memberOfBox.get(boxes.find((b) => textOf(b) === 'R180')!)!
    expect(above.section).toBe(below.section)
  })

  it('横跨公共缝的实际行：阻断图注跳连，上下各自成链', () => {
    const boxes = [
      leftRow(10), leftRow(26), leftRow(42), rightRow(18), rightRow(34), rightRow(50),
      leftRow(70), row(12, 84, 248, 10, 'wide span'),
      row(162, 70, 45, 10, 'Fig. 1 Basin'), row(162, 82, 35, 10, 'at the weir.'),
      leftRow(150), leftRow(164), leftRow(178), rightRow(166), rightRow(180)
    ]
    const flow = flowOf(boxes)
    const captionLink = flow.links.find((link) => link.reason === 'caption')
    expect(captionLink).toBeUndefined()
    const above = flow.memberOfBox.get(boxes.find((b) => textOf(b) === 'R18')!)!
    const below = flow.memberOfBox.get(boxes.find((b) => textOf(b) === 'R180')!)!
    expect(above.section).not.toBe(below.section)
  })
})
