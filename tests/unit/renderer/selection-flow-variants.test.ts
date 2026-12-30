/**
 * [P2b §2.3] selection-flow-variants —— S4/S5 对照：首末独立项、分侧成员、
 * 图注跳连条件与拒绝位置（真实双流变体。计划新版 S4：right/right-alone 保留
 * 左栏 A、B、公式及编号、C1、C2 的接续，右栏 D2 与 Fields 接续，两侧文字
 * 即使共用原块也不互相带入；left 保留 A、B、公式及编号、C1 和该段末行，右栏
 * D1、D2 仍连续；均由实际首末图注拒绝换栏。left-alone 的 C1 与 E 共用未分栏
 * 块、缺少下方栏界，不强分也不跳过，保留 A→B、D1→D2，不退回上方已分栏的带
 * 寻换栏候选。divider 通栏标题两侧各自仍能接续。）
 */
import { describe, expect, it } from 'vitest'
import {
  extractFlowPage, sectionTexts, roleOfText, memberRoleOfText, linkBetween, anyMemberHas,
  findMember, type FlowPage
} from '../../utils/pdf-flow-page'
import { buildPageFlow, type PageFlow } from '../../../src/renderer/features/reader/interact/selection-flow'

function flowOf(page: FlowPage): PageFlow {
  return buildPageFlow(page.layout, page.textOf)
}

describe('P2b S5 跳连的否证：空白、混排、竞争', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order} blank：无题签只有空白，D2 到 E 拒绝；另一栏 A 至 D2 仍一板块`, async () => {
      const page = await extractFlowPage(order, 'blank')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.', 'Q = A', 'C1 Rain fills the basin.',
          'C2 Crests move slowly.', 'D1 Drops feed the pool.', 'D2 Water turns north.'],
        ['E Flood gates reopen.']
      ])
      expect(linkBetween(page, flow, 'D2 Water turns north.', 'E Flood gates reopen.'))
        .toMatchObject({ connected: false, reason: 'gap' })
      expect(linkBetween(page, flow, 'C2 Crests move slowly.', 'D1 Drops feed the pool.'))
        .toMatchObject({ connected: true, reason: 'switch' })
    })

    it(`${order} mixed：题签与正文同块无法分开→unclear，E 不可达`, async () => {
      const page = await extractFlowPage(order, 'mixed')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.', 'Q = A', 'C1 Rain fills the basin.',
          'C2 Crests move slowly.', 'D1 Drops feed the pool.', 'D2 Water turns north.']
      ])
      expect(roleOfText(page, flow, 'Fig. 2 Basin level')).toBe('unclear/mixed')
      expect(linkBetween(page, flow, 'D2 Water turns north.', 'Fig. 2 Basin level'))
        .toMatchObject({ connected: false, reason: 'role' })
      expect(anyMemberHas(page, flow, 'E Flood gates reopen.')).toBe(false)
      expect(linkBetween(page, flow, 'C2 Crests move slowly.', 'D1 Drops feed the pool.'))
        .toMatchObject({ connected: true, reason: 'switch' })
    })

    it(`${order} fork：说明下方并列两组文字→竞争，不预设唯一后继`, async () => {
      const page = await extractFlowPage(order, 'fork')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.', 'Q = A', 'C1 Rain fills the basin.',
          'C2 Crests move slowly.', 'D1 Drops feed the pool.', 'D2 Water turns north.']
      ])
      expect(roleOfText(page, flow, 'Fig. 2 Basin level')).toBe('independent/caption')
      expect(roleOfText(page, flow, 'E East bank')).toBe('unclear/competition')
      expect(linkBetween(page, flow, 'D2 Water turns north.', 'Fig. 2 Basin level'))
        .toMatchObject({ connected: false, reason: 'role' })
      for (const text of ['E East bank', 'F West bank', 'meets clay.', 'E Flood gates reopen.']) {
        expect(anyMemberHas(page, flow, text)).toBe(false)
      }
      expect(linkBetween(page, flow, 'C2 Crests move slowly.', 'D1 Drops feed the pool.'))
        .toMatchObject({ connected: true, reason: 'switch' })
    })
  }
})

describe('P2b S4 首末独立项与分侧成员', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order} left：保留 A、B、公式及编号、C1 和段末行，右栏 D1、D2 连续，首末图注拒绝换栏`, async () => {
      const page = await extractFlowPage(order, 'left')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.', 'Q = A', 'C1 Rain fills the basin.'],
        ['D1 Drops feed the pool.', 'D2 Water turns north.'],
        ['E Flood gates reopen.']
      ])
      // 跨缝伪块的左侧行唯一归侧→该侧候选（成员含段末行），分侧角色可查
      const c1 = findMember(page, flow, 'C1 Rain fills the basin.')!
      expect(c1.role).toEqual({ role: 'body', cause: 'rows' })
      expect(c1.boxes.some((box) => page.textOf(box) === 'Thin banks dry slowly.')).toBe(true)
      expect(memberRoleOfText(page, flow, 'Fig. 2 Side channel')).toBe('independent/caption')
      // 右栏 D1、D2 仍连续；右栏无题签（换段大间隙只有留白）→ E 不并入
      expect(linkBetween(page, flow, 'D1 Drops feed the pool.', 'D2 Water turns north.'))
        .toMatchObject({ connected: true, reason: 'rows' })
      expect(linkBetween(page, flow, 'D2 Water turns north.', 'E Flood gates reopen.'))
        .toMatchObject({ connected: false, reason: 'gap' })
      // 实际首末图注拒绝换栏
      expect(linkBetween(page, flow, 'Fig. 2 Side channel', 'D1 Drops feed the pool.'))
        .toMatchObject({ connected: false, reason: 'switch-endpoint' })
      expect(anyMemberHas(page, flow, 'Fig. 2 Side channel')).toBe(false)
    })

    it(`${order} right：左栏 A、B、公式、C1、C2 接续，右栏 D2 与 Fields 接续，同块异侧不互带`, async () => {
      const page = await extractFlowPage(order, 'right')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.', 'Q = A', 'C1 Rain fills the basin.', 'C2 Crests move slowly.'],
        ['D2 Water turns north.', 'Fields absorb the rain.'],
        ['E Flood gates reopen.']
      ])
      // 分侧成员：公式与 Fields 同块（Fields 在公式行右后方）——按公共栏界各归各侧
      const q = findMember(page, flow, 'Q = A')!
      expect(q.role).toEqual({ role: 'formula', cause: 'formula' })
      expect(q.column).toBe('left')
      expect(q.boxes.map((box) => page.textOf(box)).join('')).toBe('Q = Ai v2 (5)')
      const fields = flow.memberOfBox.get(page.boxWithText('Fields absorb the rain.'))!
      expect(fields.column).toBe('right')
      expect(fields.role).toEqual({ role: 'body', cause: 'rows' })
      expect(fields.boxes.some((box) => page.textOf(box) === 'Q = A')).toBe(false)
      // 右栏 D2 与 Fields 接续；Fields 到 E 段距超限拒绝
      expect(linkBetween(page, flow, 'D2 Water turns north.', 'Fields absorb the rain.'))
        .toMatchObject({ connected: true, reason: 'rows' })
      expect(linkBetween(page, flow, 'Fields absorb the rain.', 'E Flood gates reopen.'))
        .toMatchObject({ connected: false, reason: 'gap' })
      // 实际首末图注拒绝换栏
      expect(linkBetween(page, flow, 'C2 Crests move slowly.', 'Fig. 2 Side channel'))
        .toMatchObject({ connected: false, reason: 'switch-endpoint' })
      expect(anyMemberHas(page, flow, 'Fig. 2 Side channel')).toBe(false)
    })

    it(`${order} right-alone：题注另成单侧带仍属右栏首项，换栏拒绝；分侧接续同 right`, async () => {
      const page = await extractFlowPage(order, 'right-alone')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.', 'Q = A', 'C1 Rain fills the basin.', 'C2 Crests move slowly.'],
        ['D2 Water turns north.', 'Fields absorb the rain.'],
        ['E Flood gates reopen.']
      ])
      expect(linkBetween(page, flow, 'C2 Crests move slowly.', 'Fig. 2 Side channel'))
        .toMatchObject({ connected: false, reason: 'switch-endpoint' })
      expect(memberRoleOfText(page, flow, 'Fig. 2 Side channel')).toBe('independent/caption')
      expect(roleOfText(page, flow, 'Q = A')).toBe('unclear/competition')
      const q = findMember(page, flow, 'Q = A')!
      expect(q.role).toEqual({ role: 'formula', cause: 'formula' })
      expect(findMember(page, flow, 'Fields absorb the rain.')!.column).toBe('right')
    })

    it(`${order} left-alone：C1 与 E 共用未分栏块，缺下方栏界不强分；A→B、D1→D2 保留，换栏拒绝`, async () => {
      const page = await extractFlowPage(order, 'left-alone')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.'],
        ['D1 Drops feed the pool.', 'D2 Water turns north.']
      ])
      expect(roleOfText(page, flow, 'C1 Rain fills the basin.')).toBe('unclear/competition')
      expect(roleOfText(page, flow, 'Q = A')).toBe('unclear/context')
      // 不强分：并块两侧文字都不成为成员；不退回上方已分栏的带寻换栏候选——
      // 左栏真实末项即该未解块，换栏在其位置拒绝
      expect(anyMemberHas(page, flow, 'C1 Rain fills the basin.')).toBe(false)
      expect(anyMemberHas(page, flow, 'E Flood gates reopen.')).toBe(false)
      expect(linkBetween(page, flow, 'Q = A', 'D1 Drops feed the pool.'))
        .toMatchObject({ connected: false, reason: 'switch-endpoint' })
    })
  }
})

describe('P2b S4 通栏横幅：上下各自仍能选', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order} divider：横幅独立分隔，上区域与下区域各自换栏成立`, async () => {
      const page = await extractFlowPage(order, 'divider')
      const flow = flowOf(page)
      expect(sectionTexts(page, flow)).toEqual([
        ['A Spring water enters.', 'B Banks slope inward.', 'D1 Drops feed the pool.', 'D2 Water turns north.'],
        ['C1 Rain fills the basin.', 'C2 Crests move slowly.', 'Local currents slow.', 'E Flood gates reopen.']
      ])
      expect(roleOfText(page, flow, 'Seasonal flow changes')).toBe('independent/heading')
      expect(anyMemberHas(page, flow, 'Seasonal flow changes')).toBe(false)
      expect(linkBetween(page, flow, 'B Banks slope inward.', 'D1 Drops feed the pool.'))
        .toMatchObject({ connected: true, reason: 'switch' })
      expect(linkBetween(page, flow, 'C2 Crests move slowly.', 'Local currents slow.'))
        .toMatchObject({ connected: true, reason: 'switch' })
      expect(linkBetween(page, flow, 'B Banks slope inward.', 'C1 Rain fills the basin.')).toBeUndefined()
    })
  }
})
