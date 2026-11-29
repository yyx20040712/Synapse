/**
 * W2 阅读器批注新增隔离历史载荷。这里只描述批注 create 的冻结值和严格
 * expected；历史 unit 外壳仍由 W1 topic-contract 统一持有。
 */
import { z } from 'zod'
import { annotationInputSchema, annotationSchema } from '../models/annotation'

export const readerAnnotationCreateDraftSchema = z
  .object({
    kind: z.literal('annotation-create'),
    workspaceId: z.string().min(1),
    paperId: z.string().min(1),
    input: annotationInputSchema
  })
  .strict()
export type ReaderAnnotationCreateDraft = z.infer<typeof readerAnnotationCreateDraftSchema>

export const readerAnnotationCreateChangeSchema = readerAnnotationCreateDraftSchema
  .extend({ annotation: annotationSchema.nullable() })
  .strict()
export type ReaderAnnotationCreateChange = z.infer<typeof readerAnnotationCreateChangeSchema>

export const readerAnnotationCreateEchoSchema = readerAnnotationCreateDraftSchema
  .extend({ annotation: annotationSchema })
  .strict()
export type ReaderAnnotationCreateEcho = z.infer<typeof readerAnnotationCreateEchoSchema>

export const readerAnnotationDeleteChangeSchema = z
  .object({
    kind: z.literal('annotation-delete'),
    workspaceId: z.string().min(1),
    paperId: z.string().min(1),
    annotationId: z.string().min(1),
    annotation: annotationSchema
  })
  .strict()
export type ReaderAnnotationDeleteChange = z.infer<typeof readerAnnotationDeleteChangeSchema>

/**
 * W4 批注 comment 保存载荷（裁决 4）：冻结段携带完整 before/after 行，after 行
 * =before 行仅替换 comment。正向补写的端态门在事务内实读，before/after 行只
 * 承载冻结请求身份（重试键）与结算参考，不参与写前比对。
 */
export const readerAnnotationCommentSaveDraftSchema = z
  .object({
    kind: z.literal('annotation-comment-save'),
    workspaceId: z.string().min(1),
    paperId: z.string().min(1),
    annotationId: z.string().min(1),
    before: annotationSchema,
    after: annotationSchema
  })
  .strict()
export type ReaderAnnotationCommentSaveDraft = z.infer<typeof readerAnnotationCommentSaveDraftSchema>

/** 已提交态的保存变更：before=期望当前端态（严格整行），after=恢复目标。 */
export const readerAnnotationCommentSaveChangeSchema = z
  .object({
    kind: z.literal('annotation-comment-save'),
    workspaceId: z.string().min(1),
    paperId: z.string().min(1),
    annotationId: z.string().min(1),
    before: annotationSchema,
    after: annotationSchema
  })
  .strict()
export type ReaderAnnotationCommentSaveChange = z.infer<typeof readerAnnotationCommentSaveChangeSchema>

/** 传输形态与 SaveChange 同形；独立命名让 undo/redo 侧的读取语义显式。 */
export const readerAnnotationCommentRestoreSchema = readerAnnotationCommentSaveChangeSchema
export type ReaderAnnotationCommentRestore = z.infer<typeof readerAnnotationCommentRestoreSchema>
