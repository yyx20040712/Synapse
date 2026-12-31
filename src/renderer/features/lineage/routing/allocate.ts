/**
 * [F-LANEGRID-01 B2a] allocate —— 车道网格单边分配器（设计稿
 * docs/design/2026-11-19_f-lanegrid01-design.md §3：§3.2 最小拐弯确定性
 * 搜索/§3.3 同锚错峰与占用登记/§3.4 段级溢出；裁决④叠加/⑤少拐优先）。
 * 输入=锚选择产出的两端锚（chain.ts 编排层）+车道表（grid.ts，仅布局派生）
 * +段级占用表（occupancy.ts，只读——登记由编排层执行）；输出=折线 pts+
 * 占道段（登记/观测载体）+冲突区间串。算法合约：
 * - 0 拐直连（§3.2）：两锚同轴同车道线且相向、整长 ≥LANE_INSET——首末段
 *   即整条路径，不参与错峰、不查占用（共线冲突按 §3.4 语义经 overlapSpans
 *   登记，与现状「12 锚全满共享原锚」一致）；
 * - 首段=源锚外法线桩（长 ≥LANE_INSET，桩端=车道交点）：走廊存活道序列
 *   按 (i mod K) 指派（§3.3 错峰；i=编排层按边序传入的同锚计数）；走廊空
 *   （K=0）=全部存活交叉道自由枚举（防御分支）；桩段占用豁免（错峰桩区
 *   ——阻塞不判，实际冲突照记 overlapSpans）；
 * - 中段搜索=车道交点图 Dijkstra：状态=(交点, 来向车道轴)，代价向量
 *   (拐点数, 曼哈顿长度) 字典序。非溢出时在等价路径中优先避开手调重合、留一条空道，
 *   仍并列按原队列 (y, x, 方向序=上0/下1/右2/左3) 和先到次序。无随机/无 Date/无三角函数；
 * - 末段=目标锚外法线桩（长 ≥LANE_INSET；占用参与阻塞，无豁免）；
 * - 段可行性=alive 覆盖 ∧（非桩段）占用无冲突；本边源/目标卡死区豁免仅
 *   首/末桩段 LANE_INSET 内（avoid.polylineClearStubs 同口径：两卡同豁免、
 *   第三方永不豁免）；
 * - 溢出（§3.4）：占用阻塞无解→忽略占用重跑（alive 恒生效）→产
 *   overlapSpans（「轴+坐标:起-止」段级 provenance）+边级 overlapExempt；
 *   忽略占用仍无解→blocked（端点封死族/布局性不可达——INV-79 合同沿承）。
 * 观测条目格式 laneMarkOf=`v76:90-100`（0.1 量化）。纯函数零 DOM import。
 */
import { runSearch, type AnchorGeom, type Axis, type SearchPlan } from './lane-search'
import { type PickedAnchor, type Pt, type Rect } from './anchors'
// CELL_EPS/quant=grid 单源（量化域容差族——同柱直连/道身份/覆盖/堆比较消费）
import { CELL_EPS, LANE_INSET, LANE_PITCH, quant, type Interval, type Lane, type LaneTable } from './grid'
import { crossAlive, directClear, stubClear } from './clearance'
import type { LaneOccupancy } from './occupancy'

/** 占道段（axis 轴·coord 车道坐标·span 行进跨距；stub=错峰桩区标记——编排层登记透传，B4 ⑥c 双重校验消费） */
export interface AllocSeg {
  axis: Axis
  coord: number
  span: Interval
  stub: boolean
}

/** 单边分配产物（status='blocked'=端点封死/布局不可达：pts/segs 空、不占道） */
export interface AllocateOutcome {
  status: 'ok' | 'blocked'
  direct: boolean
  pts: Pt[]
  segs: AllocSeg[]
  overlapSpans: string[]
}

/** 分配输入（锚=chain 锚选择胜出态；staggerIndex=同 (卡,锚) 已到边计数——§3.3 指派 i） */
export interface AllocateInput {
  src: Rect
  srcAnchor: PickedAnchor
  tgt: Rect
  tgtAnchor: PickedAnchor
  staggerIndex: number
}

/** 观测条目：「轴+坐标:起-止」（0.1 量化——laneMarks/overlapSpans 同格式单源） */
export const laneMarkOf = (seg: AllocSeg): string =>
  `${seg.axis}${r1(seg.coord)}:${r1(seg.span.lo)}-${r1(seg.span.hi)}`

const r1 = (n: number): number => Math.round(n * 10) / 10

const geomOf = (p: PickedAnchor): AnchorGeom => {
  if (p.side === 'top') return { pt: p.pt, axis: 'v', sign: -1, dir: 'up' }
  if (p.side === 'bottom') return { pt: p.pt, axis: 'v', sign: 1, dir: 'down' }
  if (p.side === 'left') return { pt: p.pt, axis: 'h', sign: -1, dir: 'left' }
  return { pt: p.pt, axis: 'h', sign: 1, dir: 'right' }
}

/** 车道按坐标取道（CELL_EPS 容差〔grid 单源〕——锚点坐标浮点残差不蚀道身份） */
const laneAt = (lanes: readonly Lane[], coord: number): Lane | undefined =>
  lanes.find((l) => Math.abs(l.coord - coord) <= CELL_EPS)

/** 走廊存活道序列（§3.3 错峰指派域）：候选=锚定边±(LANE_INSET+LANE_PITCH·k) 逐 k 枚举，
 *  候选不在表=走廊尽（族间断链即止——行隙 7 道/左缘带 1 道口径）；死道（桩段不通或交点
 *  不可用）滤除不断链；空序列=自由枚举防御分支 */
function corridorLanes(lanes: LaneTable, a: AnchorGeom, aLane: Lane, own: readonly Rect[]): Lane[] {
  const perp = a.axis === 'v' ? lanes.h : lanes.v
  const anchorC = a.axis === 'v' ? a.pt.y : a.pt.x
  const crossC = a.axis === 'v' ? a.pt.x : a.pt.y
  const out: Lane[] = []
  for (let k = 0; ; k++) {
    const cand = quant(anchorC + a.sign * (LANE_INSET + k * LANE_PITCH))
    const lane = laneAt(perp, cand)
    if (lane === undefined) break
    if (stubClear(aLane, a.axis, anchorC, cand, own) && crossAlive(lane, crossC)) out.push(lane)
  }
  return out
}

/** 自由桩端枚举（K=0 防御）：外法线侧全部存活交叉道（距锚 ≥LANE_INSET） */
function freeStubStarts(
  lanes: LaneTable,
  a: AnchorGeom,
  aLane: Lane,
  own: readonly Rect[]
): Array<{ pt: Pt; len: number }> {
  const perp = a.axis === 'v' ? lanes.h : lanes.v
  const anchorC = a.axis === 'v' ? a.pt.y : a.pt.x
  const crossC = a.axis === 'v' ? a.pt.x : a.pt.y
  const out: Array<{ pt: Pt; len: number }> = []
  for (const lane of perp) {
    if ((lane.coord - anchorC) * a.sign < LANE_INSET - CELL_EPS) continue
    if (!stubClear(aLane, a.axis, anchorC, lane.coord, own) || !crossAlive(lane, crossC)) continue
    const pt = a.axis === 'v' ? { x: aLane.coord, y: lane.coord } : { x: lane.coord, y: aLane.coord }
    out.push({ pt, len: Math.abs(lane.coord - anchorC) })
  }
  return out
}

/** [搜索域定义] 搜索窗口（两锚 bbox 外扩量——px；80=10 道步长：覆盖局部
 *  绕行到最近行隙/列隙道的合理域——强制绕行族另由 bands 恒置窗内；43 卡
 *  大夹具全表搜索的 ~10⁷ 转移量级降至 ~10⁴） */
const SEARCH_WINDOW = 80

/** 折线→占道段列（stubFirst=搜索路径首段错峰桩标记；直连整段非桩——坐标=两端均值量化，
 *  锚点浮点残差坍缩回道格） */
function segsOf(pts: readonly Pt[], stubFirst: boolean): AllocSeg[] {
  const out: AllocSeg[] = []
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1]!
    const q = pts[i]!
    const dx = Math.abs(q.x - p.x)
    const dy = Math.abs(q.y - p.y)
    if (dx <= CELL_EPS && dy > CELL_EPS) {
      out.push({ axis: 'v', coord: quant((p.x + q.x) / 2), span: { lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) }, stub: stubFirst && i === 1 })
    } else if (dy <= CELL_EPS && dx > CELL_EPS) {
      out.push({ axis: 'h', coord: quant((p.y + q.y) / 2), span: { lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) }, stub: stubFirst && i === 1 })
    }
  }
  return out
}

/** 与占用表逐段比对（§3.4/§3.3 复用登记）：实际冲突区间（正重叠 ∧ |Δcoord|<LANE_PITCH）→串列（去重保序） */
function overlapAgainst(occ: LaneOccupancy, segs: readonly AllocSeg[]): string[] {
  const marks = new Set<string>()
  for (const s of segs) {
    for (const r of occ.segments()) {
      if (r.axis !== s.axis || Math.abs(r.coord - s.coord) >= LANE_PITCH) continue
      const lo = Math.max(s.span.lo, r.span.lo)
      const hi = Math.min(s.span.hi, r.span.hi)
      if (hi - lo > CELL_EPS) marks.add(laneMarkOf({ ...s, span: { lo, hi } }))
    }
  }
  return [...marks]
}

/** 搜索计划构造（lane 子表→稠密 id 重编+索引映射；窗口/全表两处复用——
 *  id 重编 0..n−1 稠密序：stateKey 轴区编码以 plan.nv/nh 为界，全表稀疏 id
 *  会跨区碰撞〔窗口内 id ≥ nv 的竖道被误读为横道区〕） */
function buildPlan(
  lanes: LaneTable,
  subV: Lane[],
  subH: Lane[],
  occ: LaneOccupancy,
  useOcc: boolean,
  own: readonly Rect[],
  a: AnchorGeom,
  b: AnchorGeom,
  aLane: Lane,
  bLane: Lane
): SearchPlan {
  const lanesSub: LaneTable = { v: subV, h: subH }
  return {
    lanes: lanesSub,
    allLanes: lanes,
    occ,
    useOcc,
    own,
    a,
    b,
    aLane,
    bLane,
    nv: subV.length,
    nh: subH.length,
    vBy: new Map(subV.map((l) => [l.coord, l] as const)),
    hBy: new Map(subH.map((l) => [l.coord, l] as const)),
    occHit: false
  }
}

/** 子表过滤（keep 谓词+id 重编） */
const subOf = (full: readonly Lane[], keep: (l: Lane) => boolean): Lane[] =>
  full.filter(keep).map((l, i) => ({ ...l, id: i }))

/** 单边分配主口（编排层逐边调用；确定性：同 (输入, 车道表, 占用表) 恒同输出） */
export function allocateEdge(inp: AllocateInput, lanes: LaneTable, occ: LaneOccupancy): AllocateOutcome {
  const a = geomOf(inp.srcAnchor)
  const b = geomOf(inp.tgtAnchor)
  const own = [inp.src, inp.tgt]
  const aLanes = a.axis === 'v' ? lanes.v : lanes.h
  const bLanes = b.axis === 'v' ? lanes.v : lanes.h
  const aLane = laneAt(aLanes, a.axis === 'v' ? a.pt.x : a.pt.y)
  const bLane = laneAt(bLanes, b.axis === 'v' ? b.pt.x : b.pt.y)
  if (aLane === undefined || bLane === undefined) {
    return { status: 'blocked', direct: false, pts: [], segs: [], overlapSpans: [] }
  }
  // ── 0 拐直连（§3.2/§3.3）：同轴同道线相向、整长 ≥LANE_INSET；不查占用（冲突按 §3.4 登记） ──
  if (
    a.axis === b.axis &&
    Math.abs(aLane.coord - bLane.coord) <= CELL_EPS
  ) {
    const from = a.axis === 'v' ? a.pt.y : a.pt.x
    const to = b.axis === 'v' ? b.pt.y : b.pt.x
    const delta = to - from
    if (Math.abs(delta) >= LANE_INSET - CELL_EPS && delta * a.sign > 0 && delta * b.sign < 0 && directClear(aLane, a.axis, from, to, own)) {
      const segs = segsOf([a.pt, b.pt], false)
      return { status: 'ok', direct: true, pts: [a.pt, b.pt], segs, overlapSpans: overlapAgainst(occ, segs) }
    }
  }
  // ── 首段锚定：走廊错峰指派（§3.3）→空走廊自由枚举（防御） ──
  const corridor = corridorLanes(lanes, a, aLane, own)
  let starts: Array<{ pt: Pt; len: number }>
  if (corridor.length > 0) {
    const lane = corridor[((inp.staggerIndex % corridor.length) + corridor.length) % corridor.length]!
    const anchorC = a.axis === 'v' ? a.pt.y : a.pt.x
    starts = [
      {
        pt: a.axis === 'v' ? { x: aLane.coord, y: lane.coord } : { x: lane.coord, y: aLane.coord },
        len: Math.abs(lane.coord - anchorC)
      }
    ]
  } else {
    starts = freeStubStarts(lanes, a, aLane, own)
  }
  // ── 搜索：占用阻塞无解→忽略占用重跑（§3.4 溢出）→仍无解=blocked ──
  // [搜索域定义] 窗=两锚 bbox±SEARCH_WINDOW ∪ 强制绕行族（bands 界）∪
  // 桩端道/两锚道；窗内无解→全表重跑（消灭窗剪枝假 blocked——B-1 修复）
  const xWinLo = Math.min(a.pt.x, b.pt.x) - SEARCH_WINDOW
  const xWinHi = Math.max(a.pt.x, b.pt.x) + SEARCH_WINDOW
  const yWinLo = Math.min(a.pt.y, b.pt.y) - SEARCH_WINDOW
  const yWinHi = Math.max(a.pt.y, b.pt.y) + SEARCH_WINDOW
  const bands = lanes.bands
  const inBandV = (l: Lane): boolean =>
    (bands?.vLeft !== undefined && l.coord <= bands.vLeft + CELL_EPS) ||
    (bands?.vRight !== undefined && l.coord >= bands.vRight - CELL_EPS)
  const inBandH = (l: Lane): boolean =>
    (bands?.hTop !== undefined && l.coord <= bands.hTop + CELL_EPS) ||
    (bands?.hBottom !== undefined && l.coord >= bands.hBottom - CELL_EPS)
  const keepV = (l: Lane): boolean => (l.coord >= xWinLo && l.coord <= xWinHi) || inBandV(l)
  const keepH = (l: Lane): boolean => (l.coord >= yWinLo && l.coord <= yWinHi) || inBandH(l)
  const mustV = new Set<Lane>()
  const mustH = new Set<Lane>()
  for (const s of starts) {
    const vl = laneAt(lanes.v, s.pt.x)
    const hl = laneAt(lanes.h, s.pt.y)
    if (vl !== undefined) mustV.add(vl)
    if (hl !== undefined) mustH.add(hl)
  }
  if (a.axis === 'v') mustV.add(aLane)
  else mustH.add(aLane)
  if (b.axis === 'v') mustV.add(bLane)
  else mustH.add(bLane)
  const plan = buildPlan(
    lanes,
    subOf(lanes.v, (l) => keepV(l) || mustV.has(l)),
    subOf(lanes.h, (l) => keepH(l) || mustH.has(l)),
    occ,
    true,
    own,
    a,
    b,
    aLane,
    bLane
  )
  // ── 搜索序：窗内（占用→溢出）→全表（占用→溢出）——全表重跑消灭窗剪枝
  //    假 blocked（B-1）；全表仍无解=真不可达（端点封死/布局性）
  let found = runSearch(plan, starts)
  if (found === null && plan.occHit) {
    found = runSearch({ ...plan, useOcc: false }, starts)
  }
  if (found === null && starts.length > 0) {
    // starts 空（桩端封死）=起点集与窗口无关地空——全表重跑恒同无解，跳过
    const fullPlan = buildPlan(lanes, subOf(lanes.v, () => true), subOf(lanes.h, () => true), occ, true, own, a, b, aLane, bLane)
    found = runSearch(fullPlan, starts)
    if (found === null && fullPlan.occHit) {
      found = runSearch({ ...fullPlan, useOcc: false }, starts)
    }
  }
  if (found === null) {
    return { status: 'blocked', direct: false, pts: [], segs: [], overlapSpans: [] }
  }
  const pts = [a.pt, ...found, b.pt]
  const segs = segsOf(pts, true)
  return { status: 'ok', direct: false, pts, segs, overlapSpans: overlapAgainst(occ, segs) }
}
