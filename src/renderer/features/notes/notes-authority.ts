/**
 * 总评 per-paper 权威基线（F-UNDOHIST-02 第二批）。
 * 权威读只更新显示基线；物理写回显另按方向冻结历史 unit 的端态。
 */
import type { Note } from '@shared/models/note'
import type { ReaderNoteExpectation } from '@shared/ipc/reader-write-expectation.schemas'
import { publishPaperNoteInvalidation } from '../../shared/paper-note-invalidation'
import { currentReaderAuthorityEpoch, currentReaderHistoryBackend, currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import type { TextHistoryCommandContext } from '../../shared/history/text-history-command-context'

// 权威行按代际记账（[回炉 B5] 行须属当前 G 才参与等值清判据——旧 G 行不提前清 P）
const serverNoteByPaper = new Map<string, { row: Note; epoch: number }>()

interface NoteHistoryRows {
  /** 下一次 undo 的反向写基线：普通或 redo 成功回显。 */
  undoExpected: Note | null
  /** 下一次 redo 的反向写基线：undo 成功回显。 */
  redoExpected: Note | null
}

const noteHistoryRows = new Map<string, NoteHistoryRows>()
interface NoteAuthorityRead {
  epoch: number
  workspaceId: string
  failed: boolean
}

const authorityReadsByPaper = new Map<string, NoteAuthorityRead>()

function currentAuthorityRead(paperId: string): NoteAuthorityRead | undefined {
  const read = authorityReadsByPaper.get(paperId)
  return read?.workspaceId === currentReaderHistoryWorkspaceId() ? read : undefined
}

/** 权威读只更新显示基线；历史 unit 的冻结端态不得被改写。 */
export function recordNoteAuthority(note: Note): void {
  serverNoteByPaper.set(note.paperId, { row: note, epoch: currentReaderAuthorityEpoch() })
  if (currentAuthorityRead(note.paperId)?.failed) authorityReadsByPaper.delete(note.paperId)
}

export type NoteEchoSource = 'ordinary' | 'undo' | 'redo'

/** 物理写成功回显是历史端态的唯一更新点；普通写锚定 undo 并清旧 redo。 */
export function recordNoteAuthorityEcho(note: Note, source: NoteEchoSource = 'ordinary'): void {
  const previous = serverNoteByPaper.get(note.paperId)?.row ?? null
  serverNoteByPaper.set(note.paperId, { row: note, epoch: currentReaderAuthorityEpoch() })
  const rows = noteHistoryRows.get(note.paperId) ?? { undoExpected: null, redoExpected: null }
  if (source === 'undo') rows.redoExpected = note
  else if (source === 'redo') rows.undoExpected = note
  else {
    rows.undoExpected = note
    rows.redoExpected = null
  }
  noteHistoryRows.set(note.paperId, rows)
  // [W10-N] 已确认写回显→按课题/篇轻量失效（发布单点=本函数；与只读
  // recordNoteAuthority 严分）。行级差判据：回显行与此前权威记录全等（updatedAt
  // 与正文不变）=W9 no_change 的同值实读行（notes-topic-write 只读权威行校验）——
  // 不能由「有 Note」推导实写/新历史，不发失效；行有变化（或首次回显）才发布。
  // 失效仅促接收侧重读（同值重读至多合并），不改任何结算。
  if (previous === null || previous.updatedAt !== note.updatedAt || previous.contentMd !== note.contentMd) {
    publishPaperNoteInvalidation(note.paperId)
  }
}

export function noteAuthority(paperId: string): Note | null {
  return serverNoteByPaper.get(paperId)?.row ?? null
}

/** [回炉 B5] 当前 G 的权威行（行记账代际≠当前代际=旧 G 行——等值清不参与） */
export function noteAuthorityAtCurrentEpoch(paperId: string): Note | null {
  const entry = serverNoteByPaper.get(paperId)
  return entry !== undefined && entry.epoch === currentReaderAuthorityEpoch() ? entry.row : null
}

export function noteHistoryExpectedRow(paperId: string, direction: 'undo' | 'redo'): Note | null {
  const rows = noteHistoryRows.get(paperId)
  if (rows === undefined) return null
  return direction === 'undo' ? rows.undoExpected : rows.redoExpected
}

export function noteWriteExpectation(paperId: string): ReaderNoteExpectation | undefined {
  if (currentReaderHistoryBackend() === 'off') return undefined
  return {
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId,
    row: serverNoteByPaper.get(paperId)?.row ?? null
  }
}

/** 反向命令起步时构造完整上下文；off 档返回 undefined。 */
export function noteHistoryCommandContext(
  paperId: string,
  direction: 'undo' | 'redo'
): TextHistoryCommandContext | undefined {
  if (currentReaderHistoryBackend() === 'off') return undefined
  const expectedRow = noteHistoryExpectedRow(paperId, direction)
  return {
    direction,
    authorityEpochAtStart: currentReaderAuthorityEpoch(),
    workspaceId: currentReaderHistoryWorkspaceId(),
    expectedRow,
    contentGeneration: expectedRow?.updatedAt ? Date.parse(expectedRow.updatedAt) : 0
  }
}

/** 权威读取确认缺行时只清普通写基线，历史端态由单元各自保留。 */
export function recordNoteAuthorityAbsence(paperId: string): void {
  serverNoteByPaper.delete(paperId)
  if (currentAuthorityRead(paperId)?.failed) authorityReadsByPaper.delete(paperId)
}

/** 结构事件起步冻结该篇自动写；finish 只能释放同一代际的标记。 */
export function beginNotesAuthorityRead(papers: readonly string[], epoch: number): void {
  const workspaceId = currentReaderHistoryWorkspaceId()
  for (const paperId of papers) authorityReadsByPaper.set(paperId, { epoch, workspaceId, failed: false })
}

export function failNoteAuthorityRead(paperId: string, epoch: number): void {
  const read = currentAuthorityRead(paperId)
  if (read?.epoch === epoch) read.failed = true
}

export function finishNoteAuthorityRead(paperId: string, epoch: number): void {
  const read = currentAuthorityRead(paperId)
  if (read?.epoch === epoch && !read.failed) authorityReadsByPaper.delete(paperId)
}

export function noteAuthorityReading(paperId: string): boolean {
  const read = currentAuthorityRead(paperId)
  return read?.epoch === currentReaderAuthorityEpoch() && !read.failed
}

export function noteAuthorityWriteBlocked(paperId: string): boolean {
  return currentReaderHistoryBackend() !== 'off' &&
    (noteAuthorityReading(paperId) || currentAuthorityRead(paperId)?.failed === true)
}

export function resetNoteAuthorityForTests(): void {
  serverNoteByPaper.clear()
  noteHistoryRows.clear()
  authorityReadsByPaper.clear()
}
