import { expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

it('W3 真库位移精确保留 null 前值，撤销重做只改坐标，冲突与归属错误零写', async () => {
  const { db, repos } = makeLineageDb()
  try {
    seedPaper(db, 'p')
    seedPaper(db, 'other')
    const node = repos.lineage.upsertNode({ id: 'n', paperId: 'p', title: '原题', year: 2026, month: 1, slot: 0, x: null, y: null })
    repos.lineage.upsertNode({ id: 'kept', paperId: 'other', title: '另节点', year: 2026, month: 1, slot: 0, x: 3, y: 4 })
    let transactions = 0
    const coordinator = createTopicHistoryCoordinator({
      domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'w' })]]),
      withTransaction: <T>(fn: () => T): T => {
        transactions += 1
        return repos.withTransaction(fn)
      }
    })
    const generation = coordinator.newSession('w').sessionGeneration
    const change = { kind: 'node-move', workspaceId: 'w', folderId: node.folderId, nodeId: node.id, before: { x: null, y: null }, after: { x: 10, y: 20 } }
    const unit: TopicHistoryUnit = { unitId: 'u', domain: 'lineage', command: 'node-move', scopeId: [node.folderId], forward: change, inverse: { undo: change, redo: change } }
    expect(await coordinator.submit(generation, { requestId: 1, unit })).toMatchObject({ status: 'committed', committedVersion: 1, settledUnit: { unitId: 'u' } })
    expect(transactions).toBe(1)
    expect(repos.lineage.listGraph().nodes[0]).toMatchObject({ title: '原题', x: 10, y: 20 })
    const undo = await coordinator.submit(generation, { requestId: 2, direction: 'undo', expectedUnitId: 'u', expectedHistoryVersion: 1 })
    expect(undo).toMatchObject({ status: 'committed' })
    expect(repos.lineage.listGraph().nodes[0]).toMatchObject({ x: null, y: null })
    expect(undo.settledUnit?.forward).toMatchObject({ after: { x: null, y: null } })
    expect(repos.lineage.listGraph().nodes[1]).toMatchObject({ id: 'kept', x: 3, y: 4, title: '另节点' })
    expect(coordinator.getSnapshot(generation).future[0]?.unitId).toBe('u')
    expect(await coordinator.submit(generation, { requestId: 3, direction: 'redo', expectedUnitId: 'u', expectedHistoryVersion: 2 })).toMatchObject({ status: 'committed' })
    const conflict = { ...unit, unitId: 'conflict' }
    expect(await coordinator.submit(generation, { requestId: 4, unit: conflict })).toMatchObject({ status: 'rejected' })
    expect(coordinator.getSnapshot(generation).version).toBe(3)
    expect(repos.lineage.listGraph().nodes[0]).toMatchObject({ title: '原题', x: 10, y: 20 })
    seedFolder(db, 'ghost-graph', '幽灵图')
    db.prepare('UPDATE lineage_nodes SET folder_id = ? WHERE id = ?').run('ghost-graph', node.id)
    const ownership = { ...unit, unitId: 'ownership-conflict' }
    expect(await coordinator.submit(generation, { requestId: 5, unit: ownership })).toMatchObject({
      status: 'rejected', reason: 'conditional-write-conflict'
    })
    // 三个提交各一次外层事务；两次拒绝各进入一次同一事务并回滚，无嵌套第两次。
    expect(transactions).toBe(5)
    expect(coordinator.getSnapshot(generation).version).toBe(3)
    expect(repos.lineage.listGraph().nodes[0]).toMatchObject({ id: node.id, x: 10, y: 20 })
  } finally { db.close() }
})
