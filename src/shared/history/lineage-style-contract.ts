/**
 * W9⑤ 颜色/行名载荷族契约（A2 批准 strict 成员；载荷 strict 子成员分文件
 * ≤160——topic-isolation-surface 只组合，不在此复制信封）。
 *
 * ── 正向意图（renderer 冻结；main 在 W1 外层事务内实读实际行/配置再验）──
 * - edge-style：既有边实线/虚线＋颜色应用（applyEdgeLineStyle——全族只此子型
 *   可改既有边 dashed/color；④各子型载荷均不含这两字段）。expected=冻结业务
 *   形状（lineageEdgeStateSchema 单源复用④契约）；main 语义比对不符即拒、
 *   missing 拒绝（不得变 upsert 新建）；只允 dashed/color 变动——其余字段不在
 *   载荷（strict 未知键拒绝），由 main 从实际行保持。
 * - line-type-names：色行名整批替换（saveLineTypeNames）。expected/names=本夹
 *   六行 before/after；数组序=行 index，固定色身份=LINE_TYPE_COLORS 同位序
 *   （捕获时冻结六行，不读执行时的活动夹）；main 按归一业务值比较、读取两端，
 *   缺配置时是该夹的默认六行；不是普通 folders.rename。
 *
 * ── 逆向可执行/结算（main 结算面从实际行合成）──
 * - edge-style 逆向=④ edge-update 全行时序形（lineageEdgeExecutableSchema
 *   单源——指纹/归属图/最终图守卫/恢复时戳在既有 history-unit 同体）。
 * - line-type-names 逆向/结算=lineTypeNamesApply（{kind,workspaceId,folderId,
 *   before,after}——④ edge-update 同构；undo 核 after 写 before、redo 核
 *   before 写 after；写面=lineage.service.upsertLineTypeNames 恰六/trim/空名
 *   归一单源）。B8 侧同业务 delta（ipc/lineage-history.schemas namesDelta）
 *   形状不变、消费面分离。
 */
import { z } from 'zod'
import { LINE_TYPE_DEFAULT_NAME, lineTypeNamesSchema } from '../models/lineage'
import { lineageEdgeStateSchema } from './lineage-edge-contract'

const base = {
  workspaceId: z.string().min(1),
  folderId: z.string().min(1)
}

export const lineageEdgeStyleSchema = z
  .object({
    kind: z.literal('edge-style'),
    ...base,
    edgeId: z.string().min(1),
    expected: lineageEdgeStateSchema,
    dashed: z.boolean(),
    color: z.string()
  })
  .strict()
export type LineageEdgeStylePayload = z.infer<typeof lineageEdgeStyleSchema>

export const lineTypeNamesIntentSchema = z
  .object({ kind: z.literal('line-type-names'), ...base, expected: lineTypeNamesSchema, names: lineTypeNamesSchema })
  .strict()
export type LineTypeNamesIntentPayload = z.infer<typeof lineTypeNamesIntentSchema>

/** 逆向可执行/结算形状（整组六行 before/after——方向决定核对端与写端） */
export const lineTypeNamesApplySchema = z
  .object({ kind: z.literal('line-type-names'), ...base, before: lineTypeNamesSchema, after: lineTypeNamesSchema })
  .strict()
export type LineTypeNamesApply = z.infer<typeof lineTypeNamesApplySchema>

/**
 * 色行名归一（lineage.service 写边界同规则单源：trim＋空名→「待命名」——
 * 比较/回显/结算共用；renderer 冻结捕获的行名恒已经服务端归一，本函数供
 * main 比对不信任传输值的归一性）。
 */
export function normalizeLineTypeNamesPayload(names: readonly string[]): string[] {
  return names.map((n) => {
    const t = n.trim()
    return t === '' ? LINE_TYPE_DEFAULT_NAME : t
  })
}

/** 归一业务值比对（本夹整组六行——同值判据与 stale 判据共用） */
export function lineTypeNamesMatch(current: readonly string[], expected: readonly string[]): boolean {
  return (
    JSON.stringify(normalizeLineTypeNamesPayload(current)) === JSON.stringify(normalizeLineTypeNamesPayload(expected))
  )
}
