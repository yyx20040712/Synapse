/**
 * lineage-edit —— 脉络编辑动作（普通排队单元）与悬浮笔记草稿快照的契约单源：WriteAction／
 * NoteDraftSnapshot 由本件的严格 zod schema 推导，renderer 的队列与草稿相关件只经 import type
 * 取用（禁止另写等价类型）。二者不依赖磁盘副本，故驻 models 而非 recovery（自
 * shared/recovery/schemas.ts 迁出——[F-VISFB-65 U1] 当时的 writeAction 迁移锚；[Task 4 I] 恢复
 * 副本随磁盘恢复读写停止而退役，副本载荷不再是本件的消费方）。
 *
 * ── 行为层 ──
 * - writeAction：编辑会话暂存动作判别联合（七 kind 与 renderer 暂存队列逐形对齐）。
 * - noteDraftSnapshot：未收口草稿快照 {noteId,text}（strict——未知字段拒绝）。运行时草稿身份不入
 *   本契约：快照只投影 noteId 与 text，身份驻 renderer（lineage-note-draft-identity）。
 * - 边界：本件只描述普通队列动作。逐动作 IPC 请求与课题历史命令各有 schema，不经本 schema；
 *   课题命令件引用 WriteAction 类型只作创建事实的动作引用（note-create-write-receipt），不排入
 *   普通队列。
 *
 * ── 接口层 ── export const writeActionSchema／noteDraftSnapshotSchema；
 *   export type WriteAction／NoteDraftSnapshot
 *
 * ── 架构层 ── shared 契约层：只依赖 zod 与同目录 models/lineage，不依赖任何进程实现。两个
 *   schema 的运行时校验面由 tests/contracts/lineage-edit.test.ts 对账（严格性与全部合法动作）。
 */
import { z } from 'zod'
import { floatingNoteUpsertSchema, lineageEdgeUpsertSchema } from './lineage'

// ── writeAction（类型迁 shared——lineage-write-queue 原联合的 zod 化）────

/** 节点 patch 懒载荷（[T3-P8 R3]——x/y 坐标轴；null=清手工位） */
const lazyNodePatchBodySchema = z
  .object({
    x: z.number().nullable().optional(),
    y: z.number().nullable().optional()
  })
  .strict()

/**
 * 编辑动作（排队单元）判别联合——七 kind 与 renderer 暂存队列逐形对齐；
 * WriteAction 类型由本 schema 推导。
 */
export const writeActionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('patch-node'),
      id: z.string().min(1),
      patch: lazyNodePatchBodySchema,
      /** 语义轴整替（后到胜出）：{slot}=月内序透写 */
      override: z.object({ slot: z.number().int().min(0) }).strict().optional()
    })
    .strict(),
  z.object({ kind: z.literal('remove-node'), id: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('upsert-edge'),
      input: lineageEdgeUpsertSchema,
      isNew: z.boolean().optional(),
      silentSave: z.boolean().optional()
    })
    .strict(),
  z.object({ kind: z.literal('remove-edge'), id: z.string().min(1) }).strict(),
  // [B4 L1 D2 §5.4 第 2 段] input 保持 names 数组（不扩 folderId 字段——queue 仍
  // 7 kind）：IPC 请求 {folderId, names} 的 folderId 由单一适配函数注入——renderer
  // 发起时取会话 folderId（同一适配函数同一读点）
  z.object({ kind: z.literal('upsert-line-type-names'), input: z.array(z.string()) }).strict(),
  z
    .object({
      kind: z.literal('upsert-floating-note'),
      input: floatingNoteUpsertSchema,
      isNew: z.boolean().optional()
    })
    .strict(),
  z.object({ kind: z.literal('remove-floating-note'), id: z.string().min(1) }).strict()
])
export type WriteAction = z.infer<typeof writeActionSchema>

// ── 草稿快照 ───────────────────────────────────────────────────

/** 未收口草稿快照（B-01/B-02：正文驻组件态期间的进程内投影，只含 noteId 与 text） */
export const noteDraftSnapshotSchema = z
  .object({ noteId: z.string().min(1), text: z.string() })
  .strict()
export type NoteDraftSnapshot = z.infer<typeof noteDraftSnapshotSchema>
