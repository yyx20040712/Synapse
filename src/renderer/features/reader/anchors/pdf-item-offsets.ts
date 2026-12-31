import type { PdfTextItem, TextInterval } from './geometry-types'

// ── 偏移表（DOM 全文偏移 ↔ 项 str 偏移互转的基石）──

/** 非空串项在文档序拼接中的跨度（半开区间，DOM 全文偏移域——与 collectSpans
 *  同域；index=项数组下标，空串项零宽不入 DOM 故无条目） */
export interface ItemSpan extends TextInterval {
  index: number
}

/** 项文本拼接偏移表：剔空串项（取证 A3 前提）逐项累计 str.length */
export function buildItemOffsets(items: PdfTextItem[]): { spans: ItemSpan[]; total: number } {
  const spans: ItemSpan[] = []
  let cursor = 0
  items.forEach((item, index) => {
    if (item.str.length === 0) return
    const end = cursor + item.str.length
    spans.push({ index, start: cursor, end })
    cursor = end
  })
  return { spans, total: cursor }
}

/** [UI04] 同栏选文可能分布在多个原始区间。沿有序区间单次推进，不为每段重扫整页。
 *  DOM 节点和 PDF 项的切分不必一致，跨过分段边界的项按各自的实际偏移截取。 */
export function forSelectedItems(
  items: PdfTextItem[], parts: readonly TextInterval[], visit: (span: ItemSpan, part: TextInterval, index: number) => void
): void {
  const { spans } = buildItemOffsets(items)
  let cursor = 0
  for (const [index, part] of parts.entries()) {
    while (cursor < spans.length && spans[cursor]!.end <= part.start) cursor++
    for (let i = cursor; i < spans.length && spans[i]!.start < part.end; i++) visit(spans[i]!, part, index)
  }
}

/** 空串项不占偏移；单段、多段和 DOM 对账使用相同的页内文本序。 */
export function itemsTextOf(items: ReadonlyArray<{ str: string }>): string {
  return items.map(it => it.str).join('')
}

/** 偏移对账：剔空串项拼接 === DOM 全文（fullTextOf(textLayer) 产物）——管线
 *  回退判据（失败=项数据与 DOM 失配，DOM 量测链兜底）+ 单测一致性断言锚 */
export function reconcileItemsWithDom(items: PdfTextItem[], domText: string): boolean {
  return itemsTextOf(items) === domText
}
