/**
 * W2 阅读器批注新增隔离历史载荷。这里只描述批注 create 的冻结值和严格
 * expected；历史 unit 外壳仍由 W1 topic-contract 统一持有。
 */
import { z } from 'zod'
import { annotationInputSchema, annotationSchema } from '../models/annotation'
import { noteSchema } from '../models/note'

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

/** W9① 总评保存冻结载荷（每次实际保存恰一条单元）：contentMd=冻结正文；
 *  expectedRow=冻结段物理 expected（null 只表示「初始缺行」，空行以整行表达）；
 *  事务内核对沿 notes.save 同一严格条件写体，不用 W4 comment 的补写语义。 */
export const readerNoteSaveDraftSchema = z.object({
  kind: z.literal('paper-note-save'), workspaceId: z.string().min(1), paperId: z.string().min(1),
  contentMd: z.string(), expectedRow: noteSchema.nullable()
}).strict()
export type ReaderNoteSaveDraft = z.infer<typeof readerNoteSaveDraftSchema>

/** W9① 已提交态的总评保存变更：before=事务内实读 before（null=初始缺行），
 *  after=写后实读 Note（upsert 回显）。首写撤销=更新同 ID 为空行（不是
 *  notes.remove），逆写两端由 readerNoteRestoreSchema 严格携带。 */
export const readerNoteSaveChangeSchema = z.object({
  kind: z.literal('paper-note-save'), workspaceId: z.string().min(1), paperId: z.string().min(1),
  before: noteSchema.nullable(), after: noteSchema
}).strict()
export type ReaderNoteSaveChange = z.infer<typeof readerNoteSaveChangeSchema>

/** W9① 总评逆写载荷（撤销/重做共用）：expected=该方向期望当前端态（严格指纹，
 *  updatedAt 不参与）；row=写回目标行（首写撤销=row 为同 ID 空行——物理行保持
 *  存在，redo 以该空物理行作 expected）。 */
export const readerNoteRestoreSchema = z.object({
  kind: z.literal('paper-note-restore'), workspaceId: z.string().min(1), paperId: z.string().min(1),
  noteId: z.string().min(1), expected: noteSchema, row: noteSchema
}).strict()
export type ReaderNoteRestore = z.infer<typeof readerNoteRestoreSchema>
