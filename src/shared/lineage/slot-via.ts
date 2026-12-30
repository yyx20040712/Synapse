/**
 * [UI02 计划 7 / 专项验收 3] rerouteSlotVia —— 手调折点随落槽保留。纯函数，
 * 两进程同函数同参（renderer 冻结与 main 重算各自由 SlotScene 调用）。
 * 需求=docs/design/2026-12-14_folder-workflow-requirements.md「按实际占槽寻路」。
 *
 * 只处理「落槽前成立、本次落槽后失效」的手调线（调用方只传携 via 的边）：
 * 1. 原非法保留：原值在 before 场景已不成立 → 原值返回，不修不清（显示仍
 *    blocked——遗产面不经本函数改写）。
 * 2. 未受影响保留：原值在 after 场景仍成立 → 原值返回（引用不变）。
 * 3. 相同平移：两端卡位移向量相同（整月下移）→ via 整体平移同量，成立即返回。
 * 4. 局部修复：基线链（after 原值链；两端同量位移时=平移链）的最长成立前缀与
 *    最长成立后缀原样保留，中段换成正交连接；按「保留原点数」降序枚举。
 *    新折点取终态车道表格点，不能绕回已保留的线段。避开全部实卡和年月文字
 *    （含两端卡，首末桩除外）；从锚出发的首段沿锚外法线，进入锚的末段沿外
 *    法线——钉定锚恒为端点不迁移。全部无解=null（仅该线转自动）。
 * 「成立」=正交 ∧ 无折返 ∧ finalizePath 净空，障碍集=第三方卡∪月标∪年份头
 * （源/目标卡豁免）——与 routeOne manual 分支同一终门，不另写谓词。
 * 确定性红线：无随机/无 Date/无三角函数；候选坐标排序去重，并列先到先得。
 */
import type { LineageEdgeState } from '../history/lineage-edge-contract'
import type { SlotScene } from '../history/lineage-slot-reroute-contract'
import { validateLineageVia, type LineageAnchor, type LineageViaPoint } from '../models/lineage'
import { anchorPoint, outwardNormal, selectAnchor, type Pt, type Rect, type Side } from './routing/anchors'
import { PAD, segHitsRect, STUB_PATH } from './routing/avoid'
import { finalizePath } from './routing/finalize'

import { buildLaneTable, CELL_EPS, type Lane } from './routing/grid'
import { MinHeap } from './routing/min-heap'

/** 搜索窗：原链包围盒外扩（与单边分配器搜索窗同值 80px） */
const WINDOW = 80
/** 中段最多拐点数（超出=困难个案） */
const MAX_TURNS = 10
const EPS = 1e-6
/** 代价刻度：拐点数为主、像素长度为辅（长度远小于 1e9） */
const SCALE = 1e9
const DIRS: ReadonlyArray<readonly [number, number]> = [[0, -1], [0, 1], [-1, 0], [1, 0]]

/** 膨胀障碍：box=按 PAD 膨胀的判定矩形；raw=原对象（首末桩豁免按引用比对） */
interface Blocker {
  raw: Rect
  box: Rect
}

/** 候选网格：xs/ys 升序去重；blocked*=1 表示相邻候选线间该子段被障碍阻挡 */
interface Grid {
  xs: number[]
  ys: number[]
  nx: number
  ny: number
  blockedV: Uint8Array
  blockedH: Uint8Array
  at: (axis: 'x' | 'y', v: number) => number
}

/** 搜索状态：到达 (xs[i],ys[j])，axis=来向（0 竖直/1 水平）；rank=拐点数·SCALE+长度 */
interface State {
  key: number
  prev: number
  i: number
  j: number
  axis: 0 | 1
  turns: number
  len: number
  rank: number
}

/** 连接口：from/to=衔接两端；head/tail=首末边允许方向；*Skip=首末桩豁免的端点卡 */
interface Joint {
  from: Pt
  to: Pt
  head: readonly Pt[]
  headMin: number
  headSkip: Rect | null
  tail: readonly Pt[]
  tailMin: number
  tailSkip: Rect | null
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < EPS
const quant = (v: number): number => Math.round(v * 1e6)
const pt = ([x, y]: readonly [number, number]): Pt => ({ x, y })
const dist = (p: Pt, q: Pt): number => Math.abs(q.x - p.x) + Math.abs(q.y - p.y)
const unit = (p: Pt, q: Pt): Pt => {
  const len = dist(p, q)
  return len === 0 ? { x: 0, y: 0 } : { x: (q.x - p.x) / len, y: (q.y - p.y) / len }
}
const isOrthogonal = (pts: readonly Pt[]): boolean =>
  pts.slice(1).every((p, i) => near(p.x, pts[i]!.x) || near(p.y, pts[i]!.y))
const hasReversal = (pts: readonly Pt[]): boolean =>
  pts.slice(2).some((c, i) => {
    const a = pts[i]!
    const b = pts[i + 1]!
    return (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < -EPS
  })

/** 修复不改变手调线的端点锚，也不沿原段折返。 */
const sound = (pts: readonly Pt[], src: Rect, tgt: Rect, third: readonly Rect[]): boolean =>
  isOrthogonal(pts) && !hasReversal(pts) && finalizePath(pts, [src, tgt], [src, tgt, ...third]).clearance !== 'blocked'

/** 全点链 [端锚 A, ...via, 端锚 B]——锚派生与 routeOne manual 分支同式（钉定直取/主向定边） */
function chainOf(edge: LineageEdgeState, via: readonly Pt[], src: Rect, tgt: Rect): Pt[] {
  const pin = (a: LineageAnchor | null, card: Rect, toward: Pt): Pt =>
    a === null ? selectAnchor(card, toward).pt : anchorPoint(card, a.side, a.slot)
  return [pin(edge.fromAnchor, src, via[0]!), ...via, pin(edge.toAnchor, tgt, via[via.length - 1]!)]
}

const sideOf = (pin: LineageAnchor | null, card: Rect, toward: Pt): Side =>
  pin === null ? selectAnchor(card, toward).side : pin.side

/** 衔接开口方向：与衔接段垂直（真拐点）或同向共线（原点降为共线点）；反向=折返不开 */
const openings = (d: Pt): Pt[] => (d.x === 0 && d.y === 0 ? DIRS.map(pt) : [pt([-d.y, d.x]), pt([d.y, -d.x]), d])

/** 两端卡同量位移 → via 整体平移；尺寸变化或位移不同 = null */
function translated(via: readonly Pt[], src0: Rect, tgt0: Rect, src1: Rect, tgt1: Rect): LineageViaPoint[] | null {
  const dx = src1.x - src0.x
  const dy = src1.y - src0.y
  const sameSize = (a: Rect, b: Rect): boolean => a.w === b.w && a.h === b.h
  if ((near(dx, 0) && near(dy, 0)) || !sameSize(src0, src1) || !sameSize(tgt0, tgt1)) return null
  if (!near(dx, tgt1.x - tgt0.x) || !near(dy, tgt1.y - tgt0.y)) return null
  return via.map((p) => ({ x: p.x + dx, y: p.y + dy }))
}

/** 候选网格：窗内相邻候选线子段逐段预判（整段净空 ⟺ 各相邻子段净空） */
function makeGrid(xsRaw: readonly number[], ysRaw: readonly number[], lo: Pt, hi: Pt, blockers: readonly Blocker[]): Grid {
  const axisOf = (raw: readonly number[], a: number, b: number): number[] =>
    [...new Set(raw.filter((v) => v >= a - EPS && v <= b + EPS).map(quant))].sort((x, y) => x - y).map((k) => k / 1e6)
  const xs = axisOf(xsRaw, lo.x, hi.x)
  const ys = axisOf(ysRaw, lo.y, hi.y)
  const nx = xs.length
  const ny = ys.length
  const hit = (p: Pt, q: Pt): boolean => blockers.some((b) => segHitsRect(p, q, b.box))
  const blockedV = new Uint8Array(nx * ny)
  const blockedH = new Uint8Array(nx * ny)
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const p = { x: xs[i]!, y: ys[j]! }
      if (j + 1 < ny) blockedV[i * ny + j] = hit(p, { x: p.x, y: ys[j + 1]! }) ? 1 : 0
      if (i + 1 < nx) blockedH[i * ny + j] = hit(p, { x: xs[i + 1]!, y: p.y }) ? 1 : 0
    }
  }
  const index = (values: readonly number[]): Map<number, number> => new Map(values.map((v, i) => [quant(v), i] as const))
  const ix = index(xs)
  const iy = index(ys)
  return { xs, ys, nx, ny, blockedV, blockedH, at: (axis, v) => (axis === 'x' ? ix : iy).get(quant(v)) ?? -1 }
}

/** 与调线提交门共用实际车道。锚点可能比量化后的车道中心偏 0.05px，
 *  同一道保留原坐标，避免正交段在反向写时变成微小斜边。 */
function buildField(points: readonly Pt[], before: SlotScene, after: SlotScene): { grid: Grid; blockers: Blocker[] } {
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const lo = { x: Math.min(...xs) - WINDOW, y: Math.min(...ys) - WINDOW }
  const hi = { x: Math.max(...xs) + WINDOW, y: Math.max(...ys) + WINDOW }
  const blockers = [...after.cards, ...after.labels, ...after.yearHeads]
    .filter((o) => o.x - PAD <= hi.x && o.x + o.w + PAD >= lo.x && o.y - PAD <= hi.y && o.y + o.h + PAD >= lo.y)
    .map((raw) => ({ raw, box: { x: raw.x - PAD, y: raw.y - PAD, w: raw.w + 2 * PAD, h: raw.h + 2 * PAD } }))
  const prior = buildLaneTable(before)
  const lines = buildLaneTable(after)
  const coords = (lanes: Lane[], old: Lane[], values: number[]) => {
    const axis = lanes.map(({ coord }) => values.find((v) => Math.abs(v - coord) <= CELL_EPS + EPS) ?? coord)
    // 旧库自由折点的原轴可继续作接点，但不能复活本次落槽已经消失的车道。
    for (const v of values.slice(1, -1)) {
      if (!old.some(({ coord }) => Math.abs(v - coord) <= CELL_EPS + EPS)) axis.push(v)
    }
    return axis
  }
  return { grid: makeGrid(coords(lines.v, prior.v, xs), coords(lines.h, prior.h, ys), lo, hi, blockers), blockers }
}

/** 仅检查新修复的正交链，不改写用户原有的折点。相邻段共端点不算自交。 */
function crossesItself(chain: Pt[]): boolean {
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1]!, b = chain[i]!
    const segment = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
    for (let j = i + 2; j < chain.length; j++) {
      if (segHitsRect(chain[j - 1]!, chain[j]!, segment)) return true
    }
  }
  return false
}

/**
 * 正交连接搜索：from→to 的中间拐点（不含两端）。首边只沿 head 方向、末边只沿
 * tail 方向。代价=(拐点数, 总长——含末边)，并列先到先得。from/to 所在线须在
 * 候选线上（锚=锚道，原 via=原坐标），否则该方向无解。
 */
function link(g: Grid, blockers: readonly Blocker[], joint: Joint): Pt[] | null {
  const { from, to, head, headMin, headSkip, tail, tailMin, tailSkip } = joint
  const fi = g.at('x', from.x)
  const fj = g.at('y', from.y)
  const ti = g.at('x', to.x)
  const tj = g.at('y', to.y)
  const skips = (...cards: Array<Rect | null>): Rect[] => cards.filter((c): c is Rect => c !== null)
  /** 段净空：被豁免的端点卡不计，其余膨胀障碍任一相交即为阻挡 */
  const clear = (p: Pt, q: Pt, skip: readonly Rect[]): boolean =>
    blockers.every((b) => skip.includes(b.raw) || !segHitsRect(p, q, b.box))
  const along = (p: Pt, q: Pt, dirs: readonly Pt[]): boolean => dirs.some((d) => near(d.x, unit(p, q).x) && near(d.y, unit(p, q).y))
  /** 候选线（升序）中沿 step 方向首个严格越过 v 的下标：v 在线上=相邻线，无=−1 */
  const beyond = (vals: readonly number[], v: number, step: number): number => {
    let t = vals.findIndex((c) => (step > 0 ? c > v + EPS : c >= v - EPS))
    if (t < 0) t = vals.length
    return step > 0 ? t : t - 1
  }
  const state = (i: number, j: number, axis: 0 | 1, prev: number, turns: number, len: number): State => ({
    key: (i * g.ny + j) * 2 + axis, prev, i, j, axis, turns, len, rank: turns * SCALE + len
  })
  const settled = new Map<number, State>()
  const pending = new Map<number, State>()
  const heap = new MinHeap<State>((a, b) => a.rank - b.rank)
  const push = (s: State): void => {
    const cur = pending.get(s.key)
    if (settled.has(s.key) || (cur !== undefined && cur.rank <= s.rank)) return
    pending.set(s.key, s)
    heap.push(s)
  }
  // 首边：只沿开口方向直行；一旦被阻挡更远处也不通。首边终点即 to=无拐点直连
  //（拐点数 0 恒最优）；不成立则该方向到 to 为止
  for (const d of head) {
    const vertical = d.y !== 0
    const step = vertical ? Math.sign(d.y) : Math.sign(d.x)
    const vals = vertical ? g.ys : g.xs
    const t0 = step === 0 ? -1 : beyond(vals, vertical ? from.y : from.x, step)
    if (t0 < 0 || (vertical ? fi : fj) < 0) continue
    for (let t = t0; t >= 0 && t < vals.length; t += step) {
      const q = vertical ? { x: from.x, y: g.ys[t]! } : { x: g.xs[t]!, y: from.y }
      const len = dist(from, q)
      if (len < headMin - EPS) continue
      if (!clear(from, q, skips(headSkip))) break
      if (near(q.x, to.x) && near(q.y, to.y)) {
        if (len >= tailMin - EPS && along(from, q, tail) && clear(from, q, skips(headSkip, tailSkip))) return []
        break // 直抵 to 而末边方向/桩长不成立=该方向无解（越过再折回=路径自触）
      }
      push(vertical ? state(fi, t, 0, -1, 0, len) : state(t, fj, 1, -1, 0, len))
    }
  }
  let goal: State | undefined
  let goalRank = Infinity
  while (heap.size > 0) {
    const s = heap.pop()!
    if (s.rank >= goalRank) break
    if (settled.has(s.key)) continue
    settled.set(s.key, s)
    pending.delete(s.key)
    const q = { x: g.xs[s.i]!, y: g.ys[s.j]! }
    // 末边：自主拐点转向（垂直于来向）沿 tail 方向到 to
    const aligned = s.axis === 0 ? s.j === tj && s.i !== ti : s.i === ti && s.j !== tj
    if (aligned && dist(q, to) >= tailMin - EPS && along(q, to, tail) && clear(q, to, skips(tailSkip))) {
      const rank = (s.turns + 1) * SCALE + s.len + dist(q, to)
      if (rank < goalRank) {
        goalRank = rank
        goal = s
      }
    }
    if (s.turns >= MAX_TURNS) continue
    // 扩展：垂直于来向直行到同线各交点（子段连续可通）
    for (const step of [-1, 1]) {
      const bound = s.axis === 0 ? g.nx : g.ny
      for (let t = (s.axis === 0 ? s.i : s.j) + step; t >= 0 && t < bound; t += step) {
        const u = s.axis === 0 ? t : s.i
        const v = s.axis === 0 ? s.j : t
        // 阻挡查相邻子段 (t−step, t)：逐段推进，遇阻即止（更远处也不通）
        const cell = Math.min(t, t - step)
        if ((s.axis === 0 ? g.blockedH[cell * g.ny + v] : g.blockedV[u * g.ny + cell]) === 1) break
        // 穿过 to 再折回=路径自触：to 只作末边终点，到 to 即止
        if (u === ti && v === tj) break
        const len = s.len + (s.axis === 0 ? Math.abs(g.xs[u]! - g.xs[s.i]!) : Math.abs(g.ys[v]! - g.ys[s.j]!))
        push(state(u, v, s.axis === 0 ? 1 : 0, s.key, s.turns + 1, len))
      }
    }
  }
  if (goal === undefined) return null
  const out: Pt[] = []
  for (let cur: State | undefined = goal; cur !== undefined; cur = cur.prev < 0 ? undefined : settled.get(cur.prev)) {
    out.push({ x: g.xs[cur.i]!, y: g.ys[cur.j]! })
  }
  return out.reverse()
}

function repair(edge: LineageEdgeState, via: readonly Pt[], before: SlotScene, after: SlotScene, src: Rect, tgt: Rect, third: readonly Rect[]): LineageViaPoint[] | null {
  const n = via.length
  const P = chainOf(edge, via, src, tgt)
  let kMax = 0
  while (kMax < n && sound(P.slice(0, kMax + 2), src, tgt, third)) kMax++
  let mMin = 1
  while (mMin <= n && !sound(P.slice(mMin), src, tgt, third)) mMin++
  // 两端锚侧别：k=0/m=n+1 时 via 首末点将被替换，新首末段沿外法线保证派生锚不变
  const sideA = sideOf(edge.fromAnchor, src, P[1]!)
  const sideB = sideOf(edge.toAnchor, tgt, P[n]!)
  const { grid, blockers } = buildField(P, before, after)
  // 枚举序=保留原点数降序（k=保留的前缀点数，m=保留的后缀首点）
  for (let keep = n; keep >= 0; keep--) {
    for (let k = Math.min(kMax, keep); k >= 0; k--) {
      const m = n + 1 - (keep - k)
      if (m < mMin || m <= k) continue
      const inner = m === n + 1
      const joint: Joint = {
        from: P[k]!,
        to: P[m]!,
        head: k === 0 ? [outwardNormal(sideA)] : openings(unit(P[k - 1]!, P[k]!)),
        headMin: k === 0 ? STUB_PATH : 1,
        headSkip: k === 0 ? src : null,
        tail: inner ? [pt([-outwardNormal(sideB).x, -outwardNormal(sideB).y])] : openings(unit(P[m]!, P[m + 1]!)),
        tailMin: inner ? STUB_PATH : 1,
        tailSkip: inner ? tgt : null
      }
      const found = link(grid, blockers, joint)
      if (found === null) continue
      const next = [...via.slice(0, k), ...found, ...via.slice(m - 1)]
      if (next.length === 0) return null // 锚点直连，不需要持久化中间点
      // 不同月份的车道可能只相差半像素。只接受能与落槽一起写入的折点。
      if (validateLineageVia(next) !== null) continue
      const chain = chainOf(edge, next, src, tgt)
      if (!crossesItself(chain) && sound(chain, src, tgt, third)) return next
    }
  }
  return null
}

/**
 * 经本次落槽后的 via：原值（引用不变）、修复值或 null（确实不可保留才转自动）。
 * 端点卡在任一场景缺席=无法判定，原值返回。
 */
export function rerouteSlotVia(edge: LineageEdgeState, before: SlotScene, after: SlotScene): LineageViaPoint[] | null {
  const via = edge.via
  if (via === null || via.length === 0) return null
  const cardOf = (s: SlotScene, id: string): Rect | undefined => s.cards.find((c) => c.id === id)
  const src0 = cardOf(before, edge.fromNode)
  const tgt0 = cardOf(before, edge.toNode)
  const src1 = cardOf(after, edge.fromNode)
  const tgt1 = cardOf(after, edge.toNode)
  if (src0 === undefined || tgt0 === undefined || src1 === undefined || tgt1 === undefined) return via
  const thirdOf = (s: SlotScene, src: Rect, tgt: Rect): Rect[] => [...s.cards, ...s.labels, ...s.yearHeads].filter((o) => o !== src && o !== tgt)
  const third0 = thirdOf(before, src0, tgt0)
  const third1 = thirdOf(after, src1, tgt1)
  if (!sound(chainOf(edge, via, src0, tgt0), src0, tgt0, third0)) return via
  if (sound(chainOf(edge, via, src1, tgt1), src1, tgt1, third1)) return via
  const moved = translated(via, src0, tgt0, src1, tgt1)
  if (moved !== null && sound(chainOf(edge, moved, src1, tgt1), src1, tgt1, third1)) return moved
  // 两端同量位移时以平移链为修复基线（原折点随卡走，只换受阻中段）
  return repair(edge, moved ?? via, before, after, src1, tgt1, third1)
}
