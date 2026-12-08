/**
 * [W9⑥] 悬浮笔记隔离意图件——冻结/提交面（renderer 冻结→W1 正向；执行体与
 * owner 门面在 lineage-topic-note-run，回显判读在 lineage-topic-note-echo）。
 * - freeze：noteOps 传手势原参（UUID/整定案值/冻结行），本件按手势捕获会话身份
 *   （workspace/folder/代/epoch）构造 strict 载荷；residual 交接以语境捕获身份
 *   冻结（originInstance/epoch=原编辑会话——跨代不共用身份；图代已替换/结构代
 *   已推进由准入拒绝，交接调用方据抛错回驻快照，不覆盖较新草稿不偷偷新建）。
 * - prepare/submit：同④形态（pending 逆side=main 结算面从实际行重建；来源实例
 *   =图会话身份字符串形；residual=原会话代）。
 */
import type { WriteAction } from '@shared/recovery/schemas'
import type { FloatingNote } from '@shared/models/lineage'
import { floatingNoteStateOf, type FloatingNoteIntentPayload } from '@shared/history/lineage-floating-note-contract'
import type { TopicHistoryRequest, TopicHistoryUnit } from '@shared/history/topic-contract'
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api,
  ensureTopicHistorySession,
  observeAndRefresh,
  type TopicHistoryClientState,
  type TopicHistoryUnitOutcome
} from '../../shared/history/topic-history-client'
import { unwrap } from '../../api/client'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { currentNoteWriteSource, type NoteWriteSourceContext } from './lineage-note-draft-identity'
import type { LineageSession } from './lineage-session-registry'

/** 命令层手势原参（lineage-note-ops 薄传——冻结在本件完成；target=整定案值） */
export type TopicNoteGesture =
  | { command: 'add'; noteId: string; x: number; y: number; content: string; onAccept?: (id: string, action: WriteAction) => void }
  | { command: 'edit'; row: FloatingNote; x: number; y: number; content: string }
  | { command: 'remove'; row: FloatingNote }

/** 冻结意图（payload=strict 正向载荷；epochAtFreeze=捕获的图结构失效代） */
export interface FrozenTopicNoteIntent {
  payload: FloatingNoteIntentPayload
  epochAtFreeze: number | undefined
  generation: number
  folderId: string
  workspaceId: string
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
  return { payload, epochAtFreeze, generation, folderId, workspaceId, session: null }
}

export type PreparedTopicNoteIntent = { done: true; prepared: FrozenTopicNoteIntent } | { done: false }

export async function prepareTopicNoteIntent(intent: FrozenTopicNoteIntent): Promise<PreparedTopicNoteIntent> {
  const frozen: FrozenTopicNoteIntent = { ...intent, payload: structuredClone(intent.payload) }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.workspaceId) return { done: false } // 已切工作区：不代旧工作区发写
  return { done: true, prepared: { ...frozen, session } }
}

export async function submitPreparedTopicNoteIntent(prepared: FrozenTopicNoteIntent): Promise<TopicHistoryUnitOutcome> {
  const session = prepared.session!
  const request = prepared.request ?? {
    generation: session.generation,
    request: {
      requestId: allocateTopicHistoryRequestId(session),
      originInstance: String(prepared.generation),
      unit: {
        unitId: crypto.randomUUID(),
        domain: 'lineage',
        command: prepared.payload.kind,
        scopeId: [prepared.folderId],
        forward: prepared.payload,
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      } satisfies TopicHistoryUnit
    }
  }
  prepared.request = request
  const response = await unwrap(api().submit(request))
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) return { done: false, reason: 'stale' }
  const confirmationOk = await acknowledgeReady(session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed' || response.status === 'no_change') return { done: true, response }
  return {
    done: false,
    reason: response.status === 'stale' || response.status === 'cancelled' ? 'stale' : response.status === 'rejected' ? 'rejected' : 'failed',
    ...(response.reason === undefined ? {} : { detail: response.reason })
  }
}
