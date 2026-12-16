/**
 * W9① notes-topic-write —— 总评隔离写的篇级收口句柄与等待表（请求面见
 * notes-topic-request；off/常规档零触达）。
 *
 * ── 篇级收口句柄（W4 失焦因果同型）──
 * - 总评全部保存路径（1.5s 空闲、blur/卸载/收口、命令预写）在派发段登记句柄
 *   （同步段），链任务终态释放。修订终态权威记录不随句柄释放消失：先失败后点击
 *   不放行，同篇成功替代修订放行（高亮/W5 收口经共享等候口消费；本件装配即登记）。
 * - [W12-E2 02b 裁决⑤] 意图登记恒在（与 settle 成对）：普通写与预写一律经 W1
 *   paper-note-save，未决请求的原号核实驻 notes-topic-request。
 * - [L3b-r3] 写请求号不在本件分配：未决原件、原号 cancel 核实与已提交后原号
 *   复领结算行均见 notes-topic-request。
 */
import {
  noteTopicTabInstanceId,
  registerPaperCloseoutWait
} from '../../shared/history/note-topic-ports'
import { resetWriteRoundsForTests } from '../../shared/history/write-round'
import { resetNoteTopicOriginalsForTests } from './notes-topic-request'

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

/** 测试隔离锚（生产代码不调用）：清空句柄表/等待面/终态记录、未决原件与失败序号。 */
export function resetNoteTopicWriteForTests(): void {
  intentsByPaper.clear()
  pendingVerdicts.clear()
  verdictRecords.clear()
  resetNoteTopicOriginalsForTests()
  resetWriteRoundsForTests()
}
