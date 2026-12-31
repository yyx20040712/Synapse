/** UI02：从拖前实测内容坐标推导落位终态；临时行、拖影、回落中的 padding 均不参与。 */
import type { SlotScene } from '../history/lineage-slot-reroute-contract'
import type { MonthGrid } from './month-slots'
import { phaseOfRow, PITCH_X, PITCH_Y, positionOf } from './slot-grid'

function offset(slot: number, width: number) {
  const { row, col } = positionOf(slot, width)
  return { x: phaseOfRow(row) + col * PITCH_X, y: row * PITCH_Y }
}

/** 月框内只改格号，后续月份和年份文字按源框实际增减的行数整体移动。 */
export function settledScene(
  scene: SlotScene, members: readonly { id: string }[], before: MonthGrid, after: MonthGrid
): SlotScene | null {
  const cards = new Map(scene.cards.map((card) => [card.id, card]))
  const first = cards.get(members[0]!.id)
  if (first === undefined) return null
  const origin = offset(before.slots[0]!, before.width)
  const left = first.x - origin.x
  const top = first.y - origin.y
  const placed = new Map<string, { x: number; y: number }>()
  let lastY = 0, nextY = 0
  for (const [i, n] of members.entries()) {
    const card = cards.get(n.id)
    const old = offset(before.slots[i]!, before.width)
    if (card === undefined || Math.abs(card.x - left - old.x) > 1 || Math.abs(card.y - top - old.y) > 1) return null
    const pos = offset(after.slots[i]!, after.width)
    placed.set(n.id, { x: card.x + pos.x - old.x, y: card.y + pos.y - old.y })
    lastY = Math.max(lastY, old.y)
    nextY = Math.max(nextY, pos.y)
  }
  const shift = <T extends { y: number }>(box: T): T =>
    box.y > top + lastY + first.h ? { ...box, y: box.y + nextY - lastY } : box
  return {
    cards: scene.cards.map((card) => placed.has(card.id) ? { ...card, ...placed.get(card.id) } : shift(card)),
    labels: scene.labels.map(shift),
    yearHeads: scene.yearHeads.map(shift),
    contentH: scene.contentH + nextY - lastY,
    frames: scene.frames.map((f) => first.y >= f.y && first.y < f.y + f.h
      ? { ...f, h: f.h + nextY - lastY }
      : shift(f))
  }
}
