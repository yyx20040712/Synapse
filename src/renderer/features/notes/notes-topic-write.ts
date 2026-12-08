/**
 * W9① notes-topic-write —— 总评隔离普通写/预写事实件（隔离档经本件替代
 * api.notes.save 的普通落库；off/常规档零触达）。职责三件：
 *
 * ── W1 正向命令面 ──
 * - writeNoteViaTopic：隔离档总评全部自动保存路径（1.5s 空闲、blur/卸载/收口、
 *   命令预写）的物理写单口。请求号在篇链任务体内分配（普通写只占一次篇链——
 *   载荷冻结在派发段，物理 expected 沿篇链因果基线在链任务体起步时取有效值）；
 *   每次成功且实际改变业务值的保存恰一条 W1 单元；同值/缺行空正文由 main 侧
 *   noop 折叠为 no_change（零 SQL 零单元）。
 * - 无变化与写回分型（不捏造 Note/时戳）：committed 行=结算单元 after（事务内
 *   实读回显）；no_change 按只读权威行校验当前修订——行在场且同文=值已在库
 *   （真实 updatedAt 回喂消 P）；缺行且目标空文=零业务写确认（不调用真写回调、
 *   保留后来 P）；其余（含行在他端已变化）=失败。
 * - 失败/拒绝/丢回执沿 notes.persistence 既有 onFailed 面呈现（saveFailed），
 *   零降级普通 IPC。来源实例=原打开篇的 tab 实例（组合端口；缺席 fail-closed）。
 *
 * ── 篇级收口句柄（W4 失焦因果同型）──
 * - blur/卸载/空闲意图在派发段登记句柄（同步段），终态释放。修订终态权威记录
 *   不随句柄释放消失：先失败后点击不放行，同篇成功替代修订放行（高亮/W5 收口
 *   经共享等候口消费；本件装配即登记）。
 */
import { api as notesApi, unwrap } from '../../api/client'
import {
  allocateTopicHistoryRequestId,
  acknowledgeReady,
  api as topicApi,
  ensureTopicHistorySession,
  observeAndRefresh,
  topicHistoryIsolationActive,
  type TopicHistorySubmitResponseData
} from '../../shared/history/topic-history-client'
import {
  noteTopicTabInstanceId,
  registerPaperCloseoutWait
} from '../../shared/history/note-topic-ports'
import { readerNoteSaveChangeSchema } from '@shared/history/reader-topic-contract'
import type { TopicHistoryIpcUnit } from '@shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { Note } from '@shared/models/note'
import { recordNoteUnitAssociation } from './notes-topic-reconcile'

export function noteTopicWriteActive(): boolean {
  return topicHistoryIsolationActive()
}

/**
 * 隔离档总评物理写单口：失败抛回（persistence.write 统一 onFailed），零降级。
 * 返回行=事务内实读回显（committed）或只读权威行校验的在场行（no_change 同值
 * ——真实 updatedAt 消 P，不捏造）；null=缺行且目标空文的零业务写确认（调用
 * 面保后来 P、不调用真写回调）。
 */
export async function writeNoteViaTopic(input: {
  workspaceId: string
  paperId: string
  content: string
  /** 篇链任务体起步时的有效物理 expected（因果基线推进后的冻结端态；缺行=null）。 */
  expectedRow: Note | null
}): Promise<Note | null> {
  const originInstance = noteTopicTabInstanceId(input.paperId)
  if (originInstance === undefined) throw new Error('总评隔离写缺少 tab 实例身份')
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== input.workspaceId) throw new Error('总评隔离写课题已变化')
  const requestId = allocateTopicHistoryRequestId(session)
  const unit: TopicHistoryIpcUnit = {
    unitId: crypto.randomUUID(),
    domain: 'reader',
    scopeId: [input.paperId],
    command: 'paper-note-save',
    forward: {
      kind: 'paper-note-save',
      workspaceId: input.workspaceId,
      paperId: input.paperId,
      contentMd: input.content,
      expectedRow: input.expectedRow === null ? null : structuredClone(input.expectedRow)
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  const request: TopicHistoryRequest = { requestId, unit, originInstance }
  // 丢回执沿 W1 惯例（按 ID 核账）：同号同载荷重试一次——先次已执行则共享终态
  //（只结算一次），未到达则本次执行；再失败按业务失败呈现（零降级普通写）
  let response: TopicHistorySubmitResponseData
  try {
    response = await unwrap(topicApi().submit({ generation: session.generation, request }))
  } catch {
    response = await unwrap(topicApi().submit({ generation: session.generation, request }))
  }
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) throw new Error('总评隔离写课题已变化')
  const confirmationOk = await acknowledgeReady(session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed') {
    const settled = response.settledUnit
    const parsed = settled !== undefined && settled.unitId === unit.unitId
      ? readerNoteSaveChangeSchema.safeParse(settled.forward)
      : { success: false as const }
    if (!parsed.success || settled === undefined) throw new Error('总评隔离写回执缺少结算行')
    if (response.committedVersion !== undefined) {
      recordNoteUnitAssociation(input.paperId, settled, response.committedVersion)
    }
    return parsed.data.after
  }
  if (response.status === 'no_change') {
    // 无变化分型：只读权威行校验当前修订——不捏造 Note/时戳消 P
    const row = await unwrap(notesApi.notes.get({ paperId: input.paperId }))
    if (row !== null && row.contentMd === input.content) return row
    if (row === null && input.content === '') return null
    throw new Error('总评无变化回执缺少可证实端态')
  }
  throw new Error(`总评隔离写未提交：${response.status}${response.reason === undefined ? '' : `（${response.reason}）`}`)
}

// ── 篇级收口句柄与等待表（键=课题:篇:tab 实例——W4 同键）──

interface NoteTopicIntent {
  paperId: string
  content: string
  settle(ok: boolean): void
}

const intentsByPaper = new Map<string, NoteTopicIntent>()
const pendingVerdicts = new Map<string, Set<Promise<'ok' | 'failed'>>>()
/** 每篇最新修订的权威终态（失败保留至成功替代修订；等待面凭据不随句柄释放消失）。 */
const verdictRecords = new Map<string, 'ok' | 'failed'>()

function waitTableKey(workspaceId: string, paperId: string, tabInstanceId: string | undefined): string {
  return `${workspaceId}:${paperId}:${tabInstanceId ?? ''}`
}

/**
 * 派发段登记收口句柄（同步段；persistence.dispatch 在入链前调用）。返回句柄——
 * 链任务终态调用 settle（verdict 入权威记录并释放等待面）。
 */
export function beginNoteTopicIntent(input: {
  workspaceId: string
  paperId: string
  content: string
}): { settle(ok: boolean): void } {
  const tabInstanceId = noteTopicTabInstanceId(input.paperId)
  const key = waitTableKey(input.workspaceId, input.paperId, tabInstanceId)
  const intent: NoteTopicIntent = { paperId: input.paperId, content: input.content, settle: () => undefined }
  intentsByPaper.set(input.paperId, intent)
  const verdict = new Promise<'ok' | 'failed'>((resolve) => {
    intent.settle = (ok) => {
      // 修订终态权威记录：成功替代同篇旧失败；句柄释放（同篇并发在途记最新一笔）
      verdictRecords.set(key, ok ? 'ok' : 'failed')
      const pending = pendingVerdicts.get(key)
      if (pending !== undefined) {
        pending.delete(verdict)
        if (pending.size === 0) pendingVerdicts.delete(key)
      }
      if (intentsByPaper.get(input.paperId) === intent) intentsByPaper.delete(input.paperId)
      resolve(ok ? 'ok' : 'failed')
    }
  })
  const pending = pendingVerdicts.get(key) ?? new Set<Promise<'ok' | 'failed'>>()
  pending.add(verdict)
  pendingVerdicts.set(key, pending)
  return intent
}

/**
 * 高亮/W5 收口等候（共享口登记实现）：等待同键全部未结算句柄终态，再读修订
 * 终态权威记录——先失败后点击不放行，同篇成功替代修订放行。
 */
export async function waitForPaperNoteCloseouts(input: {
  workspaceId: string
  paperId: string
  tabInstanceId: string | undefined
}): Promise<'ok' | 'failed'> {
  const key = waitTableKey(input.workspaceId, input.paperId, input.tabInstanceId)
  const pending = [...(pendingVerdicts.get(key) ?? [])]
  if (pending.length > 0) {
    await Promise.all(pending.map((verdict) => verdict.catch(() => 'failed' as const)))
  }
  return verdictRecords.get(key) === 'failed' ? 'failed' : 'ok'
}

registerPaperCloseoutWait(waitForPaperNoteCloseouts)

/** 测试隔离锚（生产代码不调用）：清空句柄表/等待面/终态记录。 */
export function resetNoteTopicWriteForTests(): void {
  intentsByPaper.clear()
  pendingVerdicts.clear()
  verdictRecords.clear()
}
