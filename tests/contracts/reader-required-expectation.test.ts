import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as S from '../../src/shared/ipc/schemas'
import { makeChannelHandler, type RawHandler } from '../../src/main/ipc/register'
import { createNotesService } from '../../src/main/services/notes.service'
import { createReaderService } from '../../src/main/services/reader.service'
import { createRepos } from '../../src/main/db/repos'
import { createTestDb } from '../utils/fixtures'
import { seedPaper } from '../utils/lineage-history-db'
import type { Annotation, AnnotationInput } from '../../src/shared/models/annotation'
import type { Repos } from '../../src/main/db/repos'
import type { SqliteDb } from '../../src/main/db/connection'

/**
 * [INV-196] reader 四个普通写入口 expected 严格必填的 IPC 合约。
 * 捕捉对象：共享 schema 回退为 optional，或「省略 expected=无条件写」旧分支复活。
 * 正式 makeChannelHandler（register.ts 同一校验路径）+ 真实 schema + 真实服务
 * 与内存库下核：
 *   1) 省略 / undefined / null 一律 INVALID_REQUEST，服务零业务写、库不变；
 *   2) expected 缺字段、未知字段、row 错型、row 缺模型必填一律 INVALID_REQUEST；
 *   3) 顶层未知键仍拒（.strict() 语义不得被 .extend 稀释）；
 *   4) 合法 expected 原样透传并实际创建、更新、删除、实读（正向对照，防一刀切拒收）。
 * 替代 tests/unit/services/reader-conditional-write.test.ts「不带 expected 的旧
 * 请求保持原行为」的 IPC 观察点与 notes.service.test.ts save 旧义务；服务直调
 * 行为面见 tests/unit/services/reader-required-expectation.test.ts。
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
const annExpectedNull = { workspaceId: workspace, paperId: 'p-1', annotationId: 'a-1', row: null }

type RawResult = { ok: boolean; data?: unknown; error?: { code?: string; reason?: string } }

async function call(handler: RawHandler, payload: unknown): Promise<RawResult> {
  return (await handler(payload)) as RawResult
}

function expectInvalid(res: RawResult): void {
  expect(res.ok, `应拒收为 INVALID_REQUEST，实际：${JSON.stringify(res)}`).toBe(false)
  expect(res.error?.code).toBe('INVALID_REQUEST')
}

let db: SqliteDb
let repos: Repos
let readerSvc: ReturnType<typeof createReaderService>
let notesSvc: ReturnType<typeof createNotesService>
let h: Record<'saveAnnotation' | 'updateAnnotation' | 'deleteAnnotation' | 'notesSave', RawHandler>

beforeEach(() => {
  db = createTestDb()
  repos = createRepos(db)
  seedPaper(db, 'p-1')
  readerSvc = createReaderService({ repos, currentWorkspaceId: () => workspace })
  notesSvc = createNotesService({ repos, currentWorkspaceId: () => workspace })
  h = {
    saveAnnotation: makeChannelHandler(S.saveAnnotationReqSchema, (req) => readerSvc.saveAnnotation(req)),
    updateAnnotation: makeChannelHandler(S.updateAnnotationReqSchema, (req) => readerSvc.updateAnnotation(req)),
    deleteAnnotation: makeChannelHandler(S.annotationIdReqSchema, (req) => readerSvc.deleteAnnotation(req)),
    notesSave: makeChannelHandler(S.noteSaveReqSchema, (req) => notesSvc.save(req))
  }
})

afterEach(() => {
  db.close()
})

describe('reader 四写入口 expected 严格必填（IPC 合约）', () => {
  it('省略/undefined/null expected 一律 INVALID_REQUEST 且服务零业务写、库不变', async () => {
    const insert = vi.spyOn(repos.annotations, 'insert')
    const update = vi.spyOn(repos.annotations, 'update')
    const del = vi.spyOn(repos.annotations, 'delete')
    const upsert = vi.spyOn(repos.notes, 'upsert')
    const bases = [
      { handler: h.saveAnnotation, base: { paperId: 'p-1', annotation: input } },
      { handler: h.updateAnnotation, base: { annotation: rowA } },
      { handler: h.deleteAnnotation, base: { annotationId: 'a-1' } },
      { handler: h.notesSave, base: { paperId: 'p-1', contentMd: '' } }
    ]
    for (const { handler, base } of bases) {
      expectInvalid(await call(handler, base)) // 省略
      expectInvalid(await call(handler, { ...base, expected: undefined }))
      expectInvalid(await call(handler, { ...base, expected: null }))
    }
    expect(insert).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    expect(repos.annotations.listByPaper('p-1')).toEqual([])
    expect(repos.notes.findByPaper('p-1')).toBeNull()
  })

  it('expected 缺字段/未知字段/row 错型/row 缺模型必填一律 INVALID_REQUEST', async () => {
    const insert = vi.spyOn(repos.annotations, 'insert')
    const update = vi.spyOn(repos.annotations, 'update')
    const del = vi.spyOn(repos.annotations, 'delete')
    const upsert = vi.spyOn(repos.notes, 'upsert')
    // 标注口：缺 row
    expectInvalid(await call(h.saveAnnotation, {
      paperId: 'p-1',
      annotation: input,
      expected: { workspaceId: workspace, paperId: 'p-1', annotationId: 'a-1' }
    }))
    // 标注口：缺 annotationId
    expectInvalid(await call(h.updateAnnotation, {
      annotation: rowA,
      expected: { workspaceId: workspace, paperId: 'p-1', row: rowA }
    }))
    // 标注口：expected 未知字段
    expectInvalid(await call(h.deleteAnnotation, {
      annotationId: 'a-1',
      expected: { ...annExpectedNull, extra: 1 }
    }))
    // 标注口：row 错型
    expectInvalid(await call(h.saveAnnotation, {
      paperId: 'p-1',
      annotation: input,
      expected: { ...annExpectedNull, row: 7 }
    }))
    // 标注口：row 缺模型必填字段
    expectInvalid(await call(h.saveAnnotation, {
      paperId: 'p-1',
      annotation: input,
      expected: { ...annExpectedNull, row: { id: 'a-1', paperId: 'p-1' } }
    }))
    // 总评口：缺 row、row 错型、expected 未知字段
    expectInvalid(await call(h.notesSave, { paperId: 'p-1', contentMd: '', expected: { workspaceId: workspace, paperId: 'p-1' } }))
    expectInvalid(await call(h.notesSave, { paperId: 'p-1', contentMd: '', expected: { workspaceId: workspace, paperId: 'p-1', row: 7 } }))
    expectInvalid(await call(h.notesSave, {
      paperId: 'p-1',
      contentMd: '',
      expected: { workspaceId: workspace, paperId: 'p-1', row: null, noteId: 'n-1' }
    }))
    expect(insert).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
  })

  it('顶层未知键仍拒（.strict() 不得被 .extend 稀释）', async () => {
    expectInvalid(await call(h.saveAnnotation, { paperId: 'p-1', annotation: input, expected: annExpectedNull, hacker: 1 }))
    expectInvalid(await call(h.notesSave, { paperId: 'p-1', contentMd: '', expected: { workspaceId: workspace, paperId: 'p-1', row: null }, hacker: 1 }))
    expect(repos.annotations.listByPaper('p-1')).toEqual([])
  })

  it('合法 expected 经真实链路实际创建、更新、删除并实读（正向对照）', async () => {
    const created = await call(h.saveAnnotation, {
      paperId: 'p-1',
      annotation: { ...input, comment: 'first' },
      expected: annExpectedNull
    })
    expect(created.ok).toBe(true)
    // 新行 id 由 repo 生成；expected.annotationId 在创建口只是条件身份
    const id1 = (created.data as Annotation).id
    const row1 = repos.annotations.findById(id1)
    expect(row1?.comment).toBe('first')

    const updated = await call(h.updateAnnotation, {
      annotation: { ...(row1 as Annotation), comment: 'second' },
      expected: { workspaceId: workspace, paperId: 'p-1', annotationId: id1, row: row1 }
    })
    expect(updated.ok).toBe(true)
    expect(repos.annotations.findById(id1)?.comment).toBe('second')

    const row2 = repos.annotations.findById(id1) as Annotation
    const deleted = await call(h.deleteAnnotation, {
      annotationId: id1,
      expected: { workspaceId: workspace, paperId: 'p-1', annotationId: id1, row: row2 }
    })
    expect(deleted.ok).toBe(true)
    expect(repos.annotations.findById(id1)).toBeNull()

    const saved = await call(h.notesSave, {
      paperId: 'p-1',
      contentMd: '正文',
      expected: { workspaceId: workspace, paperId: 'p-1', row: null }
    })
    expect(saved.ok).toBe(true)
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('正文')
  })
})
