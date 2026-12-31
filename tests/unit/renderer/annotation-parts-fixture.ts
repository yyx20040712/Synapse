/**
 * 多段标注重开与回跳的私用夹具（annotation-parts-*.test.* 共用）。
 *
 * 页内文字固定为「甲X乙Y丙」：甲、乙、丙在左栏三行，X、Y 在右栏两行。多段标注取
 * tests/utils/annotation-parts.ts 的 multiInput()：各段为甲[0,1)、乙[2,3)、丙[4,5)，
 * 顶层引文是各段直接拼接的「甲乙丙」。需要「同页碰巧有连续同文」时在页尾追加一项
 * 「甲乙丙」（页内偏移 5..8，右栏第四行）：拼接引文在原位并不连续，只在这里连续。
 *
 * 页盒 612×792、rotate 0、scale 1；项字号 10、ascent 0.8，每字宽 10。项盒顶 =
 * 792 − 基线 y − 8，归一化为 x/612、y/792。PART_RECTS 与 COINCIDENCE_RECT 由这些
 * 坐标手算，不经被测代码回填。
 *
 * 分字规则：前五字各占一项（文字层里各一个 span），第六字起并成页尾一项（一个 span）。
 */
import type { Annotation, AnnotationRect, MultiAnchor } from '../../../src/shared/models/annotation'
import type { PageItemEntry } from '../../../src/renderer/features/reader/anchors/page-items.store'
import type { PdfTextItem } from '../../../src/renderer/features/reader/anchors/geometry-types'
import type { StubBox } from '../../utils/geometry'
import { mkText } from '../../utils/factories'
import { multiInput } from '../../utils/annotation-parts'

export const SOURCE_TEXT = '甲X乙Y丙'
/** 同页碰巧有连续同文：页尾多出一次「甲乙丙」。 */
export const WITH_TAIL = `${SOURCE_TEXT}甲乙丙`
/** 失配页（均带页尾连续同文）：丙位换成 Z；甲、乙之间混入 Q。 */
export const MISMATCH_PAGES: ReadonlyArray<readonly [string, string]> = [
  ['丙位换成 Z', '甲X乙YZ甲乙丙'],
  ['甲乙之间混入 Q', '甲XQ乙Y丙甲乙丙']
]

/** 前五字的基线 (x, y)：左栏三行与右栏两行交错。 */
const SLOTS: ReadonlyArray<readonly [number, number]> = [[72, 700], [312, 700], [72, 672], [312, 672], [72, 644]]
const TAIL_SLOT = { x: 312, baseline: 616 }
const CHAR_WIDTH = 10
const FONT_SIZE = 10
const ASCENT_PX = 8

function piecesOf(text: string): string[] {
  const head = Array.from(text.slice(0, 5))
  const tail = text.slice(5)
  return tail.length === 0 ? head : [...head, tail]
}

function slotOf(index: number, piece: string): { x: number; baseline: number; width: number } {
  if (index < SLOTS.length) {
    const [x, baseline] = SLOTS[index]!
    return { x, baseline, width: CHAR_WIDTH }
  }
  return { x: TAIL_SLOT.x, baseline: TAIL_SLOT.baseline, width: CHAR_WIDTH * piece.length }
}

export function itemsOf(text: string): PdfTextItem[] {
  return piecesOf(text).map((piece, index) => {
    const { x, baseline, width } = slotOf(index, piece)
    return { str: piece, dir: 'ltr', width, height: FONT_SIZE, transform: [FONT_SIZE, 0, 0, FONT_SIZE, x, baseline], fontName: 'g1', hasEOL: false }
  })
}

export function entryOf(text: string): PageItemEntry {
  return { page: 1, text: mkText(itemsOf(text)), geometry: { rotate: 0, view: [0, 0, 612, 792] }, box: { w: 612, h: 792 } }
}

export function textLayerOf(text: string): HTMLElement {
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  for (const piece of piecesOf(text)) {
    const span = document.createElement('span')
    span.textContent = piece
    layer.appendChild(span)
  }
  return layer
}

/** 页盒 data-page-root=页号（1 基），内含文字层；不挂到文档。 */
export function pageRootOf(text: string, pageNo = 1): HTMLElement {
  const root = document.createElement('div')
  root.setAttribute('data-page-root', String(pageNo))
  root.appendChild(textLayerOf(text))
  return root
}

/** 挂到 body 的页盒。 */
export function mountPageRoot(text: string, pageNo = 1): HTMLElement {
  const root = pageRootOf(text, pageNo)
  document.body.appendChild(root)
  return root
}

/** 目标页内某标注的色块替身（AnnotationLayer 色块的 data-annotation-id 锚）。 */
export function mountBlock(pageRoot: HTMLElement, id: string): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('data-annotation-id', id)
  pageRoot.appendChild(el)
  return el
}

/** DOM 回退链的量测材料（交给 stubElementRects）：文字层盒=页盒，各 span 盒=同位置项盒（视口原点与页盒原点重合）。 */
export function spanBoxMap(text: string, layer: HTMLElement): Map<Element, StubBox> {
  const boxes: Map<Element, StubBox> = new Map([[layer, { x: 0, y: 0, width: 612, height: 792 }]])
  Array.from(layer.querySelectorAll('span')).forEach((span, index) => {
    const piece = piecesOf(text)[index]
    if (piece === undefined) return
    const { x, baseline, width } = slotOf(index, piece)
    boxes.set(span, { x, y: 792 - baseline - ASCENT_PX, width, height: FONT_SIZE })
  })
  return boxes
}

/** 甲、乙、丙 的项盒顶（px）：792−700−8、792−672−8、792−644−8。 */
export const PART_TOPS = [84, 112, 140]
/** 甲、乙、丙 三段的归一化矩形：x=72/612，宽 10、高 10。 */
export const PART_RECTS: AnnotationRect[] = PART_TOPS.map((top) => ({ page: 0, x: 72 / 612, y: top / 792, w: 10 / 612, h: 10 / 792 }))
/** 页尾「甲乙丙」一项的归一化矩形：x=312/612，盒顶 792−616−8=168，宽 30。 */
export const COINCIDENCE_RECT: AnnotationRect = { page: 0, x: 312 / 612, y: 168 / 792, w: 30 / 612, h: 10 / 792 }

/** 矩形比较键（6 位小数——并块算出的宽与直接相除可能差末位）。 */
export function rectKey(r: AnnotationRect): string {
  return [r.x, r.y, r.w, r.h].map((v) => v.toFixed(6)).join(',')
}
export const PART_KEYS: string[] = PART_RECTS.map(rectKey)
export const COINCIDENCE_KEY = rectKey(COINCIDENCE_RECT)

/** 色块内联百分比（渲染面）。存量矩形的 x=0.1。 */
export const PART_LEFT_PCT = (72 / 612) * 100
export const TAIL_LEFT_PCT = (312 / 612) * 100
export const TAIL_WIDTH_PCT = (30 / 612) * 100
export const STORED_LEFT_PCT = 10

export function blockBox(el: Element): { left: number; top: number; width: number; height: number } {
  const style = (el as HTMLElement).style
  return { left: parseFloat(style.left), top: parseFloat(style.top), width: parseFloat(style.width), height: parseFloat(style.height) }
}

/** 色块是否落在页尾连续同文上（left 与 width 同为页尾一项）。X、Y 的 left 相同但宽 10/612，不会命中。 */
export function onTail(box: { left: number; width: number }): boolean {
  return Math.abs(box.left - TAIL_LEFT_PCT) < 0.05 && Math.abs(box.width - TAIL_WIDTH_PCT) < 0.05
}

const STAMP = '2026-12-23T00:00:00.000Z'

function requiredParts(): MultiAnchor {
  const { multiAnchor } = multiInput()
  if (multiAnchor === undefined) throw new Error('multiInput() 夹具缺 multiAnchor')
  return multiAnchor
}

/** multiInput() 的各段（甲、乙、丙）。 */
export const PARTS: MultiAnchor = requiredParts()

const ANCHOR_BODY = { quoteText: '甲乙丙', prefixText: '', suffixText: 'X乙Y丙', anchorPage: 0, multiAnchor: PARTS }
/** 阅读器片段、课题历史与总线请求的多段锚：另带首段起点 startOffset（anchorPage=行的 0 基页）。 */
export const MULTI_ANCHOR = { ...ANCHOR_BODY, startOffset: 0 }
/** 图侧片段跳转的多段锚：侧板载荷历来不带 startOffset，只多 multiAnchor。 */
export const SIDE_ANCHOR = ANCHOR_BODY

/** 多段标注行：锚字段取 multiInput()，补 id、篇与时间戳。 */
export function multiRow(id = 'm1', paperId = 'p-1'): Annotation {
  return { ...multiInput(), id, paperId, createdAt: STAMP, updatedAt: STAMP }
}

/** 单段行：连续引文「甲乙丙」落在页尾 [5,8)，没有 multiAnchor。 */
export function singleRowOnTail(id = 's1', paperId = 'p-1'): Annotation {
  return { ...multiRow(id, paperId), quoteText: '甲乙丙', prefixText: '', suffixText: '', startOffset: 5, endOffset: 8, multiAnchor: undefined }
}

/** 末段改到页尾连续同文的「丙」[7,8)：首段、顶层引文与原行相同，只有最后一段不同。 */
export function rowWithLastPartOnTail(): Annotation {
  const [first, second] = PARTS.parts
  return {
    ...multiRow(),
    multiAnchor: {
      version: 1,
      parts: [first!, second!, { startOffset: 7, endOffset: 8, quoteText: '丙', prefixText: '甲X乙Y丙甲乙', suffixText: '' }]
    }
  }
}
