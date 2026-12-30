/**
 * [P2b §2.2/§2.3] selection-block-role —— 段块作用与栏界区域的直测
 * （计划 docs/superpowers/plans/2026-12-28-pdf-selection.md §2.2 作用表：
 * 正文/正文附属/独立内容/不明；§2.3-1 栏界适用范围：共同栏缝交集容忍逐带
 * 漂移、单侧带唯一归栏、横幅断区域、新双栏区域回溯吸收前置单侧带。判据用
 * 确切正反例校准，不含样本专词。）
 *
 * 几何为合成分块（detectBlockLayout 真实分割入口），文本经 textOf 注入；
 * 断言取标量与角色枚举，不展开块对象。阈值两侧样例随各判据成对出现。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { detectBlockLayout } from '../../../src/renderer/features/reader/interact/selection-block-layout'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'
import { analyzeBlocks, type BlockRoleVerdict } from '../../../src/renderer/features/reader/interact/selection-block-role'

const texts = new Map<LineBox, string>()
const row = (x: number, y: number, w: number, h = 10, text = ''): LineBox => {
  const box: LineBox = { x, y, w, h }
  if (text !== '') texts.set(box, text)
  return box
}
const textOf = (b: LineBox): string => texts.get(b) ?? ''
const analyze = (boxes: readonly LineBox[]) => analyzeBlocks(detectBlockLayout(boxes), textOf)
const roleOf = (verdict: BlockRoleVerdict | undefined): string => verdict === undefined ? 'none' : `${verdict.role}/${verdict.cause}`
/** 单栏正文页（每行一个盒，行距 16、字高 10 → 同带同段） */
const bodyPage = (x: number, w: number, top: number, count: number, label = ''): LineBox[] =>
  Array.from({ length: count }, (_, i) => row(x, top + i * 16, w, 10, i === 0 && label !== '' ? label : `text${i}`))
/** 双栏带：每带每侧两行（栏缝证据 ≥2 行；正文行含字母——主行支持判据） */
const twoColBand = (top: number, leftW: number, leftX = 12, rightX = 162): LineBox[] => [
  row(leftX, top, leftW, 10, `L${top}`), row(rightX, top, 100, 10, `R${top}`),
  row(leftX, top + 16, leftW, 10, `L${top + 16}`), row(rightX, top + 16, 100, 10, `R${top + 16}`)
]

afterEach(() => texts.clear())

describe('P2b 正文角色：主行支持', () => {
  it('连续正文行成块→body；短末行不脱块、仍随块保留', () => {
    const boxes = [...bodyPage(12, 100, 10, 2), row(12, 42, 40, 10, 'tail')]
    const facts = analyze(boxes)
    expect(facts.roles.size).toBe(1)
    expect(roleOf(facts.roles.get(0))).toBe('body/rows')
    const block = detectBlockLayout(boxes).blocks[0]!
    expect(block.rows).toHaveLength(3)
    expect(block.rows![2]!.members[0]!.w).toBe(40)
    expect(facts.place.get(0)!.column).toBe('single')
    expect(facts.regularRows.get(0)).toBe(2)
  })

  it('窄短行无正文宽度支撑（有宽行基准时）→unclear', () => {
    const boxes = [...bodyPage(12, 100, 10, 2), ...bodyPage(12, 100, 60, 2),
      row(12, 110, 30, 10, 'ab'), row(12, 126, 30, 10, 'cd')]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    const narrow = layout.blocks.find((b) => b.boxes.some((x) => textOf(x) === 'ab'))!
    expect(roleOf(facts.roles.get(narrow.id))).toBe('unclear/evidence')
    expect(roleOf(facts.roles.get(0))).toBe('body/rows')
  })

  it('纯数字行与纯空白块不提供正文依据：unclear，不参与接续', () => {
    const digits = analyze([row(12, 10, 100, 10, '12'), row(12, 26, 100, 10, '13')])
    expect(roleOf(digits.roles.get(0))).toBe('unclear/evidence')
    const blank: LineBox = { x: 12, y: 10, w: 100, h: 10, blank: true }
    const blanks = analyze([blank])
    expect(roleOf(blanks.roles.get(0))).toBe('unclear/evidence')
  })
})

describe('P2b 独立内容：题签、标题、横幅、旋转', () => {
  it('行首题签+编号、窄行异簇、与正文不同簇→independent（题签与说明范围明确）', () => {
    const boxes = [...bodyPage(12, 110, 10, 2), ...bodyPage(162, 100, 10, 2),
      ...bodyPage(12, 110, 60, 2), row(162, 60, 40, 8, 'Fig. 2 Basin level'), row(162, 72, 30, 8, 'at the weir.')]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    const caption = layout.blocks.find((b) => b.boxes.some((x) => textOf(x) === 'Fig. 2 Basin level'))!
    expect(roleOf(facts.roles.get(caption.id))).toBe('independent/caption')
    expect(facts.place.get(caption.id)!.column).toBe('right')
  })

  it('题签行与正文行同块且正文形态成立→无法分开→unclear；两条题签并块同判', () => {
    const one = [...bodyPage(162, 100, 10, 2), row(162, 50, 40, 10, 'Fig. 2 Basin level'), ...bodyPage(162, 100, 64, 1)]
    const facts = analyze(one)
    const layout = detectBlockLayout(one)
    const merged = layout.blocks.find((b) => b.boxes.some((x) => textOf(x) === 'Fig. 2 Basin level'))!
    expect(roleOf(facts.roles.get(merged.id))).toBe('unclear/mixed')
    const two = [row(162, 50, 40, 10, 'Fig. 2 Basin level'), row(162, 64, 40, 10, 'Fig. 3 Weir level')]
    const facts2 = analyze(two)
    expect(roleOf(facts2.roles.get(0))).toBe('unclear/mixed')
  })

  it('独占一带、字高异于页级正文簇的突出标题→independent（含通栏横幅）', () => {
    const boxes = [row(103, 2, 111, 14, 'River flow study'), ...bodyPage(12, 100, 40, 3)]
    const facts = analyze(boxes)
    expect(roleOf(facts.roles.get(0))).toBe('independent/heading')
    const banner = [row(78, 2, 152, 14, 'Seasonal flow changes'), ...bodyPage(12, 100, 40, 3)]
    expect(roleOf(analyze(banner).roles.get(0))).toBe('independent/heading')
  })

  it('独占一带但字高同簇的普通段不误判标题：仍为 body', () => {
    const boxes = [...bodyPage(12, 100, 10, 2), ...bodyPage(12, 100, 60, 2)]
    const facts = analyze(boxes)
    expect(roleOf(facts.roles.get(0))).toBe('body/rows')
    expect(roleOf(facts.roles.get(1))).toBe('body/rows')
  })

  it('同字号独立编号标题不判正文：independent（行首编号层级，含多级）', () => {
    const boxes = [row(12, 2, 60, 10, '2 Methods'), ...bodyPage(12, 100, 40, 3)]
    expect(roleOf(analyze(boxes).roles.get(0))).toBe('independent/heading')
    const sub = [row(12, 2, 74, 10, '3.1 Water balance'), ...bodyPage(12, 100, 40, 3)]
    expect(roleOf(analyze(sub).roles.get(0))).toBe('independent/heading')
  })

  it('旋转文字→independent；同页正文不受影响', () => {
    const rotated: LineBox = { x: 280, y: 60, w: 8, h: 40, vertical: true }
    const boxes = [...bodyPage(12, 100, 10, 3), rotated]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    const pseudo = layout.blocks.find((b) => b.kind === 'rotated')!
    expect(roleOf(facts.roles.get(pseudo.id))).toBe('independent/rotated')
    expect(roleOf(facts.roles.get(0))).toBe('body/rows')
    expect(facts.place.has(pseudo.id)).toBe(false)
  })
})

describe('P2b 正文附属：独立公式的工程判据', () => {
  /** 单栏三带：上下正文+中带候选行（上下标以矮盒附着） */
  const formula = (): LineBox[] => [
    ...bodyPage(12, 110, 10, 2),
    row(46, 50, 26, 10, 'Q = A'), row(74, 47, 3, 7, 'i'), row(80, 50, 6, 10, 'v'),
    row(86, 53, 4, 7, '2'), row(107, 50, 17, 10, '(5)'),
    ...bodyPage(12, 110, 76, 2)
  ]

  it('唯一主行+行尾编号+上下标证据+同栏上下正文→formula（正文附属，可为中间成员）', () => {
    const facts = analyze(formula())
    const layout = detectBlockLayout(formula())
    const mid = layout.blocks[1]!
    expect(roleOf(facts.roles.get(mid.id))).toBe('formula/formula')
    expect(facts.place.get(mid.id)!.column).toBe('single')
    // 独立公式不为换栏贡献任何常规行（§2.3-3 行数只按常规正文行累计）
    expect(facts.regularRows.get(mid.id)).toBe(0)
  })

  it('同样式但缺一侧正文→归属不明→unclear（不越过它连接正文）', () => {
    const boxes = [...bodyPage(12, 110, 10, 2),
      row(46, 50, 26, 10, 'Q = A'), row(74, 47, 3, 7, 'i'), row(80, 50, 6, 10, 'v'),
      row(86, 53, 4, 7, '2'), row(107, 50, 17, 10, '(5)')]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    expect(roleOf(facts.roles.get(layout.blocks[1]!.id))).toBe('unclear/context')
  })

  it('居中且带编号但无数学排版证据→不算公式→unclear；单靠出现数字不够', () => {
    const boxes = [...bodyPage(12, 110, 10, 2), row(46, 50, 60, 10, 'x = 5 (5)'), ...bodyPage(12, 110, 76, 2)]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    expect(roleOf(facts.roles.get(layout.blocks[1]!.id))).toBe('unclear/evidence')
  })
})

describe('P2b 不明：同行并列正文组（竞争）', () => {
  it('一行主成员内部净空达阈值、两侧各具正文宽度→unclear，不预设唯一后继（阈值上侧）', () => {
    const boxes = [...bodyPage(162, 100, 10, 2), ...bodyPage(12, 100, 50, 2),
      row(162, 50, 49, 10, 'E East bank'), row(232, 50, 54, 10, 'F West bank'),
      ...bodyPage(162, 100, 64, 1)]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    const merged = layout.blocks.find((b) => b.boxes.some((x) => textOf(x) === 'E East bank'))!
    expect(roleOf(facts.roles.get(merged.id))).toBe('unclear/competition')
  })

  it('RW0 只用本行附属实字核净空：连续上下标不是栏缝，空白、断开和邻行小字不能接通', () => {
    function verdict(small: LineBox[]) {
      const left = row(12, 42, 48, 10, 'Flow at x')
      const boxes = [...bodyPage(12, 112, 10, 2), left, ...small, row(92, 42, 52, 10, 'and y'), ...bodyPage(12, 112, 58, 2)]
      const layout = detectBlockLayout(boxes)
      const block = layout.blocks.find(b => b.boxes.includes(left))!
      return roleOf(analyzeBlocks(layout, textOf).roles.get(block.id))
    }
    const one = row(69, 45, 5, 7, 'i')
    const two = row(79, 40, 5, 7, '2')
    expect(verdict([])).toBe('unclear/competition')
    expect(verdict([one])).toBe('unclear/competition')
    expect(verdict([one, row(79, 40, 5, 7, ' ')])).toBe('unclear/competition')
    expect(verdict([one, row(79, 58, 5, 7, '2')])).toBe('unclear/competition')
    expect(verdict([one, two])).toBe('body/rows')
  })

  it('行内普通词距不触发竞争：正文块仍为 body（阈值下侧）', () => {
    const boxes = [...bodyPage(162, 100, 10, 2), row(162, 50, 44, 10, 'E East bank'), row(208, 50, 54, 10, 'F West bank')]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    const merged = layout.blocks.find((b) => b.boxes.some((x) => textOf(x) === 'F West bank'))!
    expect(merged.boxes.some((x) => textOf(x) === 'E East bank')).toBe(true)
    expect(roleOf(facts.roles.get(merged.id))).not.toBe('unclear/competition')
  })

  it('未解双栏并块：≥2 行各占稳定异起边→unclear（起边不稳定不作正文）', () => {
    const boxes = [...bodyPage(12, 100, 156, 3), row(162, 200, 92, 10), row(162, 214, 93, 10)]
    const facts = analyze(boxes)
    const layout = detectBlockLayout(boxes)
    const merged = layout.blocks[layout.blocks.length - 1]!
    expect(merged.rows).toHaveLength(5)
    expect(roleOf(facts.roles.get(merged.id))).toBe('unclear/competition')
  })
})

describe('P2b 栏界区域：共同栏缝、逐带漂移、单侧归栏、横幅断区域', () => {
  it('相邻带栏缝漂移但交集非空→同区域；区域栏缝=各带缝交集', () => {
    const boxes = [...twoColBand(10, 80), ...twoColBand(60, 110)]
    const facts = analyze(boxes)
    expect(facts.regions).toHaveLength(1)
    const region = facts.regions[0]!
    expect(region.kind).toBe('two-column')
    expect(region.bands).toEqual([0, 1])
    expect(region.gutter!.left).toBeGreaterThanOrEqual(122)
    expect(region.gutter!.right).toBeLessThanOrEqual(162)
    for (const band of detectBlockLayout(boxes).bands) {
      expect(region.gutter!.left).toBeGreaterThanOrEqual(band.layout.gutter!.left)
      expect(region.gutter!.right).toBeLessThanOrEqual(band.layout.gutter!.right)
    }
  })

  it('无公共栏缝的带不串区域：两枚双栏区域各自成立', () => {
    const boxes = [...twoColBand(10, 80), row(200, 60, 40, 10), row(260, 60, 40, 10),
      row(200, 76, 40, 10), row(260, 76, 40, 10)]
    const facts = analyze(boxes)
    expect(facts.regions).toHaveLength(2)
    expect(facts.regions[0]!.bands).toEqual([0])
    expect(facts.regions[1]!.bands).toEqual([1])
    expect(facts.regions[1]!.gutter!.left).toBeGreaterThanOrEqual(240)
  })

  it('中间带仅一侧有字且落入既有栏界→唯一归栏，区域延续（附属带不当新栏界）', () => {
    const boxes = [...twoColBand(10, 110), row(46, 50, 26, 10, 'Q = A'), row(74, 47, 3, 7, 'i'),
      row(80, 50, 6, 10, 'v'), row(86, 53, 4, 7, '2'), row(107, 50, 17, 10, '(5)'),
      ...twoColBand(110, 110)]
    const facts = analyze(boxes)
    expect(facts.regions).toHaveLength(1)
    expect(facts.regions[0]!.bands).toEqual([0, 1, 2])
    expect(facts.regions[0]!.bandColumn.get(1)).toBe('left')
    const layout = detectBlockLayout(boxes)
    const mid = layout.blocks.find((b) => b.band === 1)!
    expect(roleOf(facts.roles.get(mid.id))).toBe('formula/formula')
  })

  it('跨缝单侧带不落入任一侧→区域断开、自成单栏区域（横幅把上下分开）', () => {
    const boxes = [...twoColBand(10, 100), row(78, 50, 152, 10), ...twoColBand(110, 100)]
    const facts = analyze(boxes)
    expect(facts.regions).toHaveLength(3)
    expect(facts.regions[1]!.kind).toBe('single')
    expect(facts.regions[1]!.bands).toEqual([1])
    expect(facts.regions[0]!.bands).toEqual([0])
    expect(facts.regions[2]!.bands).toEqual([2])
  })

  it('新双栏区域回溯吸收前置单侧带：右栏首项另成单侧带仍属本栏（不寻候补）', () => {
    const caption = [row(162, 10, 61, 8, 'Fig. 2 Side channel'), row(162, 22, 54, 8, 'fed by runoff.')]
    const boxes = [...caption, ...twoColBand(60, 110), ...twoColBand(110, 110)]
    const facts = analyze(boxes)
    expect(facts.regions).toHaveLength(1)
    const region = facts.regions[0]!
    expect(region.bands).toEqual([0, 1, 2])
    expect(region.bandColumn.get(0)).toBe('right')
    const layout = detectBlockLayout(boxes)
    const capBlock = layout.blocks.find((b) => b.boxes.some((x) => textOf(x) === 'Fig. 2 Side channel'))!
    expect(facts.place.get(capBlock.id)!.column).toBe('right')
  })
})
