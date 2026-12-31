/**
 * [P4b②] selection-column-geometry —— 分栏几何编排与绑定域（§5「分栏计算，
 * 绑定到最终像素」；实施细化=docs/superpowers/plans/2026-12-28-pdf-selection.md
 * P4b②）。selection-item-chain（统一求解的显式分组输入）与标注重开
 * （annotation-resolve-layered 分流的版本 2 行）共用本件，不建第二套实现。
 *
 * ── 行为层 ──
 * - columnGeometryOf：按显式 columnBreak 分两组（左=parts[0..cb)、右=parts[cb..]），
 *   每组用**本组首尾**与**本组升序区间**各调用一次现有 itemSelectionGeometry
 *   核心（不复制几何实现、不做跨组归并）；两组均健康、rects 非空、每段有有效
 *   项盒（partBoxCounts）才整体可用——任一组缺可靠材料返回 null，不得以另一组
 *   的成功换取资格；组界非法或组内逆序/重叠同样拒绝（§5 不假造组界、不排序
 *   修补——锚侧由 multiAnchorSchema 同判据复核）。
 * - 校准按来源偏移隔离：同一次页层量测产物（annotation-band-calibrate.spanBoxesOf
 *   随带来源偏移）逐组只用与本组原段相交的 span 校准——交错同高水平带的对栏
 *   span、栏间空白项不收入本组带；量测退化 → 派生带原样。
 * - 绑定：每组 rects 逐个经 matchBand（本组带）得 BoundRect（band 含校准域与
 *   x0/x1；无可靠带=undefined，渲染用矩形自身），再按阅读序连接（左组再右组）。
 *   灰块（selection-paint）与重开标注（annotation-style.boundRectStyle）共用
 *   该绑定与横向钳制。
 * - resolveColumnAnnotation：版本 2 行的分栏重锚产物——partsInPlace 逐段核文
 *   （anchor-multi-verify 单源，不搜索拼接引文）→ columnGeometryOf；任一段
 *   失配或任一组缺可靠材料返回 undefined（调用方回退①存量矩形，不拿部分几何
 *   保存）。单段与版本 1 不经本件（原路径零变）。
 *
 * ── 接口层 ──
 * - export interface ColumnGeometry（ItemSelectionGeometry 的分栏形态——
 *   rects/bands/partBoxCounts 为左右组拼接的阅读序观察面，health 取左组代表值
 *   ——两侧均已过健康门）+ export bound（权威绑定，渲染单点消费）。
 * - export function columnGroupsOf / columnGeometryOf / resolveColumnAnnotation。
 *
 * ── 架构层 ──
 * - 依赖单向：本件→pdf-item-geometry（项核心）/annotation-band-calibrate（一次
 *   量测+逐组校准）/annotation-resolve（matchBand、itemViewportOf、产物类型）/
 *   anchor-multi-verify（逐段核文）/pdf-item-offsets（页项文本单源拼接）/
 *   geometry-types/page-items.store（类型）——零环；纯函数零 DOM/React 依赖。
 * - tests/unit/renderer/selection-column-geometry.test.tsx（solveSelection 显式
 *   分组输入 + AnnotationLayer 重开两组正例与回退；项核心调用次数与逐组传参
 *   实测）。
 */
import type { Annotation, AnnotationRect } from '@shared/models/annotation'
import { calibrateBands, type SpanBoxes } from './annotation-band-calibrate'
import { partsInPlace } from './anchor-multi-verify'
import { itemViewportOf, matchBand, type ResolvedAnnotation } from './annotation-resolve'
import type { BoundRect, PdfTextItem, PdfTextStyle, PixelBox, TextInterval } from './geometry-types'
import { itemsTextOf } from './pdf-item-offsets'
import { itemSelectionGeometry, type ItemSelectionGeometry, type ItemViewport, type MeasureSelection } from './pdf-item-geometry'
import type { PageItemEntry } from './page-items.store'

/** 分栏项几何产物（ItemSelectionGeometry 的分栏形态 + 权威绑定）：rects/
 *  bands/partBoxCounts=左右组拼接的阅读序观察面；bound 与 rects 同序同引用
 *  ——渲染单点消费（灰块/标注共用），不在消费面二次 matchBand。 */
export interface ColumnGeometry extends ItemSelectionGeometry {
  /** [P4b②] 阅读序绑定矩形（band 缺省=无可靠带，渲染用矩形自身）。 */
  bound: BoundRect[]
}

/** 按显式组界分两组；组界非法或组内逆序/重叠返回 null（组内须严格递增有
 *  间隔——与 multiAnchorSchema 的栏内判据同式；跨组相邻或倒置均合法）。 */
export function columnGroupsOf(parts: readonly TextInterval[], columnBreak: number): [TextInterval[], TextInterval[]] | null {
  if (!Number.isInteger(columnBreak) || columnBreak <= 0 || columnBreak >= parts.length) {
    return null
  }
  const groups: [TextInterval[], TextInterval[]] = [parts.slice(0, columnBreak), parts.slice(columnBreak)]
  for (const group of groups) {
    for (let i = 1; i < group.length; i++) {
      if (group[i - 1]!.end >= group[i]!.start) {
        return null
      }
    }
  }
  return groups
}

/** 单组的项核心产物：非空、健康、每段有有效项盒（partBoxCounts）才可用。 */
function groupGeometry(
  args: {
    items: PdfTextItem[]
    styles: Record<string, PdfTextStyle>
    viewport: ItemViewport
    base: PixelBox
    measure?: MeasureSelection
  },
  group: TextInterval[]
): ItemSelectionGeometry | null {
  const geo = itemSelectionGeometry({
    items: args.items,
    styles: args.styles,
    viewport: args.viewport,
    base: args.base,
    measure: args.measure,
    start: group[0]!.start,
    end: group[group.length - 1]!.end,
    parts: group
  })
  if (geo === null || geo.rects.length === 0 || geo.health.unhealthy) {
    return null
  }
  if (!geo.partBoxCounts.every((count) => count > 0)) {
    return null
  }
  return geo
}

/** 分栏几何编排：两组各调用一次项核心，逐组按来源偏移隔离校准、逐矩形
 *  matchBand 绑定后按阅读序连接。任一组缺可靠材料 → null（调用方按缺席处理：
 *  求解侧 unreliable 不保存，重开侧回退①存量矩形）。 */
export function columnGeometryOf(args: {
  items: PdfTextItem[]
  styles: Record<string, PdfTextStyle>
  viewport: ItemViewport
  base: PixelBox
  parts: readonly TextInterval[]
  columnBreak: number
  measure?: MeasureSelection
  /** 同一次页层量测产物（span 盒随来源偏移）；缺省/退化=派生带原样。 */
  spans?: SpanBoxes | null
}): ColumnGeometry | null {
  const groups = columnGroupsOf(args.parts, args.columnBreak)
  if (groups === null) {
    return null
  }
  const geos = groups.map((group) => groupGeometry(args, group))
  if (geos.some((geo) => geo === null)) {
    return null
  }
  const rects: AnnotationRect[] = []
  const bound: BoundRect[] = []
  const bands: ItemSelectionGeometry['bands'] = []
  const partBoxCounts: number[] = []
  for (const [i, geo] of geos.entries()) {
    const groupBands = args.spans !== undefined && args.spans !== null
      ? calibrateBands(args.spans, geo!.bands, args.base, groups[i])
      : geo!.bands
    bands.push(...groupBands)
    partBoxCounts.push(...geo!.partBoxCounts)
    for (const rect of geo!.rects) {
      rects.push(rect)
      const band = matchBand(groupBands, rect)
      bound.push(band === undefined ? { rect } : { rect, band })
    }
  }
  return { rects, bound, bands, partBoxCounts, health: geos[0]!.health }
}

/** 版本 2 行的分栏重锚产物：partsInPlace 逐段核文（页项文本拼一次，各段共用）
 *  → columnGeometryOf。任一段失配、组界非法或任一组缺可靠材料 → undefined
 *  （消费方回退①存量矩形——不重锚、不居中、不闪烁；不能用部分几何保存）。 */
export function resolveColumnAnnotation(args: {
  entry: PageItemEntry
  annotation: Annotation
  spans: SpanBoxes | null
  measure?: MeasureSelection
}): ResolvedAnnotation | undefined {
  const multi = args.annotation.multiAnchor
  if (multi === undefined || multi.version !== 2) {
    return undefined
  }
  const viewport = itemViewportOf(args.entry)
  if (!Number.isFinite(viewport.scale) || viewport.scale <= 0) {
    return undefined
  }
  const parts = partsInPlace(itemsTextOf(args.entry.text.items), multi)
  if (parts === null) {
    return undefined
  }
  const geo = columnGeometryOf({
    items: args.entry.text.items,
    styles: args.entry.text.styles,
    viewport,
    base: { x: 0, y: 0, w: args.entry.box.w, h: args.entry.box.h },
    parts,
    columnBreak: multi.columnBreak,
    measure: args.measure,
    spans: args.spans
  })
  if (geo === null) {
    return undefined
  }
  return { rects: geo.rects, bands: geo.bands, bound: geo.bound }
}
