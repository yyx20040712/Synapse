import type { Pt } from './anchors'
import { covered } from './clearance'
import { CELL_EPS, LANE_PITCH, quant, type LaneTable } from './grid'
import type { LaneOccupancy, OccupySeg } from './occupancy'

type Axis = OccupySeg['axis']
export interface SpacingCost {
  manualOverlap: number
  adjacent: number
}

/** [UX8] 只比较同拐等长路径。后到手调线尚未进入硬占用，先避开其重合段，再减少贴邻跨度。 */
export function compareSpacing(a: SpacingCost, b: SpacingCost): number {
  const overlap = a.manualOverlap - b.manualOverlap
  if (Math.abs(overlap) > CELL_EPS) return overlap
  const adjacent = a.adjacent - b.adjacent
  return Math.abs(adjacent) > CELL_EPS ? adjacent : 0
}

/** 按完整车道表检查共同跨度，不用两线的距离推断中间有路。占用在单边分配期间不变。 */
export class LaneSpacing {
  private readonly byAxis: Record<Axis, OccupySeg[]> = { h: [], v: [] }

  constructor(private readonly lanes: LaneTable, private readonly occ: LaneOccupancy) {
    for (const s of occ.segments()) this.byAxis[s.axis].push(s)
  }

  private hasGap(axis: Axis, a: number, b: number, lo: number, hi: number): boolean {
    const first = Math.min(a, b) + LANE_PITCH
    const last = Math.max(a, b) - LANE_PITCH
    if (first > last) return false
    const lanes = this.lanes[axis]
    let l = 0
    let r = lanes.length
    while (l < r) {
      const mid = (l + r) >> 1
      if (lanes[mid]!.coord < first) l = mid + 1
      else r = mid
    }
    for (let i = l; i < lanes.length; i++) {
      const lane = lanes[i]!
      if (lane.coord > last) break
      if (covered(lo, hi, lane.alive) && !this.occ.conflicts(axis, lane.coord, { lo, hi })) return true
    }
    return false
  }

  extend(base: SpacingCost, p: Pt, q: Pt): SpacingCost {
    const vertical = Math.abs(p.x - q.x) <= CELL_EPS
    const axis = vertical ? 'v' : 'h'
    const coord = quant(vertical ? (p.x + q.x) / 2 : (p.y + q.y) / 2)
    const from = vertical ? p.y : p.x
    const to = vertical ? q.y : q.x
    const start = Math.min(from, to)
    const end = Math.max(from, to)
    let { manualOverlap, adjacent } = base
    for (const s of this.byAxis[axis]) {
      const lo = Math.max(start, s.span.lo)
      const hi = Math.min(end, s.span.hi)
      if (hi <= lo) continue
      if (s.manual && Math.abs(coord - s.coord) < LANE_PITCH) manualOverlap += hi - lo
      if (!this.hasGap(axis, coord, s.coord, lo, hi)) adjacent += hi - lo
    }
    return { manualOverlap, adjacent }
  }
}
