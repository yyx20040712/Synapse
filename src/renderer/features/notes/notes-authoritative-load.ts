/**
 * 总评结构权威读（F-UNDOHIST-02 第二批）。
 * per-paper 序号+单飞/dirty 合并；clean 采用权威行，pending/读期间新输入保留
 * 本地值且不自动回写，仅更新权威 baseline 和可见冲突态。
 */
import { api, unwrap, ApiClientError } from '../../api/client'
import {
  beginNotesAuthorityRead as beginNotesAuthorityReadMarkers,
  failNoteAuthorityRead,
  finishNoteAuthorityRead as finishNoteAuthorityReadMarkers,
  noteAuthorityReading,
  recordNoteAuthority,
  recordNoteAuthorityAbsence,
  resetNoteAuthorityForTests
} from './notes-authority'
import { currentReaderAuthorityEpoch } from '../../shared/history/reader-history-backend'
import { useNotesStore, type NoteDraftPatch } from './notes.store'

export type NoteAuthorityUnsettled = 'reading' | 'failed' | 'released'

// [flw-C 2026-12-13 先读后写] 无基线结束信号：权威读的三类结算（成功/失败/同代
// 释放但未取到 notes）都要让订阅者复查 notesRawReady。发布面=store 未决投影
// （面板经 notes.store 白名单消费）；readOne 结算先行记 token，finish 释放时
// token 不匹配=本 begin 未取到 notes 才发布 released——不把释放标记当读成功。
const beginTokens = new Map<string, number>()
const settledTokens = new Map<string, number>()

function publishUnsettled(paperId: string, phase: NoteAuthorityUnsettled | 'resolved'): void {
  const store = useNotesStore.getState()
  const next = { ...store.noteAuthorityUnsettledByPaper }
  if (phase === 'resolved') delete next[paperId]
  else next[paperId] = phase
  useNotesStore.setState({ noteAuthorityUnsettledByPaper: next })
}

/** 结构事件单口：先取消旧 idle timer，再登记该篇读取冻结，并声明更新读接管。 */
export function beginNotesAuthorityRead(papers: readonly string[], epoch: number): void {
  const notes = useNotesStore.getState()
  for (const paperId of papers) notes.pauseAutosaveForAuthorityRead(paperId)
  beginNotesAuthorityReadMarkers(papers, epoch)
  for (const paperId of papers) {
    beginTokens.set(paperId, (beginTokens.get(paperId) ?? 0) + 1)
    publishUnsettled(paperId, 'reading')
  }
}

/** 同代释放：成功/失败结算已记 token——未取到 notes 的释放才发布 released。
 *  finish 亦被 reader-structure-reconcile 在 finally 调用（tab 先关闭时仍须释放）。 */
export function finishNoteAuthorityRead(paperId: string, epoch: number): void {
  const reading = noteAuthorityReading(paperId)
  finishNoteAuthorityReadMarkers(paperId, epoch)
  if (reading && !noteAuthorityReading(paperId) && settledTokens.get(paperId) !== beginTokens.get(paperId)) {
    publishUnsettled(paperId, 'released')
  }
}

const sequences = new Map<string, number>()
const inflight = new Map<string, Promise<void>>()
const dirty = new Set<string>()

// [SA2] 权威读只按回读时当前稿 pending 分支保留/采纳，不改待写资格：patch 排除
// pending，发布保留条目现行值（缺行默认 false）
function setDraft(paperId: string, patch: NoteDraftPatch): void {
  const store = useNotesStore.getState()
  const current = store.noteByPaper[paperId] ?? { contentMd: '', saving: false, savedAt: null, pending: false, saveFailed: false }
  useNotesStore.setState({ noteByPaper: { ...store.noteByPaper, [paperId]: { ...current, ...patch, pending: current.pending } } })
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
    // [flw-C] 本 begin 已取到 notes（先记 token——随后释放不再报 released）
    settledTokens.set(paperId, beginTokens.get(paperId) ?? 0)
    finishNoteAuthorityRead(paperId, epoch)
    const baseline = note?.updatedAt ?? null
    // 权威接管结算=读成功：markAuthoritativeLoaded 发布读投影并清未决（store 通知）
    useNotesStore.getState().markAuthoritativeLoaded(paperId)
    const conflicted = useNotesStore.getState().noteByPaper[paperId]?.pending === true
    if (conflicted) {
      // 本地待写稿保留：pending 由现行条目投影保持 true（分支条件已按当前稿判定）
      setDraft(paperId, { saving: false, savedAt: baseline, saveFailed: true, structureConflict: true })
      return
    }
    setDraft(paperId, {
      contentMd: note?.contentMd ?? '',
      saving: false,
      savedAt: baseline,
      saveFailed: false,
      structureConflict: false
    })
  } catch (e) {
    if (sequences.get(paperId) !== seq || epoch !== currentReaderAuthorityEpoch()) return
    failNoteAuthorityRead(paperId, epoch)
    // [flw-C] 权威读失败也是一次结算：发布 failed（订阅者据此给失败/重试位置提示）
    settledTokens.set(paperId, beginTokens.get(paperId) ?? 0)
    publishUnsettled(paperId, 'failed')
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
  beginTokens.clear()
  settledTokens.clear()
  useNotesStore.setState({ noteAuthorityUnsettledByPaper: {} })
  resetNoteAuthorityForTests()
}
