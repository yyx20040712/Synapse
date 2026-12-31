/**
 * [P5 §3 实字证据] selection-text-hit —— 按下/移动的实字命中核验（读序手势的
 * 唯一资格面。docs/superpowers/plans/2026-12-28-pdf-selection.md §3「实字证据」：
 * 按下和切换成员时，先核本次事件所在页层、当前指针与成员实框的横纵范围，再用
 * 同一文字节点的字符边界和相邻非空白字形盒核对。）
 *
 * ── 行为层 ──
 * - textHitOf(reading, textLayer, point, authorizedBlockId?)：视口实际点 →
 *   TextHit | null。核验链任一不过即 null（无资格——原块规则继续，不新增接续
 *   资格；投影、行中线探测、原生焦点都不经此面）：
 *   ①页层：按当前层原点（boxOf 现读——滚动随读）换算层内坐标；
 *     document.caretRangeFromPoint 解析实际点的同一 Text 边界（UTF-16）；
 *     原生缺失或解析到非 Text 容器（元素槽位）即 null。
 *   ②同层原框：本次 Text→原框索引（按同一次 PageLayoutReading 只建一次，
 *     WeakMap 随页层回收）反查命中盒；节点不在本页层即 null（其它层）。
 *   ③实框内含点：实际点严格位于原框内（开区间——行盒外边缘、行隙、字隙、
 *     贴邻槽位吸附一律不算）。
 *   ④成员资格：pageFlowOf(reading).memberOfBox 反查逻辑成员——独立图注/标题/
 *     未分解块查不到即 null（不成为正文端点）；authorizedBlockId 给定时（按下
 *     路径）还须命中所属已授权块的成员。
 *   ⑤相邻实字字形：边界两侧相邻字符中非空白者的短 Range 盒横纵含实际点——
 *     两侧皆空白（长 span 内空格）或字形盒与点仅横向同位（异行）即 null。
 * - 命中返回成员+原框+caret 边界偏移；offset=caret.startOffset（节点内
 *   UTF-16；原框跨度覆盖节点全文，即框内局部偏移，与 FlowRangeEndpoint 同
 *   口径）。逐次只做 O(1) 反查与 1–2 次短 Range 量测，不扫全页、不重跑分栏
 *   （复用 pageFlowOf 的板块缓存）、不读原生选区。
 *
 * ── 接口层 ──
 * - export interface TextHit / export function textHitOf。
 *
 * ── 架构层 ──
 * - 依赖单向：本件→selection-flow（pageFlowOf/memberOfBox）→selection-page-
 *   layout（类型）、anchors/anchor-blank-snap（boxOf 层原点现读）、selection-
 *   column-layout（类型）。纯查询零 DOM 写；索引缓存=生命周期层唯一模块状态
 *   （WeakMap，键=同一次读取）。
 * - 测试=tests/unit/renderer/selection-text-hit.test.ts（真实 jsdom Text+实际
 *   坐标边界/字符宽度量测桩）+selection-cross-column.test.ts（手势级）。
 */
import { boxOf } from '../anchors/anchor-blank-snap'
import { pageFlowOf, type FlowMember } from './selection-flow'
import type { LineBox } from './selection-column-layout'
import type { PageLayoutReading } from './selection-page-layout'

/** 实字命中证据：逻辑成员+命中原框+caret 边界（框内 UTF-16 偏移） */
export interface TextHit {
  readonly member: FlowMember
  readonly box: LineBox
  readonly offset: number
}

/** Text→原框索引（同一次读取只建一次；弱键随页层回收） */
const boxIndexCache = new WeakMap<PageLayoutReading, Map<Text, LineBox>>()

function boxIndexOf(reading: PageLayoutReading): Map<Text, LineBox> {
  let index = boxIndexCache.get(reading)
  if (index === undefined) {
    index = new Map<Text, LineBox>()
    for (const item of reading.items) index.set(item.text, item.box)
    boxIndexCache.set(reading, index)
  }
  return index
}

/** 边界相邻字符的短 Range 盒（换算层内后）横纵含点。越界或空白字=无候选 */
function glyphContainsPoint(
  node: Text,
  index: number,
  origin: { left: number; top: number },
  px: number,
  py: number
): boolean {
  const ch = node.data[index]
  if (index < 0 || ch === undefined || /\s/.test(ch)) return false
  const range = document.createRange()
  range.setStart(node, index)
  range.setEnd(node, index + 1)
  const rect = range.getBoundingClientRect()
  const x = rect.left - origin.left
  const y = rect.top - origin.top
  return px >= x && px <= x + rect.width && py >= y && py <= y + rect.height
}

/**
 * 实字命中核验（①–⑤）。按下传已授权块 id（authorizeBlockPoint 唯一授权入口
 * 的下游核验）；移动命中不传——跨成员资格由手势状态核板块归属。
 */
export function textHitOf(
  reading: PageLayoutReading,
  textLayer: HTMLElement,
  point: { readonly clientX: number; readonly clientY: number },
  authorizedBlockId?: number
): TextHit | null {
  // ①页层：原点现读（滚动随读）+ caretRangeFromPoint 同一 Text 边界
  const layerBox = boxOf(textLayer)
  if (layerBox === null) return null
  const caretFromPoint = (document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }).caretRangeFromPoint
  if (typeof caretFromPoint !== 'function') return null
  const caret = caretFromPoint.call(document, point.clientX, point.clientY)
  if (caret === null || caret.startContainer.nodeType !== Node.TEXT_NODE) return null
  const node = caret.startContainer as Text
  // ②同层原框（Text→原框索引只建一次）
  const box = boxIndexOf(reading).get(node)
  if (box === undefined) return null
  // ③实框内严格含点（开区间——外边缘/行隙/字隙/贴邻吸附不算）
  const px = point.clientX - layerBox.left
  const py = point.clientY - layerBox.top
  if (!(px > box.x && px < box.x + box.w && py > box.y && py < box.y + box.h)) return null
  // ④成员资格（独立/不明/未分解查不到；按下还须命中已授权块所属成员）
  const member = pageFlowOf(reading).memberOfBox.get(box)
  if (member === undefined) return null
  if (authorizedBlockId !== undefined && member.blockId !== authorizedBlockId) return null
  // ⑤相邻非空白字短 Range 盒横纵含点（两侧皆空白/仅横向同位不算）
  const origin = { left: layerBox.left, top: layerBox.top }
  const offset = caret.startOffset
  if (!glyphContainsPoint(node, offset, origin, px, py)
    && !glyphContainsPoint(node, offset - 1, origin, px, py)) return null
  return { member, box, offset }
}
