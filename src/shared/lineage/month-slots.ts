/** UI02：slot 是月内序。手动组以同一容量解释稀疏格号，自动组只消费 lineageOrder 的顺序。 */
import type { LineageNode } from '../models/lineage'
import { capacities, GAP, indexOf, OFFSET_O, PITCH_X, positionOf } from './slot-grid'

export interface MonthGrid {
  width: number
  /** 与输入成员一一对应；允许两卡间、行首及整行留空。 */
  slots: number[]
}

/** 保存能容纳同一奇偶行容量对的最小内容宽，不把视口余量或测量小数带进历史。 */
export function slotWidthFor(w: number): number {
  const { n, m } = capacities(w)
  return Math.max(n * PITCH_X, m * PITCH_X + OFFSET_O) - GAP
}

export function monthGrid(nodes: readonly Pick<LineageNode, 'slot' | 'slotWidth'>[], frameW: number): MonthGrid {
  const width = nodes[0]?.slotWidth
  if (width != null && nodes.every((n, i) => n.slotWidth === width && n.slot !== null && (i === 0 || n.slot > nodes[i - 1]!.slot!))) {
    return { width, slots: nodes.map((n) => n.slot!) }
  }
  // 旧库删除后也可能有序号空缺；没有一致的手动基准时仍显示全部成员。
  return { width: frameW, slots: nodes.map((_, i) => i) }
}

/** 空格只移动被拖卡。撞到实卡则向源格方向逐格让位，到第一个空格即止。 */
export function placeSlot(slots: readonly number[], from: number, to: number): number[] {
  const next = [...slots]
  const src = slots.indexOf(from)
  if (src < 0 || from === to) return next
  next[src] = to
  const step = from < to ? -1 : 1
  let i = slots.indexOf(to)
  for (let cell = to; i >= 0 && i !== src && slots[i] === cell; cell += step, i += step) {
    next[i] = cell + step
  }
  return next
}

/** 成员已按 lineageOrder 排好。renderer 和 main 都由原组及落点推导，order 只作见证。 */
export function projectMonthLanding(
  members: readonly LineageNode[], nodeId: string, landing: { width: number; slot: number }
): { before: MonthGrid; after: MonthGrid; order: string[] } | null {
  const { width, slot } = landing
  const src = members.findIndex((n) => n.id === nodeId)
  if (src < 0 || !Number.isSafeInteger(width) || width !== slotWidthFor(width) || !Number.isSafeInteger(slot) || slot < 0) return null
  const before = monthGrid(members, width)
  if (before.width !== width) return null
  const last = positionOf(before.slots[before.slots.length - 1]!, width).row
  if (slot >= indexOf(last + 2, 0, width)) return null
  const slots = placeSlot(before.slots, before.slots[src]!, slot)
  const order = members.map((n, i) => ({ id: n.id, slot: slots[i]! })).sort((a, b) => a.slot - b.slot).map((p) => p.id)
  return { before, after: { width, slots }, order }
}
