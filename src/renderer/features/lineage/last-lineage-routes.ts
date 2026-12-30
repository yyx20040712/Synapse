import type { LineageEdge, LineageNode } from '@shared/models/lineage'
import { lineageRegistry as registry } from './lineage-session-registry'
import type { EdgeGeomInput, LayoutSnapshot, RerunPrev, RoutedPath } from './lineage-routing'
import { classifyInputDiff, snapshotsEqual } from './routing/rerun'

// [UX2] 只留一份几何，不持有会话或 DOM。读序号在请求发起时推进，重读完成后即使
// needsReload 已清、图形完全相同，也不能把读前的结果当作新图的首算。
let last: { owner: string; frame: RerunPrev } | null = null

export function routeOwner(nodes: LineageNode[], edges: LineageEdge[]): string | null {
  const entry = registry.entry(registry.activeFolder())
  if (!entry || !registry.isAlive(entry) || entry.inflightGraph !== null) return null
  const s = entry.data
  if (s.status !== 'ready' || s.needsReload || s.nodes !== nodes || s.edges !== edges) return null
  return JSON.stringify([
    registry.workspaceGeneration(), s.workspaceId, registry.switchSeq(), s.folderId,
    s.sessionGeneration, s.loadSeq, s.invalidationEpoch
  ])
}

export function remountRoutes(
  owner: string | null,
  snap: LayoutSnapshot,
  inputs: readonly EdgeGeomInput[],
  uiScale?: number
): RoutedPath[] | null {
  if (!last || last.owner !== owner) return null
  const { frame } = last
  if (frame.uiScale !== uiScale || classifyInputDiff(frame.inputs, inputs).kind !== 'equal') return null
  return snapshotsEqual(frame.snap, snap, true) ? frame.paths.slice() : null
}

export function rememberRoutes(owner: string | null, frame: RerunPrev): void {
  last = owner === null ? null : { owner, frame }
}
