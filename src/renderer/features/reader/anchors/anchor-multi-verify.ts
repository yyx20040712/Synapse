/**
 * anchor-multi-verify —— 多段锚的原位核对域（纯函数，无 DOM）。
 *
 * 行带 multiAnchor 时，重开与回查只认各段在页内文本的原偏移处是否仍是原来的引文
 * 与上下文：某段的引文落在 [startOffset, endOffset)，前文紧接在起点之前，后文紧接
 * 在终点之后。各段全部吻合才算核对通过，任一段不符即整条失配。这里不搜索引文，也
 * 不按相同文字或拼接后的引文重定位：顶层引文是各段直接相接的结果，在原位并不连续，
 * 按它搜索只会落到恰好包含它的另一处。
 *
 * 页内文本由调用方给一次，各段共用：项几何链用 itemsTextOf 拼一次页项文本，DOM 链
 * 用 fullTextOf 读一次文字层，不逐段重扫整页。
 */
import type { MultiAnchor } from '@shared/models/annotation'
import type { TextInterval } from './geometry-types'

/** 各段原位核对：全部吻合按原段数组的阅读顺序返回区间，任一段不符返回 null。 */
export function partsInPlace(text: string, multi: MultiAnchor): TextInterval[] | null {
  const parts: TextInterval[] = []
  for (const part of multi.parts) {
    const start = part.startOffset
    // 前文越出页首时 startsWith 会把负位置当作 0，须先判界
    if (
      start < part.prefixText.length ||
      !text.startsWith(part.prefixText, start - part.prefixText.length) ||
      !text.startsWith(part.quoteText, start) ||
      !text.startsWith(part.suffixText, part.endOffset)
    ) {
      return null
    }
    parts.push({ start, end: part.endOffset })
  }
  return parts
}
