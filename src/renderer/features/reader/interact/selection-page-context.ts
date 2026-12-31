/** P1：ReaderPageView 按阅读实例重挂文档子树。用该子树内的实际文字层和页项
 *  定位当前页，不用路径或最近激活的文献。无页项时仍允许既有的 DOM 显示回退。 */
import { usePageItemsStore, type PageItemEntry } from '../anchors/page-items.store'
import { closestPageRoot, pageIndexOf } from './selection-geometry'

export interface SelectionPageContext {
  layer: HTMLElement
  pageNo: number
  entry: PageItemEntry | undefined
}

function pageOf(layer: HTMLElement): SelectionPageContext | null {
  const root = closestPageRoot(layer)
  const pageNo = root === null ? null : pageIndexOf(root)
  if (pageNo === null) return null
  return { layer, pageNo, entry: usePageItemsStore.getState().pages[pageNo + 1] }
}

/** PDF.js 可在完成前写入 span。只暂停读取，不改变鼠标命中：未就绪层和
 *  无块页仍须由拖选控制器拒绝按下和配对的松手（INV-142）。 */
const pendingLayers = new WeakSet<HTMLElement>()

/** PDF.js 写完最后一个 span 后才报告完成，不保证再触发 DOM 观察器。 */
export const PAGE_TEXT_READY = 'reader-page-text-ready'

/** 完成回调只放行本次页项对应的容器，不通过页号查找新容器。 */
export function beginPageText(layer: HTMLElement): () => void {
  const entry = pageOf(layer)?.entry
  pendingLayers.add(layer)
  return () => {
    if (pageOf(layer)?.entry === entry && pendingLayers.delete(layer)) {
      layer.dispatchEvent(new Event(PAGE_TEXT_READY))
    }
  }
}

export function readSelectionPage(layer: HTMLElement): SelectionPageContext | null {
  if (!layer.isConnected || pendingLayers.has(layer)) return null
  return pageOf(layer)
}
