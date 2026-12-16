import { expect, it } from 'vitest'
import { count, createViaHistory, makeHarness, seedPaperRow, undoTop } from './w7-delete-boundary-fixture'

/** [W7a] 普通列表已不允许同时编辑两夹。直接构造既有历史，独立验证主进程
 * 不把另一夹的撤销和重做资格当作本次删除的一部分。这里不证明 UI 能产生该状态。 */
it('删除甲夹篇时只移除它的重做，保留乙夹篇原单元，仍可真实撤销和重做', async () => {
  const h = makeHarness()
  try {
    h.db.prepare('INSERT INTO collections (id, name, position) VALUES (?, ?, ?)').run('other', '乙夹', 1)
    seedPaperRow(h, 'kept', 'other')
    seedPaperRow(h, 'removed')
    const kept = await createViaHistory(h, 1, 'kept')
    const removed = await createViaHistory(h, 2, 'removed')
    expect((await undoTop(h, 3, removed)).status).toBe('committed')
    const snapshot = () => h.coordinator.getSnapshot(h.generation)
    expect(snapshot().past.map((u) => u.unitId)).toEqual([kept])
    expect(snapshot().future.map((u) => u.unitId)).toEqual([removed])

    await expect(h.papers.delete({ paperId: 'removed' })).resolves.toEqual({ ok: true })
    expect(h.evictOutcomes).toMatchObject([{ removedPastUnitIds: [], removedFutureUnitIds: [removed] }])
    expect(snapshot().past.map((u) => u.unitId)).toEqual([kept])
    expect(snapshot().future.length).toBe(0)
    const redo = (requestId: number, expectedUnitId: string) => h.coordinator.submit(h.generation, {
      requestId, direction: 'redo', expectedUnitId, expectedHistoryVersion: snapshot().version
    })
    expect((await redo(4, removed)).status).toBe('rejected')
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'kept')).toBe(1)
    expect((await undoTop(h, 5, kept)).status).toBe('committed')
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'kept')).toBe(0)
    expect((await redo(6, kept)).status).toBe('committed')
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'kept')).toBe(1)
    expect(count(h, 'papers', ' WHERE id=?', 'removed')).toBe(0)
    expect(count(h, 'annotations', ' WHERE paper_id=?', 'removed')).toBe(0)
  } finally {
    h.db.close()
  }
})
