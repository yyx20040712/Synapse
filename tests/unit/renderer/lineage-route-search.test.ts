import { afterEach, describe, expect, it, vi } from 'vitest'
import { MinHeap } from '../../../src/shared/lineage/routing/min-heap'
import { allocateEdge, type AllocateInput } from '../../../src/renderer/features/lineage/routing/allocate'
import type { LaneTable } from '../../../src/renderer/features/lineage/routing/grid'
import { LaneOccupancy } from '../../../src/renderer/features/lineage/routing/occupancy'

// [UX2] 两端锚道只容首末桩。中间有很多横道，但只有 y=990 能转入目标桩。
const input: AllocateInput = {
  src: { x: -8, y: -16, w: 16, h: 16 },
  tgt: { x: 52, y: 1000, w: 16, h: 16 },
  srcAnchor: { pt: { x: 0, y: 0 }, side: 'bottom', slot: 1 },
  tgtAnchor: { pt: { x: 60, y: 1000 }, side: 'top', slot: 1 },
  staggerIndex: 0
}

function longGrid(firstEnd: number): LaneTable {
  return {
    v: [
      { id: 0, coord: 0, alive: [{ lo: 0, hi: 10 }] },
      { id: 1, coord: 20, alive: [{ lo: 0, hi: firstEnd }] },
      { id: 2, coord: 40, alive: [{ lo: 0, hi: 1000 }] },
      { id: 3, coord: 60, alive: [{ lo: 990, hi: 1000 }] }
    ],
    h: Array.from({ length: 99 }, (_, id) => ({ id, coord: (id + 1) * 10, alive: [{ lo: 0, hi: 60 }] }))
  }
}

afterEach(() => vi.restoreAllMocks())

describe('UX2 跨月长线：按拐数和末桩缩小搜索，不改变路径优先级', () => {
  it('四拐等长时先到的 x=20 胜出，不把沿途每条横道都加入搜索队列', () => {
    const pushes = vi.spyOn(MinHeap.prototype, 'push')
    const grid = longGrid(1000)
    const out = allocateEdge(input, grid, new LaneOccupancy())
    expect(out.pts).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 20, y: 10 },
      { x: 20, y: 990 }, { x: 60, y: 990 }, { x: 60, y: 1000 }
    ])
    expect(pushes.mock.calls.length).toBeLessThan(grid.h.length)
  })

  it('UX8 等长前缀在同一交点同向汇合：后到的 x=40 能隔出 x=20，不能只比较最后一拐', () => {
    const occ = new LaneOccupancy()
    occ.register({ axis: 'v', coord: 12, span: { lo: 100, hi: 900 }, owner: 'manual', manual: true })
    const out = allocateEdge(input, longGrid(1000), occ)
    // 两条候选都从左到达 (60,990)，其余条件相同。x=20 贴邻，x=40 时 v20 全程可用。
    expect(out.pts).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 40, y: 10 },
      { x: 40, y: 990 }, { x: 60, y: 990 }, { x: 60, y: 1000 }
    ])
    expect(out.overlapSpans).toEqual([])
  })

  it('四拐只剩已占道时，先找六拐绕行，不得提前放弃占用检查', () => {
    const occ = new LaneOccupancy()
    occ.register({ axis: 'v', coord: 40, span: { lo: 10, hi: 400 }, owner: 'prior' })
    const out = allocateEdge(input, longGrid(600), occ)
    // x=20 最远到 600，x=40 最早从 400 起可用；等长并列取先到的 400。
    expect(out.pts).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 400 },
      { x: 40, y: 400 }, { x: 40, y: 990 }, { x: 60, y: 990 }, { x: 60, y: 1000 }
    ])
    expect(out.overlapSpans).toEqual([])
  })
})
