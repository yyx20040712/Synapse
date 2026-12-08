/**
 * W3 仅隔离构建装配；事务由 W1 持有，沿用现行 patchNode 合并与归一。
 * W9④：主件只分派——独立边编辑五子型（画边/改标签/设或清 via/换端/独立删边）
 * 执行体驻 lineage-topic-edge；node-move 原分支保留（W3 键面不迁移）。
 * W9⑦：拖放重排（月组槽位复合项）执行体驻 lineage-topic-slot-reroute。
 */
import { lineageNodeMoveSchema } from '../../../shared/history/lineage-topic-contract'
import { singleKindKey } from '../../../shared/history/topic-entity-deps'
import type { TopicHistoryDomainAdapter, TopicHistoryDomainInput, TopicHistoryDomainResult } from '../../../shared/history/topic-contract'
import type { Repos } from '../../db/repos'
import { createLineageService } from '../lineage/lineage.service'
import { executeLineageEdgeCommand } from './lineage-topic-edge'
import { executeLineageFloatingNoteCommand } from './lineage-topic-floating-note'
import { executeLineageRemoveNodeCommand } from './lineage-topic-remove-node'
import { executeLineageSlotRerouteCommand } from './lineage-topic-slot-reroute'
import { executeLineageStyleCommand } from './lineage-topic-style'

export function createLineageTopicAdapter(deps: { repos: Repos; currentWorkspaceId(): string }): TopicHistoryDomainAdapter {
  return {
    admit: async () => undefined,
    execute(input: TopicHistoryDomainInput): TopicHistoryDomainResult {
      const selected = input.selectedUnit
      if (selected?.domain !== 'lineage' ||
          (input.direction !== 'forward' && input.command !== input.direction)) {
        return { kind: 'rejected', reason: 'domain-scope-conflict' }
      }
      if (selected.command !== 'node-move') {
        // W9④/⑤/⑥/⑦/⑧：图域载荷族分派（每子型只消费该手势的字段和实体形状——非本片
        // 字段/未知命令由执行体 strict 拒绝）；⑤颜色/行名族驻 lineage-topic-style，
        // ⑥悬浮笔记族驻 lineage-topic-floating-note，⑦拖放重排驻
        // lineage-topic-slot-reroute，⑧删节点级联驻 lineage-topic-remove-node
        // （同族分派不加新域）
        if (selected.command === 'edge-style' || selected.command === 'line-type-names') {
          return executeLineageStyleCommand({ repos: deps.repos, currentWorkspaceId: deps.currentWorkspaceId }, input, selected)
        }
        if (selected.command === 'floating-note-add' || selected.command === 'floating-note-edit' || selected.command === 'floating-note-remove') {
          return executeLineageFloatingNoteCommand({ repos: deps.repos, currentWorkspaceId: deps.currentWorkspaceId }, input, selected)
        }
        if (selected.command === 'slot-reroute') {
          return executeLineageSlotRerouteCommand({ repos: deps.repos, currentWorkspaceId: deps.currentWorkspaceId }, input, selected)
        }
        if (selected.command === 'remove-node') {
          // W9⑧：删节点级联复合项（节点+级联边+同帧存留 via 三集合整组一次写）
          return executeLineageRemoveNodeCommand({ repos: deps.repos, currentWorkspaceId: deps.currentWorkspaceId }, input, selected)
        }
        return executeLineageEdgeCommand({ repos: deps.repos, currentWorkspaceId: deps.currentWorkspaceId }, input, selected)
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
      // G/R1：事务内实读节点重建可信 deps——两端=graph(folderId)+node(nodeId)，
      // 真实节点有 paperId 时加 paper；不加相邻节点（邻端位移是独立单元）。
      const nodeKeys = [singleKindKey('graph', change.folderId), singleKindKey('node', change.nodeId)]
      if (current.paperId !== null) nodeKeys.push(singleKindKey('paper', current.paperId))
      const entityDeps = { forward: nodeKeys, inverse: nodeKeys }
      const echo = createLineageService({ repo: deps.repos.lineage }).patchNode(change.nodeId, after)
      const endpoint = { x: echo.x, y: echo.y }
      const settled = { ...change, before, after: endpoint }
      const settlement = input.direction === 'forward'
        ? { ...selected, entityDeps, forward: settled, inverse: {
            undo: { ...change, before: endpoint, after: before },
            redo: { ...change, before, after: endpoint }
          } }
        : { ...selected, entityDeps, forward: settled }
      return { kind: 'committed', committedWrite: {
        actualWrite: { unitId: selected.unitId, domain: 'lineage', change: { x: echo.x, y: echo.y } },
        settlementUnit: settlement
      } }
    }
  }
}
