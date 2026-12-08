/**
 * W9⑥ 悬浮笔记载荷族契约（A2 批准 strict 成员；载荷 strict 子成员分文件
 * ≤160——topic-isolation-surface 只组合，不在此复制信封）。
 *
 * ── 正向意图（renderer 冻结；main 在 W1 外层事务内实读实际行再验）──
 * - floating-note-add：建立 ∅→N（右键新建）。无 expected=期望缺席；noteId=
 *   新建 UUID 意图捕获一次（本地乐观 id=落库 id），main 实读在场即拒（不更新）；
 *   content 允许空串（创建即编辑态——空正文实体合法，空稿 blur 回收走 remove）。
 * - floating-note-edit：改正文/坐标（N→N′）。expected=冻结业务形状（本文件
 *   floatingNoteStateSchema——排除 createdAt/updatedAt，renderer 乐观时戳不入
 *   判据）；x/y/content=整定案值（全载荷合成语义与 B8 一致——防半更新清字段）；
 *   main 语义比对不符即拒、missing 拒绝（隔离 update 必先验在场——不得借
 *   upsert 插幽灵）。
 * - floating-note-remove：删除（N→∅，含空稿 blur 回收）。expected=冻结业务形状；
 *   missing/expected 不符拒绝。
 *
 * ── 逆向可执行/结算（main 结算面从实际行合成；undo 核对 delta.after、redo
 *    核对 delta.before——B4 指纹口径，恢复时戳/归属图守卫在既有 history-unit
 *    同体——LineageEntityDelta floating-note kind 单源复用）──
 * - floating-note-create：精确恢复原 id/createdAt；floating-note-delete：严格
 *   期望删除；floating-note-update：全行 before/after。结算 forward 恒携带本
 *   方向实际端态（echo 判读单源——W3 node-move 同约定）。
 */
import { z } from 'zod'
import { floatingNoteSchema, type FloatingNote } from '../models/lineage'

const base = {
  workspaceId: z.string().min(1),
  folderId: z.string().min(1)
}

/** 冻结业务形状（行去时间戳） */
export const floatingNoteStateSchema = z
  .object({ id: z.string().min(1), folderId: z.string().min(1), x: z.number(), y: z.number(), content: z.string() })
  .strict()
export type FloatingNoteState = z.infer<typeof floatingNoteStateSchema>

/** 行→冻结业务形状（renderer 冻结与 main 比对同用） */
export function floatingNoteStateOf(row: FloatingNote): FloatingNoteState {
  return { id: row.id, folderId: row.folderId, x: row.x, y: row.y, content: row.content }
}

/** 语义比对（同口径全等——同值判据与 stale 判据共用） */
export function floatingNoteStateMatches(row: FloatingNote, expected: FloatingNoteState): boolean {
  return JSON.stringify(floatingNoteStateOf(row)) === JSON.stringify(expected)
}

export const floatingNoteAddSchema = z
  .object({ kind: z.literal('floating-note-add'), ...base, noteId: z.string().min(1), x: z.number(), y: z.number(), content: z.string() })
  .strict()
export const floatingNoteEditSchema = z
  .object({
    kind: z.literal('floating-note-edit'), ...base, noteId: z.string().min(1),
    expected: floatingNoteStateSchema, x: z.number(), y: z.number(), content: z.string()
  })
  .strict()
export const floatingNoteRemoveSchema = z
  .object({ kind: z.literal('floating-note-remove'), ...base, noteId: z.string().min(1), expected: floatingNoteStateSchema })
  .strict()

/** 正向意图三子型（判别单源） */
export const floatingNoteIntentSchema = z.discriminatedUnion('kind', [
  floatingNoteAddSchema,
  floatingNoteEditSchema,
  floatingNoteRemoveSchema
])
export type FloatingNoteIntentPayload = z.infer<typeof floatingNoteIntentSchema>

export const floatingNoteCreateSchema = z
  .object({ kind: z.literal('floating-note-create'), ...base, note: floatingNoteSchema })
  .strict()
export const floatingNoteDeleteSchema = z
  .object({ kind: z.literal('floating-note-delete'), ...base, noteId: z.string().min(1), expected: floatingNoteSchema })
  .strict()
export const floatingNoteUpdateSchema = z
  .object({ kind: z.literal('floating-note-update'), ...base, noteId: z.string().min(1), before: floatingNoteSchema, after: floatingNoteSchema })
  .strict()

/** 逆向可执行三形状（undo/redo 共用——方向决定核对端与写端） */
export const floatingNoteExecutableSchema = z.discriminatedUnion('kind', [
  floatingNoteCreateSchema,
  floatingNoteDeleteSchema,
  floatingNoteUpdateSchema
])
export type FloatingNoteExecutable = z.infer<typeof floatingNoteExecutableSchema>
