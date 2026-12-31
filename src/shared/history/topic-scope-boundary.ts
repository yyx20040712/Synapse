/**
 * W7d/R3（单相协议）作用域边界通道合约。renderer 在 reader 真实关闭（W7d
 * reader 关页 store 移除）后经隔离桥的单通道幂等 invoke 提交边界，main 在同步
 * 段清除「来源实例=closedInstance」的旧单元并记入截止集。请求只有 reader 域
 * 成员：closedInstance=已关闭 TabState.instanceId，scopeId=paperId。boundaryId
 * 由 renderer 生成，幂等重放与丢回执重试共用同号。
 * Task 4（R23）：lineage 域请求（W7c 恢复替换——closedInstance=被替换图旧会话
 * sessionGeneration，scopeId=folderId）随恢复载入退役，不再是本合约成员；完整
 * 旧图请求在本 schema 解析失败，preload 出站与 main 入站各自拒绝（零委托、
 * 零清史）。
 */
import { z } from 'zod'

/**
 * 边界提交请求：strict 对象只收 reader 域字面量与五个非空身份字段；domain
 * 取其他值、缺字段、多字段或空串一律解析失败。
 */
export const topicScopeBoundaryReqSchema = z
  .object({
    workspaceId: z.string().min(1),
    sessionGeneration: z.string().min(1),
    scopeId: z.string().min(1),
    closedInstance: z.string().min(1),
    boundaryId: z.string().min(1),
    domain: z.literal('reader')
  })
  .strict()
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
