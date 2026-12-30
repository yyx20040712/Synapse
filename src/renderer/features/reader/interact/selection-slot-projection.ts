/**
 * [B1-U2 单元 1-②] selection-slot-projection —— 元素槽位违例解析的投影件
 * （自 selection-drag-controller.ts 拆出；设计稿 docs/design/2026-11-21_
 * selection-correctness-a1-a5.md §6 行数预算「槽位投影拆独立件」）。
 * [RW1/RW2] 修订：行判据改走 selection-row-lines 单源；指针未命中任何盒时的
 * 候选收窄改按「按下所在行的起始盒 + 目标行内的栏缝级间隙」。修前的收窄取
 * 「当前行里含按下 x 的第一个盒」——两栏并在一块时，按下行的盒在当前行找不
 * 到就取当前行最近的盒，焦点被吸到对栏近缘或退回首行。
 *
 * ── 行为层 ──
 * - 槽位投影（新路径，与控制器既有 projectTo 二值路径并存且互不替代）：
 *   y 先按行带映射（rowBandsOf：行锚升序单源；带内=该带；带间隙=距 y 最近带、
 *   等距取上带；越首带顶=视觉首带、越末带底=视觉末带）。指针落在某成员盒的
 *   矩形内（x、y 都在盒内——含附在行上的上下标与高项）时，目标行=该成员
 *   所在行。→ 行内取与指针 x 水平距离最小的盒（距盒左/右缘的净空；盒内=0；
 *   等距取 x 更小者）→ 取该盒的最近边界（盒左缘=offset 0 / 盒右缘=文本尾；
 *   盒内取较近一侧）。
 *   [UI04] 拖过两行之间时，容器槽位、目标 span 槽位及反拖误落的行首
 *   按原 x 在盒内取字符。起点、坍缩光标与真正的字符端点不走此分支。
 *   x 语义=「目标行内、与起始盒未被栏缝隔开的盒中，最近盒按 x 距离」。
 * - 候选收窄（[B1-U3 单元 6] 修订——INV-181）：仅当指针横向未命中行内任何
 *   盒（缝带/栏外空白形态）且 origin 在场时生效。起始盒取自**按下所在行**：
 *   origin.box（控制器记下的按下命中盒）；没有则在全部盒中找含按下点的盒，
 *   再没有取距按下点 x 最近的盒。目标行内相邻两枚有字形盒之间的间隙，宽
 *   ≥ 栏缝下限（selection-column-layout gutterGapThreshold，与行内断段阈值
 *   同源）即为栏缝级间隙：
 *     · 指针落在某个栏缝级间隙里——取起始盒所在的一侧（起始盒跨在间隙上
 *       时按中心判侧）；
 *     · 指针与起始盒之间隔着栏缝级间隙——停在起始侧；
 *     · 其余（同一行连续碎片之间只有行内间隙）——目标行全部盒都是候选。
 *   同一行多个横排碎片拖到最后片段以外的空白，焦点落在最后片段尾；两栏并
 *   在一块时中缝仍不授权跨栏。指针命中盒内=明确入栏，收窄门不触发。
 * - projectTo（既有二值路径：px≥blockX1→行尾 / px≤blockX0→行首）留在控制器
 *   本件不触——受锁 F-SELBLK-01 测试链锁死其行为。
 *
 * ── 接口层 ──
 * - export interface SlotItem { box: LineBox; text: Text }（控制器 DragItem 同构）
 * - export interface RowBandOfItems { items: SlotItem[]; top: number; bottom: number }
 * - export function rowBandsOf(items): RowBandOfItems[]（行判据单源；top/bottom=
 *   核心成员范围——控制器 projectTo 与槽位投影共用）
 * - projectCaretTo(items, x, y, origin?, focus?)：槽位投影；origin={x,y,box?}；
 *   仅非坍缩的拖选末端传 focus。
 *
 * ── 架构层 ──
 * - 依赖单向：本件→selection-row-lines（行判据）→selection-column-layout
 *   （LineBox 类型、栏缝下限）；零 DOM 写、零 React。量测盒由控制器传入，
 *   行间字符位置由浏览器按实际排版返回。
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 每次 selectionchange 违例核查调用一次，O(行数+行内成员数)；测试=
 *   selection-b1-a4-slot.test（经控制器装配）+ selection-drag-controller.test
 *   受锁链 + selection-b1-u3-slot-column.test（中缝与明确入栏）+
 *   selection-layout-origin.test（起始盒取自按下行、多碎片行、高项不桥接）。
 */
import { gutterGapThreshold, type LineBox } from './selection-column-layout'
import { groupIntoLines } from './selection-row-lines'

/** 量测项：textLayer 本地行盒+其文本节点（控制器 DragItem 同构） */
export interface SlotItem {
  box: LineBox
  text: Text
}

/** 行带（items=带内项，输入序；top/bottom=核心成员的纵向范围=行的判定范围） */
export interface RowBandOfItems {
  items: SlotItem[]
  top: number
  bottom: number
}

/** 槽位投影的按下点（层本地坐标）；box=按下命中的盒（控制器记下，可缺省） */
export interface SlotOrigin {
  x: number
  y: number
  box?: LineBox
}

/** 锚块行带（行判据单源=selection-row-lines）：控制器 projectTo 二值路径与
 *  槽位投影共用 */
export function rowBandsOf(items: readonly SlotItem[]): RowBandOfItems[] {
  return groupIntoLines(items, (it) => it.box).map((line) => ({ items: line.members, top: line.top, bottom: line.bottom }))
}

/** y → 行带（带内=该带；间隙=距 y 最近带、等距取上带；越顶/越底=视觉首/末带） */
export function bandAtY(bands: readonly RowBandOfItems[], y: number): RowBandOfItems | null {
  if (bands.length === 0) return null
  const first = bands[0]!
  const last = bands[bands.length - 1]!
  if (y > last.bottom) return last
  if (y < first.top) return first
  for (let i = 0; i < bands.length; i += 1) {
    const b = bands[i]!
    if (y > b.bottom) continue
    if (y >= b.top) return b
    const prev = bands[i - 1]!
    return y - prev.bottom <= b.top - y ? prev : b
  }
  return last
}

/** 指针 x 到盒的水平净空（盒内=0） */
function xGapTo(item: SlotItem, x: number): number {
  if (x < item.box.x) return item.box.x - x
  if (x > item.box.x + item.box.w) return x - (item.box.x + item.box.w)
  return 0
}

/** 目标行：指针落在某成员盒的矩形内时取该成员所在行，否则按 y 取最近行 */
function bandAtPoint(bands: readonly RowBandOfItems[], x: number, y: number): RowBandOfItems | null {
  const hit = bands.find((b) => b.items.some((it) => xGapTo(it, x) === 0 && y >= it.box.y && y <= it.box.y + it.box.h))
  return hit ?? bandAtY(bands, y)
}

/** 按下所在行的起始盒：origin.box 优先；否则含按下点的盒；再否则距按下点最近的盒 */
function startItemOf(items: readonly SlotItem[], origin: SlotOrigin): SlotItem {
  if (origin.box !== undefined) {
    const recorded = items.find((it) => it.box === origin.box)
    if (recorded !== undefined) return recorded
  }
  const row = bandAtY(rowBandsOf(items), origin.y)
  const candidates = row === null ? items : row.items
  return candidates.reduce((best, it) => {
    const d = Math.abs(xGapTo(it, origin.x))
    const bestD = Math.abs(xGapTo(best, origin.x))
    return d < bestD || (d === bestD && it.box.x < best.box.x) ? it : best
  }, candidates[0]!)
}

/** 栏缝级间隙（左缘升序）：目标行内相邻两枚有字形盒之间宽 ≥ 下限的净空 */
function columnGapsOf(band: RowBandOfItems): Array<{ left: number; right: number }> {
  const solid = band.items.filter((it) => it.box.blank !== true).map((it) => it.box).sort((p, q) => p.x - q.x)
  if (solid.length < 2) return []
  const left = solid[0]!.x
  const reach = Math.max(...solid.map((b) => b.x + b.w))
  const minWidth = gutterGapThreshold(Math.max(...solid.map((b) => b.h)), reach - left)
  const gaps: Array<{ left: number; right: number }> = []
  let edge = left
  for (const b of solid) {
    if (b.x - edge >= minWidth) gaps.push({ left: edge, right: b.x })
    edge = Math.max(edge, b.x + b.w)
  }
  return gaps
}

/** 栏缝级间隙把目标行切成几段：位置在某道间隙右界之右即进入下一段 */
function segmentIndexAt(gaps: readonly { left: number; right: number }[], at: number): number {
  let index = 0
  for (const g of gaps) {
    if (at >= g.right) index += 1
  }
  return index
}

/** 指针未命中时的候选（头注行为层「候选收窄」）：目标行被栏缝级间隙切开
 *  后，只取起始盒（按中心定位）所在的那一段——指针落在间隙里算这一段，指针
 *  越过间隙停在栏外空白也算这一段（与已分块时投回锚块同一结果） */
function narrowToStartSide(band: RowBandOfItems, start: LineBox): SlotItem[] {
  const gaps = columnGapsOf(band)
  if (gaps.length === 0) return band.items
  const segment = segmentIndexAt(gaps, start.x + start.w / 2)
  return band.items.filter((it) => segmentIndexAt(gaps, it.box.x) === segment)
}

/** [B1-U2 单元 1-②][B1-U3 单元 6] 槽位投影（新路径）：目标行→最近盒→该盒最近
 *  字符边界。指针未命中行内任何盒且 origin 在场时，按头注行为层的候选收窄
 *  约束焦点：两栏并在一块、中缝没有指针明确授权时，焦点不得越过栏缝级间隙
 *  投向对栏（巨块无栏表时授权层防线失守的兜底）。 */
export function projectCaretTo(
  items: readonly SlotItem[], x: number, y: number,
  origin?: SlotOrigin,
  focus?: { boundary: Node | null; clientX: number; layerTop: number }
): { node: Text; offset: number } | null {
  if (items.length === 0) return null
  const bands = rowBandsOf(items)
  const band = bandAtPoint(bands, x, y)
  if (band === null) return null
  let candidates = band.items
  if (origin !== undefined && band.items.every((it) => xGapTo(it, x) > 0)) {
    candidates = narrowToStartSide(band, startItemOf(items, origin).box)
  }
  let best = candidates[0]!
  let bestGap = xGapTo(best, x)
  for (const it of candidates) {
    const gap = xGapTo(it, x)
    if (gap < bestGap || (gap === bestGap && it.box.x < best.box.x)) {
      best = it
      bestGap = gap
    }
  }
  if (focus !== undefined) {
    const { boundary } = focus
    if (boundary === best.text) {
      if (y >= band.top) return null
    } else if (boundary !== null && boundary !== best.text.parentElement) return null
    const between = y > bands[0]!.bottom && y < bands[bands.length - 1]!.top && (y < band.top || y > band.bottom)
    if (between && x > best.box.x && x < best.box.x + best.box.w) {
      // 行间的原生槽位没有字偏移。只借目标盒中线的命中，不从邻盒或浮层取字。
      const mid = focus.layerTop + best.box.y + best.box.h / 2
      const caret = best.text.ownerDocument.caretRangeFromPoint?.(focus.clientX, mid)
      if (caret?.startContainer === best.text && caret.startOffset <= best.text.length) {
        return { node: best.text, offset: caret.startOffset }
      }
    }
    // 只有容器槽位（boundary 为 null）必须投回锚块。同块端点无法细化时不改写。
    if (boundary !== null) return null
  }
  const offset = x - best.box.x <= best.box.x + best.box.w - x ? 0 : best.text.data.length
  return { node: best.text, offset }
}
