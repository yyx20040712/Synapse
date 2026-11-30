/**
 * W2 隔离课题历史传输契约。只允许显式隔离构建暴露；常规构建不注册、不上
 * preload 桥。请求载荷复用 W1 topic 类型，zod 只描述可跨进程传输的形状。
 */
import { z } from 'zod'
import { annotationSchema } from '../models/annotation'
import { lineageNodeMoveSchema } from './lineage-topic-contract'
import { readerAnnotationCreateDraftSchema, readerAnnotationCommentSaveDraftSchema } from './reader-topic-contract'
import type { Result } from '../app-error'
import type { TopicHistoryRequest } from './topic-contract'

export const topicHistoryChangeSchema = z.record(z.string(), z.unknown())
export const topicHistoryUnitSchema = z
  .object({
    unitId: z.string().min(1),
    domain: z.enum(['reader', 'lineage']),
    scopeId: z.array(z.string()).min(1),
    command: z.string().min(1),
    forward: topicHistoryChangeSchema,
    inverse: z
      .object({
        undo: topicHistoryChangeSchema,
        redo: topicHistoryChangeSchema
      })
      .strict()
  })
  .strict()

export const topicHistoryRequestSchema = z.union([
  z.object({
    requestId: z.number().int().min(1),
    unit: topicHistoryUnitSchema.extend({
      domain: z.literal('lineage'), command: z.literal('node-move'),
      scopeId: z.tuple([z.string().min(1)]), forward: lineageNodeMoveSchema,
      inverse: z.object({ undo: lineageNodeMoveSchema, redo: lineageNodeMoveSchema }).strict()
    }).strict()
  }).strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      unit: topicHistoryUnitSchema.extend({
        domain: z.literal('reader'),
        command: z.literal('annotation-create'),
        scopeId: z.tuple([z.string().min(1)]),
        forward: readerAnnotationCreateDraftSchema,
        inverse: z.object({
          undo: z.object({ kind: z.literal('pending') }).strict(),
          redo: z.object({ kind: z.literal('pending') }).strict()
        }).strict()
      }).strict()
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      unit: topicHistoryUnitSchema.extend({
        domain: z.literal('reader'),
        command: z.literal('annotation-comment-save'),
        scopeId: z.tuple([z.string().min(1)]),
        forward: readerAnnotationCommentSaveDraftSchema,
        inverse: z.object({
          undo: z.object({ kind: z.literal('pending') }).strict(),
          redo: z.object({ kind: z.literal('pending') }).strict()
        }).strict()
      }).strict()
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      reconcile: z
        .object({
          kind: z.literal('text-local-reconcile'),
          workspaceId: z.string().min(1),
          paperId: z.string().min(1),
          annotationId: z.string().min(1),
          relatedUnitId: z.string().min(1),
          source: z.enum(['local-undo', 'local-redo']),
          actualEndRow: annotationSchema,
          expectedHistoryVersion: z.number().int().min(0),
          remount: z
            .object({
              anchor: z
                .object({ side: z.literal('past'), predecessorUnitId: z.string().min(1).nullable() })
                .strict(),
              unit: topicHistoryUnitSchema
            })
            .strict()
            .optional()
        })
        .strict()
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      direction: z.enum(['undo', 'redo']),
      expectedUnitId: z.string().min(1),
      expectedHistoryVersion: z.number().int().min(0)
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      finalize: z
        .object({
          kind: z.literal('finalize-topic'),
          expectedHistoryVersion: z.number().int().min(0)
        })
        .strict()
    })
    .strict()
])
export type TopicHistoryIpcRequest = z.infer<typeof topicHistoryRequestSchema>
export type TopicHistoryIpcUnit = z.infer<typeof topicHistoryUnitSchema>

/** W4 和解响应扩展：栈内结算结果（removed 携带重挂锚与原载荷）。 */
export const topicHistoryReconcileOutcomeSchema = z
  .object({
    outcome: z.enum(['removed', 'unchanged', 'repointed', 'remounted']),
    removedAnchor: z
      .object({ side: z.literal('past'), predecessorUnitId: z.string().min(1).nullable() })
      .strict()
      .optional(),
    removedUnit: topicHistoryUnitSchema.optional(),
    repointedUnit: topicHistoryUnitSchema.optional(),
    remountedUnit: topicHistoryUnitSchema.optional()
  })
  .strict()
export type TopicHistoryIpcReconcileOutcome = z.infer<typeof topicHistoryReconcileOutcomeSchema>

export const topicHistoryResponseSchema = z
  .object({
    generation: z.string(),
    requestId: z.number().int().min(1),
    status: z.enum([
      'committed',
      'no_change',
      'rejected',
      'failed',
      'cancelled',
      'stale'
    ]),
    reason: z.string().optional(),
    settledUnit: topicHistoryUnitSchema.optional(),
    committedVersion: z.number().int().min(0).optional(),
    unrecorded: z.literal(true).optional(),
    reconcile: topicHistoryReconcileOutcomeSchema.optional(),
    currentGeneration: z.string(),
    currentVersion: z.number().int().min(0)
  })
  .strict()

export const topicHistorySnapshotSchema = z
  .object({
    status: z.enum(['active', 'stale']),
    generation: z.string(),
    version: z.number().int().min(0),
    past: z.array(topicHistoryUnitSchema),
    future: z.array(topicHistoryUnitSchema),
    currentGeneration: z.string(),
    currentVersion: z.number().int().min(0)
  })
  .strict()

export const topicHistoryStartReqSchema = z.object({}).strict()

export const topicHistoryStartResSchema = z
  .object({
    workspaceId: z.string().min(1),
    snapshot: topicHistorySnapshotSchema
  })
  .strict()
export type TopicHistoryStartResponse = z.infer<typeof topicHistoryStartResSchema>
export type TopicHistorySubmitResponse = z.infer<typeof topicHistoryResponseSchema>
export type TopicHistorySnapshotResponse = z.infer<typeof topicHistorySnapshotSchema>

export const topicHistorySubmitReqSchema = z
  .object({
    generation: z.string().min(1),
    request: topicHistoryRequestSchema
  })
  .strict()
export interface TopicHistorySubmitRequest {
  generation: string
  request: TopicHistoryRequest
}

export const topicHistorySnapshotReqSchema = z
  .object({ generation: z.string().min(1) })
  .strict()

/** W4：已分配而命令未到达的请求按原冻结载荷登记已取消终态（避免确认水位缺号）。 */
export const topicHistoryCancelReqSchema = z
  .object({ generation: z.string().min(1), request: topicHistoryRequestSchema })
  .strict()
export type TopicHistoryCancelRequest = z.infer<typeof topicHistoryCancelReqSchema>

/**
 * W4-RR1：取消响应携带登记后的实际终态（与提交响应同构；cancelled 是终态，
 * renderer 观察后并入连续确认水位推进）。未知（unknown）与结果未知
 * （result_unknown）原样返回——不得伪记为已取消；unrecorded=入口拒绝未登记。
 */
export const topicHistoryCancelResSchema = z
  .object({
    generation: z.string(),
    requestId: z.number().int().min(1),
    status: z.enum([
      'committed',
      'no_change',
      'rejected',
      'failed',
      'cancelled',
      'stale',
      'unknown',
      'result_unknown'
    ]),
    reason: z.string().optional(),
    committedVersion: z.number().int().min(0).optional(),
    unrecorded: z.literal(true).optional(),
    currentGeneration: z.string(),
    currentVersion: z.number().int().min(0)
  })
  .strict()
export type TopicHistoryCancelResponse = z.infer<typeof topicHistoryCancelResSchema>

export const topicHistoryAckReqSchema = z
  .object({ generation: z.string().min(1), requestId: z.number().int().min(1) })
  .strict()

export interface TopicHistoryIsolationApi {
  start(): Promise<Result<TopicHistoryStartResponse>>
  submit(req: TopicHistorySubmitRequest): Promise<Result<z.infer<typeof topicHistoryResponseSchema>>>
  snapshot(req: z.infer<typeof topicHistorySnapshotReqSchema>): Promise<Result<z.infer<typeof topicHistorySnapshotSchema>>>
  acknowledge(req: z.infer<typeof topicHistoryAckReqSchema>): Promise<Result<{ ok: boolean }>>
  cancel(req: z.infer<typeof topicHistoryCancelReqSchema>): Promise<Result<TopicHistoryCancelResponse>>
}

declare global {
  interface Window {
    apiHistoryIsolation?: TopicHistoryIsolationApi
  }
}
