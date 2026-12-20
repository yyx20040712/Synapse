import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNotesService } from '../../../src/main/services/notes.service'
import { createReaderService } from '../../../src/main/services/reader.service'
import { createRepos } from '../../../src/main/db/repos'
import { createTestDb } from '../../utils/fixtures'
import { seedPaper } from '../../utils/lineage-history-db'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { Note } from '../../../src/shared/models/note'
import type { Repos } from '../../../src/main/db/repos'
import type { SqliteDb } from '../../../src/main/db/connection'

/**
 * [INV-196 · T6.3 批次 A1] 服务面 expected 严格必填（服务直调行为）。
 * 捕捉对象：
 *   1) 服务缺「expected 显式校验」时，缺条件/无效条件直调会以 TypeError 崩溃
 *      或落回旧无条件写——必须显式 CONFLICT/HISTORY_INVALID，零 repo 业务写、库不变；
 *   2) guard 事务检查被绕过或弱化时，端态不符、错归属、目标缺席、合法缺篇、
 *      缺装配不再以原拒因零写拒绝（HISTORY_STALE / HISTORY_INVALID /
 *      HISTORY_MISSING / HISTORY_PAPER_MISSING / HISTORY_DEPENDENCY_MISSING）。
 * 正向观察点（实际创建/更新/删除、明确缺行二次幂等、总评空正文实读）替代
 * tests/unit/services/reader-conditional-write.test.ts「不带 expected 的旧请求
 * 保持原行为」与 tests/unit/services/notes.service.test.ts save 旧义务；
 * IPC 边界面见 tests/contracts/reader-required-expectation.test.ts。
 */

const workspace = 'default'
const ISO = '2026-01-01T00:00:00.000Z'
const input: AnnotationInput = {
  page: 0,
  kind: 'highlight',
  color: 'yellow',
  quoteText: 'q',
  prefixText: '',
  suffixText: '',
  startOffset: 0,
  endOffset: 1,
  rects: [],
  comment: ''
}
const rowA: Annotation = { id: 'a-1', paperId: 'p-1', createdAt: ISO, updatedAt: ISO, ...input }

/** 故意不合形的载荷直调（expected 必填后类型面不允许）——统一走 never 断言 */
const bad = (v: unknown): never => v as never

const expAnnotation = (row: Annotation | null, annotationId = row?.id ?? 'a-1') => ({
  workspaceId: workspace,
  paperId: 'p-1',
  annotationId,
  row
})
const expNote = (row: Note | null) => ({ workspaceId: workspace, paperId: 'p-1', row })

async function expectConflict(run: () => Promise<unknown>, reason: string): Promise<void> {
  await expect(run).rejects.toMatchObject({ code: 'CONFLICT', reason })
}

let db: SqliteDb
let repos: Repos
let readerSvc: ReturnType<typeof createReaderService>
let notesSvc: ReturnType<typeof createNotesService>

beforeEach(() => {
  db = createTestDb()
  repos = createRepos(db)
  seedPaper(db, 'p-1')
  readerSvc = createReaderService({ repos, currentWorkspaceId: () => workspace })
  notesSvc = createNotesService({ repos, currentWorkspaceId: () => workspace })
})

afterEach(() => {
  db.close()
})

describe('reader/notes 服务面 expected 严格必填', () => {
  it('四方法缺/无效 expected 显式 CONFLICT·HISTORY_INVALID，零业务写、库不变', async () => {
    const insert = vi.spyOn(repos.annotations, 'insert')
    const update = vi.spyOn(repos.annotations, 'update')
    const del = vi.spyOn(repos.annotations, 'delete')
    const upsert = vi.spyOn(repos.notes, 'upsert')
    const noRow = { workspaceId: workspace, paperId: 'p-1', annotationId: 'a-1' }
    const badNoteRow = { workspaceId: workspace, paperId: 'p-1', annotationId: 'a-1', row: 7 }
    // 省略 / undefined / null
    await expectConflict(() => readerSvc.saveAnnotation(bad({ paperId: 'p-1', annotation: input })), 'HISTORY_INVALID')
    await expectConflict(() => readerSvc.saveAnnotation(bad({ paperId: 'p-1', annotation: input, expected: undefined })), 'HISTORY_INVALID')
    await expectConflict(() => readerSvc.saveAnnotation(bad({ paperId: 'p-1', annotation: input, expected: null })), 'HISTORY_INVALID')
    await expectConflict(() => readerSvc.updateAnnotation(bad({ annotation: rowA })), 'HISTORY_INVALID')
    await expectConflict(() => readerSvc.deleteAnnotation(bad({ annotationId: 'a-1' })), 'HISTORY_INVALID')
    await expectConflict(() => notesSvc.save(bad({ paperId: 'p-1', contentMd: '' })), 'HISTORY_INVALID')
    await expectConflict(() => notesSvc.save(bad({ paperId: 'p-1', contentMd: '', expected: null })), 'HISTORY_INVALID')
    // 缺字段 / row 错型
    await expectConflict(() => readerSvc.saveAnnotation(bad({ paperId: 'p-1', annotation: input, expected: noRow })), 'HISTORY_INVALID')
    await expectConflict(() => readerSvc.saveAnnotation(bad({ paperId: 'p-1', annotation: input, expected: badNoteRow })), 'HISTORY_INVALID')
    await expectConflict(() => readerSvc.updateAnnotation(bad({ annotation: rowA, expected: { workspaceId: workspace, paperId: 'p-1' } })), 'HISTORY_INVALID')
    await expectConflict(() => readerSvc.deleteAnnotation(bad({ annotationId: 'a-1', expected: badNoteRow })), 'HISTORY_INVALID')
    await expectConflict(() => notesSvc.save(bad({ paperId: 'p-1', contentMd: '', expected: { workspaceId: workspace, paperId: 'p-1', row: 7 } })), 'HISTORY_INVALID')
    expect(insert).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    expect(repos.annotations.listByPaper('p-1')).toEqual([])
    expect(repos.notes.findByPaper('p-1')).toBeNull()
  })

  it('合法条件实际创建；目标已出现后拒 HISTORY_STALE、携行创建拒 HISTORY_INVALID 零写', async () => {
    const created = await readerSvc.saveAnnotation({
      paperId: 'p-1',
      annotation: { ...input, comment: 'first' },
      expected: expAnnotation(null)
    })
    expect(created.comment).toBe('first')
    // 新行 id 由 repo 生成；expected.annotationId 在创建口只是条件身份
    const id1 = created.id
    expect(repos.annotations.findById(id1)?.comment).toBe('first')
    const insert = vi.spyOn(repos.annotations, 'insert')
    // 同一目标已出现而 expected 仍声明缺行 → HISTORY_STALE
    await expectConflict(() => readerSvc.saveAnnotation({ paperId: 'p-1', annotation: input, expected: expAnnotation(null, id1) }), 'HISTORY_STALE')
    // 创建 expected 携带非空行（未声明目标缺席）→ HISTORY_INVALID
    const current = repos.annotations.findById(id1) as Annotation
    await expectConflict(() => readerSvc.saveAnnotation({ paperId: 'p-1', annotation: input, expected: expAnnotation(current, id1) }), 'HISTORY_INVALID')
    expect(insert).not.toHaveBeenCalled()
    expect(repos.annotations.listByPaper('p-1')).toHaveLength(1)
  })

  it('合法条件实际更新；旧端态/缺行/错归属拒因不改且零写', async () => {
    const created = await readerSvc.saveAnnotation({ paperId: 'p-1', annotation: { ...input, comment: 'v1' }, expected: expAnnotation(null) })
    const v1 = repos.annotations.findById(created.id) as Annotation
    const updated = await readerSvc.updateAnnotation({ annotation: { ...v1, comment: 'v2' }, expected: expAnnotation(v1) })
    expect(updated.comment).toBe('v2')
    expect(repos.annotations.findById(created.id)?.comment).toBe('v2')
    const update = vi.spyOn(repos.annotations, 'update')
    // 旧端态：同一 expected 再更 → HISTORY_STALE
    await expectConflict(() => readerSvc.updateAnnotation({ annotation: { ...v1, comment: 'v2' }, expected: expAnnotation(v1) }), 'HISTORY_STALE')
    // expected 声明缺行而行在场 → HISTORY_STALE（旧条件拒因）
    await expectConflict(() => readerSvc.updateAnnotation({ annotation: v1, expected: expAnnotation(null, v1.id) }), 'HISTORY_STALE')
    // expected 携带整行但目标缺席 → HISTORY_MISSING
    const ghost = { ...v1, id: 'a-ghost' }
    await expectConflict(
      () => readerSvc.updateAnnotation({ annotation: ghost, expected: { workspaceId: workspace, paperId: 'p-1', annotationId: 'a-ghost', row: ghost } }),
      'HISTORY_MISSING'
    )
    // 错归属：载荷 paperId 与 expected.paperId 不一致 → HISTORY_INVALID
    await expectConflict(
      () => readerSvc.updateAnnotation({ annotation: { ...ghost, paperId: 'p-other' }, expected: { workspaceId: workspace, paperId: 'p-1', annotationId: 'a-ghost', row: ghost } }),
      'HISTORY_INVALID'
    )
    expect(update).not.toHaveBeenCalled()
  })

  it('合法删除实际生效；明确缺行二次幂等；重复删/旧端态拒因不改', async () => {
    // 明确声明缺行：行缺席 → ack；同条件再删仍 ack（幂等）
    const missingExpected = { workspaceId: workspace, paperId: 'p-1', annotationId: 'a-x', row: null }
    await expect(readerSvc.deleteAnnotation({ annotationId: 'a-x', expected: missingExpected })).resolves.toEqual({ ok: true })
    await expect(readerSvc.deleteAnnotation({ annotationId: 'a-x', expected: missingExpected })).resolves.toEqual({ ok: true })
    expect(repos.annotations.findById('a-x')).toBeNull()
    // 携带整行删除：实际生效
    const created = await readerSvc.saveAnnotation({ paperId: 'p-1', annotation: { ...input, comment: 'd1' }, expected: expAnnotation(null) })
    const row = repos.annotations.findById(created.id) as Annotation
    const del = vi.spyOn(repos.annotations, 'delete')
    await expect(readerSvc.deleteAnnotation({ annotationId: created.id, expected: expAnnotation(row) })).resolves.toEqual({ ok: true })
    expect(repos.annotations.findById(created.id)).toBeNull()
    // 行已缺席而 expected 仍携带整行 → HISTORY_MISSING（旧拒因）
    await expectConflict(() => readerSvc.deleteAnnotation({ annotationId: created.id, expected: expAnnotation(row) }), 'HISTORY_MISSING')
    // 旧端态：expected 与当前行不符 → HISTORY_STALE 零写
    const created2 = await readerSvc.saveAnnotation({ paperId: 'p-1', annotation: { ...input, comment: 'd2' }, expected: expAnnotation(null) })
    const row2 = repos.annotations.findById(created2.id) as Annotation
    await expectConflict(
      () => readerSvc.deleteAnnotation({ annotationId: created2.id, expected: { ...expAnnotation(row2), row: { ...row2, comment: 'drift' } } }),
      'HISTORY_STALE'
    )
    expect(del).toHaveBeenCalledTimes(1) // spy 安装后仅 d1 行一次实际删除；spy 前的 a-x 幂等删不计入
    expect(repos.annotations.findById(created2.id)?.comment).toBe('d2')
  })

  it('总评条件保存实际生效、空正文实读；stale/异 id/合法缺篇/错归属拒因不改', async () => {
    await expect(notesSvc.save({ paperId: 'p-1', contentMd: '正文', expected: expNote(null) })).resolves.toMatchObject({ contentMd: '正文' })
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('正文')
    const row = repos.notes.findByPaper('p-1') as Note
    // 命中更新：空正文清空，记录保留原 ID
    const cleared = await notesSvc.save({ paperId: 'p-1', contentMd: '', expected: expNote(row) })
    expect(cleared.id).toBe(row.id)
    expect(cleared.contentMd).toBe('')
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('')
    const upsert = vi.spyOn(repos.notes, 'upsert')
    // 旧端态 → HISTORY_STALE
    await expectConflict(() => notesSvc.save({ paperId: 'p-1', contentMd: '新', expected: expNote(row) }), 'HISTORY_STALE')
    // expected row 异 note id（旧条件拒因）→ HISTORY_STALE
    await expectConflict(() => notesSvc.save({ paperId: 'p-1', contentMd: '新', expected: { ...expNote(null), row: { ...row, id: 'n-other' } } }), 'HISTORY_STALE')
    // 合法请求缺篇 → HISTORY_PAPER_MISSING 零写
    await expectConflict(() => notesSvc.save({ paperId: 'p-ghost', contentMd: 'x', expected: { workspaceId: workspace, paperId: 'p-ghost', row: null } }), 'HISTORY_PAPER_MISSING')
    // 错归属：请求 paperId 与 expected.paperId 不一致 → HISTORY_INVALID
    await expectConflict(() => notesSvc.save({ paperId: 'p-other', contentMd: 'x', expected: expNote(null) }), 'HISTORY_INVALID')
    expect(upsert).not.toHaveBeenCalled()
  })

  it('缺 currentWorkspaceId 装配时原拒因 HISTORY_DEPENDENCY_MISSING 零写', async () => {
    const bareReader = createReaderService({ repos })
    const bareNotes = createNotesService({ repos })
    const insert = vi.spyOn(repos.annotations, 'insert')
    const upsert = vi.spyOn(repos.notes, 'upsert')
    await expectConflict(() => bareReader.saveAnnotation({ paperId: 'p-1', annotation: input, expected: expAnnotation(null) }), 'HISTORY_DEPENDENCY_MISSING')
    await expectConflict(() => bareNotes.save({ paperId: 'p-1', contentMd: 'x', expected: expNote(null) }), 'HISTORY_DEPENDENCY_MISSING')
    expect(insert).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
  })
})
