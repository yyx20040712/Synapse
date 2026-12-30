import { expect, it } from 'vitest'
import type { LineageEdgeState } from '../../../src/shared/history/lineage-edge-contract'
import { rerouteSlotVia } from '../../../src/shared/lineage/slot-via'
import { buildLaneTable } from '../../../src/renderer/features/lineage/routing/grid'
import { validateViaOnGrid } from '../../../src/renderer/features/lineage/edge-edit'

// 首月乙→甲经过第二行中格；落槽前后均用真实车道表校验，不用算法自己的候选集作期望。
const card = (id: string, x: number, y: number) => ({ id, x, y, w: 128, h: 72 })
const scene = (placed: boolean) => {
  const dy = placed ? 144 : 0
  return {
    cards: [card('a', 12, 38), card('b', 212, 38), placed ? card('c', 312, 182) : card('c', 412, 38),
      card('d', 612, 38), card('e', 12, 212 + dy)],
    frames: [{ x: -1.6, y: 0, w: 780, h: 148 + dy }, { x: -1.6, y: 174 + dy, w: 780, h: 148 }],
    labels: [{ x: 12, y: -10, w: 100, h: 20 }, { x: 12, y: 164 + dy, w: 100, h: 20 }],
    yearHeads: [], contentH: 370 + dy
  }
}
const lines = (placed: boolean) => {
  const table = buildLaneTable(scene(placed))
  return { h: table.h.map((l) => l.coord), v: table.v.map((l) => l.coord) }
}
const edge: LineageEdgeState = {
  id: 'cross', fromNode: 'b', toNode: 'a', label: '实测转折', color: '#000000', dashed: false,
  fromAnchor: { side: 'bottom', slot: 2 }, toAnchor: { side: 'right', slot: 2 },
  via: [{ x: 308, y: 160 }, { x: 374, y: 160 }, { x: 374, y: 200 }, { x: 174, y: 200 }, { x: 174, y: 92 }]
}
const ends = [{ x: 308, y: 110 }, { x: 140, y: 92 }]

it('两卡对调后不能从已钉定的右中锚反向穿回卡身，保留该锚给下一笔使用', () => {
  const before = scene(false)
  const after = { ...before, cards: before.cards.map((c) =>
    c.id === 'a' ? { ...c, x: 212 } : c.id === 'b' ? { ...c, x: 12 } : c) }
  const via = rerouteSlotVia({
    ...edge, fromNode: 'a', toNode: 'b', via: [{ x: 190, y: 74 }],
    fromAnchor: { side: 'right', slot: 1 }, toAnchor: { side: 'left', slot: 1 }
  }, before, after)
  expect(via).not.toBeNull()
  expect(via![0]!.x).toBeGreaterThan(340)
  expect(via!.at(-1)!.x).toBeLessThan(12)
})

it('原本可以调整的线绕开新卡后不沿原段回绕，保留甲侧折点，仍可在当前车道上编辑', () => {
  expect(validateViaOnGrid(edge.via!, lines(false), ends)).toBe(true)
  const via = rerouteSlotVia(edge, scene(false), scene(true))
  expect(via).not.toBeNull()
  expect(via!.at(-1)).toEqual({ x: 174, y: 92 })
  const path = [ends[0]!, ...via!, ends[1]!]
  // 对这条正交路径，非相邻段的闭包相交即多走一圈（含沿旧段重叠）。
  const segments = path.slice(1).map((b, i) => {
    const a = path[i]!
    return { l: Math.min(a.x, b.x), r: Math.max(a.x, b.x), t: Math.min(a.y, b.y), b: Math.max(a.y, b.y) }
  })
  for (const [i, a] of segments.entries()) {
    for (const b of segments.slice(i + 2)) {
      expect(a.l > b.r || a.r < b.l || a.t > b.b || a.b < b.t, JSON.stringify(path)).toBe(true)
    }
  }
  expect(validateViaOnGrid(via!, lines(true), ends)).toBe(true)
})
