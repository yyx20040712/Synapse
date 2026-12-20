/**
 * [W9⑥ 悬浮笔记] 按手势冻结本图意图，提交与失败归属统一在 lineage-topic-forward。
 * - freeze：noteOps 传手势原参（UUID/整定案值/冻结行），本件按手势捕获会话身份
 *   （workspace/folder/代/epoch）构造 strict 载荷；residual 交接以语境捕获身份
 *   冻结（originInstance/epoch=原编辑会话——跨代不共用身份；图代已替换/结构代
 *   已推进由准入拒绝，交接调用方据抛错回驻快照，不覆盖较新草稿不偷偷新建）。
 */
import type { WriteAction } from '@shared/models/lineage-edit'
import type { FloatingNote } from '@shared/models/lineage'
import { floatingNoteStateOf, type FloatingNoteIntentPayload } from '@shared/history/lineage-floating-note-contract'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { FolderContext } from '@shared/history/folder-context'
import type { TopicHistoryClientState } from '../../shared/history/topic-history-client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { currentRendererHistorySource } from '../../shared/history/renderer-history-source'
import { currentNoteWriteSource, type NoteWriteSourceContext } from './lineage-note-draft-identity'
import type { LineageSession } from './lineage-session-registry'

/** 命令层手势原参（lineage-note-ops 薄传——冻结在本件完成；target=整定案值） */
export type TopicNoteGesture =
  | { command: 'add'; noteId: string; x: number; y: number; content: string; onAccept?: (id: string, action: WriteAction) => void }
  | { command: 'edit'; row: FloatingNote; editsText?: boolean; x: number; y: number; content: string }
  | { command: 'remove'; row: FloatingNote }

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代；
 *  [T6.3-B] source=意图冻结刻（residual 交接=交接调用刻）的已核实活动夹
 *  上下文，null=未核实——提交面占号前拒绝；原编辑会话的图代/结构代越界
 *  仍由准入拒绝） */
export interface FrozenTopicNoteIntent {
  payload: FloatingNoteIntentPayload
  epochAtFreeze: number | undefined
  generation: number
  folderId: string
  workspaceId: string
  /** [T6.3-B] 冻结刻已核实的活动夹上下文；null=未核实（提交面取号前拒绝）。 */
  source: FolderContext | null
  session: TopicHistoryClientState | null
  request?: { generation: string; request: TopicHistoryRequest }
}

export function freezeTopicNoteIntent(gesture: TopicNoteGesture, session: LineageSession): FrozenTopicNoteIntent {
  const ctx: NoteWriteSourceContext | null = currentNoteWriteSource()
  // residual 交接=原编辑会话身份（语境捕获）；user=本会话现值。图代/结构代已
  // 变化由准入与 epoch 拦截拒绝——不借新图同 id 写（跨代相同 id/text 不共用身份）
  // [W9⑥-B1 返工] folderId 对 residual 取语境捕获的原图域（不取 gesture.row.folderId
  // 现值——跨图/换代同 id 时该行属于他图/新代，不是捕获时的原 owner 图域）
  const folderId =
    gesture.command === 'add'
      ? session.folderId
      : ctx?.source === 'residual' && ctx.folderId !== undefined ? ctx.folderId : gesture.row.folderId
  const generation = ctx?.source === 'residual' && ctx.sessionGeneration !== undefined ? ctx.sessionGeneration : session.sessionGeneration
  const epochAtFreeze = ctx?.source === 'residual' && ctx.epochAtCapture !== undefined ? ctx.epochAtCapture : session.invalidationEpoch
  const workspaceId = ctx?.source === 'residual' && ctx.workspaceId !== undefined ? ctx.workspaceId : currentReaderHistoryWorkspaceId()
  const common = { workspaceId, folderId, noteId: gesture.command === 'add' ? gesture.noteId : gesture.row.id }
  const payload: FloatingNoteIntentPayload =
    gesture.command === 'add'
      ? { kind: 'floating-note-add', ...common, x: gesture.x, y: gesture.y, content: gesture.content }
      : gesture.command === 'edit'
        ? { kind: 'floating-note-edit', ...common, expected: floatingNoteStateOf(gesture.row), x: gesture.x, y: gesture.y, content: gesture.content }
        : { kind: 'floating-note-remove', ...common, expected: floatingNoteStateOf(gesture.row) }
  return { payload, epochAtFreeze, generation, folderId, workspaceId, source: currentRendererHistorySource(), session: null }
}

export { prepareForward as prepareTopicNoteIntent, submitForward as submitPreparedTopicNoteIntent } from './lineage-forward-request'
