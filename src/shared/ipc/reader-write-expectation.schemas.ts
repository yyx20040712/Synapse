/**
 * reader 四个普通写入口的条件写期望（F-UNDOHIST-02 第二批）。
 * expected 是 strict 可选字段：缺席表示旧 off 请求；在场时 main 必须在同一
 * 事务内核对端态后才写，任何不符都零写返回 CONFLICT。
 */
import { z } from 'zod'
import { annotationSchema } from '../models/annotation'
import { noteSchema } from '../models/note'

export const readerAnnotationExpectationSchema = z
  .object({
    workspaceId: z.string().min(1),
    paperId: z.string().min(1),
    annotationId: z.string().min(1),
    row: annotationSchema.nullable()
  })
  .strict()
export type ReaderAnnotationExpectation = z.infer<typeof readerAnnotationExpectationSchema>

export const readerNoteExpectationSchema = z
  .object({
    workspaceId: z.string().min(1),
    paperId: z.string().min(1),
    row: noteSchema.nullable()
  })
  .strict()
export type ReaderNoteExpectation = z.infer<typeof readerNoteExpectationSchema>

/** main 折叠为 CONFLICT 后保留的结构化 reason；renderer 按 reason 分支。 */
export const READER_HISTORY_CONFLICT_REASONS = [
  'HISTORY_DEPENDENCY_MISSING',
  'HISTORY_WORKSPACE_STALE',
  'HISTORY_PAPER_MISSING',
  'HISTORY_STALE',
  'HISTORY_MISSING',
  'HISTORY_INVALID'
] as const
export type ReaderHistoryConflictReason = (typeof READER_HISTORY_CONFLICT_REASONS)[number]
