/** P4b③：只有 React 已提交的跨栏阅读首块可以作为回查目标。存量回退可能
 *  复用同一个元素，不能把元素的 ID 或上次绘制的位置当作本次重锚的证据。 */
import { sameMultiAnchor, type Annotation } from '@shared/models/annotation'
import { readSelectionPage } from '../interact/selection-page-context'
import { fullTextOf } from './annotation-anchor'
import { partsInPlace } from './anchor-multi-verify'
import { reconcileItemsWithDom } from './pdf-item-offsets'
import type { PageItemEntry } from './page-items.store'

export interface ColumnOrigin {
  instanceId: string | undefined
  pageRoot: HTMLElement
  textLayer: HTMLElement
  entry: PageItemEntry
  row: Annotation
}

const starts = new WeakMap<HTMLElement, ColumnOrigin>()

/** ref 在回退、替换和卸载时收到 null；先撤掉上次提交的来源。 */
export function columnStartRef(origin: ColumnOrigin): (block: HTMLElement | null) => void {
  let mounted: HTMLElement | null = null
  return block => {
    if (mounted) starts.delete(mounted)
    if (block) starts.set(block, origin)
    mounted = block
  }
}

export function isCurrentColumnStart(
  block: HTMLElement, root: HTMLElement, instanceId: string | undefined, row: Annotation
): boolean {
  const origin = starts.get(block)
  if (!origin || !instanceId || instanceId !== origin.instanceId || origin.pageRoot !== root ||
    origin.row.id !== row.id || origin.row.paperId !== row.paperId || origin.row.page !== row.page ||
    row.multiAnchor?.version !== 2 || !sameMultiAnchor(origin.row.multiAnchor, row.multiAnchor)) return false
  const { textLayer, entry } = origin
  if (root.querySelector('.textLayer') !== textLayer || readSelectionPage(textLayer)?.entry !== entry) return false
  // 文字节点可先于下一帧重锚改变。等待和定位前均以当前页全文逐段核实。
  const text = fullTextOf(textLayer)
  return reconcileItemsWithDom(entry.text.items, text) && partsInPlace(text, row.multiAnchor) !== null
}
