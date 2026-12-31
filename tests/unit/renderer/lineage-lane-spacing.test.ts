import { describe, expect, it } from 'vitest'
import { allocateEdge, type AllocateInput } from '../../../src/renderer/features/lineage/routing/allocate'
import { LaneOccupancy } from '../../../src/renderer/features/lineage/routing/occupancy'
import type { LaneTable, Lane } from '../../../src/renderer/features/lineage/routing/grid'

const iv = (lo: number, hi: number) => ({ lo, hi })
function rows(specs: Array<[number, number, number]>): Lane[] {
  return specs.map(([coord, lo, hi], id) => ({ id, coord, alive: [iv(lo, hi)] }))
}

// 每条线只有一个可用首桩和一个目标锚。中间五条道均能走单调的三拐路径。
// 在接入段之间另留通路，隔离末桩长短的影响；转置整表和锚点验证横道。
function corridor(count: number): LaneTable {
  return {
    v: rows([[0, 0, 10], [20, 24, 34], [40, 48, 58], ...Array.from({ length: count }, (_, k): [number, number, number] => [100 + k * 8, 10, 162])]),
    h: rows([
      [10, 0, 132], [22, 0, 99], [34, 20, 132], [46, 0, 99], [58, 40, 132],
      [90, 0, 152], [130, 100, 152], [138, 100, 152], [146, 100, 152], [154, 100, 152], [162, 100, 152]
    ])
  }
}

function draw(grid: LaneTable, occ: LaneOccupancy, i: number, transpose = false): number {
  const pt = (x: number, y: number) => transpose ? { x: y, y: x } : { x, y }
  const x = i * 20
  const y = i * 24
  const end = 130 + i * 16
  const input: AllocateInput = {
    src: { ...pt(x - 8, y - 16), w: 16, h: 16 },
    srcAnchor: { side: transpose ? 'right' : 'bottom', slot: 1, pt: pt(x, y) },
    tgt: { ...pt(152, end - 8), w: 16, h: 16 },
    tgtAnchor: { side: transpose ? 'top' : 'left', slot: 1, pt: pt(152, end) },
    staggerIndex: 0
  }
  const out = allocateEdge(input, transpose ? { h: grid.v, v: grid.h } : grid, occ)
  expect(out.status).toBe('ok')
  const lane = out.segs[2]!
  expect(lane.span).toEqual(iv(y + 10, end))
  expect(lane.axis).toBe(transpose ? 'h' : 'v')
  expect(out.pts).toEqual([pt(x, y), pt(x, y + 10), pt(lane.coord, y + 10), pt(lane.coord, end), pt(152, end)])
  expect(out.overlapSpans).toEqual([])
  for (const s of out.segs) occ.register({ ...s, owner: `e${i}` })
  return lane.coord
}

describe('UX8 等拐等长自动线', () => {
  for (const horizontal of [false, true]) {
    it(`${horizontal ? '横' : '竖'}向五道三线选第 1、3、5 道，缩到三道允许相邻且不断线`, () => {
      const run = (count: number) => {
        const occ = new LaneOccupancy()
        const grid = corridor(count)
        return [0, 1, 2].map((i) => draw(grid, occ, i, horizontal))
      }
      expect([run(5), run(3)]).toEqual([[100, 116, 132], [100, 116, 108]])
    })
  }

  it('间隔道中部被挡时继续找贯通道；共同跨度外的断口不影响留道', () => {
    const run = (cut: number) => {
      const occ = new LaneOccupancy()
      const grid = corridor(5)
      grid.v[4]!.alive = [iv(10, cut), iv(cut + 4, 162)]
      expect(draw(grid, occ, 0)).toBe(100)
      return draw(grid, occ, 1)
    }
    expect([run(78), run(20)]).toEqual([124, 116])
  })

  it('四拐须联动两个折点：改 x 后 h70 不通，只改 y 则 v36 不通；经 x20 / y86 能留出 v36', () => {
    const grid = {
      v: rows([[0, 0, 10], [20, 10, 86], [36, 10, 70], [44, 30, 65], [100, 70, 100]]),
      h: rows([[10, 0, 36], [70, 36, 100], [86, 20, 100]])
    }
    const occ = new LaneOccupancy()
    occ.register({ axis: 'v', coord: 44, span: iv(30, 65), owner: 'prior' })
    const out = allocateEdge({
      src: { x: -8, y: -16, w: 16, h: 16 }, srcAnchor: { pt: { x: 0, y: 0 }, side: 'bottom', slot: 1 },
      tgt: { x: 92, y: 100, w: 16, h: 16 }, tgtAnchor: { pt: { x: 100, y: 100 }, side: 'top', slot: 1 },
      staggerIndex: 0
    }, grid, occ)
    expect(out.pts).toEqual([
      { x: 0, y: 0 }, { x: 0, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 86 }, { x: 100, y: 86 }, { x: 100, y: 100 }
    ])
  })
})
