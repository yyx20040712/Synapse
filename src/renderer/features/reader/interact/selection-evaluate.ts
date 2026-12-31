/**
 * [F-A6-b2] selection-evaluate —— 划选评估域件（自 SelectionLayer 拆出——组件
 * ≤250 行红线触发[票面预判条款]）。
 *
 * **[P3·§4 一次求解、分时消费]**：选区求解收敛到 selection-result（范围段与
 * 只读复制同走 solveRangeOf 共享入口，几何在画与落定时补齐）；本件用一套当前
 * 状态调度快帧与 settle/mouseup——每个新输入恰求解一次并记入当前状态；身份
 * 命中（同一挂载下的实际页根、页盒、就绪文字层、页号、页项条目、原生两端）
 * 时快帧、停顿、松手共用这份结果，不重算不重画（§4.2：停顿与松手不重算不
 * 重画，终点改写才重算）。
 *
 * ── 行为层 ──
 * - 生命周期（§4.1–4.2）：未算→仅范围（先复制）→求解并画→工具条已落定。
 *   当前状态={身份, 求解结果, 已落定}；范围记录在挂载域（与状态同身份、同一
 *   换代/失效判据）。真实清空、跨页、离页、未就绪或脱离本挂载时一并释放旧
 *   范围与结果；正常首帧复用前不清先复制的范围；Escape 不清。
 * - visual()（拖选期快帧——rAF 帧点消费）：S5 短路窗→身份命中即返回（零写
 *   口）→新输入求解一次→一次替换灰块+按规则撤旧候选（吸收路径不动候选）。
 *   撤旧候选规则：分段快帧沿 [RW2] 语义恒清待确认锚（快帧只预览）；其余仅在
 *   确有在场候选且身份不再命中（换页项、新端点、换代）时撤——同源同签名的
 *   新按下保留（工具条不闪）；滤空、失配、收空、跨页即撤。
 * - full(fromMouseUp)（settle/mouseup）：身份命中且已落定的 settle 幂等跳过；
 *   fromMouseUp=true 恒执行=工具条与提示的单一出口。绘制只发生在未画过的
 *   状态（复用已画帧，停顿与松手零重画）；待确认锚直接用求解结果的锚（不读
 *   DOM 装配）。
 * - 资格面（结果、已绘制、工具条可见性三态分离）：
 *   · ready：pending=求解结果的真正锚（分段=partsToAnchor 逐段原文、单段即
 *     连续锚；连续=文本三元组+项几何 rects）；候选不产生写入——只有用户选择
 *     高亮/下划线/备注才冻结交给原写入链。
 *   · unreliable(parts)：分段证据不全——不画包围范围、无保存入口，松手提示
 *     「选文无法可靠定位」；unreliable(geometry)：G2 降级门——拖选期与 settle
 *     静默抑制（防拖选中途刷屏），mouseup 时刻 toast 拒绝（INV-02）。
 *   · display-only：项几何链缺席——DOM 量测形状仅显示不入库（F-GEOM-01-G2
 *     保存门），告警单源=itemChainFor，普通连续原文的回退不重吸附。
 *   · filtered-empty：两端只夹住对栏——只收层，无提示。
 *   · empty / page-unavailable：静默收层收候选。
 *   · cross-page：mouseup 时刻 toast（INV-02 禁静默）。
 * - 失效点=save 清选区（invalidate）+mousedown 新会话+页层未就绪+守卫评估
 *   （真实清空/跨页/页外）一并释放旧范围与结果；跨挂载与跨页的旧记录经身份
 *   失配失效（身份含本次挂载根、实际页盒与页号）。invalidate 同时清空挂载期
 *   原段记录（复制域同源失效）。仅改变 zoom 不换身份——同一身份不强制重画
 *   （§4.2）。
 * - 保留的既有保护（无证据表明失效，不顺带删除）：[F-RDR-01 B] S5 冗余重绘
 *   短路窗；[F-A9] 预览带渲染时刻校准；[RW2] 分段落定语义。
 *
 * ── 接口层 ──
 * - export function createEvaluate(ctx)：工厂返回 {visual, full, isCurrent, invalidate}
 *   （ctx=组件状态写口+挂载盒+文献 id+可选挂载期原段域——纯函数域件零
 *   React 依赖）；PaintSelection/PendingSelection 类型随迁（SelectionLayer
 *   消费）。
 * - [F-RDR-01 B] module-level 导出三函数 markAffinityShortcutFlushed/
 *   shouldSkipVisual/clearAffinityShortcut（S5 短路窗——selection-events
 *   mouseup mark/mousedown clear 接线消费）；docOrderPair 经本件 re-export
 *   保持 W-4 回炉单测消费面。
 * - 依赖单向：本件→anchor-serialize/annotation-anchor/annotation-resolve/
 *   annotation-band-calibrate/selection-geometry/selection-drag-controller/
 *   selection-page-context/selection-effective-range（身份与原段域）/
 *   selection-result（零环）。
 * - tests/unit/renderer/selection-evaluate.test.tsx（快慢等价/A1-A2 同源/守卫/
 *   W1 顺序锚）+selection-flicker.test.tsx（同签名禁重复 paint/竞态面）+
 *   selection-parts.test.tsx（分段落定与拒存面）+selection-result.test.tsx
 *   （一次求解计数面：复制/换代/清空/重挂）+selection-layer*.test.tsx（接线面）。
 */
import type { AnnotationRect } from '@shared/models/annotation'
import { showToast } from '../../../shared/ui/Toast'
import type { SelectionAnchor } from '../anchors/anchor-serialize'
import { findRangeAtOffset, pixelBoxOf } from '../anchors/annotation-anchor'
import { bandsForTextNodes, type RowBand } from '../anchors/annotation-resolve'
import { calibrateBandsWithSpans } from '../anchors/annotation-band-calibrate'
import type { ItemSelectionGeometry } from '../anchors/pdf-item-geometry'
import type { BoundRect } from '../anchors/geometry-types'
import { readSelectionPage, type SelectionPageContext } from './selection-page-context'
import { identityMatches, rangeIdentityOf, type RangeIdentity, type SelectionScope } from './selection-effective-range'
import { closestPageRoot, toolbarMountPos } from './selection-geometry'
import { solveSelection, type SelectionSolved } from './selection-result'

// [F-VISFB-53CI-02 拆件] docOrderPair 迁至 selection-effective-range——re-export
// 保持 W-4 回炉单测消费面（visual-snap-shortcut.test）零改
export { docOrderPair } from './selection-effective-range'

/** 跨页/跨出页盒选区的拒绝提示（F-02 主控裁决：INV-02 可见，禁静默） */
const CROSS_PAGE_HINT = '选区跨页，不支持创建标注'

/** [F-A6-b2] G2 降级门拒绝提示（偏离率 ≥5%/右溢 >2px——异常 PDF 文本层几何；
 *  真实健康页 0~0.12% 永不触发，INV-02 禁静默） */
const GEOMETRY_REJECT_HINT = '选区几何异常，无法创建标注'

/** [RW2] 同栏交错流的分段选文无法可靠落定时的拒绝提示（项几何链缺席、几何
 *  异常、某段无正文或无有效项盒——INV-02 禁静默；只挂松手时刻） */
const UNRELIABLE_PARTS_HINT = '选文无法可靠定位，不能保存为一条标注，仍可复制'

/** [F-RDR-01 B] S5 冗余重绘短路窗（毫秒）：mouseup 的 full(true) 已同帧渲染
 *  正确帧（S4），其后异步排队的 selectionchange→visual 属同态冗余重绘——
 *  TTL 窗=S4 帧保持期（经验值 100ms；R1 校准条款：探针实测 selectionchange
 *  迟到 >100ms 时仅调本常量不动结构）。释放两径=TTL 到期兜底+mousedown 硬清 */
const AFFINITY_SHORTCUT_TTL_MS = 100

/** 短路基准时刻（null=窗口外/已清）。module-level：SelectionLayer→本件依赖
 *  方向既有（头注接口层），无反向依赖 */
let affinityFlushedAt: number | null = null

/** [F-RDR-01 B] S4 正确帧落地标记：mouseup 写回后、full(true) 前调用（恒等
 *  写回时 full 亦画正确帧——mark 无害，免缓存方案不设 prevFocus 快照） */
export function markAffinityShortcutFlushed(): void {
  affinityFlushedAt = performance.now()
}

/** [F-RDR-01 B] visual 入口短路判定：TTL 窗内（含 100ms 边界）→丢弃本次
 *  冗余重绘（保留 S4 帧，零绘制零 setPaint） */
export function shouldSkipVisual(): boolean {
  return affinityFlushedAt !== null && performance.now() - affinityFlushedAt <= AFFINITY_SHORTCUT_TTL_MS
}

/** [F-RDR-01 B] 短路窗硬清：mousedown（新拖选会话）时刻释放 */
export function clearAffinityShortcut(): void {
  affinityFlushedAt = null
}

/** [F-A4 a 面] 自绘并集层状态（页盒+归并 rects+F-A5 行簇字形带；清除=层卸载）。
 *  [P4b②] bound=分栏权威绑定（在场=SelectionPaint 按绑定渲染——与标注层同
 *  基准；rects 观察面保留，bands 空=无窗口二次校准面）。 */
export interface PaintSelection {
  root: HTMLElement
  rects: AnnotationRect[]
  bands: RowBand[]
  bound?: BoundRect[]
}

/** 待确认的划选（锚定结果+选区所在页 0 基+工具条挂载盒本地落点） */
export interface PendingSelection {
  anchor: SelectionAnchor
  pageNo: number
  x: number
  y: number
}

/** evaluate 的组件状态写口（工厂 ctx——SelectionLayer 挂载 effect 在 pageRoot
 *  非空守卫后传入，故挂载盒类型收窄为非空）。scope=wireSelectionEvents 注册
 *  的挂载期原段域（复制与求解共用；直接 createEvaluate 的桩面无此域——
 *  求解各自现算范围，不持有） */
export interface EvaluateContext {
  pageRoot: HTMLElement
  paperId: string
  setPaint(p: PaintSelection | null): void
  setPending(p: PendingSelection | null): void
  scope?: SelectionScope
}

/** [F-A6-c] evaluate 句柄：visual=拖选期快帧（rAF 帧点消费）；full=settle/
 *  mouseup（保存资格与最终视觉的单一权威）；invalidate=求解状态与挂载期
 *  原段记录一并失效（save 清选区/mousedown 新会话——跨会话域零残留） */
export interface EvaluateHandle {
  visual(): void
  full(fromMouseUp: boolean): void
  isCurrent(candidate: PendingSelection): boolean
  invalidate(): void
}

/** 当前求解状态（挂载期一份；守卫结果不落状态）：身份=可复用输入唯一判据，
 *  settled=该输入的候选已写（settle 幂等依据） */
interface SelectionState {
  identity: RangeIdentity
  solved: SelectionSolved
  settled: boolean
}

/** [F-A9] 项几何帧装配：项几何 rects+预览带渲染时刻校准（span 盒实测；量测退化/
 *  窗不命中=派生 band 原样）——快帧、settle 与松手同款 */
function frameOf(root: HTMLElement, layer: HTMLElement, item: ItemSelectionGeometry): PaintSelection {
  return { root, rects: item.rects, bands: calibrateBandsWithSpans(layer, item.bands, pixelBoxOf(layer)) }
}

/** [F-GEOM-01-G2 保存门] 回退显示帧：仅显示不入库——DOM 量测形状+行带；
 *  pending 无保存入口（告警单源=itemChainFor） */
function displayFrame(root: HTMLElement, layer: HTMLElement, anchor: SelectionAnchor): PaintSelection {
  const range = findRangeAtOffset(layer, anchor.start, anchor.end)
  return {
    root,
    rects: anchor.rects,
    bands: range !== null ? bandsForTextNodes(range.textNodes.map((t) => t.node), pixelBoxOf(layer)) : []
  }
}

/** evaluate 工厂：一套当前状态调度快帧与 settle/mouseup（求解单源=selection-result） */
export function createEvaluate(ctx: EvaluateContext): EvaluateHandle {
  const { pageRoot, paperId, setPaint, setPending } = ctx
  const scope = ctx.scope ?? null

  let state: SelectionState | null = null
  /** 在场候选（工具条）的身份归属；invalidate 不清——mousedown/保存清的是
   *  求解域，工具条在场状态由实际 pending 写口与 Escape/save 自身清理负责 */
  let candidate: { identity: RangeIdentity; value: PendingSelection } | null = null

  /** P1：有容器不等于本次文字层已完成。未就绪不能占用状态，否则同一选区在
   *  文字层完成后会被当作已绘制、已落定。挂载归属不在 DOM 包含上判：身份
   *  （mountRoot/页盒/页号）随 solveFor 记录，跨挂载与跨页的旧记录经身份
   *  失配一并失效——挂载盒≠选区页仍正确（P1 契约）。 */
  function pageFor(root: HTMLElement | null): SelectionPageContext | null {
    const layer = root?.querySelector<HTMLElement>('.textLayer')
    if (!layer) return null
    const page = readSelectionPage(layer)
    if (page === null) invalidate()
    return page
  }

  /** 当前选区的求解上下文：复用判断与本次求解共用同一份身份，不再分别取原生端点。 */
  function contextOf(sel: Selection | null) {
    if (sel === null || sel.rangeCount === 0) return { identity: null, page: null, anchorRoot: null }
    const anchorRoot = closestPageRoot(sel.anchorNode)
    const page = anchorRoot === null ? null : pageFor(anchorRoot)
    const identity = page && rangeIdentityOf(pageRoot, page, sel, scope)
    return { identity, page, anchorRoot }
  }

  /** 当前状态命中判定：原生端点之外，接续还须是本次范围对象与逻辑端点。 */
  function stateMatches(identity: RangeIdentity | null): boolean {
    return state !== null && identity !== null && identityMatches(state.identity, identity)
  }

  /** 释放挂载期原段记录（真实清空、跨页、离页、未就绪、脱离挂载的评估侧出口） */
  function releaseRange(): void {
    if (scope === null) return
    scope.record = null
    scope.intent.clear()
  }

  /** 求解当前选区：清空上一份状态；守卫（空选区/跨页/页未就绪）不落状态并
   *  一并释放旧范围记录——真实收回、取消选择、离页使结果失效；可求解才调用
   *  selection-result（其范围段可命中先复制的记录） */
  function solveFor(sel: Selection | null, page: SelectionPageContext | null, anchorRoot: HTMLElement | null, identity: RangeIdentity | null): SelectionSolved {
    state = null
    if (sel === null || sel.rangeCount === 0 || (sel.isCollapsed && !identity?.intent)) {
      releaseRange()
      return { kind: 'empty' }
    }
    const focusRoot = closestPageRoot(sel.focusNode)
    if (anchorRoot === null) {
      // 两端都在页外：静默收起，与页列无关；一端在页外=跨页（松手提示）
      releaseRange()
      return focusRoot === null ? { kind: 'page-unavailable' } : { kind: 'cross-page' }
    }
    if (anchorRoot !== focusRoot) {
      releaseRange()
      return { kind: 'cross-page' }
    }
    if (page === null || identity === null) {
      releaseRange()
      return { kind: 'page-unavailable' }
    }
    const solved = solveSelection({ sel, page, paperId, mountRoot: pageRoot, scope, identity })
    state = { identity, solved, settled: false }
    return solved
  }

  /** 绘制装配：ready=项几何帧（[P4b②] 分栏=绑定帧整装——逐组校准与 matchBand
   *  已在求解时按来源偏移完成，不再走窗口二次校准）；display-only=DOM 回退形状；
   *  其余收层 */
  function paintOf(solved: SelectionSolved, page: SelectionPageContext | null, anchorRoot: HTMLElement | null): PaintSelection | null {
    if (page === null || anchorRoot === null) return null
    if (solved.kind === 'ready') {
      if (solved.bound !== undefined) {
        return { root: anchorRoot, rects: solved.item.rects, bands: [], bound: solved.bound }
      }
      return frameOf(anchorRoot, page.layer, solved.item)
    }
    if (solved.kind === 'display-only') return displayFrame(anchorRoot, page.layer, solved.anchor)
    return null
  }

  /** 撤/写在场候选的公共口（工具条候选只属于其身份来源） */
  function dropCandidate(): void {
    candidate = null
    setPending(null)
  }

  /** [F-A6-c] 快帧：S5 短路窗→身份命中即返回（零写口）→新输入求解一次→
   *  一次替换灰块+按规则撤旧候选 */
  function visual(): void {
    // [F-RDR-01 B] S5 冗余重绘短路：TTL 窗（=S4 帧保持期）内直接丢弃——
    // 窗内不求解不撤候选（S4 正确帧与工具条语义保持）
    if (shouldSkipVisual()) return
    const sel = window.getSelection()
    const { identity, page, anchorRoot } = contextOf(sel)
    if (stateMatches(identity)) return
    const solved = solveFor(sel, page, anchorRoot, identity)
    // 分段快帧沿 [RW2] 语义恒清待确认锚（快帧只预览）；其余仅在确有在场候选
    // 且其身份不再命中当前输入时撤（同源同签名新按下保留——工具条不闪；
    // 换页项、新端点、换代即撤；滤空、失配、收空、跨页即撤）
    const isParts = solved.kind === 'ready' && solved.parts !== null
    const keep = solved.kind === 'ready' && candidate !== null && identity !== null
      && identityMatches(candidate.identity, identity)
    if (isParts || (candidate !== null && !keep)) dropCandidate()
    setPaint(paintOf(solved, page, anchorRoot))
  }

  /** settle/mouseup 路：身份命中且已落定的 settle 幂等跳过；fromMouseUp=true
   *  恒执行（工具条与提示的单一出口）。绘制只发生在未画过的状态（复用已画
   *  帧——停顿与松手零重画），待确认锚直接用求解结果的锚 */
  function full(fromMouseUp: boolean): void {
    const sel = window.getSelection()
    const { identity, page, anchorRoot } = contextOf(sel)
    const reuse = stateMatches(identity)
    if (!fromMouseUp && reuse && state!.settled) return
    const solved = reuse ? state!.solved : solveFor(sel, page, anchorRoot, identity)
    if (solved.kind === 'ready') {
      if (sel === null || page === null || identity === null) {
        dropCandidate()
        return
      }
      const box = sel.getRangeAt(0).getBoundingClientRect()
      let target = { x: box.x, y: box.y, width: box.width, height: box.height }
      if (identity.intent && (sel.isCollapsed || box.width === 0)) {
        // S6 的原生范围可能没有面积。用当次结果的阅读首块定位，不再按原生范围选字。
        const first = solved.item.rects[0]!
        const layer = page.layer.getBoundingClientRect()
        target = {
          x: layer.left + first.x * layer.width, y: layer.top + first.y * layer.height,
          width: first.w * layer.width, height: first.h * layer.height
        }
      }
      // [F-A4 c 面] 工具条挂载盒本地落点（翻转+夹取+÷有效 zoom——geometry 域）
      const { x, y } = toolbarMountPos(pageRoot, target)
      if (!reuse) setPaint(paintOf(solved, page, anchorRoot))
      candidate = { identity: state!.identity, value: { anchor: solved.anchor, pageNo: solved.pageNo, x, y } }
      state!.settled = true
      setPending(candidate.value)
      return
    }
    if (!reuse) setPaint(paintOf(solved, page, anchorRoot))
    dropCandidate()
    if (solved.kind === 'unreliable') {
      if (fromMouseUp) showToast(solved.reason === 'parts' ? UNRELIABLE_PARTS_HINT : GEOMETRY_REJECT_HINT, 'info')
      return
    }
    if (solved.kind === 'cross-page') {
      if (fromMouseUp) showToast(CROSS_PAGE_HINT, 'info')
    }
    // empty / page-unavailable / filtered-empty / display-only：无保存入口，
    // 滤空与页外不提示（提示只挂松手时刻的明确拒绝面）
  }

  /** 失效：求解状态与挂载期原段记录一并清空（save 清选区时刻、mousedown 新
   *  会话、页层未就绪或脱离本挂载同口）。在场候选身份不动——工具条清理由
   *  实际写口与 Escape/save 负责 */
  function invalidate(): void {
    state = null
    releaseRange()
  }

  // [P5 / INV-197] 用户可能在下一帧撤下工具条之前换选区。只核实已落定的候选，
  // 不替本笔重新求解；等待、派发和回显时都用这同一判据。
  function isCurrent(value: PendingSelection): boolean {
    return candidate?.value === value && state?.solved.kind === 'ready'
      && stateMatches(candidate.identity) && stateMatches(contextOf(window.getSelection()).identity)
  }

  return { visual, full, isCurrent, invalidate }
}
