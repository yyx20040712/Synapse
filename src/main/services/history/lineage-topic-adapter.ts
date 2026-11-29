/** W3 仅隔离构建装配；事务由 W1 持有，沿用现行 patchNode 合并与归一。 */
import { lineageNodeMoveSchema } from '../../../shared/history/lineage-topic-contract'
import type { TopicHistoryDomainAdapter } from '../../../shared/history/topic-contract'
import type { Repos } from '../../db/repos'
import { createLineageService } from '../lineage/lineage.service'

export function createLineageTopicAdapter(deps: { repos: Repos; currentWorkspaceId(): string }): TopicHistoryDomainAdapter {
  return {
    admit: async () => undefined,
    execute(input) {
      const selected = input.selectedUnit
      if (selected?.domain !== 'lineage' || selected.command !== 'node-move' ||
          (input.direction !== 'forward' && input.command !== input.direction)) {
        return { kind: 'rejected', reason: 'domain-scope-conflict' }
      }
      const source = input.direction === 'undo' ? selected.inverse.undo
        : input.direction === 'redo' ? selected.inverse.redo : selected.forward
      const parsed = lineageNodeMoveSchema.safeParse(source)
      if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
      const change = parsed.data
      if (deps.currentWorkspaceId() !== change.workspaceId || selected.scopeId.length !== 1 || selected.scopeId[0] !== change.folderId) {
        return { kind: 'rejected', reason: 'scope-conflict' }
      }
      const current = deps.repos.lineage.listGraph().nodes.find(n => n.id === change.nodeId)
      const before = change.before
      const after = change.after
      if (current === undefined || current.folderId !== change.folderId || current.x !== before.x || current.y !== before.y) {
        return { kind: 'rejected', reason: 'conditional-write-conflict' }
      }
      if (before.x === after.x && before.y === after.y) return { kind: 'noop', reason: 'unchanged' }
      const echo = createLineageService({ repo: deps.repos.lineage }).patchNode(change.nodeId, after)
      const endpoint = { x: echo.x, y: echo.y }
      const settled = { ...change, before, after: endpoint }
      const settlement = input.direction === 'forward'
        ? { ...selected, forward: settled, inverse: {
            undo: { ...change, before: endpoint, after: before },
            redo: { ...change, before, after: endpoint }
          } }
        : { ...selected, forward: settled }
      return { kind: 'committed', committedWrite: {
        actualWrite: { unitId: selected.unitId, domain: 'lineage', change: { x: echo.x, y: echo.y } },
        settlementUnit: settlement
      } }
    }
  }
}
