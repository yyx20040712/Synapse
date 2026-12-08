/**
 * W2 隔离课题历史传输契约。只允许显式隔离构建暴露；常规构建不注册、不上
 * preload 桥。请求载荷复用 W1 topic 类型，zod 只描述可跨进程传输的形状。
 */
import { z } from 'zod'
import { annotationSchema } from '../models/annotation'
import { noteSchema } from '../models/note'
import {
  lineageEdgeDeleteSchema,
  lineageEdgeDrawSchema,
  lineageEdgeLabelSchema,
  lineageEdgeReconnectSchema,
  lineageEdgeViaSchema
} from './lineage-edge-contract'
import { lineageEdgeStyleSchema, lineTypeNamesIntentSchema } from './lineage-style-contract'
import { lineageSlotRerouteIntentSchema } from './lineage-slot-reroute-contract'
import {
  floatingNoteAddSchema,
  floatingNoteEditSchema,
  floatingNoteRemoveSchema
} from './lineage-floating-note-contract'
import { lineageNodeMoveSchema } from './lineage-topic-contract'
import {
  readerAnnotationCreateDraftSchema,
  readerAnnotationCommentSaveDraftSchema,
  readerAnnotationDeleteChangeSchema,
  readerNoteSaveDraftSchema
} from './reader-topic-contract'
import { topicEntityDepsSchema } from './topic-entity-deps'
import type {
  TopicScopeBoundaryRequest,
  TopicScopeBoundaryResponse
} from './topic-scope-boundary'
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
      .strict(),
    // G/R1：实体依赖键与 G/R3 来源实例身份——strict 往返不丢字段，未知形状拒绝
    entityDeps: topicEntityDepsSchema.optional(),
    sourceInstance: z.string().min(1).optional()
  })
  .strict()

/**
 * W7 返工 F4：正向 draft 单元 schema——**排除** sourceInstance 字段（来源身份
 * 只能由 main 以已校验的信封 originInstance 登记结算单元；请求不可携带第二身
 * 份字段，携带即 strict 拒绝）。omit 后该键对 strict 解析成为未知键。
 */
const topicForwardUnitBaseSchema = topicHistoryUnitSchema.omit({ sourceInstance: true })

/** reader 正向请求共用 pending 逆side形状（真实逆side由 main 结算面按实读重建）。 */
const topicPendingInverseSchema = z.object({
  undo: z.object({ kind: z.literal('pending') }).strict(),
  redo: z.object({ kind: z.literal('pending') }).strict()
}).strict()

/**
 * W9④/⑤ 图域正向请求成员构造器（A2 批准 strict 成员；载荷 schema 单源在
 * lineage-edge-contract（④边编辑族）与 lineage-style-contract（⑤颜色/行名族）
 * ——本件只组合信封，泛型保成员输出具体型，不复制形状）。
 */
const lineageGraphForwardMember = <F extends z.ZodTypeAny>(
  command:
    | 'edge-draw'
    | 'edge-label'
    | 'edge-via'
    | 'edge-reconnect'
    | 'edge-delete'
    | 'edge-style'
    | 'line-type-names'
    | 'floating-note-add'
    | 'floating-note-edit'
    | 'floating-note-remove'
    | 'slot-reroute',
  forward: F
) =>
  z.object({
    requestId: z.number().int().min(1),
    originInstance: z.string().min(1),
    unit: topicForwardUnitBaseSchema.extend({
      domain: z.literal('lineage'), command: z.literal(command),
      scopeId: z.tuple([z.string().min(1)]), forward, inverse: topicPendingInverseSchema
    }).strict()
  }).strict()

export const topicHistoryRequestSchema = z.union([
  z.object({
    requestId: z.number().int().min(1),
    // W7c/R3-补编：lineage 正向的来源实例身份必填（=发起图会话 sessionGeneration
    // 的字符串形——意图创建时绑定、冻结载荷携带；缺省拒绝。main 结算面据此登记
    // 单元 sourceInstance，恢复替换边界按来源实例等值匹配清除）
    originInstance: z.string().min(1),
    unit: topicForwardUnitBaseSchema.extend({
      domain: z.literal('lineage'), command: z.literal('node-move'),
      scopeId: z.tuple([z.string().min(1)]), forward: lineageNodeMoveSchema,
      inverse: z.object({ undo: lineageNodeMoveSchema, redo: lineageNodeMoveSchema }).strict()
    }).strict()
  }).strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      // W7d/R3-补编：来源实例身份必填（意图创建时绑定、冻结载荷携带；缺省拒绝）
      originInstance: z.string().min(1),
      unit: topicForwardUnitBaseSchema.extend({
        domain: z.literal('reader'),
        command: z.literal('annotation-create'),
        scopeId: z.tuple([z.string().min(1)]),
        forward: readerAnnotationCreateDraftSchema,
        inverse: topicPendingInverseSchema
      }).strict()
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      originInstance: z.string().min(1),
      unit: topicForwardUnitBaseSchema.extend({
        domain: z.literal('reader'),
        command: z.literal('annotation-comment-save'),
        scopeId: z.tuple([z.string().min(1)]),
        forward: readerAnnotationCommentSaveDraftSchema,
        inverse: topicPendingInverseSchema
      }).strict()
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      // W9①：总评普通写经 W1（每次实际保存恰一条单元）；来源实例=原打开篇的
      // tab 实例（同 W4 口径——无受控写身份零意图零分配）。
      originInstance: z.string().min(1),
      unit: topicForwardUnitBaseSchema.extend({
        domain: z.literal('reader'),
        command: z.literal('paper-note-save'),
        scopeId: z.tuple([z.string().min(1)]),
        forward: readerNoteSaveDraftSchema,
        inverse: topicPendingInverseSchema
      }).strict()
    })
    .strict(),
  z
    .object({
      requestId: z.number().int().min(1),
      // W9③：独立批注删除正向（A2 批准 strict 成员）——冻结整行 expected 随载荷
      //（main 事务内严格比对非空实读行、删后核缺席）；来源实例=原打开篇 tab 实例。
      originInstance: z.string().min(1),
      unit: topicForwardUnitBaseSchema.extend({
        domain: z.literal('reader'), command: z.literal('annotation-delete'),
        scopeId: z.tuple([z.string().min(1)]), forward: readerAnnotationDeleteChangeSchema, inverse: topicPendingInverseSchema
      }).strict()
    })
    .strict(),
  // W9④：独立边编辑五子型（画边/改标签/设或清 via/换端/独立删边——A2 批准
  // strict 成员；载荷 strict 子成员分文件 lineage-edge-contract）。来源实例=
  // 图会话身份（同 node-move 口径）；pending 逆side=main 结算面从实际行重建。
  lineageGraphForwardMember('edge-draw', lineageEdgeDrawSchema),
  lineageGraphForwardMember('edge-label', lineageEdgeLabelSchema),
  lineageGraphForwardMember('edge-via', lineageEdgeViaSchema),
  lineageGraphForwardMember('edge-reconnect', lineageEdgeReconnectSchema),
  lineageGraphForwardMember('edge-delete', lineageEdgeDeleteSchema),
  // W9⑤：既有边线形/颜色（只允 dashed/color 变动——复用④边服务/指纹）与色
  // 行名整批替换（恰六/trim/空名归一；A2 批准 strict 成员；载荷单源在
  // lineage-style-contract）。来源实例=图会话身份（同④口径）。
  lineageGraphForwardMember('edge-style', lineageEdgeStyleSchema),
  lineageGraphForwardMember('line-type-names', lineTypeNamesIntentSchema),
  // W9⑥：悬浮笔记三子型（建/改正文坐标/删——A2 批准 strict 成员；载荷单源在
  // lineage-floating-note-contract：add 无 expected=期望缺席（UUID 意图捕获一
  // 次），edit/remove expected=冻结业务形状（去时间戳）。来源实例=图会话身份
  // （同④口径）；pending 逆side=main 结算面从实际行重建。
  lineageGraphForwardMember('floating-note-add', floatingNoteAddSchema),
  lineageGraphForwardMember('floating-note-edit', floatingNoteEditSchema),
  lineageGraphForwardMember('floating-note-remove', floatingNoteRemoveSchema),
  // W9⑦：拖放重排（月组槽位全序重排复合项——A2 批准 strict 成员；载荷单源在
  // lineage-slot-reroute-contract：整月组冻结原 slot+新序+应清 via 边两端完整
  // 值，main 集合与每行核对后按有效 delta 一次写）。来源实例=图会话身份（同④
  // 口径）；pending 逆side=main 结算面从实际行合成规范 delta 组。
  lineageGraphForwardMember('slot-reroute', lineageSlotRerouteIntentSchema),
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
      // 图会话身份，lane 携带既有 sessionGeneration 过门——作用域清除接线随 W7c）
      originInstance: z.string().min(1),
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
