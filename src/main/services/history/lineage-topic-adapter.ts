/**
 * lineage 域 adapter 分派件（W12-E1② 起装配无条件；W3 node-move 分支已随专链
 * 退役）。事务由 W1 持有，沿用现行合并与归一。
 * W9④：主件只分派——独立边编辑五子型（画边/改标签/设或清 via/换端/独立删边）
 * 执行体驻 lineage-topic-edge。
 * W9⑦：拖放重排（月组槽位复合项）执行体驻 lineage-topic-slot-reroute。
 */
import type { TopicHistoryDomainAdapter, TopicHistoryDomainInput, TopicHistoryDomainResult } from '../../../shared/history/topic-contract'
import type { Repos } from '../../db/repos'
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
  }
}
