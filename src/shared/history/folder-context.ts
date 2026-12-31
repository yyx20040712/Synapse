/**
 * [F-FOLDERFLOW-01] 当前文件夹的跨进程契约（ADR-0036 已采纳的范围确定与失效规则）。
 *
 * 职责边界：这是课题装配的范围查询与选择通道，不是可撤销操作、不是页面写权
 * 凭证，也不扩 start() 或历史命令（改 start 会破坏只读与精确回包）。C=已核实
 * 的当前夹四元组；主进程是唯一裁决者，值只来自实库与本进程按课题记住的最近
 * 有效夹，不按名称、列表首项或空字符串猜测。请求为显式 kind 的严格判别联合：
 * resolve=范围查询；select=按完整 expected 比较并交换（CAS——错代、旧序号、
 * 非本次进入一律拒绝）。逐层 .strict()，类型均由 schema 推导。
 *
 * folderEpoch=切夹序号（非负安全整数）：新代首次安装从 0 起；同代改名、刷新、
 * 同夹重选不变；真实切夹或结构回退（当前夹丢失核退主图）才 +1。甲→乙→甲后
 * 两次甲的序号不同，旧 expected 不可复用。
 */
import { z } from 'zod'

/** 已核实的活动夹上下文（folderContext Req/Res 的数据单源） */
export const folderContextSchema = z
  .object({
    /** 课题 id（与当前装配课题一致；不符即拒绝） */
    workspaceId: z.string().min(1),
    /** 历史会话代（进程内唯一；换代绝不复用旧 C） */
    generation: z.string().min(1),
    /** 当前夹 id（实库核实在场；主图常量=MAIN_GRAPH_ID） */
    folderId: z.string().min(1),
    /** 切夹序号（非负安全整数——负/小数/不安全序号 schema 级拒） */
    folderEpoch: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1)
  })
  .strict()
export type FolderContext = z.infer<typeof folderContextSchema>

const folderTargetSchema = z
  .object({
    /** 目标夹 id（实库核实在场） */
    targetFolderId: z.string().min(1),
    /** 篇定位：main 核实际归属=目标夹，不符拒绝 */
    paperId: z.string().min(1).optional()
  })
  .strict()

/** [T6.2] 只读检查不改变选择。跨课题时只检查来源，不在旧库查目标。 */
export const folderWorkRequestSchema = z.object({ expected: folderContextSchema, target: folderTargetSchema.optional() }).strict()
export type FolderWorkRequest = z.infer<typeof folderWorkRequestSchema>

export const folderWorkSchema = z
  .object({
    source: folderContextSchema,
    version: z.number().int().nonnegative().safe(),
    hasHistory: z.boolean(),
    hasRecoverableRemount: z.boolean(),
    hasInFlight: z.boolean()
  })
  .strict()
export type FolderWork = z.infer<typeof folderWorkSchema>

/** folderContext 请求：严格判别联合（显式 kind——伪造混形 schema 级拒） */
export const folderContextRequestSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('resolve'),
      /** 待核课题 id（必须是当前装配课题） */
      workspaceId: z.string().min(1)
    })
    .strict(),
  folderTargetSchema.extend({
    kind: z.literal('select'),
    /** 客户端所见的当前完整上下文（CAS 比较——必须仍是该次进入） */
    expected: folderContextSchema
  })
])
export type FolderContextRequest = z.infer<typeof folderContextRequestSchema>
export type FolderContextResolveRequest = Extract<FolderContextRequest, { kind: 'resolve' }>
export type FolderContextSelectRequest = Extract<FolderContextRequest, { kind: 'select' }>
