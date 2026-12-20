/**
 * W7a 删除边界测试·篇删（冻结集＋提交后清史＋拒绝复活）：真实迁移 SQLite＋
 * 真实 W1 协调器/reader/lineage 适配器/两删除服务（夹具=w7-delete-boundary-
 * fixture；夹删/挂起窗/F1 在 history-delete-folder-boundary.test）。覆盖计划
 * 清单：篇删正反两侧、comment 关联、未入库边合成单元、多标签、挂接/AI/
 * figure/FTS/deletion_events 触发器面、无关 B 域原序可执行、NOT_FOUND/主图/
 * pending/import 拒。实际写行与命中 unitId 双核。always-active。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import {
  count, createViaHistory, edgeLabelPayload, makeHarness,
  probe, seedPaperRow, undoTop, WS, type Harness
} from './w7-delete-boundary-fixture'

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('W7a 篇删：冻结集＋提交后清史＋拒绝复活', () => {
  it('正侧：W2 建批注撤到 future＋邻端存活边改名在 past→删篇双侧清除、邻端单元原序可撤、级联/FTS/删事件落账、标签定义保留', async () => {
    const h = makeHarness({ folderId: 'f-a' })
    h.db.prepare("INSERT INTO collections (id, name, position) VALUES ('f-a','甲夹',1)").run()
    seedPaperRow(h, 'p-a', 'f-a', '文献p-a')
    seedPaperRow(h, 'p-keep', 'f-a')
    const nA = h.repos.lineage.upsertNode({ paperId: 'p-a', title: '节点A', year: 2024, x: 1, y: 1, folderId: 'f-a' })
    const nK = h.repos.lineage.upsertNode({ paperId: 'p-keep', title: '节点K', year: 2024, x: 1, y: 2, folderId: 'f-a' })
    const nK2 = h.repos.lineage.upsertNode({ paperId: null, title: '节点K2', year: 2024, x: 2, y: 1, folderId: 'f-a' })
    h.repos.lineage.upsertEdge({ fromNode: nA.id, toNode: nK.id, label: '邻边' })
    const keepEdge = h.repos.lineage.upsertEdge({ fromNode: nK.id, toNode: nK2.id, label: '存活边' })
    h.db.prepare("INSERT INTO tags (id, name, folder_id) VALUES ('t-a','域标签','f-a')").run()
    h.db.prepare("INSERT INTO tags (id, name, folder_id) VALUES ('t-a2','域标签2','f-a')").run()
    h.db.prepare("INSERT INTO paper_tags (paper_id, tag_id) VALUES ('p-a','t-a')").run()
    h.db.prepare("INSERT INTO paper_tags (paper_id, tag_id) VALUES ('p-a','t-a2')").run()
    h.db.prepare("INSERT INTO notes (id, paper_id, content_md, created_at, updated_at) VALUES ('n-a','p-a','正文','t','t')").run()
    h.db.prepare("INSERT INTO ai_notes (id, paper_id, role, question, model, content_md, created_at, updated_at) VALUES ('ai-a','p-a','first-read','Q','m','语料','t','t')").run()
    h.db.prepare("INSERT INTO figure_jobs (paper_id, updated_at) VALUES ('p-a','t')").run()
    expect(count(h, 'papers_fts', ' WHERE papers_fts MATCH ?', '"文献p-a"')).toBe(1)
    // [批二 C10] 对照真单元换保留成员：邻端存活边（p-keep 域）改名占 past 顶——篇删不触及、行与单元存活可撤
    const keepUnit: TopicHistoryUnit = {
      unitId: 'label-keep', domain: 'lineage', scopeId: ['f-a'], command: 'edge-label',
      forward: edgeLabelPayload('f-a', keepEdge, '存活改名'),
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    expect((await h.coordinator.submit(h.generation, { requestId: 9, unit: keepUnit, source: h.source, originInstance: 'graph-a' })).status).toBe('committed')
    // W2 真建批注→真撤到 future
    const createId = await createViaHistory(h, 1, 'p-a')
    expect((await undoTop(h, 2, createId)).status).toBe('committed')
    expect(h.coordinator.getSnapshot(h.generation).future.map((u) => u.unitId)).toEqual([createId])

    await expect(h.papers.delete({ paperId: 'p-a' })).resolves.toEqual({ ok: true })

    // DB 级联与触发器面（实际写行核）：篇/批注/笔记/AI/figure/节点/边全灭；FTS 自清
    expect(count(h, 'papers', ' WHERE id=?', 'p-a')).toBe(0)
    expect(count(h, 'annotations')).toBe(0)
    expect(count(h, 'notes')).toBe(0)
    expect(count(h, 'ai_notes')).toBe(0)
    expect(count(h, 'figure_jobs')).toBe(0)
    expect(count(h, 'lineage_nodes', ' WHERE id=?', nA.id)).toBe(0)
    expect(count(h, 'lineage_nodes', ' WHERE id=?', nK.id)).toBe(1)
    expect(count(h, 'lineage_edges', ' WHERE from_node=?', nA.id)).toBe(0) // 篇删级联清本篇端点边
    expect(count(h, 'lineage_edges', ' WHERE id=?', keepEdge.id)).toBe(1) // 存活域边行不在篇删足迹
    expect(count(h, 'papers_fts', ' WHERE papers_fts MATCH ?', '"文献p-a"')).toBe(0)
    expect(count(h, 'deletion_events', ' WHERE entity=? AND id=?', 'papers', 'p-a')).toBe(1)
    // 多标签：挂接随篇灭，标签定义行保留（篇删只摘挂）
    expect(count(h, 'paper_tags', ' WHERE paper_id=?', 'p-a')).toBe(0)
    expect(count(h, 'tags', ' WHERE id IN (?,?)', 't-a', 't-a2')).toBe(2)
    // 命中 unitId 双核：future 侧恰为建批注单元；邻端边单元不动
    expect(h.evictOutcomes).toHaveLength(1)
    expect(h.evictOutcomes[0]).toMatchObject({ status: 'evicted', removedPastUnitIds: [], removedFutureUnitIds: [createId], removedGrantIds: [] })
    expect(h.coordinator.getSnapshot(h.generation).past.map((u) => u.unitId)).toEqual(['label-keep'])
    // 拒绝表已登记：声明篇键的新单元终态拒绝（零 SQL）
    expect(await probe(h, 3, [singleKindKey('paper', 'p-a')])).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    // 无关 B 域原序可执行：邻端边改名仍可撤（行指纹在=真实逆写）
    expect((await undoTop(h, 4, 'label-keep')).status).toBe('committed')
    expect(h.repos.lineageHistory.getEdge(keepEdge.id)!.label).toBe('存活边')
    expect(h.evictOutcomes).toHaveLength(1)
    h.db.close()
  })

  it('comment 关联清除：建批注（行在场）→comment 保存→撤保存层到 future→删篇双侧清除（annotation+comment 键在冻结集）', async () => {
    const h = makeHarness()
    seedPaperRow(h, 'p-c')
    const createId = await createViaHistory(h, 1, 'p-c', '首评')
    const before = h.repos.annotations.listByPaper('p-c')[0]
    if (before === undefined) throw new Error('批注行缺失')
    const commentUnit: TopicHistoryUnit = {
      unitId: 'u-comment', domain: 'reader', scopeId: ['p-c'], command: 'annotation-comment-save',
      forward: { kind: 'annotation-comment-save', workspaceId: 'default', paperId: 'p-c', annotationId: before.id, before, after: { ...before, comment: '二评' } },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    expect((await h.coordinator.submit(h.generation, { requestId: 2, unit: commentUnit, source: h.source, originInstance: 'tab-p-c' })).status).toBe('committed')
    // 只撤 comment-save 层（批注行在场=删除事务实读可取 annotation/comment 键）
    expect((await undoTop(h, 3, 'u-comment')).status).toBe('committed')
    expect(count(h, 'annotations')).toBe(1)
    await expect(h.papers.delete({ paperId: 'p-c' })).resolves.toEqual({ ok: true })
    expect(h.evictOutcomes[0]).toMatchObject({ status: 'evicted', removedPastUnitIds: [createId], removedFutureUnitIds: ['u-comment'] })
    // comment 键（annotation 同 id）已登记（W4 单元 deps=paper+annotation+comment 三键）
    expect(await probe(h, 5, [singleKindKey('comment', before.id)])).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(await probe(h, 6, [singleKindKey('annotation', before.id)])).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(h.coordinator.getSnapshot(h.generation).future).toHaveLength(0)
    expect(count(h, 'annotations')).toBe(0)
    h.db.close()
  })

  it('未入库边照样清：边行已撤出库后，合成历史单元（两端 node 声明与 N 相交）随篇删命中', async () => {
    const h = makeHarness({ probeReader: true })
    seedPaperRow(h, 'p-e')
    seedPaperRow(h, 'paper-1') // 合成单元归另一篇，不能靠删除该篇命中。
    const nA = h.repos.lineage.upsertNode({ paperId: 'p-e', title: '节点E', year: null, x: 1, y: 1, folderId: '__main__' })
    const nB = h.repos.lineage.upsertNode({ paperId: null, title: '主题B', year: null, x: 2, y: 2, folderId: '__main__' })
    const edge = h.repos.lineage.upsertEdge({ fromNode: nA.id, toNode: nB.id, label: '先撤边' })
    h.repos.lineage.removeEdge(edge.id) // 已撤出库的边无行
    // 合成单元：声明 node(nA)+edge-pair——清除按 N 相交命中，不依赖库行
    const ghost: TopicHistoryUnit = {
      unitId: 'ghost-edge', domain: 'reader', scopeId: ['paper-1'], command: 'write-ghost',
      entityDeps: {
        forward: [singleKindKey('node', nA.id), { kind: 'edge-pair', fromNode: nA.id, toNode: nB.id }],
        inverse: [singleKindKey('node', nA.id), { kind: 'edge-pair', fromNode: nA.id, toNode: nB.id }]
      },
      forward: { id: 'ghost-edge', value: 'GHOST', expectedValue: null },
      inverse: { undo: { id: 'ghost-edge', value: null, expectedValue: 'GHOST' }, redo: { id: 'ghost-edge', value: 'GHOST', expectedValue: null } }
    }
    expect((await h.coordinator.submit(h.generation, { requestId: 1, unit: ghost, source: h.source, originInstance: 'tab-paper-1' })).status).toBe('committed')
    await expect(h.papers.delete({ paperId: 'p-e' })).resolves.toEqual({ ok: true })
    expect(h.evictOutcomes[0]).toMatchObject({ status: 'evicted', removedPastUnitIds: ['ghost-edge'] })
    expect(h.coordinator.getSnapshot(h.generation).past).toHaveLength(0)
    // 存活对端主题节点未入冻结集：B 节点行仍在（删除事务只按 paper 路取数）
    expect(count(h, 'lineage_nodes', ' WHERE id=?', nB.id)).toBe(1)
    h.db.close()
  })

  it('正式删乙篇只淘汰乙删点顶：甲单元保持原顶且可按原 id 撤销恢复', async () => {
    const h = makeHarness()
    seedPaperRow(h, 'p-d3-a')
    seedPaperRow(h, 'p-d3-b')
    const a = h.repos.lineage.upsertNode({ paperId: 'p-d3-a', title: '正式淘汰甲', year: 2024, x: 1, y: 1, folderId: '__main__' })
    const b = h.repos.lineage.upsertNode({ paperId: 'p-d3-b', title: '正式淘汰乙', year: 2024, x: 2, y: 2, folderId: '__main__' })
    const remove = (nodeId: string, unitId: string, requestId: number) => h.coordinator.submit(h.generation, {
      requestId, source: h.source, originInstance: 'graph-main',
      unit: {
        unitId, domain: 'lineage', scopeId: ['__main__'], command: 'remove-node',
        forward: {
          kind: 'remove-node', workspaceId: WS, folderId: '__main__', nodeId,
          frame: { year: 2024, month: null }, expectedCascadeEdges: [], expectedSurvivingViaEdges: []
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    })
    expect((await remove(a.id, 'd3-remove-a', 1)).status).toBe('committed')
    expect((await remove(b.id, 'd3-remove-b', 2)).status).toBe('committed')
    expect(h.coordinator.getSnapshot(h.generation).past.map((u) => u.unitId)).toEqual(['d3-remove-a', 'd3-remove-b'])
    expect(count(h, 'lineage_nodes', ' WHERE id IN (?,?)', a.id, b.id)).toBe(0)

    await expect(h.papers.delete({ paperId: 'p-d3-b' })).resolves.toEqual({ ok: true })

    expect(h.evictOutcomes.at(-1)).toMatchObject({ status: 'evicted', removedPastUnitIds: ['d3-remove-b'], removedFutureUnitIds: [] })
    const afterDelete = h.coordinator.getSnapshot(h.generation)
    expect(afterDelete.version).toBe(3)
    expect(afterDelete.past.map((u) => u.unitId)).toEqual(['d3-remove-a'])
    expect(afterDelete.future).toEqual([])
    expect((await undoTop(h, 3, 'd3-remove-a')).status).toBe('committed')
    expect(h.repos.lineageHistory.getNode(a.id)).toMatchObject({ id: a.id, paperId: 'p-d3-a', title: '正式淘汰甲' })
    expect(h.coordinator.getSnapshot(h.generation).version).toBe(4)
    expect(h.coordinator.getSnapshot(h.generation).future.map((u) => u.unitId)).toEqual(['d3-remove-a'])
    h.db.close()
  })

  it('NOT_FOUND/pending/import 三拒零清零登记；夹删主图恒拒', async () => {
    const h: Harness = makeHarness()
    seedPaperRow(h, 'p-g')
    const v0 = h.coordinator.getSnapshot(h.generation).version
    await expect(h.papers.delete({ paperId: 'ghost' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    h.pending.value = true
    await expect(h.papers.delete({ paperId: 'p-g' })).rejects.toMatchObject({ code: 'CONFLICT' })
    h.pending.value = false
    h.gate.enter('import')
    await expect(h.papers.delete({ paperId: 'p-g' })).rejects.toMatchObject({ code: 'CONFLICT' })
    h.gate.exit('import')
    await expect(h.folders.delete({ id: MAIN_GRAPH_ID })).rejects.toThrow('主图不可删除')
    expect(h.evictOutcomes).toHaveLength(0)
    expect(h.coordinator.getSnapshot(h.generation).version).toBe(v0)
    expect(count(h, 'papers', ' WHERE id=?', 'p-g')).toBe(1)
    expect(h.foldersChanged).not.toHaveBeenCalled()
    h.db.close()
  })
})
