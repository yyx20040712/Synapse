/**
 * W9⑧ 删节点级联载荷族契约（A2 批准 strict 成员；载荷 strict 子成员分文件
 * ≤160——topic-isolation-surface 只组合，不在此复制信封）。
 *
 * ── 正向意图（renderer 冻结；main 在 W1 外层事务内实读邻接闭包重验）──
 * - remove-node：删节点复合项（节点 N＋任一端点触 N 的全部级联边＋同帧存留
 *   manual via 边改 via——三集合**不重叠**、一次手势=一项整组）。nodeId=被删
 *   节点；frame=该节点手势时年月（存留集合的帧域）；expectedCascadeEdges=触
 *   N 全部边的冻结业务形状（两端完整值）；expectedSurvivingViaEdges=端点落
 *   同帧（年月组、不含 N）且携 via、不触 N 的边冻结形状（via 待清——B8
 *   removeNodeWatches 同一集合定义单源）。main 重算邻接闭包（级联集=任一端
 *   命中 N；存留集=帧域 via 边减级联），**集合与每行**均对才可写；不信任
 *   renderer 枚举、不接收任意最终图；期间新边/迁夹/换代/成员少多均拒绝。
 *   写序=存留边 E→E′（via 清）→级联边 E→∅（显式逐边删＋删后核缺席——禁只
 *   靠 FK CASCADE 判成功）→N→∅。
 *
 * ── 结算/逆向可执行（main 结算面从实际行合成；undo 核对 delta.after、redo
 *    核对 delta.before——B4 指纹口径；恢复时戳/归属图/一文献一节点/无环守卫
 *    在既有 history-unit 同体——嵌套 unit()=savepoint 外层单 COMMIT，探针
 *    graph-atomic-closure ⑧ A 相实证；undo 反序=节点先恢复→级联边→存留边
 *    原 via）──
 * - remove-node-result：结算 forward=本方向实际端态（nodes=本方向在场的
 *   touched 节点行〔undo=恢复的 N、正向/redo=∅〕；edges=本方向在场的
 *   touched 边行〔存留边恒在；undo 另含恢复的级联边〕；removedEdges=本方向
 *   缺席的级联边 id〔正向/redo=级联全集、undo=∅〕——echo 判读单源）；
 *   nodeId 随载荷供 W8 定位（存在时定位恢复的原节点，不存在不假选邻居）。
 * - remove-node-apply：undo/redo 三槽同一规范 delta 组（changes=存留/级联/
 *   节点 delta 数组，方向决定核对端与写端——④ edge 族同构；整组一个物理
 *   事务）；nodeId 随载荷（结算会替换 forward）。
 */
import { z } from 'zod'
import { lineageEdgeStateSchema } from './lineage-edge-contract'
import { lineageEntityDeltaSchema } from '../ipc/lineage-history.schemas'
import { lineageEdgeSchema, lineageNodeSchema } from '../models/lineage'

const base = {
  workspaceId: z.string().min(1),
  folderId: z.string().min(1)
}

export const lineageRemoveNodeIntentSchema = z
  .object({
    kind: z.literal('remove-node'),
    ...base,
    nodeId: z.string().min(1),
    frame: z.object({ year: z.number().int().nullable(), month: z.number().int().nullable() }).strict(),
    expectedCascadeEdges: z.array(lineageEdgeStateSchema),
    expectedSurvivingViaEdges: z.array(lineageEdgeStateSchema)
  })
  .strict()
  .superRefine((p, ctx) => {
    const cascadeIds = p.expectedCascadeEdges.map((e) => e.id)
    if (new Set(cascadeIds).size !== cascadeIds.length) {
      ctx.addIssue({ code: 'custom', path: ['expectedCascadeEdges'], message: 'expectedCascadeEdges 成员重复' })
    }
    const survivingIds = p.expectedSurvivingViaEdges.map((e) => e.id)
    if (new Set(survivingIds).size !== survivingIds.length) {
      ctx.addIssue({ code: 'custom', path: ['expectedSurvivingViaEdges'], message: 'expectedSurvivingViaEdges 成员重复' })
    }
    // 三集合不重叠：级联（触 N 随删）与存留（不触 N 改 via）不得共享边 id
    const overlap = cascadeIds.find((id) => survivingIds.includes(id))
    if (overlap !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['expectedSurvivingViaEdges'], message: `级联边不得同时列入存留集合：${overlap}` })
    }
  })
export type LineageRemoveNodeIntent = z.infer<typeof lineageRemoveNodeIntentSchema>

export const removeNodeApplySchema = z
  .object({
    kind: z.literal('remove-node-apply'),
    ...base,
    nodeId: z.string().min(1),
    changes: z.array(lineageEntityDeltaSchema).min(1)
  })
  .strict()
export type RemoveNodeApply = z.infer<typeof removeNodeApplySchema>

export const removeNodeResultSchema = z
  .object({
    kind: z.literal('remove-node-result'),
    ...base,
    nodeId: z.string().min(1),
    nodes: z.array(lineageNodeSchema),
    edges: z.array(lineageEdgeSchema),
    removedEdges: z.array(z.string().min(1))
  })
  .strict()
export type RemoveNodeResult = z.infer<typeof removeNodeResultSchema>
