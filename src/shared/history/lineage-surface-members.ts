/**
 * 图域正向请求成员构造（A2 批准 strict 成员；W9⑧ 自 topic-isolation-surface
 * 迁出——主件只组合 union，成员构造单源分文件 ≤160；沿 lineage-*-contract
 * 先例：载荷 strict 子成员在各自契约分文件，本件只组合信封、泛型保成员输出
 * 具体型，不复制形状。构造体=原 surface 形状逐字随迁（topicForwardUnitBase
 * .extend + pending 逆side——推断类型与迁移前一致，消费面零改动）：
 * - ④ 独立边编辑五子型：载荷单源 lineage-edge-contract（画边 UUID 意图捕获一
 *   次；编辑/删除 expected=冻结业务形状）。
 * - ⑤ 既有边线形/颜色与色行名整批：载荷单源 lineage-style-contract。
 * - ⑥ 悬浮笔记三子型：载荷单源 lineage-floating-note-contract（add 无
 *   expected=期望缺席；edit/remove expected=冻结业务形状）。
 * - ⑦ 拖放重排复合项：载荷单源 lineage-slot-reroute-contract（月组槽位全序
 *   +应清 via 边——main 集合与每行核对后一次写）。
 * - ⑧ 删节点级联复合项：载荷单源 lineage-remove-node-contract（节点+全部级
 *   联边+同帧存留 via 边三集合——main 实读邻接闭包重验后整组一次写）。
 * 来源实例=图会话身份（sessionGeneration 字符串形——意图创建时绑定、冻结载荷
 * 携带；缺省拒绝）；pending 逆side=main 结算面从实际行/图重建。
 */
import { z } from 'zod'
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
import { lineageRemoveNodeIntentSchema } from './lineage-remove-node-contract'
import {
  topicForwardRequestBaseSchema,
  topicForwardUnitBaseSchema,
  topicPendingInverseSchema
} from './topic-forward-unit-base'

/** 图域正向请求成员构造器（信封组合单源；请求不可携带第二身份字段——
 *  topicForwardUnitBase 已 omit sourceInstance，strict 未知键拒绝） */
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
    | 'slot-reroute'
    | 'remove-node',
  forward: F
) =>
  // [T6.3-B] 信封改用两域共用基座（topicForwardRequestBase——顶层严格必填
  // source；形状与原构造逐字段等价，仅新增 source 必填）
  topicForwardRequestBaseSchema.extend({
    unit: topicForwardUnitBaseSchema.extend({
      domain: z.literal('lineage'), command: z.literal(command),
      scopeId: z.tuple([z.string().min(1)]), forward, inverse: topicPendingInverseSchema
    }).strict()
  }).strict()

/** 图域正向成员全集（W9④-⑧——surface union 按序展开；顺序=历史合入序，
 *  只增不重排——判读按命令字面量不按位次；W12-E1② 起 W3 node-move 成员已随
 *  专链退役移除，其余成员原序保留） */
export const LINEAGE_GRAPH_FORWARD_MEMBERS = [
  // W9④：独立边编辑五子型（画边/改标签/设或清 via/换端/独立删边）
  lineageGraphForwardMember('edge-draw', lineageEdgeDrawSchema),
  lineageGraphForwardMember('edge-label', lineageEdgeLabelSchema),
  lineageGraphForwardMember('edge-via', lineageEdgeViaSchema),
  lineageGraphForwardMember('edge-reconnect', lineageEdgeReconnectSchema),
  lineageGraphForwardMember('edge-delete', lineageEdgeDeleteSchema),
  // W9⑤：既有边线形/颜色（只允 dashed/color 变动）与色行名整批替换（恰六/
  // trim/空名归一；缺配置=该夹默认六行——非普通 folders.rename）
  lineageGraphForwardMember('edge-style', lineageEdgeStyleSchema),
  lineageGraphForwardMember('line-type-names', lineTypeNamesIntentSchema),
  // W9⑥：悬浮笔记三子型（建/改正文坐标/删）
  lineageGraphForwardMember('floating-note-add', floatingNoteAddSchema),
  lineageGraphForwardMember('floating-note-edit', floatingNoteEditSchema),
  lineageGraphForwardMember('floating-note-remove', floatingNoteRemoveSchema),
  // W9⑦：拖放重排复合项（月组槽位全序重排+应清 via 边整组一次写）
  lineageGraphForwardMember('slot-reroute', lineageSlotRerouteIntentSchema),
  // W9⑧：删节点级联复合项（节点+级联边+同帧存留 via 边三集合整组一次写）
  lineageGraphForwardMember('remove-node', lineageRemoveNodeIntentSchema)
] as const
