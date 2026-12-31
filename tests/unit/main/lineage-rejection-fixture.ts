import { expect } from 'vitest'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { relatedUnitsFor } from '../../../src/main/services/history/topic-history-domain-admission'
import { isForwardRequest } from '../../../src/main/services/history/topic-history-state'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { TopicHistoryRequest, TopicHistoryResponse, TopicHistorySnapshot } from '../../../src/shared/history/topic-contract'
import { topicHistoryRequestSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { Db, Repos } from '../../utils/lineage-history-db'

interface GraphWorld {
  db: Db
  repos: Repos
  source: FolderContext
  snapshot(): TopicHistorySnapshot
  submitParsed(request: TopicHistoryRequest): Promise<TopicHistoryResponse>
}

/** [T6.3] 来源核先拒绝的旧负例，另用同一单元直验图适配器，不把提前拒绝当作下层保护。 */
export function lineageDenials(world: GraphWorld) {
  const { db, repos, source } = world
  const adapter = createLineageTopicAdapter({ repos, currentWorkspaceId: () => source.workspaceId })
  const observe = () => ({
    changes: db.prepare('SELECT total_changes() AS n').get(),
    nodes: db.prepare('SELECT * FROM lineage_nodes ORDER BY id').all(),
    edges: db.prepare('SELECT * FROM lineage_edges ORDER BY id').all(),
    notes: db.prepare('SELECT * FROM floating_notes ORDER BY id').all(),
    meta: db.prepare('SELECT * FROM lineage_graph_meta ORDER BY key').all(),
    deletions: db.prepare('SELECT * FROM deletion_events ORDER BY seq').all(),
    history: world.snapshot()
  })

  return async (input: TopicHistoryRequest, reason: 'workspace-stale' | 'scope-conflict' | 'conditional-write-conflict') => {
    const request = topicHistoryRequestSchema.parse(input)
    if (!isForwardRequest(request) || request.unit.domain !== 'lineage') throw new Error('应为图正向请求')
    expect(request.source).toEqual(source)
    const before = observe()
    const response = await world.submitParsed(request)
    expect(response).toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    expect(observe()).toEqual(before)

    const selectedUnit = request.unit
    await adapter.admit(request)
    const result = repos.withTransaction(() => adapter.execute({
      sessionGeneration: source.generation,
      requestId: request.requestId,
      direction: 'forward',
      command: selectedUnit.command,
      unitId: selectedUnit.unitId,
      selectedUnit,
      unit: selectedUnit.forward,
      expectedHistoryVersion: before.history.version,
      relatedUnits: relatedUnitsFor('lineage', selectedUnit, before.history)
    }))
    expect(result).toMatchObject({ kind: 'rejected', reason })
    expect(observe()).toEqual(before)
    return response
  }
}
