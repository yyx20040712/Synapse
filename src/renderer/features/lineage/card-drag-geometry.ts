/** [UI02] 一次抓取的月组基准。预览改的是投影，不反过来改变下一帧的命中。 */
import type { LineageNode } from '@shared/models/lineage'
import { monthGrid } from '@shared/lineage/month-slots'
import type { SlotScene } from '@shared/history/lineage-slot-reroute-contract'
import { buildSnapshot } from './edge-overlay-geom'

/** [INV-75] 保留图内全序。自动排布未测宽时只需成员下标，手动组可直接还原源格。 */
export function sourceGrid(nodes: readonly LineageNode[], source: LineageNode) {
  const members = nodes.filter((n) => n.year === source.year && n.month === source.month)
  const grid = monthGrid(members, 0)
  const srcIdx = grid.slots[members.indexOf(source)]!
  return { srcIds: members.map((n) => n.id), grid, srcIdx, manual: grid.width > 0 }
}

/** 在激活读段、拖卡离流前采一次，坐标与 EdgeOverlay 同源。 */
export function readSlotScene(content: HTMLElement): SlotScene {
  const { cards, labels, yearHeads, frames, contentH } = buildSnapshot(content)
  return {
    cards: [...cards].map(([id, box]) => ({ id, ...box })), labels, yearHeads, contentH,
    frames: frames.map(({ x, y, w, h }) => ({ x, y, w, h }))
  }
}
