/** [UI02 / W9⑦] 乐观回显与事务复算共用；只有实际改变的折点进入历史。 */
import type { LineageEdgeState } from '../history/lineage-edge-contract'
import type { SlotScene } from '../history/lineage-slot-reroute-contract'
import type { LineageViaPoint } from '../models/lineage'
import type { MonthGrid } from './month-slots'
import { settledScene } from './slot-scene'
import { rerouteSlotVia } from './slot-via'

export function slotRouteChanges(
  folder: readonly { id: string }[], members: readonly { id: string }[],
  plan: { before: MonthGrid; after: MonthGrid },
  edges: readonly LineageEdgeState[], scene: SlotScene | undefined
): Map<string, LineageViaPoint[] | null> | null {
  const changes = new Map<string, LineageViaPoint[] | null>()
  if (edges.length === 0) return changes
  if (scene === undefined || scene.cards.length !== folder.length) return null
  const ids = new Set(scene.cards.map((c) => c.id))
  if (folder.some((n) => !ids.has(n.id))) return null
  const after = settledScene(scene, members, plan.before, plan.after)
  if (after === null) return null
  for (const edge of edges) {
    const via = rerouteSlotVia(edge, scene, after)
    if (via === edge.via || (via !== null && via.length === edge.via?.length &&
        via.every((p, i) => p.x === edge.via![i]!.x && p.y === edge.via![i]!.y))) continue
    changes.set(edge.id, via)
  }
  return changes
}
