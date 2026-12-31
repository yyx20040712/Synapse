import { NOTE_SAVE_LABEL, type SaveUiState } from '../../../shared/save-status'
import { noteCloseoutFailureReason, tabNoteAwaitingVerify } from '../state/reader-close-tab'

/** R21：只呈现本篇 IO。原号未决不是回滚；成功时保留播报区域但不发消息。 */
export function NoteWriteStatus({ paperId, state }: { paperId: string; state: SaveUiState }): JSX.Element {
  const awaiting = state === 'failed' && tabNoteAwaitingVerify(paperId)
  return (
    <span aria-live="polite" data-save-state={awaiting ? 'unknown' : state}
      className="shrink-0 text-xs" style={{ color: 'var(--text-dim)' }}>
      {awaiting ? noteCloseoutFailureReason(paperId) : NOTE_SAVE_LABEL[state]}
    </span>
  )
}
