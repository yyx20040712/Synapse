/**
 * 课题历史专用桥的传输契约。常规构建由 main 注册，preload 只开放具名方法。
 * 请求载荷复用 W1 topic 类型，zod 只描述可跨进程传输的形状。
 * 图域（lineage）正向成员构造自本件迁出 lineage-surface-members（W9⑧——
 * 主件只组合 union，成员/载荷单源分文件；本件保留 reader 成员、和解、逆向
 * 与定稿信封）。
 */
import { z } from 'zod'
import { annotationSchema } from '../models/annotation'
import { noteSchema } from '../models/note'
import { LINEAGE_GRAPH_FORWARD_MEMBERS } from './lineage-surface-members'
import {
  readerAnnotationCreateDraftSchema,
  readerAnnotationCommentSaveDraftSchema,
  readerAnnotationDeleteChangeSchema,
  readerNoteSaveDraftSchema
} from './reader-topic-contract'
import type {
  TopicScopeBoundaryRequest,
  TopicScopeBoundaryResponse
} from './topic-scope-boundary'
import type { Result } from '../app-error'
import type { TopicHistoryRequest } from './topic-contract'
// W9⑧：单元/信封基座自本件迁 topic-forward-unit-base（surface 与
// lineage-surface-members 双方引用的独立基座件——本件公开 API 经再导出逐位保留）
import {
  topicForwardRequestBaseSchema,
  topicForwardUnitBaseSchema,
  topicHistoryUnitSchema,
  topicPendingInverseSchema
} from './topic-forward-unit-base'
import { folderContextSchema } from './folder-context'

export { topicHistoryChangeSchema, topicHistoryUnitSchema } from './topic-forward-unit-base'

export const topicHistoryRequestSchema = z.union([
  // W3/W9④-⑧：lineage 图域正向成员全集（边编辑五子型＋颜色/行名
  // ＋悬浮笔记三子型＋slot-reroute＋remove-node——信封与载荷单源在
  // lineage-surface-members 及各 lineage-*-contract 分文件；来源实例=图会话
  // 身份、pending 逆side=main 结算面重建，构造器头注同口径）
  ...LINEAGE_GRAPH_FORWARD_MEMBERS,
  // [T6.3-B] 信封基座（topicForwardRequestBase——requestId+originInstance+顶层
  // 严格必填 source；comment-save 等成员同型）
  topicForwardRequestBaseSchema.extend({
    unit: topicForwardUnitBaseSchema.extend({
      domain: z.literal('reader'),
      command: z.literal('annotation-create'),
      scopeId: z.tuple([z.string().min(1)]),
      forward: readerAnnotationCreateDraftSchema,
      inverse: topicPendingInverseSchema
    }).strict()
  }).strict(),
  topicForwardRequestBaseSchema.extend({
    unit: topicForwardUnitBaseSchema.extend({
      domain: z.literal('reader'),
      command: z.literal('annotation-comment-save'),
      scopeId: z.tuple([z.string().min(1)]),
      forward: readerAnnotationCommentSaveDraftSchema,
      inverse: topicPendingInverseSchema
    }).strict()
  }).strict(),
  topicForwardRequestBaseSchema.extend({
    unit: topicForwardUnitBaseSchema.extend({
      domain: z.literal('reader'),
      command: z.literal('paper-note-save'),
      scopeId: z.tuple([z.string().min(1)]),
      forward: readerNoteSaveDraftSchema,
      inverse: topicPendingInverseSchema
    }).strict()
  }).strict(),
  topicForwardRequestBaseSchema.extend({
    unit: topicForwardUnitBaseSchema.extend({
      domain: z.literal('reader'), command: z.literal('annotation-delete'),
      scopeId: z.tuple([z.string().min(1)]), forward: readerAnnotationDeleteChangeSchema, inverse: topicPendingInverseSchema
    }).strict()
  }).strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      // [T6.3-B] 和解补必填来源实例与顶层来源 C（不在 reconcile 载荷内——载荷
      // source 仍是 local-undo/local-redo 方向来源；strict 拒绝混形）
      originInstance: z.string().min(1),
      source: folderContextSchema,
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
      // [T6.3-B] 同批注和解信封（originInstance+顶层 source 必填）
      originInstance: z.string().min(1),
      source: folderContextSchema,
      // W9①：总评目标的局部文本和解（A2 批准的原 text-local-reconcile 严格分支
      // ——不新建协议；noteId 与 annotationId 两成员互斥，strict 拒绝伪填）。
      reconcile: z
        .object({
          kind: z.literal('text-local-reconcile'),
          workspaceId: z.string().min(1),
          paperId: z.string().min(1),
          noteId: z.string().min(1),
          relatedUnitId: z.string().min(1),
          source: z.enum(['local-undo', 'local-redo']),
          actualEndRow: noteSchema,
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
      // W7d/W7c/R3-补编：逆向信封同样必填（reader=TabState.instanceId；lineage=
      // 图会话身份，lane 携带既有 sessionGeneration 过门）。作用域边界只有
      // reader 关页一条；lineage 的来源实例仍必填
      originInstance: z.string().min(1),
      // [T6.3-B] 顶层来源 C（strict 必填；main 核实顶真实 sourceInstance 等值）
      source: folderContextSchema,
      direction: z.enum(['undo', 'redo']),
      expectedUnitId: z.string().min(1),
      expectedHistoryVersion: z.number().int().min(0)
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      source: folderContextSchema,
      finalize: z
        .object({
          kind: z.literal('finalize-folder'),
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
    // 已回收的连续前缀；不同于历史版本。下一请求号也必须是安全整数。
    acknowledgedRequestId: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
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

/**
 * G 投影缺口：隔离单向清除事件（main 同步段登记后发送；事件名固定，无实体
 * 自由清除接口）。renderer 收到仅同代且较新才拉现有 snapshot。
 */
export const TOPIC_HISTORY_EVICTED_CHANNEL = 'topic-history/evicted'
export const topicHistoryEvictedEventSchema = z
  .object({ generation: z.string().min(1), version: z.number().int().min(0) })
  .strict()
export type TopicHistoryEvictedEvent = z.infer<typeof topicHistoryEvictedEventSchema>

export interface TopicHistoryIsolationApi {
  start(): Promise<Result<TopicHistoryStartResponse>>
  submit(req: TopicHistorySubmitRequest): Promise<Result<z.infer<typeof topicHistoryResponseSchema>>>
  snapshot(req: z.infer<typeof topicHistorySnapshotReqSchema>): Promise<Result<z.infer<typeof topicHistorySnapshotSchema>>>
  acknowledge(req: z.infer<typeof topicHistoryAckReqSchema>): Promise<Result<{ ok: boolean }>>
  cancel(req: z.infer<typeof topicHistoryCancelReqSchema>): Promise<Result<TopicHistoryCancelResponse>>
  /**
   * G：订阅隔离清除单向事件，返回退订函数（订退成对）。可缺席=旧测试夹具
   * 与常规构建零通道；生产 preload 实桥恒提供。
   */
  onEvicted?(listener: (event: TopicHistoryEvictedEvent) => void): () => void
  /**
   * W7d/R3（单相协议）：关页作用域边界幂等提交（store 移除后调用；同
   * boundaryId 重放返回原终态）。可缺席=旧测试夹具与常规构建零通道；
   * 生产 preload 实桥恒提供。
   */
  scopeBoundary?(req: TopicScopeBoundaryRequest): Promise<Result<TopicScopeBoundaryResponse>>
}

declare global {
  interface Window {
    apiHistoryIsolation?: TopicHistoryIsolationApi
  }
}
