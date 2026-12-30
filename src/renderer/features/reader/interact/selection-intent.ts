/** P5 / INV-58：只有当前手势能给浏览器的 Range 绑定阅读顺序。松手后保留这一次
 *  解释供预览、复制与工具条使用；不从上一次求解的文字或矩形恢复端点。 */
import { canonicalSignatureEquals, canonicalSignatureOf, type CanonicalSignature } from './selection-drag-controller'
import type { FlowRangeEndpoint } from './selection-flow-range'
import { closestPageRoot } from './selection-geometry'
import type { SelectionPageContext } from './selection-page-context'
import { isCurrentLayout, type PageLayoutReading } from './selection-page-layout'

export interface SelectionIntent {
  readonly reading: PageLayoutReading
  readonly anchor: FlowRangeEndpoint
  readonly focus: FlowRangeEndpoint
}

interface Binding extends SelectionIntent {
  root: HTMLElement
  page: SelectionPageContext
  sig: CanonicalSignature
}

function samePoint(a: FlowRangeEndpoint, b: FlowRangeEndpoint): boolean {
  return a.box === b.box && a.offset === b.offset
}

/** 每次挂载只认最后一次绑定。即使外部换回原 Range，也不能再用已失效的解释。 */
export function createSelectionIntent() {
  let active: WeakMap<Range, Binding> | null = null

  function clear(): void {
    active = null
  }

  function current(sel: Selection, page: SelectionPageContext, sig: CanonicalSignature): SelectionIntent | null {
    if (active === null) return null
    const saved = active.get(sel.getRangeAt(0))
    if (saved && saved.page.layer === page.layer && saved.page.pageNo === page.pageNo && saved.page.entry === page.entry
      && canonicalSignatureEquals(saved.sig, sig) && saved.root === closestPageRoot(page.layer)
      && isCurrentLayout(page.layer, saved.reading)) return saved
    clear()
    return null
  }

  function bind(sel: Selection, page: SelectionPageContext, reading: PageLayoutReading,
    anchor: FlowRangeEndpoint, focus: FlowRangeEndpoint): void {
    const sig = canonicalSignatureOf(sel)
    const root = closestPageRoot(page.layer)
    if (!sig || !root || !page.layer.contains(sig.anchorNode) || !page.layer.contains(sig.focusNode)
      || !isCurrentLayout(page.layer, reading)) return clear()
    // 同一次拖动在 selectionchange、绘制前和松手都可能校正。相同逻辑输入沿用同一对象；
    // 反过来，即使浏览器两端和 Range 都没变，只要换了成员或字符，就必须重算。
    const prev = current(sel, page, sig)
    if (prev?.reading === reading && samePoint(prev.anchor, anchor) && samePoint(prev.focus, focus)) return
    active = new WeakMap([[sel.getRangeAt(0), { sig, root, page, reading, anchor, focus }]])
  }

  // 外部清空或替换后，原 Range 可能在下一帧前又被放回。事件到达时即撤销，
  // 不能等到下一次复制或求解才比较两端。
  function discardChanged(sel: Selection | null): boolean {
    if (!active) return false
    const saved = sel?.rangeCount ? active.get(sel.getRangeAt(0)) : undefined
    if (saved && canonicalSignatureEquals(saved.sig, canonicalSignatureOf(sel))) return false
    clear()
    return true
  }

  return { bind, current, clear, discardChanged }
}
