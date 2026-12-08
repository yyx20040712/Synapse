/**
 * W9④ 独立边编辑载荷族契约（A2 批准 strict 成员；载荷 strict 子成员分文件
 * ≤160——topic-isolation-surface 只组合，不在此复制信封）。
 *
 * ── 正向意图（renderer 冻结；main 在 W1 外层事务内实读实际行/图再验）──
 * - edge-draw：建立 ∅→E。无 expected=期望缺席；edgeId=新建 UUID 意图捕获一次，
 *   在场即拒（不更新）；label/dashed/color=当前工具线型快照（⑤不接——只绘制
 *   时保留实际值）；双锚可 null（未钉定）。
 * - edge-label / edge-via / edge-reconnect / edge-delete：expected=冻结业务形状
 *   （lineageEdgeStateSchema——排除 createdAt/updatedAt，renderer 乐观时戳不入
 *   判据）；main 语义比对不符即拒，missing 拒绝（不得变 upsert 新建）。每子型
 *   只含该手势字段（strict 未知键拒绝=非本片字段不可改：dashed/color 只属
 *   ⑤，不在本族任何子型载荷）。
 *   edge-via：via=null=清除回自动路由；edge-reconnect：end+node+anchor=被抓端，
 *   固定端与固定端锚不在载荷（main 从实际行保持），via 恒清（换端重算）。
 *
 * ── 逆向可执行（main 结算面从实际行合成；undo 核对 delta.after、redo 核对
 *    delta.before——B4 指纹口径，恢复时戳/最终图守卫在既有 history-unit 同体）──
 * - edge-create：精确恢复原 id/createdAt；edge-remove：严格期望删除；
 *   edge-update：全行 before/after。
 */
import { z } from 'zod'
import { lineageAnchorSchema, lineageEdgeSchema, type LineageEdge } from '../models/lineage'

export const lineageEdgePointSchema = z.object({ x: z.number(), y: z.number() }).strict()
const anchorNullable = lineageAnchorSchema.nullable()
const viaNullable = z.array(lineageEdgePointSchema).nullable()
const base = {
  workspaceId: z.string().min(1),
  folderId: z.string().min(1),
  edgeId: z.string().min(1)
}

/** 冻结业务形状（边行去时间戳；via/双锚 null 归一） */
export const lineageEdgeStateSchema = z
  .object({
    id: z.string().min(1),
    fromNode: z.string().min(1),
    toNode: z.string().min(1),
    label: z.string(),
    dashed: z.boolean(),
    color: z.string(),
    via: viaNullable,
    fromAnchor: anchorNullable,
    toAnchor: anchorNullable
  })
  .strict()
export type LineageEdgeState = z.infer<typeof lineageEdgeStateSchema>

/** 边行→冻结业务形状（null 归一单源——renderer 冻结与 main 比对同用） */
export function lineageEdgeStateOf(row: LineageEdge): LineageEdgeState {
  return {
    id: row.id,
    fromNode: row.fromNode,
    toNode: row.toNode,
    label: row.label,
    dashed: row.dashed,
    color: row.color,
    via: row.via === undefined || row.via.length === 0 ? null : row.via,
    fromAnchor: row.fromAnchor === undefined ? null : row.fromAnchor,
    toAnchor: row.toAnchor === undefined ? null : row.toAnchor
  }
}

/** 语义比对（同口径归一后全等——同值判据与 stale 判据共用） */
export function lineageEdgeStateMatches(row: LineageEdge, expected: LineageEdgeState): boolean {
  return JSON.stringify(lineageEdgeStateOf(row)) === JSON.stringify(expected)
}

export const lineageEdgeDrawSchema = z
  .object({
    kind: z.literal('edge-draw'),
    ...base,
    fromNode: z.string().min(1),
    toNode: z.string().min(1),
    label: z.string(),
    dashed: z.boolean(),
    color: z.string(),
    fromAnchor: anchorNullable,
    toAnchor: anchorNullable
  })
  .strict()
export const lineageEdgeLabelSchema = z
  .object({ kind: z.literal('edge-label'), ...base, expected: lineageEdgeStateSchema, label: z.string() })
  .strict()
export const lineageEdgeViaSchema = z
  .object({ kind: z.literal('edge-via'), ...base, expected: lineageEdgeStateSchema, via: viaNullable })
  .strict()
export const lineageEdgeReconnectSchema = z
  .object({
    kind: z.literal('edge-reconnect'),
    ...base,
    expected: lineageEdgeStateSchema,
    end: z.enum(['from', 'to']),
    node: z.string().min(1),
    anchor: lineageAnchorSchema
  })
  .strict()
export const lineageEdgeDeleteSchema = z
  .object({ kind: z.literal('edge-delete'), ...base, expected: lineageEdgeStateSchema })
  .strict()

/** 正向意图五子型（判别单源） */
export const lineageEdgeIntentSchema = z.discriminatedUnion('kind', [
  lineageEdgeDrawSchema,
  lineageEdgeLabelSchema,
  lineageEdgeViaSchema,
  lineageEdgeReconnectSchema,
  lineageEdgeDeleteSchema
])
export type LineageEdgeIntentPayload = z.infer<typeof lineageEdgeIntentSchema>

export const lineageEdgeCreateSchema = z
  .object({ kind: z.literal('edge-create'), workspaceId: base.workspaceId, folderId: base.folderId, edge: lineageEdgeSchema })
  .strict()
export const lineageEdgeRemoveSchema = z
  .object({ kind: z.literal('edge-remove'), ...base, expected: lineageEdgeSchema })
  .strict()
export const lineageEdgeUpdateSchema = z
  .object({
    kind: z.literal('edge-update'),
    ...base,
    before: lineageEdgeSchema,
    after: lineageEdgeSchema
  })
  .strict()

/** 逆向可执行三形状（undo/redo 共用——方向决定核对端与写端） */
export const lineageEdgeExecutableSchema = z.discriminatedUnion('kind', [
  lineageEdgeCreateSchema,
  lineageEdgeRemoveSchema,
  lineageEdgeUpdateSchema
])
export type LineageEdgeExecutable = z.infer<typeof lineageEdgeExecutableSchema>
