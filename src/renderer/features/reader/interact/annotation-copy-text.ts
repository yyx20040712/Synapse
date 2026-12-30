import type { Annotation } from '@shared/models/annotation'
import { partsInPlace } from '../anchors/anchor-multi-verify'
import { verifyQuote } from '../anchors/anchor-serialize'
import { fullTextOf } from '../anchors/annotation-anchor'
import { copyTextOf } from './selection-copy-text'
import { readPageLayout } from './selection-page-layout'

/** D7：只借原位的版面，不按引文搜索另一处，也不用显示矩形推测文字。 */
export function annotationCopyText(layer: HTMLElement, row: Annotation): string {
  const { quoteText: quote, startOffset: start, endOffset: end, multiAnchor } = row
  if (multiAnchor) {
    const parts = partsInPlace(fullTextOf(layer), multiAnchor)
    if (!parts) return quote
    const columnBreak = multiAnchor.version === 2 ? multiAnchor.columnBreak : undefined
    return copyTextOf(quote, parts, columnBreak, readPageLayout(layer))
  }
  const selector = { start, quote, prefix: row.prefixText, suffix: row.suffixText }
  if (end - start !== quote.length || verifyQuote(layer, selector, true) === null) return quote
  return copyTextOf(quote, [{ start, end }], undefined, readPageLayout(layer))
}
