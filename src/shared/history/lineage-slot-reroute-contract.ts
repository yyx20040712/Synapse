/**
 * W9⑦ 拖放重排载荷族契约（A2 批准 strict 成员；载荷 strict 子成员分文件
 * ≤160——topic-isolation-surface 只组合，不在此复制信封）。
 *
 * ── 正向意图（renderer 冻结；main 在 W1 外层事务内实读实际行/图再验）──
 * - slot-reroute：月组槽位全序重排（拖放落位复合项——一次手势=一项）。dragId=
 *   手势身份（非 nodeId——连拖=独立意图，同一手势重复 finish 不是第二项）；
 *   nodeId=实际被拖卡（W8 逆向定位用，不入身份键）。frame=变化帧（年/月）；
 *   expectedSlots=本夹该月组全体成员冻结原 slot（含未变成员——完整性见证，
 *   main 集合与每行核对）；order=新序（成员 id 全序，slot=数组下标；必须恰为
 *   冻结成员集的重排——不接收任意最终图）；expectedViaEdges=应清 via 边的冻结
 *   业务形状（两端完整值——月域语义：端点卡落在变化帧的 manual via 边，月内
 *   边+直连边；穿框边/集外月保留 via）。main 重算/核对本 folder 同年月成员、
 *   顺序、变化帧受影响的全部 manual via 边，集合与每行均对才可写；按有效
 *   slot delta 写（同值不写）、via 按帧清除，回读 touched。
 *
 * ── 结算/逆向可执行（main 结算面从实际行合成；undo 核对 delta.after、redo
 *    核对 delta.before——B4 指纹口径，恢复时戳/最终图守卫在既有 history-unit
 *    同体——嵌套 unit()=savepoint 外层单 COMMIT，探针 graph-atomic-closure
 *    ⑦ A 相实证）──
 * - slot-reroute-result：结算 forward=本方向实际端态（nodes=有效 slot delta
 *   成员的服务器行、edges=已清 via 边的服务器行；echo 判读单源，W3 node-move
 *   同约定）；nodeId/dragId 随载荷供 W8 逆向定位实际拖卡。
 * - slot-reroute-apply：undo/redo 三槽同一规范时序形（changes=node/edge delta
 *   数组，方向决定核对端与写端——④ edge 族同构；整组一个物理事务）；
 *   dragId/nodeId 随载荷（结算会替换 forward——逆向拖卡身份从 apply 取，不重
 *   解析原始意图）。
 */
import { z } from 'zod'
import { lineageEdgeStateSchema } from './lineage-edge-contract'
import { lineageEntityDeltaSchema } from '../ipc/lineage-history.schemas'
import { lineageEdgeSchema, lineageNodeSchema } from '../models/lineage'

const base = {
  workspaceId: z.string().min(1),
  folderId: z.string().min(1)
}

export const lineageSlotRerouteIntentSchema = z
  .object({
    kind: z.literal('slot-reroute'),
    ...base,
    dragId: z.string().min(1),
    nodeId: z.string().min(1),
    frame: z.object({ year: z.number().int().nullable(), month: z.number().int().nullable() }).strict(),
    expectedSlots: z.array(z.object({ nodeId: z.string().min(1), slot: z.number().int().min(0).nullable() }).strict()).min(1),
    order: z.array(z.string().min(1)).min(1),
    expectedViaEdges: z.array(lineageEdgeStateSchema)
  })
  .strict()
  .superRefine((p, ctx) => {
    const memberIds = p.expectedSlots.map((m) => m.nodeId)
    const memberSet = new Set(memberIds)
    if (memberSet.size !== memberIds.length) {
      ctx.addIssue({ code: 'custom', path: ['expectedSlots'], message: 'expectedSlots 成员重复' })
      return
    }
    if (p.order.length !== memberIds.length || new Set(p.order).size !== p.order.length || p.order.some((id) => !memberSet.has(id))) {
      ctx.addIssue({ code: 'custom', path: ['order'], message: 'order 必须恰为月组成员全集的重排（不接收任意最终图）' })
    }
    if (!memberSet.has(p.nodeId)) {
      ctx.addIssue({ code: 'custom', path: ['nodeId'], message: 'nodeId（实际被拖卡）不在月组成员中' })
    }
    // [W9 返工 W1] 应清 via 边唯一性（⑧同型守卫）：重复边 id 经 Map.size 集合核对
    // 穿透后按原数组生成 deltas——同一边重复写并进逆向 changes；一次 unit 每实体至多一项
    const viaIds = p.expectedViaEdges.map((e) => e.id)
    if (new Set(viaIds).size !== viaIds.length) {
      ctx.addIssue({ code: 'custom', path: ['expectedViaEdges'], message: 'expectedViaEdges 成员重复' })
    }
  })
export type LineageSlotRerouteIntent = z.infer<typeof lineageSlotRerouteIntentSchema>

export const slotRerouteApplySchema = z
  .object({
    kind: z.literal('slot-reroute-apply'),
    ...base,
    dragId: z.string().min(1),
    nodeId: z.string().min(1),
    changes: z.array(lineageEntityDeltaSchema).min(1)
  })
  .strict()
export type SlotRerouteApply = z.infer<typeof slotRerouteApplySchema>

export const slotRerouteResultSchema = z
  .object({
    kind: z.literal('slot-reroute-result'),
    ...base,
    dragId: z.string().min(1),
    nodeId: z.string().min(1),
    nodes: z.array(lineageNodeSchema),
    edges: z.array(lineageEdgeSchema)
  })
  .strict()
export type SlotRerouteResult = z.infer<typeof slotRerouteResultSchema>
