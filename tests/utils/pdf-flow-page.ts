/**
 * P2b/P2c 测试辅助：把 pdf-flow 的真实 PDF.js 页项转成阅读向（y 向下顶边）
 * 行盒+同次分割块表。量测口径与 selection-drag-fixture 一致（x=transform[4]、
 * w=width、h=transform[0]），仅 y 改为层内顶边=页高−基线−字高（生产
 * readPageLayout 用 DOM 盒同为顶边语义——flow 的成员序沿轴升序=自上而下）。
 * 原文偏移与 selection-flow-fixture 的 extract 同口径（未清洗 UTF-16 半开区间）。
 */
import { createFlowPdf, type FlowOrder, type FlowVariant } from './pdf-flow'
import { detectBlockLayout, type BlockLayout } from '../../src/renderer/features/reader/interact/selection-block-layout'
import type { LineBox } from '../../src/renderer/features/reader/interact/selection-column-layout'
import type { FlowMember, PageFlow } from '../../src/renderer/features/reader/interact/selection-flow'

/** 成员首文本（本侧首个实字盒原文——断言用成员签名，不做判断依据） */
export function memberTextOf(page: FlowPage, member: FlowMember): string {
  const box = memberBoxesOf(member).find((b) => b.blank !== true)
  return box === undefined ? '' : page.textOf(box)
}

/** 成员本侧原框（分侧成员=boxes；兼容整块成员=block.boxes） */
function memberBoxesOf(member: FlowMember): LineBox[] {
  return member.boxes ?? member.block.boxes
}

/** 各板块的成员首文本序列（双流一致性断言用） */
export function sectionTexts(page: FlowPage, flow: PageFlow): string[][] {
  return flow.sections.map((section) => section.members.map((member) => memberTextOf(page, member)))
}

/** 按本侧成员盒原文查成员（独立/不明/未分解块查不到——返回 undefined） */
export function findMember(page: FlowPage, flow: PageFlow, text: string): FlowMember | undefined {
  return flow.sections.flatMap((section) => section.members)
    .find((member) => memberBoxesOf(member).some((box) => page.textOf(box) === text))
}

/** 某文本所在块的块级角色（分侧成员角色经 member.role 查询） */
export function roleOfText(page: FlowPage, flow: PageFlow, text: string): string | undefined {
  const id = page.layout.blocks.find((b) => b.boxes.some((box) => page.textOf(box) === text))?.id
  const verdict = id === undefined ? undefined : flow.roles.get(id)
  return verdict === undefined ? undefined : `${verdict.role}/${verdict.cause}`
}

/** 某文本所属分侧成员的角色（含独立/不明——块级之外的分侧判定） */
export function memberRoleOfText(page: FlowPage, flow: PageFlow, text: string): string | undefined {
  const box = page.boxWithText(text)
  const member = flow.memberOfBox.get(box)
  const verdict = member?.role
    ?? flow.parts.find((part) => part.boxes.includes(box))?.verdict
    ?? flow.roles.get(blockIdOf(page, text) ?? -1)
  return verdict === undefined ? undefined : `${verdict.role}/${verdict.cause}`
}

/** 文本 → 块 id（全块表按原文查找） */
function blockIdOf(page: FlowPage, text: string): number | undefined {
  return page.layout.blocks.find((b) => b.boxes.some((box) => page.textOf(box) === text))?.id
}

/** 文本 → 分侧成员 key（成员之外（如未解整块）按块表回落为 `id#0`） */
function partKeyOf(page: FlowPage, flow: PageFlow, text: string): string | undefined {
  const box = boxesWithText(page, text)[0]
  const member = box === undefined ? undefined : flow.memberOfBox.get(box)
  if (member !== undefined) return member.key
  const block = page.layout.blocks.find((b) => b.boxes.some((bx) => page.textOf(bx) === text))
  return block === undefined ? undefined : `${block.id}#0`
}

function boxesWithText(page: FlowPage, text: string): LineBox[] {
  return page.layout.blocks.flatMap((b) => b.boxes).filter((box) => page.textOf(box) === text)
}

/** 相邻检查记录（端点按文本定位到分侧成员 key，含成员之外的真实端点） */
export function linkBetween(page: FlowPage, flow: PageFlow, fromText: string, toText: string) {
  const from = partKeyOf(page, flow, fromText)
  const to = partKeyOf(page, flow, toText)
  if (from === undefined || to === undefined) return undefined
  return flow.links.find((link) => link.fromKey === from && link.toKey === to)
}

/** 任一成员的本侧盒是否含该原文（未解块不在成员内→false） */
export function anyMemberHas(page: FlowPage, flow: PageFlow, text: string): boolean {
  return flow.sections.some((section) => section.members.some((member) =>
    memberBoxesOf(member).some((box) => page.textOf(box) === text)))
}

export interface FlowPage {
  /** 页内未清洗原文（拼接所有非空页项） */
  raw: string
  layout: BlockLayout
  textOf: (box: LineBox) => string
  /** 原盒的原文半开区间（未知盒抛错——断言面不静默） */
  spanOf: (box: LineBox) => { start: number; end: number }
  /** 按页项原文查原盒（缺失抛错） */
  boxWithText: (text: string) => LineBox
}

export async function extractFlowPage(order: FlowOrder, variant: FlowVariant = 'body'): Promise<FlowPage> {
  const { getDocument } = await import('pdfjs-dist')
  const pdf = await getDocument({ data: createFlowPdf(order, variant) }).promise
  try {
    const page = await pdf.getPage(2)
    const { items } = await page.getTextContent()
    const viewHeight = page.view[3]!
    let raw = ''
    const textByBox = new Map<LineBox, string>()
    const spanByBox = new Map<LineBox, { start: number; end: number }>()
    const boxes: LineBox[] = []
    for (const item of items as Array<{ str?: string; transform: number[]; width: number; dir: string }>) {
      if (!item.str) continue
      const start = raw.length
      raw += item.str
      const box: LineBox = {
        x: item.transform[4]!,
        y: viewHeight - item.transform[5]! - item.transform[0]!,
        w: item.width,
        h: item.transform[0]!,
        // 方向证据与生产 readPageLayout 同口径：dir=ttb 竖排、ltr/rtl 横排——
        // 窄字（如公式下标 i）无证据会误触形态比回退，必须带上
        ...(item.dir === 'ttb' ? { vertical: true as const } : item.dir === 'ltr' || item.dir === 'rtl' ? { vertical: false as const } : {}),
        ...(item.str.trim() === '' ? { blank: true as const } : {})
      }
      boxes.push(box)
      textByBox.set(box, item.str)
      spanByBox.set(box, { start, end: start + item.str.length })
    }
    return {
      raw,
      layout: detectBlockLayout(boxes),
      textOf: (b) => textByBox.get(b) ?? '',
      spanOf: (b) => {
        const s = spanByBox.get(b)
        if (!s) throw new Error('盒不在本页')
        return s
      },
      boxWithText: (t) => {
        const b = boxes.find((x) => textByBox.get(x) === t)
        if (!b) throw new Error(`缺少页项：${t}`)
        return b
      }
    }
  } finally {
    await pdf.destroy()
  }
}
