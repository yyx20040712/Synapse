/**
 * [F-VISFB-53CI-02] selection-effective-range —— eff 边界与原段读取域件（自
 * selection-evaluate 拆出——行数闸门拆件；行为面经 selection-evaluate.test
 * 六形态恒等锚+组件级同源锚锁）。
 *
 * ── 行为层 ──
 * - docOrderPair：eff 边界文档序定序纯函数（含包含形态 Range 点对点比较）——
 *   自 selection-evaluate 净迁移零语义变（W-4 回炉单测消费面经 selection-evaluate
 *   re-export 保持）。
 * - effectiveRangeOf：snapVisualBoundary 末行下方吸附（双侧，null=原始边界
 *   fallback）→docOrderPair 文档序定序→Range。快帧与 settle/mouseup 全量锚定
 *   同消费=快慢边界同源单源（净迁移零语义变）。
 * - normalizedOffsetsOf（A1 区间推导同源）：预览、复制与 rangeToAnchor 共用
 *   rangeOffsets，对同一 effRange 的起止边界各做一次空白吸附和偏移计算，
 *   退化或探测失败返回 null。三条路径都不消费已经吸附过的区间，避免重复处理。
 *   **等价链=构造性等价，不依幂等性**（探针形态族锚=selection-evaluate.test
 *   「A1 区间推导同源」）。
 * - [P3·§4.1] 同一可复用输入只用一种身份 RangeIdentity：本次挂载的实际页根域、
 *   选区所在页盒、就绪文字层、页号、页项条目与原生两端签名；identityMatches
 *   为范围、画面与候选判定共用的唯一换代/失效判据（不分叉）。生命周期：
 *   未算→仅范围（先复制）→求解并画→工具条已落定；真实清空、跨页、离页、
 *   未就绪或脱离本挂载时由评估侧一并释放旧范围与结果；Escape 不清；正常首帧
 *   复用前不清先复制的范围。
 * - [P3·§4.1] 原段计算同一入口：solveRangeOf 只求范围（全文→eff 边界→归一化
 *   偏移→判栏分段），只读复制（selectionText）与统一求解（selection-result）
 *   都经它取原段；几何在画与落定时另补。computeRangeRecord=入口的内层现算步
 *   （未接线/未就绪等无法成立身份的调用同一链条现算，不借用记录也不持有）。
 *   记录只含原段文字域（不含页项几何、不含工具条数据，也不预制作包围全文
 *   引文——连续锚在消费时一次截取）。
 * - [P3·§4.1] 挂载期持有（SelectionScope）：wireSelectionEvents 挂载注册、
 *   dispose 释放；只持最近一笔记录。selectionText 在同页 PDF 两端确实在层内
 *   时一律经 readSelectionPage 判就绪（挂载盒可异于所在页——不加包含关系）：
 *   未就绪直接空串（未判栏的原串不外借、不产生任何范围计算）；已就绪统一走
 *   solveRangeOf——接线挂载期经身份唯一判据复用/登记最近原段，未接线同一
 *   链条现算不驻留；非 PDF 与真跨页复制保持浏览器原生文字。
 * - 性能面（⑤d 预算）：markerAt 未命中=O(span 文本)（与 snapVisualBoundary 现状
 *   同构——命中才 O(页) 行聚类）；快路单帧 <10ms 约束保持。
 *
 * ── 接口层 ──
 * - export docOrderPair/effectiveRangeOf/normalizedOffsetsOf；domText 可选参=
 *   调用方已算全文时传入防重复 join；缺省内部 fullTextOf。
 * - export interface RangeIdentity/RangeRecord/SelectionScope/SelectionScopeHandle、
 *   identityMatches/rangeIdentityOf/solveRangeOf/computeRangeRecord、
 *   registerSelectionScope/activeSelectionScope。
 * - export selectionText（ReaderShortcuts Ctrl+C 消费——跨页/非 PDF 层返回
 *   原生文字，同页滤空为空串，不退回原生）。
 *
 * ── 架构层 ──
 * - 依赖单向：本件→anchor-blank-snap（snapVisualBoundary）/anchor-serialize
 *   （rangeOffsets）/annotation-anchor（fullTextOf）/page-items.store（页项
 *   条目读数）/selection-geometry（页盒遍历）/selection-page-context（就绪层
 *   读取）/selection-reading-order（判栏分段）/selection-drag-controller
 *   （canonical signature 单源——禁第二套签名）——interact→anchors 既有方向，
 *   零环；纯函数零 React 依赖。
 * - tests/unit/renderer/selection-evaluate.test.tsx（六形态恒等+组件级同源锚）+
 *   selection-result.test.tsx（复制复用/换代/清空/重挂计数面）+
 *   reader-shortcuts.test.tsx（UI04 复制入口）。
 */
import { fullTextOf } from '../anchors/annotation-anchor'
import type { TextInterval } from '../anchors/geometry-types'
import { rangeOffsets } from '../anchors/anchor-serialize'
import { snapVisualBoundary } from '../anchors/anchor-blank-snap'
import type { PageItemEntry } from '../anchors/page-items.store'
import { canonicalSignatureEquals, canonicalSignatureOf, type CanonicalSignature } from './selection-drag-controller'
import { closestPageRoot, pageIndexOf } from './selection-geometry'
import { readSelectionPage, type SelectionPageContext } from './selection-page-context'
import { disjointSelection } from './selection-reading-order'
import { copyTextOf } from './selection-copy-text'
import { readPageLayout } from './selection-page-layout'
import { flowRangeOf } from './selection-flow-range'
import { createSelectionIntent, type SelectionIntent } from './selection-intent'

/** [F-RDR-01 A] eff 边界文档序定序：anchor/focus 无向（snapVisualBoundary 双侧
 *  同钳位目标），而 probe 探测位 start/end 有向（文档序）——映回文档序
 *  （无吸附时与 range.start/end 同源同值=行为零变）。[W-4 回炉③] 包含关系
 *  （元素槽位边界 vs 其后代文本节点）compareDocumentPosition 只定节点树序
 *  不定槽位（祖先恒「先于」后代，槽位实际可在后代之后）——该形态经
 *  Range.compareBoundaryPoints 点对点精确比较；非包含态 FOLLOWING/PRECEDING
 *  即文档序（规范语义），同节点按 offset。导出面=W-4 回炉单测消费
 *  （纯函数域件，几何域函数导出同 selection-geometry 先例） */
export function docOrderPair(
  a: { node: Node; offset: number },
  b: { node: Node; offset: number }
): [{ node: Node; offset: number }, { node: Node; offset: number }] {
  if (a.node === b.node) {
    return a.offset <= b.offset ? [a, b] : [b, a]
  }
  const pos = a.node.compareDocumentPosition(b.node)
  if ((pos & (Node.DOCUMENT_POSITION_CONTAINS | Node.DOCUMENT_POSITION_CONTAINED_BY)) === 0) {
    return (pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ? [a, b] : [b, a]
  }
  // 包含形态：节点树序不定槽位——Range 点对点比较（jsdom/Chromium 同语义）
  const pa = document.createRange()
  pa.setStart(a.node, a.offset)
  pa.setEnd(a.node, a.offset)
  const pb = document.createRange()
  pb.setStart(b.node, b.offset)
  pb.setEnd(b.node, b.offset)
  return pa.compareBoundaryPoints(Range.START_TO_START, pb) <= 0 ? [a, b] : [b, a]
}

/** [F-VISFB-53] 统一快慢 effective boundary 的 eff 边界 Range（两路共用单源）：
 *  snapVisualBoundary 末行下方吸附（双侧，null=原始边界 fallback）→
 *  docOrderPair 文档序定序 → Range。visual 快路径与 settle/mouseup 全量锚定
 *  同消费本函数——快慢边界同源=闪烁根治主面（d1 归因：回退 DOM 家族+校准
 *  时机双几何交替——乱序 transform 形态下 raw 边界把行尾解到次行行首） */
export function effectiveRangeOf(sel: Selection): Range {
  const aSnap = snapVisualBoundary(sel.anchorNode!, sel.anchorOffset, 'anchor')
  const fSnap = snapVisualBoundary(sel.focusNode!, sel.focusOffset, 'focus')
  const effAnchor = aSnap ?? { node: sel.anchorNode!, offset: sel.anchorOffset }
  const effFocus = fSnap ?? { node: sel.focusNode!, offset: sel.focusOffset }
  const [startB, endB] = docOrderPair(effAnchor, effFocus)
  const range = document.createRange()
  range.setStart(startB.node, startB.offset)
  range.setEnd(endB.node, endB.offset)
  return range
}

/** [F-VISFB-53CI-02 A1] 预览与保存共用区间计算。复用调用方已对账的页全文，
 *  避免每帧重复拼接。空选区在吸附前返回，不能产生无对应引文的灰块。 */
export function normalizedOffsetsOf(textLayer: HTMLElement, effRange: Range, domText?: string): { start: number; end: number } | null {
  return rangeOffsets(textLayer, effRange, (domText ?? fullTextOf(textLayer)).length)
}

/** [P3·§4.1] 同一可复用输入的唯一身份：本次挂载的实际页根域（mountRoot）、
 *  选区所在页盒（root）、就绪文字层、页号、页项条目与原生两端签名。范围
 *  记录、求解状态与候选归属共用本身份与 identityMatches——换代与失效判据
 *  不分叉 */
export interface RangeIdentity {
  sig: CanonicalSignature
  intent: SelectionIntent | null
  mountRoot: HTMLElement
  root: HTMLElement
  layer: HTMLElement
  pageNo: number
  entry: PageItemEntry | undefined
}

/** 身份匹配：范围复用、画面复用与候选保留的唯一判据 */
export function identityMatches(a: RangeIdentity, b: RangeIdentity): boolean {
  return a.intent === b.intent && canonicalSignatureEquals(a.sig, b.sig)
    && a.mountRoot === b.mountRoot && a.root === b.root
    && a.layer === b.layer && a.pageNo === b.pageNo && a.entry === b.entry
}

/** 原块只认原生端点；接续还须同一 Range、同一次版面以及相同的逻辑端点。 */
export function rangeIdentityOf(
  mountRoot: HTMLElement, page: SelectionPageContext, sel: Selection, scope: SelectionScope | null
): RangeIdentity | null {
  const sig = canonicalSignatureOf(sel)
  if (sig === null) return null
  return {
    sig,
    intent: scope?.intent.current(sel, page, sig) ?? null,
    mountRoot,
    root: closestPageRoot(page.layer) ?? mountRoot,
    layer: page.layer,
    pageNo: page.pageNo,
    entry: page.entry
  }
}

/** 一次原段求解的记录：身份+归一化偏移、同栏分段与页内全文。只有原段文字域，
 *  不含页项几何、不含工具条数据，不预制作包围全文引文 */
export type RangeRecord = RangeIdentity & (
  | { kind: 'empty' | 'unresolved' }
  | { kind: 'range'; offsets: TextInterval; parts: TextInterval[] | null; columnBreak?: number; text: string }
)

/** 阅读器挂载期的原段持有域（wireSelectionEvents 注册/释放；只在当前阅读器
 *  挂载期持有最近一笔） */
export interface SelectionScope {
  pageRoot: HTMLElement
  intent: ReturnType<typeof createSelectionIntent>
  record: RangeRecord | null
}

export interface SelectionScopeHandle {
  /** 注册的持有域本体（evaluate 经 ctx 共用同一对象） */
  readonly scope: SelectionScope
  /** 挂载卸载——注销并清空 */
  release(): void
}

let activeScope: SelectionScope | null = null

/** wireSelectionEvents 挂载时注册当前阅读器的原段持有域；dispose 释放 */
export function registerSelectionScope(pageRoot: HTMLElement): SelectionScopeHandle {
  const scope: SelectionScope = { pageRoot, intent: createSelectionIntent(), record: null }
  activeScope = scope
  return {
    scope,
    release(): void {
      scope.intent.clear()
      scope.record = null
      if (activeScope === scope) activeScope = null
    }
  }
}

/** 当前挂载的原段持有域读取（模块内消费；无=未接线） */
function activeSelectionScope(): SelectionScope | null {
  return activeScope
}

/** P5：两条取字规则互斥。已授权时先按逻辑端点求原段，空和缺证都不能退回原生范围。
 *  未授权时沿用 P3 的全文→eff 边界→归一化偏移→判栏分段，不含几何，不预制作锚文本。 */
function computeRangeRecord(sel: Selection, identity: RangeIdentity): RangeRecord | null {
  const { intent, layer } = identity
  if (intent !== null) {
    const result = flowRangeOf(intent.reading, intent.anchor, intent.focus)
    if (result.kind !== 'slice') return { ...identity, kind: result.kind }
    const parts = [...result.slice.parts]
    const { columnBreak } = result.slice
    // 单栏项几何以首尾为扫描界。双栏没有共同的扫描界，顶层位置只取阅读首段。
    const offsets = columnBreak === undefined ? { start: parts[0]!.start, end: parts.at(-1)!.end } : parts[0]!
    return { ...identity, ...result.slice, kind: 'range', offsets, parts, text: fullTextOf(layer) }
  }
  const text = fullTextOf(layer)
  const effRange = effectiveRangeOf(sel)
  const offsets = normalizedOffsetsOf(layer, effRange, text)
  if (offsets === null) return null
  const parts = disjointSelection(layer, effRange, offsets)
  return { ...identity, kind: 'range', offsets, parts, text }
}

/** [P3·§4.1] 共享原段入口：身份命中的挂载记录直接复用，否则现算并登记
 *  （scope=null=未接线：同一链条现算，不驻留）。只读复制与统一求解共用本入口 */
export function solveRangeOf(sel: Selection, identity: RangeIdentity, scope: SelectionScope | null): RangeRecord | null {
  const cached = scope?.record ?? null
  if (cached !== null && identityMatches(cached, identity)) return cached
  const record = computeRangeRecord(sel, identity)
  if (record !== null && scope !== null) scope.record = record
  return record
}

/** [UI04] 原串按阅读顺序直接拼接，仅写剪贴板时按 D7 处理行界。
 *  复制只读取当前选区，不依赖工具条是否已出现、不读 pending。跨页和
 *  非 PDF 选区仍由浏览器提供文字；读取不改变原生选区或标注的保存资格。
 *  [P3] 同页 PDF 两端确实在层内时一律经 readSelectionPage 判就绪（挂载盒可异
 *  于所在页——不加包含关系）：未就绪直接空串（未判栏的原串不外借，对栏文字
 *  不得混入复制，也不产生任何范围计算）；已就绪统一走共享原段入口——接线
 *  挂载期复用/登记最近原段（首帧前松手、Escape 收条后仍能复制这一次的原段），
 *  未接线同一链条现算不驻留。同页滤空=空串，不退回原生文字。 */
export function selectionText(sel: Selection, output: 'raw' | 'clipboard' = 'raw'): string {
  const scope = activeSelectionScope()
  const root = closestPageRoot(sel.anchorNode)
  const layer = root?.querySelector<HTMLElement>('.textLayer')
  if (!root || pageIndexOf(root) === null || root !== closestPageRoot(sel.focusNode)
    || !layer?.contains(sel.anchorNode) || !layer.contains(sel.focusNode)) {
    scope?.intent.clear()
    return sel.rangeCount === 0 || sel.isCollapsed ? '' : sel.toString()
  }
  const page = readSelectionPage(layer)
  const identity = page && rangeIdentityOf(scope?.pageRoot ?? root, page, sel, scope)
  if (!identity) {
    scope?.intent.clear()
    return ''
  }
  if (sel.isCollapsed && !identity.intent) return ''
  const record = solveRangeOf(sel, identity, scope)
  if (record === null) return sel.toString()
  if (record.kind !== 'range') return ''
  const parts = record.parts ?? [record.offsets]
  const raw = parts.map(({ start, end }) => record.text.slice(start, end)).join('')
  if (output === 'raw' || !raw) return raw
  return copyTextOf(raw, parts, record.columnBreak, record.intent?.reading ?? readPageLayout(layer))
}
