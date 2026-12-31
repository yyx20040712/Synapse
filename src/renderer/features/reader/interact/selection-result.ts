/**
 * [P3·§4 只计算一次选区] selection-result —— 选区统一求解域件。
 *
 * ── 行为层 ──
 * - solveSelection：对同一次选区输入只求一遍。范围段经共享入口
 *   selection-effective-range.solveRangeOf（只读复制同源，可先只求范围），
 *   本件在其上补几何与资格：对账/项几何一次（消费 solveRangeOf 已持全文，
 *   不重读 DOM）、分段锚 partsToAnchor 用现成全文一次构造（纯空白等分段
 *   不合格即 unreliable）、连续锚由文本三元组+项几何直接装配。快帧、停顿、
 *   松手共用这一份结果（替代旧 visual 探针与 evaluateCore 两套求法——
 *   ADR-0019「快慢各自计算」改为「一次求解、分时消费」）。
 * - 零宽盒、归一化失败按空选区处理；同栏过滤为空（两端只夹住对栏）返回
 *   filtered-empty，不画不含已选文字的灰块、不给保存入口、不提示。
 * - 分段路径（含过滤剩一段）只有项几何能逐段落位：partBoxCounts 每段有有效
 *   项盒、rects 非空且锚可构造才 ready；缺证据 unreliable，不走 DOM 包围
 *   回退（包围区间含对栏文字）。
 * - 分组路径 [P4b②/P5]：以范围记录中的 columnBreak 和原段为准。没有接续的
 *   独立几何调用也可提供 args.grouped；两者共用分栏编排
 *   （selection-column-geometry：两组各一次项核心、逐段核文核盒、逐组校准
 *   绑定）；任一组缺可靠材料 unreliable parts，不保存部分几何。ready 带权威
 *   绑定 bound（灰块帧直接整装，不再窗口二次校准）。
 * - 连续路径：项几何健康=ready；几何异常（G2）=unreliable；项几何链缺席
 *   （页项缺失/对账失败/计算异常）=display-only——DOM 量测形状仅显示并告警
 *   （告警单源=itemChainFor），复用同一份全文不重复截取。
 * - P2c 接续在 solveRangeOf 内完成；本件不生成画面或工具条状态；
 *   绘制、待确认锚与提示由 selection-evaluate 按结果装配。rects/bands 仍按
 *   现有消费形状（归一化矩形+行带），分栏绑定面=ready.bound。
 *
 * ── 接口层 ──
 * - export type SelectionSolved：empty / cross-page / page-unavailable /
 *   filtered-empty / unreliable{parts|geometry} / display-only / ready
 *   （ready 直接携带真正的 SelectionAnchor——分段含 multiAnchor、分组含版本 2
 *   组界与 bound，连续带项几何 rects；消费方不再重读 DOM 装配）。
 * - export function solveSelection(args)：args={sel, page, paperId, mountRoot,
 *   scope?, grouped?}——mountRoot=本次挂载实际页根（身份与失效判据的唯一
 *   来源）；grouped=显式分组输入（parts 为阅读序，左组在右组前、组内升序）。
 *
 * ── 架构层 ──
 * - 依赖单向：本件→selection-effective-range（solveRangeOf 共享原段入口）/
 *   selection-item-chain（项几何与告警单源）/anchor-serialize（锚构造）——
 *   零环；纯求解零 React 依赖、零状态写入面（原段登记在共享入口内）。
 * - tests/unit/renderer/selection-result.test.tsx（计数面：范围/归一化/判栏/
 *   对账/几何各一次+复用与换代）+selection-{evaluate,parts,column-endpoints}
 *   既有行为面。
 */
import { anchorFromOffsets, anchorTextOf, partsToAnchor, type SelectionAnchor } from '../anchors/anchor-serialize'
import type { ItemSelectionGeometry } from '../anchors/pdf-item-geometry'
import type { BoundRect, TextInterval } from '../anchors/geometry-types'
import { rangeIdentityOf, solveRangeOf, type RangeIdentity, type SelectionScope } from './selection-effective-range'
import { partsItem, itemChainFor, columnPartsItem } from './selection-item-chain'
import type { SelectionPageContext } from './selection-page-context'

/** 一次求解的结果（§4.1 资格面；绘制与工具条由 selection-evaluate 装配）：
 * - empty：空选区/零宽盒/归一化失败——收层收候选；
 * - cross-page：两端不在同一页盒（守卫在调用方，本件不再判）；
 * - page-unavailable：页层未就绪或无页盒；
 * - filtered-empty：两端只夹住对栏文字，滤空；
 * - unreliable：分段证据不全或锚不可构造（parts）、项几何异常（geometry）
 *   ——不保存，松手提示（文案由消费方按 reason 选择）；
 * - display-only：项几何链缺席，仅按 DOM 量测形状显示（告警已由链内发出）；
 * - ready：可保存——parts 非 null 为同栏分段（含过滤剩一段），null 为连续；
 *   anchor=真正的保存候选形状（分段含 multiAnchor，顶层取首段）；分栏路径带
 *   bound=逐组绑定矩形（渲染单点整装）。 */
export type SelectionSolved =
  | { kind: 'empty' }
  | { kind: 'cross-page' }
  | { kind: 'page-unavailable' }
  | { kind: 'filtered-empty' }
  | { kind: 'unreliable'; reason: 'parts' | 'geometry' }
  | { kind: 'display-only'; anchor: SelectionAnchor }
  | {
      kind: 'ready'
      anchor: SelectionAnchor
      item: ItemSelectionGeometry
      parts: TextInterval[] | null
      /** [P4b②] 分栏路径的权威绑定（与 item.rects 同序同引用；缺省=同栏分段/连续原样）。 */
      bound?: BoundRect[]
      pageNo: number
    }

/** 统一求解：范围段走共享入口（solveRangeOf——复制同源，可复用挂载域记录），
 *  本件补几何与资格。前置=调用方已守卫空选区、跨页与页层未就绪（solveFor），
 *  本件从零宽盒起判。grouped [P4b②]=显式 columnBreak 分组输入（阅读序原段，
 *  在场时取代 record.parts——P5 手势接线后的 flowRangeOf 产物也走同一分支）。 */
export function solveSelection(args: {
  sel: Selection
  page: SelectionPageContext
  paperId: string
  mountRoot: HTMLElement
  scope?: SelectionScope | null
  identity?: RangeIdentity
  grouped?: { parts: TextInterval[]; columnBreak: number } | null
}): SelectionSolved {
  const { sel, page, paperId, mountRoot, scope = null } = args
  const { layer, pageNo } = page
  const identity = args.identity ?? rangeIdentityOf(mountRoot, page, sel, scope)
  if (!identity) return { kind: 'empty' }
  // S6：交错原文可让不同成员的两端同时落在同一数字偏移，不能用原生零盒拒绝。
  if (!identity.intent) {
    const box = sel.getRangeAt(0).getBoundingClientRect()
    if (box.width === 0 && box.height === 0) return { kind: 'empty' }
  }
  const record = solveRangeOf(sel, identity, scope)
  if (record === null || record.kind === 'empty') return { kind: 'empty' }
  if (record.kind !== 'range') return { kind: 'unreliable', reason: 'parts' }
  // [P4b②] 显式分组：两组各一次项核心、逐段核盒、逐组校准绑定；任一组缺
  // 可靠材料 unreliable parts（不保存部分几何，不走 DOM 包围回退）
  const grouped = record.columnBreak === undefined ? args.grouped : { parts: record.parts!, columnBreak: record.columnBreak }
  if (grouped) {
    const { parts, columnBreak } = grouped
    const item = columnPartsItem(page, paperId, parts, columnBreak, record.text)
    if (item === null || item.rects.length === 0) {
      return { kind: 'unreliable', reason: 'parts' }
    }
    const anchor = partsToAnchor(layer, parts, item.rects, record.text, columnBreak)
    if (anchor === null) return { kind: 'unreliable', reason: 'parts' }
    return { kind: 'ready', anchor, item, parts, bound: item.bound, pageNo }
  }
  // 两端正好夹住对栏：无本栏字符，滤空
  if (record.parts !== null && record.parts.length === 0) return { kind: 'filtered-empty' }
  if (record.parts !== null) {
    // 同栏分段（含过滤剩一段）：逐段核实项几何并用现成全文一次构造锚；
    // 缺证据不落保存入口，不走 DOM 回退
    const item = partsItem(page, paperId, record.offsets, record.parts, record.text)
    if (item === null || item.rects.length === 0 || !item.partBoxCounts.every((count) => count > 0)) {
      return { kind: 'unreliable', reason: 'parts' }
    }
    const anchor = partsToAnchor(layer, record.parts, item.rects, record.text)
    if (anchor === null) return { kind: 'unreliable', reason: 'parts' }
    return { kind: 'ready', anchor, item, parts: record.parts, pageNo }
  }
  const item = itemChainFor(page, paperId, record.offsets.start, record.offsets.end, undefined, record.text)
  if (item !== null && item.health.unhealthy) return { kind: 'unreliable', reason: 'geometry' }
  if (item === null) {
    // 项几何链缺席：仅显示不入库（F-GEOM-01-G2 保存门）；告警单源=itemChainFor，
    // 回退形状复用同一份全文，只截一次
    const anchor = anchorFromOffsets(layer, record.offsets, record.text)
    return anchor === null ? { kind: 'empty' } : { kind: 'display-only', anchor }
  }
  // 连续锚：文本三元组在消费时刻一次截取（复制与分段路径不制作包围全文引文）
  const triple = anchorTextOf(layer, record.offsets, record.text)
  if (triple === null) return { kind: 'empty' }
  return { kind: 'ready', anchor: { ...triple, rects: item.rects }, item, parts: null, pageNo }
}
