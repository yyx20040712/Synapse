/**
 * W7d/R3（单相协议）作用域边界通道合约。隔离构建专用：renderer 在真实关闭
 * （W7d reader 关页 store 移除）或真实替换（W7c 恢复载入 registry 换代）后经
 * 单通道幂等 invoke 提交边界，main 在同步段清除「来源实例=closedInstance」
 * 的旧单元并记入截止集。判别联合沿 domain 区分两域成员：
 * reader=关页（closedInstance=已关闭 TabState.instanceId，scopeId=paperId）；
 * lineage=恢复替换（closedInstance=被替换图旧会话 sessionGeneration，scopeId=
 * folderId）。boundaryId 由 renderer 生成，幂等重放与丢回执重试共用同号。
 */
import { z } from 'zod'

const topicScopeBoundaryReqBase = z
  .object({
    workspaceId: z.string().min(1),
    sessionGeneration: z.string().min(1),
    scopeId: z.string().min(1),
    closedInstance: z.string().min(1),
    boundaryId: z.string().min(1)
  })
  .strict()

/**
 * 边界提交请求（domain 判别联合——两域字段面一致，scopeId/closedInstance 语义
 * 按域解释见头注）。
 */
export const topicScopeBoundaryReqSchema = z.discriminatedUnion('domain', [
  topicScopeBoundaryReqBase.extend({ domain: z.literal('reader') }),
  topicScopeBoundaryReqBase.extend({ domain: z.literal('lineage') })
])
export type TopicScopeBoundaryRequest = z.infer<typeof topicScopeBoundaryReqSchema>

/**
 * 边界响应。committed=清除已执行（含幂等重放返回的原终态；epoch=该 scope 已
 * 提交边界计数水线、version=清除后的会话权威版本）；stale=会话代际或课题已
 * 换（零清除）；failed=main 侧执行异常（historyFault 锁登记，零清除）。
 */
export const topicScopeBoundaryResSchema = z.discriminatedUnion('phase', [
  z
    .object({
      phase: z.literal('committed'),
      boundaryId: z.string().min(1),
      epoch: z.number().int().min(0),
      version: z.number().int().min(0)
    })
    .strict(),
  z
    .object({ phase: z.literal('stale'), boundaryId: z.string().min(1) })
    .strict(),
  z
    .object({ phase: z.literal('failed'), boundaryId: z.string().min(1), reason: z.string().min(1) })
    .strict()
])
export type TopicScopeBoundaryResponse = z.infer<typeof topicScopeBoundaryResSchema>

export const TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL = 'topic-history/scope-boundary'
