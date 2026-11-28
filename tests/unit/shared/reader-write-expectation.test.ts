import { describe, expect, it } from 'vitest'
import {
  annotationIdReqSchema,
  noteSaveReqSchema,
  saveAnnotationReqSchema,
  updateAnnotationReqSchema
} from '../../../src/shared/ipc/schemas'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { Note } from '../../../src/shared/models/note'

const annotationRow: Annotation = {
  id: 'a-1',
  paperId: 'p-1',
  page: 0,
  kind: 'highlight',
  color: 'yellow',
  quoteText: 'q',
  prefixText: '',
  suffixText: '',
  startOffset: 0,
  endOffset: 1,
  rects: [],
  comment: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const noteRow: Note = {
  id: 'n-1',
  paperId: 'p-1',
  contentMd: '笔记',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

describe('reader 写入口 strict expected 契约', () => {
  it('接受四个入口的合法 expected', () => {
    const annotationExpected = {
      workspaceId: 'default',
      paperId: 'p-1',
      annotationId: 'a-1',
      row: annotationRow
    }
    expect(saveAnnotationReqSchema.safeParse({
      paperId: 'p-1',
      annotation: {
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
      },
      expected: { ...annotationExpected, row: null }
    }).success).toBe(true)
    expect(updateAnnotationReqSchema.safeParse({ annotation: annotationRow, expected: annotationExpected }).success).toBe(true)
    expect(annotationIdReqSchema.safeParse({
      annotationId: 'a-1',
      expected: annotationExpected
    }).success).toBe(true)
    expect(noteSaveReqSchema.safeParse({
      paperId: 'p-1',
      contentMd: '新',
      expected: { workspaceId: 'default', paperId: 'p-1', row: noteRow }
    }).success).toBe(true)
  })

  it('拒收未知字段和错误 row 类型', () => {
    expect(saveAnnotationReqSchema.safeParse({
      paperId: 'p-1',
      annotation: {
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
      },
      expected: { workspaceId: 'default', paperId: 'p-1', annotationId: 'a-1', row: null, extra: 1 }
    }).success).toBe(false)
    expect(updateAnnotationReqSchema.safeParse({
      annotation: annotationRow,
      expected: { workspaceId: 'default', paperId: 'p-1', annotationId: 'a-1', row: 7 }
    }).success).toBe(false)
    expect(noteSaveReqSchema.safeParse({
      paperId: 'p-1',
      contentMd: '',
      expected: { workspaceId: 'default', paperId: 'p-1', row: null, noteId: 'n-1' }
    }).success).toBe(false)
  })
})
