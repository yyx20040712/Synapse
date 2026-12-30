/**
 * [RW1/RW2 栏间边界与连续引文] selection-row-lines —— 行判据单源（布局
 * selection-column-layout / selection-block-layout 与槽位投影
 * selection-slot-projection 共用）。
 *
 * 取代「y 正重叠传递链」：旧判据只看相邻盒是否 y 重叠，左右错开的两栏行、
 * 跨行的高盒、偏移大的上下标都会把上下两行逐步连成一条投影行——指针落在
 * 其中一行时，另一行的盒也成了候选。回归=tests/unit/renderer/
 * selection-layout-{gutter,origin}.test.ts。
 *
 * ── 行为层 ──
 * - 行盒只需 {x,y,w,h}，可带 blank（纯空白标记，无可见字形）。本件不看
 *   方向：调用方先分流竖排盒。
 * - 行锚 = 盒顶 + 0.8×盒高（基线近似）。同行的盒锚相近，相邻行的锚至少差
 *   半个行距；上下标相对正文偏移约 0.3–0.4 字高，仍在容差内。
 * - 核心行（阶段一）：普通高度的盒（矮于 0.85×典型字高的上下标、高于
 *   1.8×典型字高的高项都不在内）按行锚升序逐盒并入上一行，条件是 y 正重叠
 *   （相切不算，沿旧口径）且与该行的行锚之差 ≤ max(2, 0.5×局部字高)。行锚
 *   取行内最高核心成员的锚，局部字高取该行核心高度与当前盒高的较大者。与
 *   行锚比距而不是与上一成员的底边比距，错开的邻行不再被逐步吞进来。
 * - 附着（阶段二）：高项（跨行符号、图内标签）、矮盒（上下标、独立窄字）
 *   与空白标记不开创行、不改变所附行的锚与判定范围，只附到 y 正重叠最多
 *   的行上；没有可附的行时自成一行（整行大字标题、图注小字、独立空白）。
 *   高项因此不把上下两行连成一行；上下标偏移再大也仍跟着正文行，指针落在
 *   它们字形上时能经所附的行找到它们。
 * - 典型字高 = 非空白盒高的中位数。
 * - 行的判定范围（top/bottom）只由核心成员决定，附着成员不外扩。
 *
 * ── 接口层 ──
 * - export interface RowLineBox / RowLine；export function groupIntoLines、
 *   lineAnchorOf、lineToleranceOf、medianOf。
 * - 行序 = 行锚升序；行内成员 = 输入序。
 * - [P2a §2.2] 保留分割事实：RowLine 随行携带核心行锚（anchor）、主字高
 *   （coreH）与主成员（core）——附着成员只在 members，不开创行、不改锚与
 *   判定范围（行为层不变，仅把既有中间态随结果输出）。
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 纯函数，零 DOM/React 依赖；容差口径与 INV-179 基线分组（max(2, 0.5×
 *   字高）一致。中位数自 selection-block-layout 迁入（偶数取中间两值均值），
 *   两处共用一份。
 */

/** 行锚在盒高中的位置：盒顶到基线的近似比例 */
const LINE_ANCHOR_RATIO = 0.8
/** 行锚容差占局部字高的比例 */
const LINE_ANCHOR_TOL_RATIO = 0.5
/** 矮盒：盒高低于典型字高的该比例（上下标、独立窄字——只附着） */
const SHORT_ITEM_RATIO = 0.85
/** 高项：盒高超过典型字高的倍数。
 *  [V08i] 起导出：块组装的附属文字支持实字判据（selection-block-layout）复用同一阈值 */
export const TALL_ITEM_RATIO = 1.8

/** 行算法消费的盒形状（LineBox 的结构子集） */
export interface RowLineBox {
  x: number
  y: number
  w: number
  h: number
  /** 纯空白标记：不定义行，只附着 */
  blank?: boolean
}

/** 一行：成员=输入序；top/bottom=核心成员的纵向包络。
 *  [P2a §2.2] 起随行保留只读事实：anchor=核心行锚（行内最高核心成员的行锚，
 *  附着成员不改）；coreH=主字高（核心成员最大盒高）；core=主成员（核心成员，
 *  输入序）——附着成员（上下标、高项、纯空白）只在 members。 */
export interface RowLine<T> {
  members: T[]
  anchor: number
  coreH: number
  core: T[]
  top: number
  bottom: number
}

/** 中位数（偶数取中间两值均值；空集 0） */
export function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

/** 行锚：盒顶 + 0.8×盒高 */
export function lineAnchorOf(box: RowLineBox): number {
  return box.y + LINE_ANCHOR_RATIO * box.h
}

/** 行锚容差：max(2, 0.5×字高) */
export function lineToleranceOf(height: number): number {
  return Math.max(2, LINE_ANCHOR_TOL_RATIO * height)
}

/** 纵向正重叠量（相切与相离为 0） */
export function yOverlapOf(a: { y: number; h: number }, b: { y: number; h: number }): number {
  return Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
}

/** 建行中的中间态（anchor/coreH=行锚与核心高度；top/bottom=核心范围；
 *  core=核心成员——[P2a §2.2] 主成员事实） */
interface LineBuild<T> {
  members: { item: T; index: number }[]
  core: { item: T; index: number }[]
  anchor: number
  coreH: number
  top: number
  bottom: number
}

/** 盒聚成行（头注行为层两阶段） */
export function groupIntoLines<T>(items: readonly T[], boxOf: (item: T) => RowLineBox): RowLine<T>[] {
  const entries = items.map((item, index) => ({ item, index, box: boxOf(item) }))
  const typical = medianOf(entries.filter((e) => e.box.blank !== true).map((e) => e.box.h))
  const shortLimit = SHORT_ITEM_RATIO * typical
  const tallLimit = TALL_ITEM_RATIO * typical
  const lines: LineBuild<T>[] = []
  const deferred: typeof entries = []
  const byAnchor = [...entries].sort((p, q) => lineAnchorOf(p.box) - lineAnchorOf(q.box) || p.index - q.index)
  const open = (e: (typeof entries)[number], isCore: boolean): void => {
    lines.push({
      members: [{ item: e.item, index: e.index }],
      // [P2a §2.2] 主成员只来自阶段一的常规成员；自成行的高项/矮盒/纯空白
      // 仍是 members（输入序），但不进主成员
      core: isCore ? [{ item: e.item, index: e.index }] : [],
      anchor: lineAnchorOf(e.box),
      coreH: e.box.h,
      top: e.box.y,
      bottom: e.box.y + e.box.h
    })
  }
  for (const e of byAnchor) {
    if (e.box.blank === true || e.box.h < shortLimit || e.box.h > tallLimit) {
      deferred.push(e)
      continue
    }
    const cur = lines[lines.length - 1]
    const sameLine = cur !== undefined && e.box.y < cur.bottom
      && Math.abs(lineAnchorOf(e.box) - cur.anchor) <= lineToleranceOf(Math.max(cur.coreH, e.box.h))
    if (cur === undefined || !sameLine) {
      open(e, true)
      continue
    }
    cur.members.push({ item: e.item, index: e.index })
    cur.core.push({ item: e.item, index: e.index })
    if (e.box.h > cur.coreH) {
      cur.coreH = e.box.h
      cur.anchor = lineAnchorOf(e.box)
    }
    cur.top = Math.min(cur.top, e.box.y)
    cur.bottom = Math.max(cur.bottom, e.box.y + e.box.h)
  }
  // 附着：与哪一行 y 正重叠最多就归哪一行；平局取行锚更近者，再取行序在前者
  for (const e of deferred) {
    let best: LineBuild<T> | null = null
    let bestOverlap = 0
    for (const line of lines) {
      const overlap = yOverlapOf(e.box, { y: line.top, h: line.bottom - line.top })
      if (overlap <= 0) continue
      const closer = Math.abs(lineAnchorOf(e.box) - line.anchor) < Math.abs(lineAnchorOf(e.box) - (best?.anchor ?? Infinity))
      if (overlap > bestOverlap || (overlap === bestOverlap && closer)) {
        best = line
        bestOverlap = overlap
      }
    }
    if (best === null) open(e, false)
    else best.members.push({ item: e.item, index: e.index })
  }
  return lines
    .map((line) => ({
      anchor: line.anchor,
      coreH: line.coreH,
      core: line.core.sort((p, q) => p.index - q.index).map((m) => m.item),
      top: line.top,
      bottom: line.bottom,
      members: line.members.sort((p, q) => p.index - q.index).map((m) => m.item)
    }))
    .sort((p, q) => p.anchor - q.anchor || p.top - q.top)
    .map(({ members, core, anchor, coreH, top, bottom }) => ({ members, core, anchor, coreH, top, bottom }))
}
