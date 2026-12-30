import { expect, it } from 'vitest'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { multiInput, replaceStoredAnchor } from '../../utils/annotation-parts'
import { createReaderService } from '../../../src/main/services/reader.service'

it('普通更新不许改锚；旁路已换锚时必须以实读行为准拒绝旧稿', async () => {
  const { db, repos } = makeLineageDb()
  try {
    const paperId = 'p'
    seedPaper(db, paperId)
    const service = createReaderService({ repos, currentWorkspaceId: () => 'w' })
    const row = repos.annotations.insert(paperId, {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '原文', prefixText: '', suffixText: '',
      startOffset: 0, endOffset: 2, rects: [], comment: '已保存'
    })
    const expected = { workspaceId: 'w', annotationId: row.id, paperId, row }
    const changed = { ...row, page: 3, quoteText: '另一段', endOffset: 3, updatedAt: 'new' }
    await expect(service.updateAnnotation({ annotation: changed, expected })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(repos.annotations.findById(row.id)).toEqual(row)
    replaceStoredAnchor(db, changed)
    expect(repos.annotations.findById(row.id)).toEqual(changed)
    await expect(service.updateAnnotation({ annotation: { ...row, comment: '旧稿' }, expected }))
      .rejects.toMatchObject({ code: 'CONFLICT' })
    expect(repos.annotations.findById(row.id)).toEqual(changed)
  } finally {
    db.close()
  }
})

it('分段引文、矩形和首段相同也不能改第二段上下文或移除分段，拒绝时不写批注', async () => {
  const { db, repos } = makeLineageDb()
  try {
    const paperId = 'p'
    seedPaper(db, paperId)
    const service = createReaderService({ repos, currentWorkspaceId: () => 'w' })
    const row = repos.annotations.insert(paperId, multiInput())
    const expected = { workspaceId: 'w', annotationId: row.id, paperId, row }
    const altered = structuredClone(multiInput().multiAnchor!)
    altered.parts[1]!.suffixText = '别处'
    for (const multiAnchor of [altered, undefined]) {
      const annotation = { ...row, comment: '不应写入', multiAnchor }
      await expect(service.updateAnnotation({ annotation, expected })).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(repos.annotations.findById(row.id)).toEqual(row)
    }
    const saved = await service.updateAnnotation({ annotation: { ...row, comment: '正确' }, expected })
    expect(saved.multiAnchor).toEqual(multiInput().multiAnchor)
    expect(saved.comment).toBe('正确')
  } finally {
    db.close()
  }
})
