/**
 * [W8/S4/R13] ensureNodeVisible —— 时间线卡最小滚动（独立可禁用函数；INV-34
 * 程序滚动单容器口径）。仅写传入的 .timeline 越界轴：每轴完全可见→0；前/后越
 * 界→移动到最近边；超大卡覆盖视口不抖（双越界有重叠=0）；整轴在外先露最近
 * 边。不居中、不改 zoom、不动外层 main/body/旁栏/窗口。gBCR 差值折算为
 * scroller 本地 px 时只除其祖先 UI zoom（timeline-zoom 的 u）——内容层
 * transform z 已计入卡 rect，不再除 z；加原 scrollLeft/Top 后分别 clamp 到
 * [0, scrollSize-clientSize]。
 */
import { uiScaleFactor } from './timeline-zoom'

/** 单轴增量（client px）：0=完全可见/超大卡覆盖；负=前越界；正=后越界。 */
function axisDelta(cardStart: number, cardEnd: number, viewStart: number, viewEnd: number): number {
  if (cardStart >= viewStart && cardEnd <= viewEnd) return 0
  if (cardEnd <= viewStart) return cardStart - viewStart // 整轴在前：露最近边（前缘）
  if (cardStart >= viewEnd) return cardEnd - viewEnd // 整轴在后：露最近边（后缘）
  if (cardStart < viewStart && cardEnd > viewEnd) return 0 // 超大卡覆盖视口：不抖
  return cardStart < viewStart ? cardStart - viewStart : cardEnd - viewEnd
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function ensureNodeVisible(scroller: HTMLElement, card: HTMLElement): void {
  const sRect = scroller.getBoundingClientRect()
  const cRect = card.getBoundingClientRect()
  // 真实 client 视口（含 clientLeft/Top、clientWidth/Height——排除滚动条）
  const viewLeft = sRect.left + scroller.clientLeft
  const viewTop = sRect.top + scroller.clientTop
  const u = uiScaleFactor()
  const dx = axisDelta(cRect.left, cRect.right, viewLeft, viewLeft + scroller.clientWidth) / u
  const dy = axisDelta(cRect.top, cRect.bottom, viewTop, viewTop + scroller.clientHeight) / u
  // 只写越界轴；本宿主双轴容器 clamp 到可滚范围（INV-34：不外溢滚动面）
  if (dx !== 0) {
    scroller.scrollLeft = clamp(scroller.scrollLeft + dx, 0, scroller.scrollWidth - scroller.clientWidth)
  }
  if (dy !== 0) {
    scroller.scrollTop = clamp(scroller.scrollTop + dy, 0, scroller.scrollHeight - scroller.clientHeight)
  }
}
