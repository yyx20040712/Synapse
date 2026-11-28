/**
 * 总评结构权威读（F-UNDOHIST-02 第二批）。
 * per-paper 序号+单飞/dirty 合并；clean 采用权威行，pending/读期间新输入保留
 * 本地值且不自动回写，仅更新权威 baseline 和可见冲突态。
 */
import { api, unwrap, ApiClientError } from '../../api/client'
import {
  beginNotesAuthorityRead as beginNotesAuthorityReadMarkers,
  failNoteAuthorityRead,
  finishNoteAuthorityRead,
  recordNoteAuthority,
  recordNoteAuthorityAbsence,
  resetNoteAuthorityForTests
} from './notes-authority'
import { currentReaderAuthorityEpoch } from '../../shared/history/reader-history-backend'
import { useNotesStore, type NoteDraft } from './notes.store'

export { finishNoteAuthorityRead }

/** 结构事件单口：先取消旧 idle timer，再登记该篇读取冻结。 */
export function beginNotesAuthorityRead(papers: readonly string[], epoch: number): void {
  const notes = useNotesStore.getState()
  for (const paperId of papers) notes.pauseAutosaveForAuthorityRead(paperId)
  beginNotesAuthorityReadMarkers(papers, epoch)
}

const sequences = new Map<string, number>()
const inflight = new Map<string, Promise<void>>()
const dirty = new Set<string>()

function setDraft(paperId: string, patch: Partial<NoteDraft>): void {
  const store = useNotesStore.getState()
  const current = store.noteByPaper[paperId] ?? { contentMd: '', saving: false, savedAt: null, pending: false, saveFailed: false }
  useNotesStore.setState({ noteByPaper: { ...store.noteByPaper, [paperId]: { ...current, ...patch } } })
}

async function readOne(paperId: string): Promise<void> {
  const epoch = currentReaderAuthorityEpoch()
  const seq = (sequences.get(paperId) ?? 0) + 1
  sequences.set(paperId, seq)
  try {
    const note = await unwrap(api.notes.get({ paperId }))
    if (sequences.get(paperId) !== seq || epoch !== currentReaderAuthorityEpoch()) return
    if (note !== null) recordNoteAuthority(note)
    else recordNoteAuthorityAbsence(paperId)
    finishNoteAuthorityRead(paperId, epoch)
    const baseline = note?.updatedAt ?? null
    useNotesStore.getState().markAuthoritativeLoaded(paperId)
    const conflicted = useNotesStore.getState().noteByPaper[paperId]?.pending === true
    if (conflicted) {
      setDraft(paperId, { saving: false, savedAt: baseline, pending: true, saveFailed: true, structureConflict: true })
      return
    }
    setDraft(paperId, {
      contentMd: note?.contentMd ?? '',
      saving: false,
      savedAt: baseline,
      pending: false,
      saveFailed: false,
      structureConflict: false
    })
  } catch (e) {
    if (sequences.get(paperId) !== seq || epoch !== currentReaderAuthorityEpoch()) return
    failNoteAuthorityRead(paperId, epoch)
    if (useNotesStore.getState().noteByPaper[paperId]?.pending === true) {
      setDraft(paperId, { saving: false, saveFailed: true, structureConflict: true })
      return
    }
    throw e instanceof ApiClientError ? e : new Error('总评权威读失败')
  }
}

export async function loadAuthoritativeNote(paperId: string): Promise<void> {
  const current = inflight.get(paperId)
  if (current !== undefined) {
    dirty.add(paperId)
    await current
    return
  }
  const flight = readOne(paperId).finally(() => {
    if (inflight.get(paperId) === flight) inflight.delete(paperId)
  })
  inflight.set(paperId, flight)
  await flight
  if (dirty.delete(paperId)) await loadAuthoritativeNote(paperId)
}

export function resetNotesAuthoritativeLoadForTests(): void {
  sequences.clear()
  inflight.clear()
  dirty.clear()
  resetNoteAuthorityForTests()
}
