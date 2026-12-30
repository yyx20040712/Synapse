/**
 * [RW2 同栏交错流] 交错双栏页夹具——selection-reading-order.test.ts 与
 * selection-parts.test.tsx 共用的页层装配（makePage 自 selection-reading-order
 * 净迁入；F-TESTREF 命名规范：make* 前缀）。
 *
 * 版式：612×792 页，左右两栏各三行（左 x=40、右 x=320，行顶 84/98/112，字高 10），
 * 中缝 [140,320]。interleaved=true 时文字层与页项按「左A、右A、左B、右B、左C、右C」
 * 排列，同一正文栏的两端之间夹着对栏文字；false 时先整左栏、后整右栏。
 * 文字位置不变，只有项序不同。栏内真实空格必须保留，不能靠去空白通过。
 *
 * - makePage：页根（data-page-root）+文字层+span 盒桩，登记页项，返回真实
 *   createEvaluate 句柄与状态写口记录（paint/pending）。
 * - standardSlots 与三个变体：越出页盒的项、栏尾空白标记、与文字层不一致的页项。
 * - clearInterleavedPages：用例收尾——清选区、页根、页项注册表与 mock 记录。
 * 顺序契约：测试文件先 import api-client-mock、后 import 本件（被测模块经本件加载）。
 */
import { vi, type Mock } from 'vitest'
import { mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubRectOf } from '../../utils/geometry'
import type { PdfTextContent, PdfTextItem } from '../../../src/renderer/features/reader/anchors/geometry-types'
import { usePageItemsStore } from '../../../src/renderer/features/reader/anchors/page-items.store'
import {
  createEvaluate,
  type EvaluateHandle,
  type PaintSelection,
  type PendingSelection
} from '../../../src/renderer/features/reader/interact/selection-evaluate'

/** 栏别（与行文本前缀同名：`LEFT A`、`RIGHT C`） */
export type Side = 'LEFT' | 'RIGHT'

/** 文字层盒（层原点与页盒左上角重合——项几何的归一化基准） */
const PAGE_BOX = { left: 0, right: 612, top: 0, bottom: 792 }

/** 一个文字 span 及其页项 */
export interface PageSlot {
  /** spans 键；缺省=text */
  key?: string
  text: string
  /** span 视口盒（层本地坐标） */
  box: { left: number; right: number; top: number; bottom: number }
  item: PdfTextItem
}

export interface InterleavedPageOptions {
  /** 页根页号（1 基）；缺省 1 */
  pageNo?: number
  /** 文字层槽位（DOM 序）；缺省=标准双栏 */
  slots?: PageSlot[]
  /** 登记的页项：缺省=槽位项；null=不登记；可给与文字层不一致的项 */
  registry?: PdfTextContent | null
}

export interface InterleavedPage {
  /** 页根（data-page-root） */
  root: HTMLElement
  layer: HTMLElement
  spans: Map<string, Text>
  evaluate: EvaluateHandle
  paint: Mock<(p: PaintSelection | null) => void>
  pending: Mock<(p: PendingSelection | null) => void>
}

const COLUMN_X: Record<Side, number> = { LEFT: 40, RIGHT: 320 }

function columnSlots(side: Side): PageSlot[] {
  return ['A', 'B', 'C'].map((row, n) => {
    const text = `${side} ${row}`
    const x = COLUMN_X[side]
    const top = 84 + 14 * n
    return { text, item: mkItem(text, x, 700 - 14 * n), box: { left: x, right: x + 100, top, bottom: top + 10 } }
  })
}

/** 标准双栏六行（文字位置相同，只有项序随 interleaved 变化） */
export function standardSlots(interleaved: boolean): PageSlot[] {
  const left = columnSlots('LEFT')
  const right = columnSlots('RIGHT')
  return interleaved ? left.flatMap((slot, n) => [slot, right[n]!]) : [...left, ...right]
}

/** 几何异常：页项「LEFT B」的声明宽度越出页盒（盒 40..740），文字层不变——
 *  选中它的选文被 G2 偏离率门拒存，不选它的栏不受影响 */
export function overflowSlots(): PageSlot[] {
  return standardSlots(true).map((slot) => (slot.text === 'LEFT B' ? { ...slot, item: { ...slot.item, width: 700 } } : slot))
}

/** 栏尾空白标记：「LEFT A」之后连排两个空白项（左栏首行行尾，带真实宽度）。
 *  选区起点落在首个空白时，同栏分段把该空白单独拆成一段——该段没有带字形的项 */
export function blankLeadSlots(): PageSlot[] {
  const slots = standardSlots(true)
  const blanks: PageSlot[] = [140, 145].map((left, n) => ({
    key: `blank-${n}`,
    text: ' ',
    box: { left, right: left + 5, top: 84, bottom: 94 },
    item: { ...mkItem(' ', left, 700), width: 5 }
  }))
  return [slots[0]!, ...blanks, ...slots.slice(1)]
}

/** 与文字层不一致的页项（剔空串拼接≠DOM 全文——偏移对账失败） */
export function mismatchRegistry(): PdfTextContent {
  return mkText([mkItem('LEFT A', 40, 700)])
}

/** 建页并装配真实 evaluate：paint/pending 记录每次状态写口 */
export function makePage(interleaved: boolean, options: InterleavedPageOptions = {}): InterleavedPage {
  const slots = options.slots ?? standardSlots(interleaved)
  const pageNo = options.pageNo ?? 1
  const page = document.createElement('div')
  page.dataset.pageRoot = String(pageNo)
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  page.append(layer)
  document.body.append(page)
  stubRectOf(layer, PAGE_BOX)
  const spans = new Map<string, Text>()
  for (const slot of slots) {
    const span = document.createElement('span')
    span.textContent = slot.text
    stubRectOf(span, slot.box)
    layer.append(span)
    spans.set(slot.key ?? slot.text, span.firstChild as Text)
  }
  const registry = options.registry === undefined ? mkText(slots.map((slot) => slot.item)) : options.registry
  if (registry !== null) seedRegistry(pageNo, registry)
  const paint = vi.fn<(p: PaintSelection | null) => void>()
  const pending = vi.fn<(p: PendingSelection | null) => void>()
  const evaluate = createEvaluate({ pageRoot: page, paperId: 'p-1', setPaint: paint, setPending: pending })
  return { root: page, layer, spans, evaluate, paint, pending }
}

/** 用例收尾：清选区、页根、页项注册表与 mock 记录 */
export function clearInterleavedPages(): void {
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  usePageItemsStore.getState().clear()
  vi.clearAllMocks()
}
