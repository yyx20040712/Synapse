import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createNotesService } from '../../../src/main/services/notes.service'
import { createReaderService } from '../../../src/main/services/reader.service'
import { createRepos } from '../../../src/main/db/repos'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { Note } from '../../../src/shared/models/note'
import { createTestDb } from '../../utils/fixtures'
import { seedPaper } from '../../utils/lineage-history-db'
import type { SqliteDb } from '../../../src/main/db/connection'
import type { Repos } from '../../../src/main/db/repos'

const workspace = 'default'
let db: SqliteDb
let repos: Repos

function annotationInput(comment = ''): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'q',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [],
    comment
  }
}

function expectedAnnotation(row: Annotation | null, annotationId = row?.id ?? 'missing') {
  return { workspaceId: workspace, paperId: 'p-1', annotationId, row }
}

function expectedNote(row: Note | null) {
  return { workspaceId: workspace, paperId: 'p-1', row }
}

function reader() {
  return createReaderService({ repos, currentWorkspaceId: () => workspace })
}

function notes() {
  return createNotesService({ repos, currentWorkspaceId: () => workspace })
}

beforeEach(() => {
  db = createTestDb()
  repos = createReposForTest()
  seedPaper(db, 'p-1')
})

function createReposForTest(): Repos {
  return createRepos(db)
}

describe('reader 条件写', () => {
  it('save expected 缺行可创建；workspace/paper/身份不符 fail-closed', async () => {
    const svc = reader()
    const created = await svc.saveAnnotation({ paperId: 'p-1', annotation: annotationInput(), expected: expectedAnnotation(null, 'a-new') })
    expect(created.comment).toBe('')

    const insert = vi.spyOn(repos.annotations, 'insert')
    await expect(svc.saveAnnotation({
      paperId: 'p-1',
      annotation: annotationInput(),
      expected: { workspaceId: 'other', paperId: 'p-1', annotationId: 'a-new', row: null }
    })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(svc.saveAnnotation({
      paperId: 'ghost',
      annotation: annotationInput(),
      expected: { workspaceId: workspace, paperId: 'ghost', annotationId: 'a-new', row: null }
    })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_PAPER_MISSING' })
    await expect(svc.saveAnnotation({
      paperId: 'p-1',
      annotation: annotationInput(),
      expected: expectedAnnotation(created, 'a-new')
    })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(insert).not.toHaveBeenCalled()
  })

  it('update/delete 校验语义端态；冲突时写调用为零', async () => {
    const svc = reader()
    const row = await svc.saveAnnotation({ paperId: 'p-1', annotation: annotationInput('first'), expected: expectedAnnotation(null, 'a-first') })
    const changed: Annotation = { ...row, comment: 'second', updatedAt: row.createdAt }
    await expect(svc.updateAnnotation({ annotation: changed, expected: expectedAnnotation(row) })).resolves.toMatchObject({ comment: 'second' })
    const update = vi.spyOn(repos.annotations, 'update')
    await expect(svc.updateAnnotation({ annotation: changed, expected: expectedAnnotation(row) })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_STALE' })
    await expect(svc.updateAnnotation({ annotation: changed, expected: expectedAnnotation(null, changed.id) })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_STALE' })
    expect(update).not.toHaveBeenCalled()

    const del = vi.spyOn(repos.annotations, 'delete')
    await expect(svc.deleteAnnotation({ annotationId: changed.id, expected: expectedAnnotation(row) })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_STALE' })
    expect(del).not.toHaveBeenCalled()
    await expect(svc.deleteAnnotation({ annotationId: changed.id, expected: expectedAnnotation(changed) })).resolves.toEqual({ ok: true })
    await expect(svc.deleteAnnotation({ annotationId: changed.id, expected: expectedAnnotation(changed) })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_MISSING' })
    expect(del).toHaveBeenCalledTimes(1)
  })

  it('notes.save 区分缺行、空正文、不同 note id，匹配才写', async () => {
    const svc = notes()
    await expect(svc.save({ paperId: 'p-1', contentMd: '正文', expected: expectedNote(null) })).resolves.toMatchObject({ contentMd: '正文' })
    const current = repos.notes.findByPaper('p-1')!
    await expect(svc.save({ paperId: 'p-1', contentMd: '新', expected: expectedNote(current) })).resolves.toMatchObject({ contentMd: '新' })
    const changed = repos.notes.findByPaper('p-1')!
    const stale: Note = { ...current, contentMd: '旧', updatedAt: current.createdAt }
    const upsert = vi.spyOn(repos.notes, 'upsert')
    await expect(svc.save({ paperId: 'p-1', contentMd: '新', expected: expectedNote(stale) })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_STALE' })
    await expect(svc.save({ paperId: 'p-1', contentMd: '新', expected: { ...expectedNote(null), row: { ...current, id: 'n-other' } } })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_STALE' })
    expect(upsert).not.toHaveBeenCalled()
    await expect(svc.save({ paperId: 'p-1', contentMd: '', expected: expectedNote(null) })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_STALE' })
    void changed
  })

  it('检查与写在同一事务；guard 后 repo 失败整笔回滚', async () => {
    const svc = reader()
    const row = await svc.saveAnnotation({ paperId: 'p-1', annotation: annotationInput('first'), expected: expectedAnnotation(null, 'a-first') })
    const changed: Annotation = { ...row, comment: 'second' }
    const update = vi.spyOn(repos.annotations, 'update').mockImplementationOnce(() => {
      throw new Error('write failed')
    })
    await expect(svc.updateAnnotation({ annotation: changed, expected: expectedAnnotation(row) })).rejects.toThrow('write failed')
    expect(db.prepare('SELECT comment FROM annotations WHERE id = ?').get(row.id)).toMatchObject({ comment: 'first' })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('条件写检查、目标身份与写都在同一事务', async () => {
    const svc = reader()
    const row = await svc.saveAnnotation({ paperId: 'p-1', annotation: annotationInput('first'), expected: expectedAnnotation(null, 'a-first') })
    const transactionAtCalls: boolean[] = []
    vi.spyOn(repos.annotations, 'update').mockImplementationOnce((annotation) => {
      transactionAtCalls.push(db.inTransaction)
      return { ...annotation, comment: 'second' }
    })
    await expect(svc.updateAnnotation({
      annotation: { ...row, comment: 'second' },
      expected: expectedAnnotation(row)
    })).resolves.toMatchObject({ comment: 'second' })
    expect(transactionAtCalls).toEqual([true])

    const calls: Array<{ op: string; inTransaction: boolean }> = []
    const findById = repos.annotations.findById.bind(repos.annotations)
    vi.spyOn(repos.annotations, 'findById').mockImplementation((id) => {
      calls.push({ op: 'findById', inTransaction: db.inTransaction })
      return findById(id)
    })
    vi.spyOn(repos.annotations, 'delete').mockImplementationOnce((_id) => {
      calls.push({ op: 'delete', inTransaction: db.inTransaction })
      return true
    })
    await expect(svc.deleteAnnotation({
      annotationId: row.id,
      expected: expectedAnnotation(row)
    })).resolves.toEqual({ ok: true })
    expect(calls).toEqual([
      { op: 'findById', inTransaction: true },
      { op: 'delete', inTransaction: true }
    ])
  })

  it('请求载荷与 expected 目标身份不符时零写', async () => {
    const svc = reader()
    const insert = vi.spyOn(repos.annotations, 'insert')
    await expect(svc.saveAnnotation({
      paperId: 'p-other',
      annotation: annotationInput(),
      expected: expectedAnnotation(null, 'a-new')
    })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_INVALID' })
    const deleteSpy = vi.spyOn(repos.annotations, 'delete')
    await expect(svc.deleteAnnotation({
      annotationId: 'different',
      expected: expectedAnnotation(null, 'a-new')
    })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_INVALID' })
    const upsert = vi.spyOn(repos.notes, 'upsert')
    await expect(notes().save({
      paperId: 'p-other',
      contentMd: '正文',
      expected: expectedNote(null)
    })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_INVALID' })
    expect(insert).not.toHaveBeenCalled()
    expect(deleteSpy).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
  })

  it('删除归属与创建端态不符时零写', async () => {
    seedPaper(db, 'p-2')
    const svc = reader()
    const p2Row = await svc.saveAnnotation({ paperId: 'p-2', annotation: annotationInput('p2'), expected: { workspaceId: workspace, paperId: 'p-2', annotationId: 'a-p2-seed', row: null } })
    const deleteSpy = vi.spyOn(repos.annotations, 'delete')
    await expect(svc.deleteAnnotation({
      annotationId: p2Row.id,
      expected: { workspaceId: workspace, paperId: 'p-1', annotationId: p2Row.id, row: p2Row }
    })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_INVALID' })
    expect(deleteSpy).not.toHaveBeenCalled()

    const insertSpy = vi.spyOn(repos.annotations, 'insert')
    await expect(svc.saveAnnotation({
      paperId: 'p-1',
      annotation: annotationInput('new'),
      expected: {
        workspaceId: workspace,
        paperId: 'p-1',
        annotationId: 'a-claimed-missing',
        row: { ...p2Row, id: 'a-claimed-missing', paperId: 'p-1' }
      }
    })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'HISTORY_INVALID' })
    expect(insertSpy).not.toHaveBeenCalled()
  })

  it('受保护写缺 currentWorkspaceId 时零写', async () => {
    const svc = createReaderService({ repos })
    const insert = vi.spyOn(repos.annotations, 'insert')
    await expect(svc.saveAnnotation({ paperId: 'p-1', annotation: annotationInput(), expected: expectedAnnotation(null, 'a-new') })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(insert).not.toHaveBeenCalled()
  })

  // 旧「不带 expected 放行」观察点已由 tests/contracts/reader-required-expectation.test.ts
  // 与 tests/unit/services/reader-required-expectation.test.ts 的拒绝面替代；
  // 本题保留原实库正例观察（同一 id 创建→更新→删→明确缺行幂等删→空文保存），
  // 全部迁为合法条件写（T6.3 批次 A2）。
  it('同一 id 条件创建、条件更新、条件删除后明确缺行幂等删；空文条件保存', async () => {
    const svc = reader()
    const created = await svc.saveAnnotation({ paperId: 'p-1', annotation: annotationInput(), expected: expectedAnnotation(null, 'a-new') })
    const updated = await svc.updateAnnotation({ annotation: { ...created, comment: 'legacy' }, expected: expectedAnnotation(created) })
    expect(updated).toMatchObject({ comment: 'legacy' })
    await expect(svc.deleteAnnotation({ annotationId: created.id, expected: expectedAnnotation(updated) })).resolves.toEqual({ ok: true })
    await expect(svc.deleteAnnotation({ annotationId: created.id, expected: expectedAnnotation(null, created.id) })).resolves.toEqual({ ok: true })
    await expect(svc.deleteAnnotation({ annotationId: created.id, expected: expectedAnnotation(null, created.id) })).resolves.toEqual({ ok: true })
    await expect(notes().save({ paperId: 'p-1', contentMd: '', expected: expectedNote(null) })).resolves.toBeTypeOf('object')
  })
})
