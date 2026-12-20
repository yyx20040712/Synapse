/**
 * W7a 删除边界测试·夹删/挂起窗/故障锁（夹具=w7-delete-boundary-fixture；篇删
 * 正侧在 history-delete-boundary.test）。覆盖计划清单：夹删域级冻结（主题节点/
 * 悬浮笔记/域标签含异篇挂接/graph meta/AI 触发器面/幸存夹原样）、第二篇删除
 * 异常整 tx 回滚全不变、deferred moveToTrash 挂起窗（DB 已删双播未发→frozen
 * redo 零写→放行→双播后直接向 main 新 requestId 发旧 redo→拒绝无重建、其他
 * 顶可撤）、同号已提交重试不重放、F1 evict 抛错→historyFault 锁。always-active。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { paperTagKey, singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import {
  annInput, count, createViaHistory, makeHarness, probe, seedPaperRow, undoTop,
  type Harness
} from './w7-delete-boundary-fixture'

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('W7a 夹删：域级冻结集', () => {
  function seedDomain(h: Harness): void {
    h.db.prepare("INSERT INTO collections (id, name, position) VALUES ('f-x','域夹',1)").run()
    h.db.prepare("INSERT INTO collections (id, name, position) VALUES ('f-y','幸存夹',2)").run()
    seedPaperRow(h, 'p-x1', 'f-x')
    seedPaperRow(h, 'p-x2', 'f-x')
    seedPaperRow(h, 'p-y', 'f-y')
    const n1 = h.repos.lineage.upsertNode({ paperId: 'p-x1', title: '节点X1', year: null, x: 1, y: 1, folderId: 'f-x' })
    const n2 = h.repos.lineage.upsertNode({ paperId: 'p-x2', title: '节点X2', year: null, x: 2, y: 2, folderId: 'f-x' })
    h.repos.lineage.upsertNode({ paperId: null, title: '主题节点', year: null, x: 3, y: 3, folderId: 'f-x' })
    h.repos.lineage.upsertNode({ paperId: 'p-y', title: '节点Y', year: null, x: 1, y: 1, folderId: 'f-y' })
    h.repos.lineage.upsertEdge({ fromNode: n1.id, toNode: n2.id, label: '域内边' })
    h.db.prepare("INSERT INTO tags (id, name, folder_id) VALUES ('t-x','域标签x','f-x')").run()
    h.db.prepare("INSERT INTO paper_tags (paper_id, tag_id) VALUES ('p-x1','t-x')").run()
    h.db.prepare("INSERT INTO annotations (id, paper_id, page, kind, sort_key, created_at, updated_at) VALUES ('a-x1','p-x1',0,'highlight','0:0','t','t')").run()
    h.db.prepare("INSERT INTO notes (id, paper_id, content_md, created_at, updated_at) VALUES ('n-x1','p-x1','域笔记','t','t')").run()
    h.repos.floatingNotes.upsert({ id: 'fn-x', folderId: 'f-x', x: 1, y: 1, content: '域悬浮' })
    h.repos.floatingNotes.upsert({ id: 'fn-y', folderId: 'f-y', x: 1, y: 1, content: '幸存悬浮' })
    h.repos.lineage.setLineTypeNames('f-x', ['一', '二', '三', '四', '五', '六'])
    h.db.prepare("INSERT INTO ai_memory (scope, anchor_id, category, title, content, origin, created_at, updated_at) VALUES ('lineage','f-x','node_role','标题','内容','manual','t','t')").run()
  }

  it('夹删：主题节点/悬浮笔记/域标签/graph meta/AI 触发器面入级联；幸存夹原样；异篇挂接键登记不当删键', async () => {
    const h = makeHarness({ folderId: 'f-y' })
    seedDomain(h)
    // 异篇挂接模拟（存量数据形态——撤域守卫触发器后直插跨夹挂接）
    h.db.prepare('DROP TRIGGER paper_tags_domain_guard').run()
    h.db.prepare("INSERT INTO paper_tags (paper_id, tag_id) VALUES ('p-y','t-x')").run()
    const v0 = h.coordinator.getSnapshot(h.generation).version
    await expect(h.folders.delete({ id: 'f-x' })).resolves.toEqual({ ok: true })

    // DB 面：域内全灭（含主题节点/AI/FTS/meta/悬浮笔记）、幸存夹原样
    expect(count(h, 'papers', ' WHERE folder_id=?', 'f-x')).toBe(0)
    expect(count(h, 'lineage_nodes', ' WHERE folder_id=?', 'f-x')).toBe(0)
    expect(count(h, 'lineage_nodes', ' WHERE folder_id=?', 'f-y')).toBe(1)
    expect(count(h, 'annotations')).toBe(0)
    expect(count(h, 'notes', ' WHERE paper_id=?', 'p-x1')).toBe(0)
    expect(count(h, 'floating_notes', ' WHERE id=?', 'fn-x')).toBe(0)
    expect(count(h, 'floating_notes', ' WHERE id=?', 'fn-y')).toBe(1)
    expect(count(h, 'tags', ' WHERE id=?', 't-x')).toBe(0)
    expect(count(h, 'paper_tags')).toBe(0)
    expect(count(h, 'lineage_graph_meta', ' WHERE key=?', 'lineTypeNames:f-x')).toBe(0)
    expect(count(h, 'ai_memory', ' WHERE anchor_id=?', 'f-x')).toBe(0)
    expect(count(h, 'deletion_events', ' WHERE entity=? AND id=?', 'collections', 'f-x')).toBe(1)
    expect(count(h, 'deletion_events', ' WHERE entity=? AND id=?', 'floating_notes', 'fn-x')).toBe(1)
    // 零命中清除也登记拒绝键：version 不动（无栈/资格变化）
    expect(h.evictOutcomes).toHaveLength(1)
    expect(h.evictOutcomes[0]).toMatchObject({ status: 'evicted', version: v0, removedPastUnitIds: [], removedFutureUnitIds: [], removedGrantIds: [] })
    // 拒绝表探针：folder/paper-tag(异篇)/graph-meta 键均登记
    expect(await probe(h, 1, [singleKindKey('folder', 'f-x')])).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(await probe(h, 2, [paperTagKey('p-y', 't-x')])).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(await probe(h, 3, [singleKindKey('graph-meta', 'lineTypeNames:f-x')])).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    // 幸存夹篇键未登记：admission 放行→适配器载荷门拒（非 entity-missing）
    expect(await probe(h, 4, [singleKindKey('paper', 'p-y')], { scopePaper: 'p-y' })).toMatchObject({ status: 'rejected', reason: 'unit-payload-conflict' })
    h.db.close()
  })

  it('F2：夹根零变化→事务内删除核验抛错回滚（零清史零双播零 evict，夹仍在）', async () => {
    const h = makeHarness({ folderId: 'f-x' })
    seedDomain(h)
    await createViaHistory(h, 1, 'p-x1')
    const snapBefore = h.coordinator.getSnapshot(h.generation)
    // 审核反例注入：夹根 DELETE 零变化（假成功形态）
    const spy = vi.spyOn(h.repos.folders, 'remove').mockImplementation(() => 0)
    await expect(h.folders.delete({ id: 'f-x' })).rejects.toThrow()
    spy.mockRestore()
    // 零清史零双播零 evict：栈/version/拒绝表全不变
    expect(h.evictOutcomes).toHaveLength(0)
    expect(h.faults.count).toBe(0)
    expect(h.coordinator.getSnapshot(h.generation)).toEqual(snapBefore)
    // 事务回滚：夹与域内文献原样
    expect(count(h, 'collections', ' WHERE id=?', 'f-x')).toBe(1)
    expect(count(h, 'papers', ' WHERE folder_id=?', 'f-x')).toBe(2)
    expect(count(h, 'lineage_nodes', ' WHERE folder_id=?', 'f-x')).toBe(3)
    expect(h.foldersChanged).not.toHaveBeenCalled()
    expect(h.lineageChanged).not.toHaveBeenCalled()
    // 拒绝表未登记：夹键 admission 放行（非 entity-missing）
    expect(await probe(h, 2, [singleKindKey('folder', 'f-x')], { scopePaper: 'p-x1' })).toMatchObject({ status: 'rejected', reason: 'unit-payload-conflict' })
    h.db.close()
  })

  it('第二篇删除异常整 tx 回滚：栈/version/拒绝表全不变（evict 零调用）', async () => {
    const h = makeHarness({ folderId: 'f-x' })
    seedDomain(h)
    await createViaHistory(h, 1, 'p-x1')
    const snapBefore = h.coordinator.getSnapshot(h.generation)
    const originalRemove = h.repos.papers.remove
    let calls = 0
    const spy = vi.spyOn(h.repos.papers, 'remove').mockImplementation((id: string) => {
      calls += 1
      if (calls === 2) throw new Error('注入：第二篇删除失败')
      return originalRemove(id)
    })
    await expect(h.folders.delete({ id: 'f-x' })).rejects.toThrow('注入：第二篇删除失败')
    spy.mockRestore()
    // 全不变：栈/version 原样、evict 零调用、DB 还原
    expect(h.coordinator.getSnapshot(h.generation)).toEqual(snapBefore)
    expect(h.evictOutcomes).toHaveLength(0)
    expect(count(h, 'papers', ' WHERE folder_id=?', 'f-x')).toBe(2)
    expect(count(h, 'lineage_nodes', ' WHERE folder_id=?', 'f-x')).toBe(3)
    expect(h.foldersChanged).not.toHaveBeenCalled()
    // 拒绝表未登记：篇键 admission 放行（非 entity-missing）
    expect(await probe(h, 2, [singleKindKey('paper', 'p-x1')], { scopePaper: 'p-x1' })).toMatchObject({ status: 'rejected', reason: 'unit-payload-conflict' })
    h.db.close()
  })
})

describe('W7a 挂起窗与故障锁', () => {
  it('deferred moveToTrash 挂起窗：DB 已删双播未发→frozen redo 零写→放行→双播后新号旧 redo 拒绝无重建、其他顶可撤、同号重试不重放', async () => {
    let release!: () => void
    const trashGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const h = makeHarness({
      fileStore: { moveToTrash: () => trashGate },
      figureAssets: { removePaperAssets: async () => undefined }
    })
    seedPaperRow(h, 'p-d')
    seedPaperRow(h, 'p-k')
    // 顺序=先 keep 后 doomed 再撤 doomed（W11-L fix-r1 评审修订：正向提交清空
    // future〔stack.pushForward〕——旧序「撤 doomed→建 keep」在删前已把 doomed
    // redo 清掉，挂起窗断言对「清史早于 PDF/通知收尾」恒真不敏感）。本序保证
    // 删除入口处 future 顶=doomed 的 redo，挂起窗内其消失才构成锁定。
    const keepId = await createViaHistory(h, 1, 'p-k', 'c')
    const doomedId = await createViaHistory(h, 2, 'p-d')
    expect((await undoTop(h, 3, doomedId)).status).toBe('committed')
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'p-k')).toBe(1)
    // 删前前置证：future 顶非空=doomed 的 redo 在场（缺失则本例后段全空转）
    expect(h.coordinator.getSnapshot(h.generation).future.map((u) => u.unitId)).toEqual([doomedId])

    const deleting = h.papers.delete({ paperId: 'p-d' })
    await Promise.resolve()
    await Promise.resolve()
    // 挂起窗：DB 已删、双播未发、evict 已先行（future 顶 doomed redo 已清）
    expect(count(h, 'papers', ' WHERE id=?', 'p-d')).toBe(0)
    expect(h.foldersChanged).not.toHaveBeenCalled()
    expect(h.lineageChanged).not.toHaveBeenCalled()
    const snapMid = h.coordinator.getSnapshot(h.generation)
    expect(snapMid.future.map((u) => u.unitId)).toEqual([])
    const frozenRedo = await h.coordinator.submit(h.generation, {
      requestId: 90, source: h.source, originInstance: 'tab-p-d',
      direction: 'redo' as const, expectedUnitId: doomedId, expectedHistoryVersion: snapMid.version
    })
    expect(frozenRedo.status).toBe('rejected')
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'p-d')).toBe(0)

    release()
    await expect(deleting).resolves.toEqual({ ok: true })
    expect(h.foldersChanged).toHaveBeenCalledTimes(1)
    expect(h.lineageChanged).toHaveBeenCalledTimes(1)
    // 双播后直接向 main 新 requestId 发旧 redo：拒绝、无重建
    const lateRedo = await h.coordinator.submit(h.generation, {
      requestId: 91, source: h.source, originInstance: 'tab-p-d',
      direction: 'redo' as const, expectedUnitId: doomedId, expectedHistoryVersion: snapMid.version
    })
    expect(lateRedo.status).toBe('rejected')
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'p-d')).toBe(0)
    // 同号已提交重试不重放：原 create 同载荷返原终态，p-k 行数不变
    const retry = await h.coordinator.submit(h.generation, {
      requestId: 1, source: h.source, originInstance: 'tab-p-k',
      unit: {
        unitId: keepId, domain: 'reader', scopeId: ['p-k'], command: 'annotation-create',
        forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p-k', input: annInput('c') },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    })
    expect(retry).toMatchObject({ status: 'committed', committedVersion: 1 })
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'p-k')).toBe(1)
    // 其他顶仍可撤
    expect((await undoTop(h, 92, keepId)).status).toBe('committed')
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'p-k')).toBe(0)
    h.db.close()
  })

  it('F1/F3：evict 抛错→删除成功返回＋双播照常＋historyFault 锁（协调器入口/执行面复核、已提交账本同号核对、resumePublish 不解）', async () => {
    const h = makeHarness({ evictThrows: { value: true } })
    seedPaperRow(h, 'p-f')
    const createId = await createViaHistory(h, 1, 'p-f')
    expect((await undoTop(h, 2, createId)).status).toBe('committed')
    expect(h.faults.count).toBe(0)
    await expect(h.papers.delete({ paperId: 'p-f' })).resolves.toEqual({ ok: true })
    expect(h.faults.count).toBe(1)
    expect(h.foldersChanged).toHaveBeenCalledTimes(1)
    expect(h.lineageChanged).toHaveBeenCalledTimes(1)
    expect(count(h, 'papers', ' WHERE id=?', 'p-f')).toBe(0)
    // 锁定期：新请求入口未登记拒绝（W7 返工 F3——锁在协调器内复核）
    const frozen = await h.coordinator.submit(h.generation, {
      requestId: 9, direction: 'undo' as const, expectedUnitId: createId,
      source: h.source, originInstance: 'tab-p-f',
      expectedHistoryVersion: h.coordinator.getSnapshot(h.generation).version
    })
    expect(frozen).toMatchObject({ status: 'rejected', reason: 'history-fault', unrecorded: true })
    expect(h.coordinator.resumePublish(h.generation)).toEqual({ status: 'committed' })
    expect(await h.coordinator.submit(h.generation, {
      requestId: 10, direction: 'undo' as const, expectedUnitId: createId,
      source: h.source, originInstance: 'tab-p-f',
      expectedHistoryVersion: h.coordinator.getSnapshot(h.generation).version
    })).toMatchObject({ status: 'rejected', reason: 'history-fault' })
    // 已提交账本仍可同号核对（锁不遮蔽已提交事实；同号同载荷=原冻结版本）
    const retry = await h.coordinator.submit(h.generation, {
      requestId: 2, direction: 'undo' as const, expectedUnitId: createId,
      source: h.source, originInstance: 'tab-p-f',
      expectedHistoryVersion: 1
    })
    expect(retry).toMatchObject({ status: 'committed', committedVersion: 2 })
    h.db.close()
  })
})
