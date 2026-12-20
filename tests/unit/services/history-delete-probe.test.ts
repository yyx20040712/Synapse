import { expect, it } from 'vitest'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import { count, makeHarness, probe, seedPaperRow } from './w7-delete-boundary-fixture'

it('删除键探针区分来源冲突、领域载荷拒绝和已删除键，三种拒绝均零写零历史变化', async () => {
  const h = makeHarness()
  try {
    const scopePaper = 'probe-paper'
    seedPaperRow(h, scopePaper)
    seedPaperRow(h, 'target')
    const keys = [singleKindKey('paper', 'target')]
    const snapshot = () => h.coordinator.getSnapshot(h.generation)
    const changes = () => (h.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    const original = changes()
    const initial = snapshot().version
    expect(await probe(h, 1, keys, { scopePaper, payloadPaper: 'target' })).toMatchObject({
      status: 'rejected', reason: 'source-scope-conflict'
    })
    // 探针篇有效且与声明一致。只让标注输入不合法，验证未登记键能到达领域判定。
    expect(await probe(h, 2, keys, { scopePaper })).toMatchObject({
      status: 'rejected', reason: 'unit-payload-conflict'
    })
    expect(changes()).toBe(original)
    expect(snapshot().version).toBe(initial)
    expect(snapshot().past).toEqual([])
    expect(snapshot().future).toEqual([])

    await expect(h.papers.delete({ paperId: 'target' })).resolves.toEqual({ ok: true })
    const afterDelete = changes()
    const version = snapshot().version
    expect(await probe(h, 3, keys, { scopePaper })).toMatchObject({
      status: 'rejected', reason: 'history-entity-missing'
    })
    expect(changes()).toBe(afterDelete)
    expect(snapshot().version).toBe(version)
    expect(snapshot().past).toEqual([])
    expect(snapshot().future).toEqual([])
    expect(count(h, 'annotations')).toBe(0)
    expect(count(h, 'papers', ' WHERE id=?', scopePaper)).toBe(1)
  } finally {
    h.db.close()
  }
})
