/**
 * [F-SELBLK-01][P2a §2.2] selection-band-split —— L1/L3 共用分段与切分理由
 * 单源（自 selection-block-layout 迁出的独立分割职责：双规则分段判据、切分
 * 理由保留与段/带装配；物理行预算拆件——docs/superpowers/plans/
 * 2026-12-28-pdf-selection.md §2.2。生产调用=selection-block-layout 的
 * detectBlockLayout 与 detectGlobalBands，判据、阈值与理由语义零变）。
 *
 * ── 行为层 ──
 * - L1/L3 共用双规则（inv：阈值校准=设计稿 docs/design/2026-11-21_f-selblk01-
 *   design.md §5/§6）：相邻行带间隙（排序轴空带宽度）按双规则分裂——净空分裂
 *   gap ≥ 0.75×medianH；字号簇分裂 gap ≥ 0.25×medianH 且两带主导字号不同
 *   （|h1−h2| ≥ 0.15×max(h1,h2)）。medianH=相关盒集高中位数（比值阈值对
 *   zoom 不变）；gap<0=重叠不裂。L1 取全部平盒高中位数，L3 取栏内中位数
 *   （medianH 由调用方传入——L1/L3 口径差异留在调用侧）。
 * - [P2a §2.2] 同一次分割保留切分理由：行事实序 → 组（全局带或栏内段）时，
 *   每组随组保留 fromPrev=与上一组之间的切分理由（首组 null）；组内行=RowLine
 *   行事实（核心行锚/主字高/主成员——selection-row-lines 单源）。
 * - extentOf：排序轴包络（y0=最小 y，y1=最大 y+h；方向无关）——间隙计算与
 *   带包络共用（block-layout 的中缝带 y 包络同源）。
 * - pickMembers：成员集合保持调用方输入序（DOM 序合同）——L3 段成员装配与
 *   block-layout 的带成员/附属排序共用一份。
 *
 * ── 接口层 ──
 * - export BoundaryReason / extentOf / pickMembers / sameFontCluster /
 *   splitReasonOf（D7 复用同栏行距判据）/ globalBandGroups /
 *   splitColumn 及 BandGroup、SegmentSplit 形状（经返回值对外）。globalBand
 *   Groups 供 L1（行事实+理由随带），splitColumn 供 L3（段=主成员（输入序）+
 *   段内行+段界来由）。
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 全纯函数零 React/DOM 依赖；依赖单向=本件→selection-row-lines（行判据）
 *   →selection-column-layout（LineBox 类型）；消费面=selection-block-layout
 *   （块表装配+授权）。无状态、无缓存、无副作用。
 * - 测试=tests/unit/renderer/selection-layout-facts.test.ts（事实面直测）+
 *   selection-block-layout.test.ts（原判据链经生产入口 detectBlockLayout/
 *   detectGlobalBands 锁定）。
 */
import type { LineBox } from './selection-column-layout'
import { groupIntoLines, medianOf, type RowLine } from './selection-row-lines'

/** [P2a §2.2] 段界切分理由：净空分裂或字号簇分裂（L1 分带与 L3 分段同判据） */
export type BoundaryReason = 'clearance' | 'font-cluster'

/** 净空分裂阈值：行带间隙 ≥ 0.75×medianH 即切水平带（行距级间隙不误裂） */
const BAND_CLEARANCE_RATIO = 0.75
/** 字号簇分裂的最小净空：间隙 ≥ 0.25×medianH 且两带主导字号簇不同即切 */
const BAND_FONT_GAP_RATIO = 0.25
/** 字号簇等价容差：|h1−h2| ≥ 0.15×max(h1,h2) 即视为不同簇 */
const FONT_CLUSTER_TOL = 0.15

/** 排序轴包络（y0=最小 y，y1=最大 y+h；方向无关） */
interface Extent {
  y0: number
  y1: number
}

export function extentOf(boxes: readonly LineBox[]): Extent {
  let y0 = Infinity
  let y1 = -Infinity
  for (const b of boxes) {
    y0 = Math.min(y0, b.y)
    y1 = Math.max(y1, b.y + b.h)
  }
  return { y0, y1 }
}

/** 字号同簇：差值小于容差×较大者（阈值单源=FONT_CLUSTER_TOL；L1/L3 分段与
 *  selection-flow-part 正文判据、selection-flow-region 区域装配共用本判据） */
export function sameFontCluster(a: number, b: number): boolean {
  return Math.abs(a - b) < FONT_CLUSTER_TOL * Math.max(a, b)
}

/** 相邻行带是否分裂（L1/L3 共用双规则；返回 null=不裂，否则为切分理由）：
 *  gap<0=重叠不裂 */
export function splitReasonOf(
  prev: readonly LineBox[],
  next: readonly LineBox[],
  medianH: number
): BoundaryReason | null {
  const scale = medianH > 0 ? medianH : 1
  const gap = extentOf(next).y0 - extentOf(prev).y1
  if (gap >= BAND_CLEARANCE_RATIO * scale) return 'clearance'
  if (gap < BAND_FONT_GAP_RATIO * scale) return null
  return sameFontCluster(medianOf(prev.map((b) => b.h)), medianOf(next.map((b) => b.h))) ? null : 'font-cluster'
}

/** L1 分组中间态：rows=组内行事实；fromPrev=与上一组之间的切分理由（首组
 *  null——[P2a §2.2] 切分理由随组保留） */
export interface BandGroup {
  rows: RowLine<LineBox>[]
  fromPrev: BoundaryReason | null
}

/** 行事实序 → 水平带组（按双规则切分相邻行带；组内保持行带序） */
function groupRowBands(rows: readonly RowLine<LineBox>[], medianH: number): BandGroup[] {
  const groups: BandGroup[] = []
  let cur: RowLine<LineBox>[] = []
  let fromPrev: BoundaryReason | null = null
  for (const row of rows) {
    if (cur.length === 0) {
      cur = [row]
      continue
    }
    const reason = splitReasonOf(cur[cur.length - 1]!.members, row.members, medianH)
    if (reason !== null) {
      groups.push({ rows: cur, fromPrev })
      cur = [row]
      fromPrev = reason
    } else {
      cur.push(row)
    }
  }
  if (cur.length > 0) groups.push({ rows: cur, fromPrev })
  return groups
}

/** L1 单源内部：平盒 → 行事实 → 双规则分带（行锚、主字高、主成员与切分理由
 *  一并保留——detectBlockLayout 与 detectGlobalBands 共用这一次分割） */
export function globalBandGroups(flat: readonly LineBox[]): BandGroup[] {
  if (flat.length === 0) return []
  return groupRowBands(groupIntoLines([...flat], (b) => b), medianOf(flat.map((b) => b.h)))
}

/** 成员集合保持调用方输入序（DOM 序合同） */
export function pickMembers(order: readonly LineBox[], members: readonly LineBox[]): LineBox[] {
  const set = new Set(members)
  return order.filter((b) => set.has(b))
}

/** 栏内段块（L3）：栏盒集 → 行事实 → 同双规则切分；段=主成员（输入序）+
 *  段内行事实+段界来由（[P2a §2.2]） */
export interface SegmentSplit {
  boxes: LineBox[]
  rows: RowLine<LineBox>[]
  fromPrev: BoundaryReason | null
}

export function splitColumn(boxes: readonly LineBox[]): SegmentSplit[] {
  if (boxes.length === 0) return []
  const medianH = medianOf(boxes.map((b) => b.h))
  return groupRowBands(groupIntoLines([...boxes], (b) => b), medianH).map((group) => ({
    boxes: pickMembers(boxes, group.rows.flatMap((row) => row.members)),
    rows: group.rows,
    fromPrev: group.fromPrev
  }))
}
