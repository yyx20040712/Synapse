/**
 * [SA2b] 待写或保存失败的总评仍需处理。即使只剩在途写，也要参加本轮核实；
 * 这不表示写入已经成功或失败。
 */
import type { NoteDraft } from './notes.store'

type NoteWork = Pick<NoteDraft, 'pending' | 'saving' | 'saveFailed'>

export function hasNoteDraftWork(note: NoteWork): boolean {
  return note.pending || note.saveFailed
}

export function participatesInNoteFlush(note: NoteWork): boolean {
  return note.saving || hasNoteDraftWork(note)
}
