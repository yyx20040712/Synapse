/**
 * [RW2 栏间边界] selection-layout-gutter —— 栏缝识别与窄字方向的布局回归。
 *
 * 修前的缺陷：两栏的行上下错开半个行距时，y 重叠传递链把它们并成一块、
 * 不出中缝；一行内的间隙与栏缝不相交就否决整带的缝；对齐的 4px 词隙被
 * 当成中缝；PDF.js 提取出的独立窄字 i（高大于 3 倍宽）被当成竖排。
 *
 * 回归面（全部经正式 detectBlockLayout / detectColumnLayout，不只测新函数）：
 *  ① 取出的正文项序（其余用例的前置事实，修前修后都应通过）：createEvidencePdf
 *     两种内容流顺序的 PDF.js 实际提取结果（按栏=左五行后右五行；交错=左行、
 *     空白间隔项、右行依次），全部项方向为 ltr。后续用例的盒都由这份实测
 *     结果换算，不另造几何。
 *  ② 同一视觉版面在两种内容流顺序下都识别为左右两栏：缝=最宽左行右缘到
 *     右行左缘；公式行的独立窄字 i 与同行其余碎片同块；没有竖排伪块。
 *  ③ 交错顺序里 PDF.js 在左右行之间补出的纯空白间隔项不成为跨缝整块，
 *     文本节点仍在左栏块内。
 *  ④ 少数异常行（行内另有间隙）不否决整带；④b 净空按被多少不同行覆盖取
 *     最高区间（短行与公式行的宽净空不冲掉多数行的缝）；⑤ 对齐的微小词隙
 *     不立缝；⑤b 两条较宽的间隙只重合 1px 时不凭重合段立缝；⑤c 层首的
 *     空白标记归第一个有字形盒的栏。
 *  ⑥ 方向证据：确证横排的窄字不是竖排（⑥），确证竖排的盒即使不瘦也分流
 *     （⑥b）；裸盒保持原形态比判定（⑥c，对照）。
 *  ⑦ 双栏带内的 flow 块带有所属列。
 *  ⑧ 紧凑栏缝：缝不足栏缝下限（12px < 1.5×字高），但 ≥3 行纵向连续、两侧
 *     都是成段正文——立缝（两栏对齐 ⑧、上下错开 ⑧b）；⑧c 对照——反复出现但
 *     不足一个字高的词隙、公式片段间距、只有两行、两簇只重合 1px、纵向断开，
 *     都不立缝；⑧d 较窄的净空落在原有宽缝内部时不改变原规则的结果。
 *
 * 盒坐标沿用控制器量测口径（textLayer 本地、y 向下）：盒顶=页高−(基线+
 * 0.8×字号)，盒高=字号。空串项不入 DOM，按 PDF.js 规则跳过。
 */
import { describe, expect, it } from 'vitest'
import { createEvidencePdf, leftRows, rightRows } from '../../utils/pdf-evidence'
import { detectColumnLayout, type LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'
import {
  authorizeBlockPoint,
  detectBlockLayout,
  type BlockLayout
} from '../../../src/renderer/features/reader/interact/selection-block-layout'

/** 证据 PDF 页高（MediaBox [0 0 270 340]）与基线上比例（盒顶换算用） */
const PAGE_H = 340
const ASCENT = 0.8
/** 公式行在两种内容流顺序里都排在正文之后（pdf-evidence.ts 固定追加）；
 *  空串项是 PDF.js 给出的行尾标记（''，不入 DOM） */
const FORMULA = ['Q =', ' ', 'i', ' ', 'A', ' ', 'n', '', 'u', 'v', '', 'iiiiWWWW']

interface Extracted {
  str: string
  dir: string
  x: number
  y: number
  w: number
  fs: number
}

/** 证据 PDF 第二页的 PDF.js 实际提取项（含空白间隔项与空串行尾项） */
async function extract(order: 'columns' | 'interleaved'): Promise<Extracted[]> {
  const { getDocument } = await import('pdfjs-dist')
  const pdf = await getDocument({ data: createEvidencePdf(order) }).promise
  try {
    const page = await pdf.getPage(2)
    const { items } = await page.getTextContent()
    return (items as Array<{ str: string; dir: string; transform: number[]; width: number }>).map((t) => ({
      str: t.str,
      dir: t.dir,
      x: t.transform[4]!,
      y: t.transform[5]!,
      w: t.width,
      fs: t.transform[0]!
    }))
  } finally {
    await pdf.destroy()
  }
}

/** 提取项 → 控制器量测口径的行盒；tag=项文本（断言定位用，不参与判定） */
interface Tagged extends LineBox {
  tag: string
}
function toBoxes(items: readonly Extracted[]): Tagged[] {
  return items
    .filter((t) => t.str !== '')
    .map((t) => {
      const top = PAGE_H - (t.y + ASCENT * t.fs)
      return { x: t.x, y: top, w: t.w, h: t.fs, vertical: t.dir === 'ttb', blank: t.str.trim() === '', tag: t.str }
    })
}

/** 按文本找第 n 个盒（空白间隔项同文多枚，需给序号） */
function boxOf(boxes: readonly Tagged[], tag: string, nth = 0): Tagged {
  const hits = boxes.filter((b) => b.tag === tag)
  const box = hits[nth]
  if (box === undefined) throw new Error(`夹具缺项：${String(nth)}:${tag}`)
  return box
}

function blockOfTag(layout: BlockLayout, box: LineBox): BlockLayout['blocks'][number] {
  const block = layout.blocks.find((b) => b.boxes.includes(box))
  if (block === undefined) throw new Error('盒不属于任何块')
  return block
}

/** 盒序列的身份与顺序（只比较引用；断言失败时不展开对象） */
function sameBoxes(actual: readonly LineBox[], expected: readonly LineBox[]): boolean {
  return actual.length === expected.length && actual.every((b, i) => b === expected[i])
}

/** 授权结果压成标量：已授权=块下标，未授权=原因 */
function authOf(layout: BlockLayout, x: number, y: number): string {
  const auth = authorizeBlockPoint(layout, { x, y })
  return auth.authorized ? `block:${auth.blockId}` : auth.reason
}

describe('RW2 栏缝识别 —— PDF.js 实测提取项经正式块布局', () => {
  it('① 取出的正文项序：按栏=左五行后右五行；交错=左行、空白间隔项、右行依次；公式行在后，全部 ltr', async () => {
    const cols = await extract('columns')
    const inter = await extract('interleaved')
    const text = (xs: readonly Extracted[]): string[] => xs.map((t) => t.str)
    expect(text(cols)).toEqual([...leftRows, ...rightRows, ...FORMULA].map((s) => s))
    // 交错顺序：每个左行与右行之间有一枚 PDF.js 补出的纯空白间隔项
    expect(text(inter)).toEqual([
      ...leftRows.flatMap((l, i) => [l, ' ', rightRows[i]!]),
      ...FORMULA
    ])
    for (const t of [...cols, ...inter]) expect(t.dir).toBe('ltr')
    // 独立窄字 i：高 7、宽不足 2——形态比 h > 3×w 成立，是误判竖排的实证
    const i = cols.find((t) => t.str === 'i')!
    expect(i.fs / i.w).toBeGreaterThan(3)
    // 空白间隔项横跨左行右缘到右行左缘
    const gap = inter.find((t) => t.str === ' ')!
    expect(gap.x).toBeCloseTo(14 + cols[0]!.w, 1)
    expect(gap.x + gap.w).toBeCloseTo(143, 1)
  })

  it('② 按栏顺序：左右两栏各成一块、缝=最宽左行右缘到右行左缘；公式行窄字 i 与同行碎片同块，无竖排伪块', async () => {
    const boxes = toBoxes(await extract('columns'))
    const layout = detectBlockLayout(boxes)
    const l1 = boxOf(boxes, leftRows[0])
    const l5 = boxOf(boxes, leftRows[4])
    const r1 = boxOf(boxes, rightRows[0])
    const r5 = boxOf(boxes, rightRows[4])
    expect(blockOfTag(layout, l5).id === blockOfTag(layout, l1).id).toBe(true)
    expect(blockOfTag(layout, r5).id === blockOfTag(layout, r1).id).toBe(true)
    expect(blockOfTag(layout, r1).id !== blockOfTag(layout, l1).id).toBe(true)
    expect(blockOfTag(layout, l1).kind).toBe('flow')
    expect(blockOfTag(layout, r1).kind).toBe('flow')
    // 左栏块包络止于左行右缘，右栏块自右行左缘起
    expect(blockOfTag(layout, l1).x1).toBeCloseTo(l1.x + l1.w, 5)
    expect(blockOfTag(layout, r1).x0).toBeCloseTo(143, 5)
    // 公式行：Q =、i、A、n、u、v 同块，i 不进竖排伪块
    const q = boxOf(boxes, 'Q =')
    for (const tag of ['i', 'A', 'n', 'u', 'v']) expect(blockOfTag(layout, boxOf(boxes, tag)).id === blockOfTag(layout, q).id).toBe(true)
    expect(blockOfTag(layout, q).kind).toBe('flow')
    expect(layout.blocks.filter((b) => b.kind === 'rotated')).toHaveLength(0)
    expect(layout.blocks.filter((b) => b.kind === 'full-span')).toHaveLength(0)
    expect(layout.blocks).toHaveLength(4)
    // 中缝：正文带一条，右界=右行左缘
    expect(layout.gutters).toHaveLength(1)
    expect(layout.gutters[0]!.right).toBeCloseTo(143, 5)
    expect(layout.gutters[0]!.left).toBeCloseTo(l1.x + l1.w, 5)
  })

  it('②b 按栏顺序的授权：缝内不授权；两栏与公式行各授权本块；i 上的点授权公式行块', async () => {
    const boxes = toBoxes(await extract('columns'))
    const layout = detectBlockLayout(boxes)
    const g = layout.gutters[0]!
    const midX = (g.left + g.right) / 2
    const midY = (g.y0 + g.y1) / 2
    expect(authOf(layout, midX, midY)).toBe('in-gutter')
    const l3 = boxOf(boxes, leftRows[2])
    const r3 = boxOf(boxes, rightRows[2])
    const i = boxOf(boxes, 'i')
    const leftId = blockOfTag(layout, l3).id
    const rightId = blockOfTag(layout, r3).id
    expect(authOf(layout, l3.x + 10, l3.y + l3.h / 2)).toBe(`block:${leftId}`)
    expect(authOf(layout, r3.x + 10, r3.y + r3.h / 2)).toBe(`block:${rightId}`)
    // 短行 L3 右侧、距右栏左界 4px 的空白仍在缝内：不授权（拖到栏缝停住的落点）
    expect(authOf(layout, g.right - 4, l3.y + l3.h / 2)).toBe('in-gutter')
    // 缝的两界相切：各授权所在侧的块
    expect(authOf(layout, g.left, midY)).toBe(`block:${leftId}`)
    expect(authOf(layout, g.right, midY)).toBe(`block:${rightId}`)
    expect(authOf(layout, i.x + i.w / 2, i.y + i.h / 2)).toBe(`block:${blockOfTag(layout, i).id}`)
  })

  it('③ 交错顺序：同一视觉版面识别出同一条缝；空白间隔项不成跨缝整块，留在左栏块', async () => {
    const boxes = toBoxes(await extract('interleaved'))
    const layout = detectBlockLayout(boxes)
    const l1 = boxOf(boxes, leftRows[0])
    const l5 = boxOf(boxes, leftRows[4])
    const r1 = boxOf(boxes, rightRows[0])
    const r5 = boxOf(boxes, rightRows[4])
    expect(blockOfTag(layout, l5).id === blockOfTag(layout, l1).id).toBe(true)
    expect(blockOfTag(layout, r5).id === blockOfTag(layout, r1).id).toBe(true)
    expect(blockOfTag(layout, r1).id !== blockOfTag(layout, l1).id).toBe(true)
    expect(layout.gutters).toHaveLength(1)
    expect(layout.gutters[0]!.right).toBeCloseTo(143, 5)
    expect(layout.gutters[0]!.left).toBeCloseTo(l1.x + l1.w, 5)
    expect(layout.blocks.filter((b) => b.kind === 'full-span')).toHaveLength(0)
    expect(layout.blocks.filter((b) => b.kind === 'rotated')).toHaveLength(0)
    // 五枚空白间隔项都在左栏块里，右栏块不含它们
    const left = blockOfTag(layout, l1)
    expect(left.boxes.filter((b) => (b as Tagged).tag === ' ')).toHaveLength(5)
    expect(blockOfTag(layout, r1).boxes.filter((b) => (b as Tagged).tag === ' ')).toHaveLength(0)
    // 左栏块包络不被空白间隔项撑进缝里
    expect(left.x1).toBeCloseTo(l1.x + l1.w, 5)
    expect(authOf(layout, 120, l3Y(boxes))).toBe('in-gutter')
  })

  it('④ 少数异常行不否决整带：多数行支持同一条缝，一行内最宽间隙落在别处时仍立缝', () => {
    const lefts = [0, 1, 2].map((i): LineBox => ({ x: 54, y: 100 + i * 16, w: 120, h: 10 }))
    const rights = [0, 1, 2].map((i): LineBox => ({ x: 318, y: 100 + i * 16, w: 80, h: 10 }))
    // 异常行（拆成多段的公式）：左段、跨到栏边的中段、右栏段——行内最宽
    // 间隙是 [84,120]，与多数行的栏缝 [174,318] 不相交
    const oddLeft: LineBox = { x: 54, y: 148, w: 30, h: 10 }
    const oddMid: LineBox = { x: 120, y: 148, w: 180, h: 10 }
    const oddRight: LineBox = { x: 318, y: 148, w: 80, h: 10 }
    const layout = detectColumnLayout([...lefts, ...rights, oddLeft, oddMid, oddRight])
    expect(layout.kind).toBe('two-column')
    expect(layout.gutter?.left === 174 && layout.gutter?.right === 318).toBe(true)
    // 异常行按盒归位：左段入左栏，中段跨缝成全宽带，右段入右栏
    expect(sameBoxes(layout.columns[0]?.boxes ?? [], [...lefts, oddLeft])).toBe(true)
    expect(sameBoxes(layout.columns[1]?.boxes ?? [], [...rights, oddRight])).toBe(true)
    expect(sameBoxes(layout.fullSpan, [oddMid])).toBe(true)
  })

  it('④b 净空按被多少不同行覆盖取最高区间：短行与公式行的宽净空不把多数行的缝否决', () => {
    // 多数三行共同支持 [280,320]
    const lefts = [0, 1, 2].map((i): LineBox => ({ x: 54, y: 100 + i * 16, w: 226, h: 10 }))
    const rights = [0, 1, 2].map((i): LineBox => ({ x: 320, y: 100 + i * 16, w: 80, h: 10 }))
    // 孤立短行：左段很短，净空一直延到右栏 [100,320]
    const short: [LineBox, LineBox] = [
      { x: 54, y: 148, w: 46, h: 10 }, { x: 320, y: 148, w: 80, h: 10 }
    ]
    // 公式行：行内净空 [100,160] 落在栏缝左侧
    const formula: LineBox[] = [
      { x: 54, y: 180, w: 46, h: 10 }, { x: 160, y: 180, w: 80, h: 10 }
    ]
    const layout = detectColumnLayout([...lefts, ...rights, ...short, ...formula])
    expect(layout.kind).toBe('two-column')
    expect(layout.gutter?.left === 280 && layout.gutter?.right === 320).toBe(true)
    // 短行左段与公式行两段都在缝左侧，同归左栏；短行右段归右栏
    expect(sameBoxes(layout.columns[0]?.boxes ?? [], [...lefts, short[0], ...formula])).toBe(true)
    expect(sameBoxes(layout.columns[1]?.boxes ?? [], [...rights, short[1]])).toBe(true)
    expect(layout.fullSpan.length).toBe(0)
  })

  it('⑤ 微小对齐词隙不假分栏：多行行内 4px 间隙对齐时仍是单栏', () => {
    const rows = [0, 1, 2, 3].flatMap((i): LineBox[] => [
      { x: 54, y: 100 + i * 16, w: 200, h: 10 },
      { x: 258, y: 100 + i * 16, w: 120, h: 10 }
    ])
    const layout = detectColumnLayout(rows)
    expect(layout.kind).toBe('single')
    expect(layout.gutter).toBeNull()
    expect(layout.columns[0]?.boxes).toHaveLength(8)
  })

  it('⑤b 两条较宽的行内间隙只重合 1px：不凭重合段立缝', () => {
    // 字高 10、栏缝下限 15：两行各有一条 ≥ 下限的间隙，位置错开 29px
    const rows: LineBox[] = [
      { x: 54, y: 100, w: 46, h: 10 }, { x: 130, y: 100, w: 100, h: 10 },
      { x: 54, y: 116, w: 75, h: 10 }, { x: 160, y: 116, w: 100, h: 10 }
    ]
    expect(detectColumnLayout(rows).kind).toBe('single')
  })

  it('⑤c 层首的空白标记归第一个有字形盒所在的栏', () => {
    const leading: LineBox = { x: 54, y: 100, w: 264, h: 10, blank: true }
    const rows = [0, 1, 2].flatMap((i): LineBox[] => [
      { x: 54, y: 100 + i * 16, w: 120, h: 10 }, { x: 318, y: 100 + i * 16, w: 110, h: 10 }
    ])
    const layout = detectColumnLayout([leading, ...rows])
    expect(layout.kind).toBe('two-column')
    expect(layout.columns[0]?.boxes[0] === leading).toBe(true)
    expect(layout.fullSpan.length).toBe(0)
  })

  it('⑥ 方向证据——确证横排：高大于 3 倍宽的窄字不是竖排，与同行正文同块', () => {
    const rows = [0, 1].map((i): LineBox => ({ x: 60, y: 100 + i * 16, w: 200, h: 10 }))
    const narrow: LineBox = { x: 54, y: 100, w: 2, h: 10, vertical: false }
    const flat = detectColumnLayout([narrow, ...rows])
    expect(flat.rotated).toHaveLength(0)
    expect(flat.columns[0]?.boxes.includes(narrow)).toBe(true)
    const body: LineBox = { x: 60, y: 100, w: 200, h: 10 }
    const layout = detectBlockLayout([narrow, body])
    expect(layout.blocks).toHaveLength(1)
    expect(sameBoxes(layout.blocks[0]!.boxes, [narrow, body])).toBe(true)
  })

  it('⑥b 方向证据——确证竖排：盒不瘦也分流，不与正文同块', () => {
    const rows = [0, 1].map((i): LineBox => ({ x: 60, y: 100 + i * 16, w: 200, h: 10 }))
    const upright: LineBox = { x: 300, y: 100, w: 14, h: 20, vertical: true }
    expect(sameBoxes(detectColumnLayout([upright, ...rows]).rotated, [upright])).toBe(true)
    const layout = detectBlockLayout([upright, ...rows])
    expect(layout.blocks.map((b) => b.kind)).toEqual(['flow', 'rotated'])
    expect(sameBoxes(layout.blocks[1]!.boxes, [upright])).toBe(true)
  })

  it('⑥c 对照——裸盒（无方向证据）保持原形态比：窄盒进竖排', () => {
    const rows = [0, 1].map((i): LineBox => ({ x: 60, y: 100 + i * 16, w: 200, h: 10 }))
    // h=10 > 3×w=6：兼容旧判据，进竖排（受锁 selection-column-layout 用例的口径）
    const bare: LineBox = { x: 54, y: 100, w: 2, h: 10 }
    expect(sameBoxes(detectColumnLayout([bare, ...rows]).rotated, [bare])).toBe(true)
    const body: LineBox = { x: 60, y: 100, w: 200, h: 10 }
    expect(detectBlockLayout([bare, body]).blocks.map((b) => b.kind)).toEqual(['flow', 'rotated'])
  })

  it('⑦ 双栏带内的 flow 块标明所属列；单栏带的块与伪块不带列', async () => {
    const boxes = toBoxes(await extract('columns'))
    const blockLayout = detectBlockLayout(boxes)
    const at = (tag: string): string | undefined => blockOfTag(blockLayout, boxOf(boxes, tag)).column
    expect(at(leftRows[0])).toBe('left')
    expect(at(leftRows[4])).toBe('left')
    expect(at(rightRows[0])).toBe('right')
    // 公式行与下方大字行各自单栏成带：不带列
    expect(at('Q =')).toBeUndefined()
    expect(at('iiiiWWWW')).toBeUndefined()
    // 带跨缝标题的版面：full-span 伪块不带列
    const title: LineBox = { x: 10, y: 5, w: 280, h: 10 }
    const rows = [10, 26, 42].map((i): LineBox[] => [
      { x: 10, y: i, w: 80, h: 10 }, { x: 210, y: i, w: 80, h: 10 }
    ]).flat()
    const mixed = detectBlockLayout([title, ...rows])
    expect(mixed.blocks.map((b) => [b.kind, b.column])).toEqual([
      ['full-span', undefined], ['flow', 'left'], ['flow', 'right']
    ])
  })

  it('⑧ 紧凑双栏：缝 12px 不足栏缝下限 15px，但五行连续、两侧各 200px 正文——立缝', () => {
    const lefts = [0, 1, 2, 3, 4].map((i): LineBox => ({ x: 54, y: 100 + i * 16, w: 200, h: 10 }))
    const rights = [0, 1, 2, 3, 4].map((i): LineBox => ({ x: 266, y: 100 + i * 16, w: 200, h: 10 }))
    const layout = detectColumnLayout([...lefts, ...rights])
    expect(layout.kind).toBe('two-column')
    expect(layout.gutter?.left === 254 && layout.gutter?.right === 266).toBe(true)
    expect(sameBoxes(layout.columns[0]?.boxes ?? [], lefts)).toBe(true)
    expect(sameBoxes(layout.columns[1]?.boxes ?? [], rights)).toBe(true)
    // 经正式块布局：两栏各成一块并标明列；缝内不授权
    const blocks = detectBlockLayout([...lefts, ...rights])
    expect(blocks.blocks.map((b) => [b.kind, b.column])).toEqual([['flow', 'left'], ['flow', 'right']])
    expect(blocks.gutters.length === 1 && blocks.gutters[0]?.left === 254 && blocks.gutters[0]?.right === 266).toBe(true)
    expect(authOf(blocks, 260, 137)).toBe('in-gutter')
  })

  it('⑧b 紧凑双栏且两栏上下错开 6px（左右行各成一行）：同一视觉版面仍立缝', () => {
    const lefts = [0, 1, 2, 3, 4].map((i): LineBox => ({ x: 54, y: 100 + i * 16, w: 200, h: 10 }))
    const rights = [0, 1, 2, 3, 4].map((i): LineBox => ({ x: 266, y: 106 + i * 16, w: 200, h: 10 }))
    const layout = detectColumnLayout([...lefts, ...rights])
    expect(layout.kind).toBe('two-column')
    expect(layout.gutter?.left === 254 && layout.gutter?.right === 266).toBe(true)
    expect(sameBoxes(layout.columns[0]?.boxes ?? [], lefts)).toBe(true)
    expect(sameBoxes(layout.columns[1]?.boxes ?? [], rights)).toBe(true)
    expect(detectBlockLayout([...lefts, ...rights]).blocks.map((b) => [b.kind, b.column])).toEqual([
      ['flow', 'left'], ['flow', 'right']
    ])
  })

  it('⑧c 紧凑栏缝的成立条件——下列净空不立缝：反复出现但不足一个字高的词隙；公式片段间距；只有两行；两簇只重合 1px；纵向断开', () => {
    const wide = (x: number, y: number, w = 200): LineBox => ({ x, y, w, h: 10 })
    const pair = (i: number, leftX: number, rightX: number, rightW = 200): LineBox[] => [
      wide(leftX, 100 + i * 16), wide(rightX, 100 + i * 16, rightW)
    ]
    const five = (leftX: number, rightX: number, rightW = 200): LineBox[] => [0, 1, 2, 3, 4].flatMap((i) => pair(i, leftX, rightX, rightW))
    // 五行两侧各 200px、间隙 6px 与 9px：不足紧凑下限 max(1.0×字高, 2%×宽度)=10
    expect(detectColumnLayout(five(54, 260)).kind).toBe('single')
    expect(detectColumnLayout(five(54, 263)).kind).toBe('single')
    // 公式片段间距：缝右侧只有 40px 宽的碎片，不是成段正文
    expect(detectColumnLayout(five(54, 266, 40)).kind).toBe('single')
    // 两侧成段、缝 12px，但只有两行支持
    expect(detectColumnLayout([0, 1].flatMap((i) => pair(i, 54, 266))).kind).toBe('single')
    // 四行分两簇：两簇的缝 [254,266] 与 [265,277] 只重合 1px，没有三行共用的区间
    const clusters = [...[0, 1].flatMap((i) => pair(i, 54, 266)), ...[2, 3].flatMap((i) => pair(i, 65, 277))]
    expect(detectColumnLayout(clusters).kind).toBe('single')
    // 三行净空相同，但第三行与前行隔开 90px（纵向不连续）
    const broken = [...[0, 1].flatMap((i) => pair(i, 54, 266)), wide(54, 216), wide(266, 216)]
    expect(detectColumnLayout(broken).kind).toBe('single')
  })

  it('⑧d 较窄的净空落在原有宽缝内部：原规则照常立缝，宽缝不被切成两段不足下限的小段', () => {
    const box = (x: number, y: number, w: number): LineBox => ({ x, y, w, h: 10 })
    // 两行的净空 [100,130] 宽 30px ≥ 栏缝下限 15；第三行的净空 [114,126]
    // 两端都落在它内部、宽 12px；三行两端的盒都不是成段正文
    const rows: LineBox[] = [
      box(54, 100, 46), box(130, 100, 100),
      box(54, 116, 46), box(130, 116, 100),
      box(54, 132, 60), box(126, 132, 100)
    ]
    const layout = detectColumnLayout(rows)
    expect(layout.kind).toBe('two-column')
    expect(layout.gutter?.left === 100 && layout.gutter?.right === 130).toBe(true)
  })
})

/** 左行 L3 的中线（交错夹具的缝内授权点用） */
function l3Y(boxes: readonly Tagged[]): number {
  const b = boxOf(boxes, leftRows[2])
  return b.y + b.h / 2
}
