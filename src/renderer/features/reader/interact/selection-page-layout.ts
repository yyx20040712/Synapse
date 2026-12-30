/**
 * [RW1/RW2 栏间边界与连续引文] selection-page-layout —— 页层量测与块布局的
 * 读取口（自 selection-drag-controller 的 measure 迁出并加复用）。
 *
 * 选区发生（mousedown 授权与违例核对）和松手后的复制都要读同一页的文字盒
 * 与块归属；逐帧重量测、重分栏既慢又可能读到与手势不一致的结果，本件让同
 * 一页层在内容与尺寸不变期间只有一份量测。
 *
 * ── 行为层 ──
 * - readPageLayout(textLayer)：collectSpans 文本节点 → 父 span 的视口盒 →
 *   textLayer 本地 LineBox（含方向证据与空白标记）→ detectBlockLayout →
 *   成员到块的索引。items 的盒就是 layout 各块的成员盒（同一批对象）。
 * - 方向证据：span 的实际方向 = 页层旋转角 + span 自身旋转角，任一有旋转时
 *   按合成后的实际方向判（近竖直=竖排，近水平=横排）。整页 /Rotate 90/270
 *   由 TextLayer 的 rotatedContainerBox 或 PDF.js 的 data-main-rotation 写在
 *   textLayer 容器上，span 的 dir 仍是 ltr（页项 getTextContent 不带 viewport，
 *   项坐标是未旋转用户空间）。没有旋转时取 PDF.js 写入 span 的 dir 属性
 *   （ltr/rtl/ttb；读属性值——IDL 反射只认 ltr/rtl/auto，ttb 读回是空串）。
 *   span 上没有方向属性（非 PDF.js 渲染的层）不给证据，盒保持裸判定。
 * - 复用与失效：条目以 textLayer 元素为键（WeakMap——页卸载后元素回收，
 *   条目随之回收，不持有已卸载的页）。只读就绪层；复用时核对同一页项、层内文本
 *   节点逐个同一、全文长度、层盒宽高、首个文本节点所在 span 的盒宽高，
 *   全部一致才复用；任一不同（重渲染换节点、缩放改尺寸）即重量测重分栏。
 *   层盒位置变化（滚动）不失效——行盒是层本地坐标，原点由调用方现读。
 * - 层没有布局量测（jsdom 未打桩）返回 null。
 *
 * ── 接口层 ──
 * - export interface PageLayoutReading { items, layout, member, offsets }
 * - export function readPageLayout(textLayer): PageLayoutReading | null
 *   首次调用当场量测；之后同元素复用。
 * - [P2a §2.2] export interface BoxFacts / export function boxFactsOf(reading,
 *   box)：按原盒查节点、原文偏移与同次分割事实（块/带/栏/段界/段内行/主附
 *   归属）——查询只读既有块表，不重跑分割。
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 依赖单向：本件→anchors/annotation-anchor（collectSpans）/anchors/
 *   anchor-blank-snap（boxOf）→interact/selection-block-layout（块分割单源）
 *   →selection-slot-projection（SlotItem 类型）；零 React。
 * - 回归=tests/unit/renderer/selection-layout-readback.test.ts（复用、换节点
 *   失效、改尺寸失效、滚动不失效）+selection-drag-controller 受锁链。
 */
import { collectSpans, type NodeSpan } from '../anchors/annotation-anchor'
import { boxOf } from '../anchors/anchor-blank-snap'
import { detectBlockLayout, type BlockLayout, type TextBlock } from './selection-block-layout'
import type { LineBox } from './selection-column-layout'
import type { RowLine } from './selection-row-lines'
import type { SlotItem } from './selection-slot-projection'
import { readSelectionPage, type SelectionPageContext } from './selection-page-context'

/** 页层读取结果：items=量测项（层本地行盒+文本节点）；layout=块表、中缝表与
 *  带事实；member=成员盒 → 块 id；offsets=原盒 → 页内原文跨度（[P2a §2.2]
 *  按原盒引用关联节点、文字和原始跨度，与 collectSpans 同口径） */
export interface PageLayoutReading {
  items: SlotItem[]
  layout: BlockLayout
  member: Map<LineBox, number>
  offsets: Map<LineBox, NodeSpan>
}

/** [P2a §2.2] 按原盒查得的同次分割事实（引用均取自同一次读取的块表，不重跑
 *  分割）：span=节点+原文偏移；block/band/column/boundary=块、带、栏与段界；
 *  row=所在段内行（主成员=row.core；附属编号不在任何行）；fragment=附属文字
 *  归属（真=编号等附属，随所属段的 boxes 选取） */
export interface BoxFacts {
  span: NodeSpan
  block: TextBlock
  band: number | undefined
  column: TextBlock['column']
  boundary: TextBlock['boundary']
  row: RowLine<LineBox> | undefined
  fragment: boolean
}

/** 按原盒查询分割事实：member 未收录（非本页文字盒）返回 null */
export function boxFactsOf(reading: PageLayoutReading, box: LineBox): BoxFacts | null {
  const blockId = reading.member.get(box)
  if (blockId === undefined) return null
  const block = reading.layout.blocks[blockId]!
  return {
    span: reading.offsets.get(box)!,
    block,
    band: block.band,
    column: block.column,
    boundary: block.boundary,
    row: block.rows?.find((line) => line.members.includes(box)),
    fragment: block.fragments?.includes(box) ?? false
  }
}

/** 复用条目的核对材料（换层、换尺寸的判据） */
interface ReadingKey {
  entry: SelectionPageContext['entry']
  texts: Text[]
  total: number
  width: number
  height: number
  /** 首个文本节点所在 span 的盒宽高：层尺寸未变而字形尺寸变的兜底 */
  probe: string
  reading: PageLayoutReading
}

const readings = new WeakMap<HTMLElement, ReadingKey>()

/** P5：只核对已读取的版面身份。拖选期间不为核对资格重新收集整页文字节点。 */
export function isCurrentLayout(layer: HTMLElement, reading: PageLayoutReading): boolean {
  return readings.get(layer)?.reading === reading
}

/** 旋转角（度）：取元素内联样式里的 rotate()，没有则取 PDF.js 写在页层上的
 *  data-main-rotation；都没有=未旋转。 */
function rotationDegreesOf(el: HTMLElement): number {
  const rotate = /rotate\(\s*(-?\d+(?:\.\d+)?)deg\s*\)/.exec(`${el.getAttribute('style') ?? ''} ${el.style.transform}`)
  if (rotate !== null) return Number(rotate[1])
  const main = el.getAttribute('data-main-rotation')
  return main === null ? 0 : Number(main)
}

/** 近竖直（绕竖轴排布）：与横排相差约 90° */
function isUpright(degrees: number): boolean {
  const normalized = Math.abs(degrees) % 180
  return normalized > 45 && normalized < 135
}

/** 方向证据：span 的实际方向=页层旋转角+自身旋转角（整页 /Rotate 90/270 写在
 *  textLayer 容器上，dir=ltr 的 span 实际竖向）。任一有旋转时按合成后的实际
 *  方向判竖排/横排；都没有时取 PDF.js 写入的 dir；再没有=无证据。 */
function orientationOf(el: HTMLElement, textLayer: HTMLElement): boolean | undefined {
  const own = rotationDegreesOf(el)
  const layer = rotationDegreesOf(textLayer)
  if (own !== 0 || layer !== 0) return isUpright(own + layer)
  const dir = el.getAttribute('dir')
  if (dir === 'ttb') return true
  if (dir === 'ltr' || dir === 'rtl') return false
  return undefined
}

/** span 盒（层本地坐标）+方向证据与空白标记 */
function lineBoxOf(text: Text, layer: { left: number; top: number }, textLayer: HTMLElement): SlotItem | null {
  const el = text.parentElement
  const b = el === null ? null : boxOf(el)
  if (el === null || b === null) return null
  const box: LineBox = { x: b.left - layer.left, y: b.top - layer.top, w: b.right - b.left, h: b.bottom - b.top }
  const vertical = orientationOf(el, textLayer)
  if (vertical !== undefined) box.vertical = vertical
  if (text.data.trim() === '') box.blank = true
  return { box, text }
}

function probeOf(text: Text | undefined): string {
  const el = text?.parentElement
  const b = el === undefined ? null : boxOf(el)
  return b === null ? '' : `${String(b.right - b.left)}×${String(b.bottom - b.top)}`
}

/** 页层量测+块布局：同元素、同内容、同尺寸复用上一次结果 */
export function readPageLayout(textLayer: HTMLElement): PageLayoutReading | null {
  const page = readSelectionPage(textLayer)
  if (page === null) return null
  const layerBox = boxOf(textLayer)
  if (layerBox === null) return null
  const { spans, total } = collectSpans(textLayer)
  const texts = spans.map((s) => s.node)
  const width = layerBox.right - layerBox.left
  const height = layerBox.bottom - layerBox.top
  const probe = probeOf(texts[0])
  const cached = readings.get(textLayer)
  if (cached !== undefined && cached.entry === page.entry && cached.total === total && cached.width === width && cached.height === height
    && cached.probe === probe && cached.texts.length === texts.length && texts.every((t, i) => t === cached.texts[i])) {
    return cached.reading
  }
  const origin = { left: layerBox.left, top: layerBox.top }
  const items: SlotItem[] = []
  const offsets = new Map<LineBox, NodeSpan>()
  for (const s of spans) {
    const item = lineBoxOf(s.node, origin, textLayer)
    if (item !== null) {
      items.push(item)
      offsets.set(item.box, s)
    }
  }
  const layout = detectBlockLayout(items.map((it) => it.box))
  const member = new Map<LineBox, number>()
  for (const block of layout.blocks) {
    for (const b of block.boxes) member.set(b, block.id)
  }
  const reading: PageLayoutReading = { items, layout, member, offsets }
  readings.set(textLayer, { entry: page.entry, texts, total, width, height, probe, reading })
  return reading
}
