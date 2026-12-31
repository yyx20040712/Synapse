/**
 * 图域/阅读域正向请求成员共用的信封基座（W9⑧ 自 topic-isolation-surface 迁出
 * ——surface 与 lineage-surface-members 双方引用，独立基座件防循环；形状逐字
 * 随迁、行为零变）。
 */
import { z } from 'zod'
import { topicEntityDepsSchema } from './topic-entity-deps'
import { folderContextSchema } from './folder-context'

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
export const topicForwardUnitBaseSchema = topicHistoryUnitSchema.omit({ sourceInstance: true })

/**
 * [T6.3-B] 非定稿正向请求信封基座（两域成员共用）：requestId+originInstance+
 * 顶层严格必填 source（FolderContext——意图创建时绑定的已核实 C；不在 unit
 * 或载荷内携带，strict 拒绝混形）。逆向与和解信封在 surface 顶层补充同一
 * source 形状；定稿/start/ack/边界不扩来源。
 */
export const topicForwardRequestBaseSchema = z
  .object({
    requestId: z.number().int().min(1),
    originInstance: z.string().min(1),
    source: folderContextSchema
  })
  .strict()

/** reader 正向请求共用 pending 逆side形状（真实逆side由 main 结算面按实读重建）。 */
export const topicPendingInverseSchema = z.object({
  undo: z.object({ kind: z.literal('pending') }).strict(),
  redo: z.object({ kind: z.literal('pending') }).strict()
}).strict()
