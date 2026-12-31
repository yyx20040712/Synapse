import { MinHeap } from '../../../../shared/lineage/routing/min-heap'
import type { Pt, Rect } from './anchors'
import { CELL_EPS, LANE_INSET, type Lane, type LaneTable } from './grid'
import { covered, stubClear } from './clearance'
import type { LaneOccupancy } from './occupancy'
import { compareSpacing, LaneSpacing, type SpacingCost } from './lane-spacing'

export type Axis = 'v' | 'h'
type Dir = 'up' | 'down' | 'left' | 'right'

/** 队列并列时的方向全序（§3.2「方向序」可执行定义：上0/下1/右2/左3） */
const DIR_ORDER: Record<Dir, number> = { up: 0, down: 1, right: 2, left: 3 }

/** 锚几何（axis=桩所在车道轴；sign=外法线符号；dir=外法线方向=首段行进方向） */
export interface AnchorGeom {
  pt: Pt
  axis: Axis
  sign: 1 | -1
  dir: Dir
}

// ── 交点图 Dijkstra（§3.2）──────────────────────────────────────────────

/** 队列条目（优先级=(turns,len,y,x,dir) 全序；key/prev=数值状态键（拐点坐标
 *  =条目 x/y——重构期零额外分配） */
interface Entry {
  turns: number
  len: number
  y: number
  x: number
  dir: Dir
  key: number
  prev: number
}

function compareDistance(a: Entry, b: Entry): number {
  if (a.turns !== b.turns) return a.turns - b.turns
  return Math.abs(a.len - b.len) > CELL_EPS ? a.len - b.len : 0
}

function cmpEntry(a: Entry, b: Entry): number {
  const distance = compareDistance(a, b)
  if (distance !== 0) return distance
  if (Math.abs(a.y - b.y) > CELL_EPS) return a.y - b.y
  if (Math.abs(a.x - b.x) > CELL_EPS) return a.x - b.x
  return DIR_ORDER[a.dir] - DIR_ORDER[b.dir]
}

/** 搜索上下文（useOcc=false=溢出重跑：占用不判、alive 恒生效；坐标→道
 *  索引映射与 nv/nh 供数值状态键——字符串拼接在 ~10⁵ 转移量级是热点）。
 *  [搜索域定义·F-LANEGRID-01 B2 回炉 B-1] lanes/vBy/hBy=**窗口搜索子表**：
 *  窗=两锚 bbox±SEARCH_WINDOW ∪ 边侧道族 ∪ 外区带族（grid.bands 界内族员
 *  恒置窗内——强制绕行族不被裁）∪ 桩端道/两锚道（corridor starts 与
 *  aLane/bLane 逐道并回）。窗内无解 → **全表重跑**（消灭窗剪枝假 blocked）。
 *  已知边界：窗内成功但全局更少拐走廊在窗外的理论态仍取窗内解——搜索域
 *  ≠全表的残余边界，B4 随设计 §3.2 补「搜索域=窗口规则」段呈裁 */
export interface SearchPlan {
  lanes: LaneTable
  allLanes: LaneTable
  occ: LaneOccupancy
  useOcc: boolean
  own: readonly Rect[]
  a: AnchorGeom
  b: AnchorGeom
  aLane: Lane
  bLane: Lane
  nv: number
  nh: number
  vBy: ReadonlyMap<number, Lane>
  hBy: ReadonlyMap<number, Lane>
  /** 搜索期副作用标记：占用表是否真实拦截过候选段（false 时溢出重跑与首轮
   *  逐判定恒同——重跑可跳过的可靠依据） */
  occHit: boolean
}

/** 状态键（数值）：来向轴 v=0 区/h=nv·nh 区 + 竖道 id×nh+横道 id（交点图
 *  上界 |V|·|H|·2 ~10⁴——设计 §9 性能锚口径；GOAL/START 用负数保留位） */
const GOAL_KEY = -1
const START_KEY = -2

function stateKey(plan: SearchPlan, inAxis: Axis, vLane: Lane, hLane: Lane): number {
  return (inAxis === 'v' ? 0 : plan.nv * plan.nh) + vLane.id * plan.nh + hLane.id
}

/** 段可行性（中段/末桩共用）：alive 覆盖 ∧（useOcc 时）占用无冲突 */
function segOpen(plan: SearchPlan, lane: Lane, axis: Axis, lo: number, hi: number): boolean {
  if (!covered(lo, hi, lane.alive)) return false
  if (!plan.useOcc) return true
  if (plan.occ.conflicts(axis, lane.coord, { lo, hi })) {
    plan.occHit = true
    return false
  }
  return true
}

/** 状态扩张：来向轴垂直转向，沿转向道行进至任一交叉（直通=跳过中间交点的
 *  长转移；已 settle 状态不再入队——弹出端兜底之外的前置减流）。[性能锚]
 *  劣势条目先于段净空判定剪除（被支配候选的 segOpen 是长程边热点——剪除
 *  不改变 settle 胜者：劣势条目本会在弹出时被弃） */
function expand(
  plan: SearchPlan,
  st: { x: number; y: number; inAxis: Axis },
  base: Entry,
  candidates: readonly Lane[],
  settled: ReadonlyMap<number, unknown>,
  pendingBest: ReadonlyMap<number, Entry>,
  keepTies: boolean,
  push: (e: Entry) => void
): void {
  if (st.inAxis === 'v') {
    const hl = plan.hBy.get(st.y)
    if (hl === undefined) return
    const vl0 = plan.vBy.get(st.x)
    if (vl0 === undefined) return
    for (const vl of candidates) {
      if (vl.id === vl0.id) continue
      const key = stateKey(plan, 'h', vl, hl)
      if (settled.has(key)) continue // [性能锚] settle 前置（段判定是热点）
      const cand: Entry = {
        turns: base.turns + 1,
        len: base.len + Math.abs(vl.coord - st.x),
        y: st.y,
        x: vl.coord,
        dir: vl.coord > st.x ? 'right' : 'left',
        key,
        prev: base.key
      }
      const cur = pendingBest.get(key)
      if (cur !== undefined && (keepTies ? compareDistance(cur, cand) < 0 : cmpEntry(cur, cand) <= 0)) continue
      if (!segOpen(plan, hl, 'h', Math.min(st.x, vl.coord), Math.max(st.x, vl.coord))) continue
      push(cand)
    }
  } else {
    const vl = plan.vBy.get(st.x)
    if (vl === undefined) return
    const hl0 = plan.hBy.get(st.y)
    if (hl0 === undefined) return
    for (const hl of candidates) {
      if (hl.id === hl0.id) continue
      const key = stateKey(plan, 'v', vl, hl)
      if (settled.has(key)) continue
      const cand: Entry = {
        turns: base.turns + 1,
        len: base.len + Math.abs(hl.coord - st.y),
        y: hl.coord,
        x: st.x,
        dir: hl.coord > st.y ? 'down' : 'up',
        key,
        prev: base.key
      }
      const cur = pendingBest.get(key)
      if (cur !== undefined && (keepTies ? compareDistance(cur, cand) < 0 : cmpEntry(cur, cand) <= 0)) continue
      if (!segOpen(plan, vl, 'v', Math.min(st.y, hl.coord), Math.max(st.y, hl.coord))) continue
      push(cand)
    }
  }
}

/** 末桩的几何条件。试搜筛交叉道和实际入桩共用，只有实际入桩才判占用。 */
function canEnterStub(plan: SearchPlan, at: number): boolean {
  const { axis, pt, sign } = plan.b
  const end = axis === 'v' ? pt.y : pt.x
  return (at - end) * sign >= LANE_INSET - CELL_EPS && stubClear(plan.bLane, axis, end, at, plan.own)
}

/** 末桩转移：状态落目标锚道垂轴交点时转向入桩（占用参与阻塞；豁免=目标锚端 LANE_INSET） */
function goalEntry(plan: SearchPlan, st: { x: number; y: number; inAxis: Axis }, base: Entry): Entry | null {
  const push = (len: number, y: number, x: number, dir: Dir): Entry => ({
    turns: base.turns + 1,
    len: base.len + len,
    y,
    x,
    dir,
    key: GOAL_KEY,
    prev: base.key
  })
  if (plan.b.axis === 'v') {
    if (st.inAxis !== 'h' || Math.abs(st.x - plan.bLane.coord) > CELL_EPS) return null
    const y2 = st.y
    if (!canEnterStub(plan, y2)) return null
    const len = Math.abs(y2 - plan.b.pt.y)
    if (plan.useOcc && plan.occ.conflicts('v', plan.bLane.coord, { lo: Math.min(y2, plan.b.pt.y), hi: Math.max(y2, plan.b.pt.y) })) {
      plan.occHit = true
      return null
    }
    return push(len, y2, st.x, y2 < plan.b.pt.y ? 'down' : 'up')
  }
  if (st.inAxis !== 'v' || Math.abs(st.y - plan.bLane.coord) > CELL_EPS) return null
  const x2 = st.x
  if (!canEnterStub(plan, x2)) return null
  const len = Math.abs(x2 - plan.b.pt.x)
  if (plan.useOcc && plan.occ.conflicts('h', plan.bLane.coord, { lo: Math.min(x2, plan.b.pt.x), hi: Math.max(x2, plan.b.pt.x) })) {
    plan.occHit = true
    return null
  }
  return push(len, plan.b.pt.y, x2, x2 < plan.b.pt.x ? 'right' : 'left')
}

type Starts = ReadonlyArray<{ pt: Pt; len: number }>
interface ShortSearch {
  turns: number
  target: Lane[]
  approach: Lane[]
}

/** [UX2] 长图中同一竖道会经过大量横道。先求最多四拐的最优解：每拐换轴，
 *  首末同轴只可能偶数拐，异轴只可能奇数拐。只筛掉剩余步数内无法入桩的交点，
 *  保持窗口子表的 id 和顺序。没找到就按原占用规则完整搜索，不提前进入溢出。 */
export function runSearch(plan: SearchPlan, starts: Starts): Pt[] | null {
  if (starts.length === 0) return null
  const axis = plan.b.axis
  const short: ShortSearch = {
    turns: axis === plan.a.axis ? 4 : 3,
    target: plan.lanes[axis].filter((lane) => Math.abs(lane.coord - plan.bLane.coord) <= CELL_EPS),
    approach: (axis === 'v' ? plan.lanes.h : plan.lanes.v).filter((lane) => canEnterStub(plan, lane.coord))
  }
  // 试搜的占用命中不能代替完整搜索的 occHit，也不复用它的队列和已定案集合。
  return search({ ...plan, occHit: false }, starts, short) ?? search(plan, starts)
}

/** [UX8] 每次转移（含入桩）都加一拐，同键等拐等长的前驱在出堆前已全部到达。
 *  同一交点和来向轴的后续可走段相同，只需沿终点的并列前驱比较，每个前缀算一次。
 *  GOAL 条目记的是末转点而非锚，最后一段要算到目标锚。 */
function preferSpacing(plan: SearchPlan, settled: Map<number, Entry>, ties: ReadonlyMap<number, Entry[]>): void {
  const spacing = new LaneSpacing(plan.allLanes, plan.occ.spacing ?? plan.occ)
  const costs = new Map<number, SpacingCost>([[START_KEY, { manualOverlap: 0, adjacent: 0 }]])
  function choose(key: number): SpacingCost {
    const cached = costs.get(key)
    if (cached) return cached
    const candidates = ties.get(key) ?? [settled.get(key)!]
    let best = candidates[0]!
    let cost: SpacingCost | undefined
    for (const entry of candidates) {
      const base = choose(entry.prev)
      const from = entry.prev === START_KEY ? plan.a.pt : settled.get(entry.prev)!
      const next = spacing.extend(base, from, key === GOAL_KEY ? plan.b.pt : entry)
      if (!cost || (compareSpacing(next, cost) || cmpEntry(entry, best)) < 0) {
        best = entry
        cost = next
      }
    }
    settled.set(key, best)
    costs.set(key, cost!)
    return cost!
  }
  choose(GOAL_KEY)
}

/** 单轮搜索：starts=桩端集（turns=0 计）；返回拐点列 [P1..Pk]（不含两端锚点），无解=null。
 *  [性能锚] pendingBest=每状态键在堆内的最优条目（cmpEntry 全序）。劣与恰等的后到条目
 *  皆不入堆（大夹具重复条目 ~10²/键量级是长程边热点根因）。等距的可行前驱另存，
 *  只在找到目标时择优；仍并列保持 B2b 的坐标、方向和先到序。 */
function search(plan: SearchPlan, starts: Starts, short?: ShortSearch): Pt[] | null {
  const heap = new MinHeap(cmpEntry)
  const settled = new Map<number, Entry>()
  const pendingBest = new Map<number, Entry>()
  const keepTies = plan.useOcc && !(plan.occ.spacing ?? plan.occ).empty
  const ties = new Map<number, Entry[]>()
  const push = (e: Entry): void => {
    const cur = pendingBest.get(e.key)
    if (cur !== undefined) {
      if (keepTies && compareDistance(cur, e) === 0) {
        const peers = ties.get(e.key)
        if (peers) peers.push(e)
        else ties.set(e.key, [cur, e])
      } else if (compareDistance(cur, e) > 0) ties.delete(e.key)
      if (cmpEntry(cur, e) <= 0) return
    }
    pendingBest.set(e.key, e)
    heap.push(e)
  }
  for (const s of starts) {
    const vl = plan.vBy.get(s.pt.x)
    const hl = plan.hBy.get(s.pt.y)
    if (vl === undefined || hl === undefined) continue
    push({
      turns: 0,
      len: s.len,
      y: s.pt.y,
      x: s.pt.x,
      dir: plan.a.dir,
      key: stateKey(plan, plan.a.axis, vl, hl),
      prev: START_KEY
    })
  }
  while (heap.size > 0) {
    const e = heap.pop()!
    if (settled.has(e.key)) continue // settle-first-wins
    pendingBest.delete(e.key)
    const inAxis: Axis = e.key === GOAL_KEY ? (plan.b.axis === 'v' ? 'h' : 'v') : e.key < plan.nv * plan.nh ? 'v' : 'h'
    settled.set(e.key, e)
    if (e.key === GOAL_KEY) {
      if (ties.size > 0) preferSpacing(plan, settled, ties)
      const pts: Pt[] = []
      let cur = settled.get(GOAL_KEY)!.prev
      while (cur !== START_KEY) {
        const s = settled.get(cur)
        if (s === undefined) break
        pts.push({ x: s.x, y: s.y })
        cur = s.prev
      }
      return pts.reverse()
    }
    const st = { x: e.x, y: e.y, inAxis }
    const goal = goalEntry(plan, st, e)
    if (goal !== null && !settled.has(GOAL_KEY)) push(goal)
    let candidates = plan.lanes[inAxis]
    if (short) {
      // 最后一拐是上面的入桩。倒数第二拐必须走到目标锚道，再前一拐须到可接桩的交叉道。
      const left = short.turns - e.turns
      if (left === 1) continue
      if (left === 2) candidates = short.target
      if (left === 3) candidates = short.approach
    }
    expand(plan, st, e, candidates, settled, pendingBest, keepTies, push)
  }
  return null
}
