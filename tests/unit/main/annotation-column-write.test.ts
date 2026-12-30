import { expect, it } from 'vitest'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { multiInput } from '../../utils/annotation-parts'
import { annotationInputSchema } from '../../../src/shared/models/annotation'
import { createReaderService } from '../../../src/main/services/reader.service'

it('只改换栏位置：拒绝伪造的更新和失效的写前条件，允许按原锚改批注', async () => {
  const input = multiInput()
  const grouped = (columnBreak: number) => annotationInputSchema.safeParse({
    ...input, multiAnchor: { ...input.multiAnchor, version: 2, columnBreak }
  })
  // 两种分组各自合法，首段、引文、各原段和矩形都一样。不能靠形状检查拒绝旧稿。
  const first = grouped(1)
  const second = grouped(2)
  expect([first.success, second.success]).toEqual([true, true])
  if (!first.success || !second.success) return
  const { db, repos } = makeLineageDb()
  try {
    const paperId = 'p'
    seedPaper(db, paperId)
    const service = createReaderService({ repos, currentWorkspaceId: () => 'w' })
    const row = repos.annotations.insert(paperId, first.data)
    const changed = { ...row, multiAnchor: second.data.multiAnchor }
    const expected = { workspaceId: 'w', annotationId: row.id, paperId, row }
    const changes = db.prepare('SELECT total_changes()').pluck()
    const before = changes.get()
    await expect(service.updateAnnotation({ annotation: { ...changed, comment: '不应覆盖' }, expected }))
      .rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_INVALID' })
    expect(changes.get()).toBe(before)
    expect(repos.annotations.findById(row.id)).toEqual(row)
    await expect(service.updateAnnotation({
      annotation: { ...row, comment: '旧稿' }, expected: { ...expected, row: changed }
    })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_STALE' })
    expect(changes.get()).toBe(before)
    expect(repos.annotations.findById(row.id)).toEqual(row)
    const saved = await service.updateAnnotation({ annotation: { ...row, comment: '已确认' }, expected })
    expect(saved.comment).toBe('已确认')
    expect(saved.multiAnchor).toEqual({ ...input.multiAnchor, version: 2, columnBreak: 1 })
    expect(repos.annotations.findById(row.id)).toEqual(saved)
  } finally {
    db.close()
  }
})
