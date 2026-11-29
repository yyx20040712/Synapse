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
