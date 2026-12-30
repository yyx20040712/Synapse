/**
 * [P2b §2.3] selection-flow —— 真实双流 V08i 样本的板块与接续（S1–S3 面）
 * （真实入口：pdf-flow 两版内容流 → PDF.js 页项 → 同次分割 → 分侧候选 →
 * 板块装配。成员序、公式及编号、换栏与图注跳连按计划 §2.3 与 V08i 断言；
 * 判断只用结构与成员身份，不用样本专词、绝对坐标或固定块号。）
 */
import { describe, expect, it } from 'vitest'
import {
  extractFlowPage, memberTextOf, sectionTexts, findMember, roleOfText, linkBetween, type FlowPage
} from '../../utils/pdf-flow-page'
import { buildPageFlow, isInlineBlank, type PageFlow } from '../../../src/renderer/features/reader/interact/selection-flow'

/** 正文页预期成员序（V08i：左 A、B、公式、C1、C2；右 D1、D2、E） */
const bodyMemberTexts = [
  'A Spring water enters.', 'B Banks slope inward.', 'Q = A', 'C1 Rain fills the basin.',
  'C2 Crests move slowly.', 'D1 Drops feed the pool.', 'D2 Water turns north.', 'E Flood gates reopen.'
]

function flowOf(page: FlowPage): PageFlow {
  return buildPageFlow(page.layout, page.textOf)
}

function linkOf(flow: PageFlow, fromText: string, toText: string, page: FlowPage) {
  return linkBetween(page, flow, fromText, toText)
}

describe('P2b 正文页：双流板块、公式成员与换栏', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order}：单板块含左栏全链+换栏+右栏经图注跳连至 E`, async () => {
      const page = await extractFlowPage(order)
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([bodyMemberTexts])
      // S1/S2/S3 的同板块关系：A 至 C2 与 B 至 D2 都是同一板块的前后成员
      const a = findMember(page, flow, bodyMemberTexts[0]!)!
      const c2 = findMember(page, flow, bodyMemberTexts[4]!)!
      const d2 = findMember(page, flow, bodyMemberTexts[6]!)!
      expect(a.section).toBe(c2.section)
      expect(a.index).toBeLessThan(c2.index)
      expect(a.section).toBe(d2.section)
      expect(a.index).toBeLessThan(d2.index)
      // 相邻接续理由：正文行、经公式中间成员、换栏、图注跳连
      expect(linkOf(flow, 'A Spring water enters.', 'B Banks slope inward.', page)).toMatchObject({ connected: true, reason: 'rows' })
      expect(linkOf(flow, 'B Banks slope inward.', 'Q = A', page)).toMatchObject({ connected: true, reason: 'formula' })
      expect(linkOf(flow, 'Q = A', 'C1 Rain fills the basin.', page)).toMatchObject({ connected: true, reason: 'formula' })
      expect(linkOf(flow, 'C1 Rain fills the basin.', 'C2 Crests move slowly.', page)).toMatchObject({ connected: true, reason: 'rows' })
      expect(linkOf(flow, 'C2 Crests move slowly.', 'D1 Drops feed the pool.', page)).toMatchObject({ connected: true, reason: 'switch' })
      expect(linkOf(flow, 'D1 Drops feed the pool.', 'D2 Water turns north.', page)).toMatchObject({ connected: true, reason: 'rows' })
      expect(linkOf(flow, 'D2 Water turns north.', 'E Flood gates reopen.', page)).toMatchObject({ connected: true, reason: 'caption' })
      // 角色：标题/图注独立、公式正文附属（块级判定随第二段同步）、正文 body
      expect(roleOfText(page, flow, 'River flow study')).toBe('independent/heading')
      expect(roleOfText(page, flow, 'Fig. 2 Basin level')).toBe('independent/caption')
      expect(roleOfText(page, flow, 'Q = A')).toBe('formula/formula')
      expect(findMember(page, flow, 'Q = A')!.role).toEqual({ role: 'formula', cause: 'formula' })
      expect(roleOfText(page, flow, 'E Flood gates reopen.')).toBe('body/rows')
      // 栏：左链 left、换栏后右链 right（经原框反查成员）
      expect(flow.memberOfBox.get(page.boxWithText('A Spring water enters.'))!.column).toBe('left')
      expect(flow.memberOfBox.get(page.boxWithText('E Flood gates reopen.'))!.column).toBe('right')
    })
  }

  it('双流成员序一致：各自原页核实具体文字，非空且逐成员相同', async () => {
    const columnsPage = await extractFlowPage('columns')
    const interleavedPage = await extractFlowPage('interleaved')
    const columns = flowOf(columnsPage)
    const interleaved = flowOf(interleavedPage)
    const columnsTexts = sectionTexts(columnsPage, columns)
    const interleavedTexts = sectionTexts(interleavedPage, interleaved)
    // 具体文字核实：成员签名非空且等于预期成员序（空串比较无意义）
    expect(columnsTexts).toEqual([bodyMemberTexts])
    expect(interleavedTexts).toEqual([bodyMemberTexts])
    expect(columnsTexts).toEqual(interleavedTexts)
    // 接续理由序列一致
    const reasons = (flow: PageFlow) => flow.links.map((l) => [l.connected, l.reason])
    expect(reasons(columns)).toEqual(reasons(interleaved))
  })

  it('公式成员：整条公式及上下标与编号为同一成员，原始跨度含真实空格', async () => {
    for (const order of ['columns', 'interleaved'] as const) {
      const page = await extractFlowPage(order)
      const flow = flowOf(page)
      const formula = findMember(page, flow, 'Q = A')!
      expect(formula.boxes.map((box) => page.textOf(box)).join('')).toBe('Q = Ai v2 (5)')
      // 成员原始跨度逐盒可查，拼接还原公式原文（含两个真实空格）
      const joined = formula.boxes.map((box) => {
        const span = page.spanOf(box)
        return page.raw.slice(span.start, span.end)
      }).join('')
      expect(joined).toBe('Q = Ai v2 (5)')
      // 行内空格（主成员跨度内）vs 行末空白（跨度外）
      const formulaRow = formula.block.rows![0]!
      const inlineBlanks = formulaRow.members.filter((box) => box.blank === true)
      expect(inlineBlanks.length).toBeGreaterThan(0)
      expect(inlineBlanks.every((box) => isInlineBlank(box, formulaRow))).toBe(true)
    }
  })

  it('交错流行末空白：过渡空格不在主成员跨度内（栏间空白不入选的依据）', async () => {
    const page = await extractFlowPage('interleaved')
    const flow = flowOf(page)
    const aMember = findMember(page, flow, 'A Spring water enters.')!
    const edgeBlanks = aMember.boxes.filter((box) => box.blank === true)
    expect(edgeBlanks.length).toBeGreaterThan(0)
    for (const blank of edgeBlanks) {
      const row = aMember.block.rows!.find((r) => r.members.includes(blank))!
      expect(isInlineBlank(blank, row)).toBe(false)
    }
  })

  it('栏界区域：标题自成单栏区域，正文带并一区域且公式带唯一归左', async () => {
    const page = await extractFlowPage('columns')
    const flow = flowOf(page)
    expect(flow.regions).toHaveLength(2)
    expect(flow.regions[0]!.kind).toBe('single')
    expect(flow.regions[0]!.bands).toEqual([0])
    const body = flow.regions[1]!
    expect(body.kind).toBe('two-column')
    expect(body.bands).toEqual([1, 2, 3, 4, 5])
    expect(body.bandColumn.get(3)).toBe('left')
    for (const band of page.layout.bands) {
      if (band.layout.gutter === null || !body.bands.includes(band.index)) continue
      expect(body.gutter!.left).toBeGreaterThanOrEqual(band.layout.gutter.left)
      expect(body.gutter!.right).toBeLessThanOrEqual(band.layout.gutter.right)
    }
  })
})

describe('P2b 单栏页：只向下，不做换栏', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order}：S1 单栏板块含 A 至 C2 及整条公式，标题不进板块`, async () => {
      const page = await extractFlowPage(order, 'single')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([[
        'A Spring water enters.', 'B Banks slope inward.', 'Q = A',
        'C1 Rain fills the basin.', 'C2 Crests move slowly.'
      ]])
      expect(roleOfText(page, flow, 'River flow study')).toBe('independent/heading')
      expect(linkOf(flow, 'C1 Rain fills the basin.', 'C2 Crests move slowly.', page)).toMatchObject({ connected: true, reason: 'rows' })
      expect(flow.links.every((link) => link.reason !== 'switch')).toBe(true)
      const formula = findMember(page, flow, 'Q = A')!
      expect(formula.boxes.map((box) => page.textOf(box)).join('')).toBe('Q = Ai v2 (5)')
      expect(memberTextOf(page, formula)).toBe('Q = A')
    })
  }
})
