import { useEffect, useSyncExternalStore } from 'react'
import type { FolderContext } from '@shared/history/folder-context'
import { lineageRegistry } from '../../features/lineage/lineage-session-registry'
import { hasOutstandingForward } from '../../features/lineage/lineage-forward-state'
import { noteDraftPending, subscribeNoteDraft } from '../../features/lineage/lineage-note-draft'
import { noteDraftIdentity } from '../../features/lineage/lineage-note-draft-identity'
import { useNotesStore } from '../../features/notes/notes.store'
import { participatesInNoteFlush } from '../../features/notes/notes-work'
import { readFolderPaperWrites } from '../../features/reader/state/folder-paper-writes'
import { useFolderPaperWrites } from '../../features/reader/state/use-folder-paper-writes'
import { useReaderStore } from '../../features/reader/state/reader.store'
import { sameFolderContext } from '../../shared/history/renderer-history-source'
import { hasUnsettledTopicFinalizeIntents, subscribeTopicFinalizeIntents } from '../../shared/history/topic-finalize-intent-registry'
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import { subscribeTopicHistoryProjectionChanges } from '../../shared/history/topic-history-projection'
import { peekGlobalHistorySurfaceFlight, subscribeGlobalHistorySurface } from '../topic-history/global-history-surface'
import { pendingFinalizeSource, topicFinalizeCredential } from './finalize-coordinator'
import { checkFolderWork, checkedWork, subscribeWorkCheck } from './folder-work-check'
import { getTopicFinalizeView, useTopicFinalizeView } from './result-store'

/** 只读当前夹的实际修改，不把普通读图、旧告警、标签灰点或库中即时写当作定稿工作。 */
function hasOtherWork(folderId: string): boolean {
  const data = lineageRegistry.entry(folderId)?.data
  if (data && (data.savedOutsideHistory || data.queue.length > 0 || (data.inflight && data.inflight.kind !== 'reconcile') ||
      hasOutstandingForward(data) || data.reverseUnknown || lineageRegistry.dragPending(folderId))) return true
  if (noteDraftPending() && noteDraftIdentity()?.folderId === folderId) return true
  if (peekGlobalHistorySurfaceFlight() || hasUnsettledTopicFinalizeIntents()) return true
  const { tabs, order } = useReaderStore.getState()
  if (order.some(id => tabs[id]?.folderId === folderId && tabs[id]?.dirty)) return true
  // 与 captureParticipants 同口径：已关篇的待写总评仍由原写链处理，不要求打开标签。
  return Object.entries(useNotesStore.getState().noteByPaper).some(([id, note]) =>
    !tabs[id] && participatesInNoteFlush(note))
}

function subscribeWork(listener: () => void): () => void {
  const unsubscribe = [
    lineageRegistry.subscribe(listener), subscribeNoteDraft(listener), subscribeGlobalHistorySurface(listener),
    subscribeTopicFinalizeIntents(listener), useReaderStore.subscribe(listener), useNotesStore.subscribe(listener)
  ]
  return () => { for (const off of unsubscribe) off() }
}

function historySnapshot() {
  return peekTopicHistorySession()?.projection.snapshot ?? null
}

/** 按来源与当前历史判定。按键和点击同步重读，不依赖 React 上次提交的按钮状态。 */
export function folderFinalizeState(source: FolderContext | null, work?: boolean) {
  if (!source) return 'blocked'
  const result = getTopicFinalizeView()
  if (result.kind === 'busy') return 'busy'
  const pending = pendingFinalizeSource()
  if (pending) return sameFolderContext(source, pending) ? 'confirm' : 'blocked'
  const session = peekTopicHistorySession()
  const history = session?.projection.snapshot
  if (session && (session.workspaceId !== source.workspaceId || session.generation !== source.generation ||
      history?.status !== 'active' || history.generation !== source.generation)) return 'blocked'
  const version = history?.version ?? 0
  if ((result.kind === 'failed' || result.kind === 'partial') && result.retry?.version === version &&
      sameFolderContext(source, result.retry.source)) return 'retry'
  if (history?.past.length || history?.future.length) return 'work'
  if (work ?? (readFolderPaperWrites(source.folderId).state !== 'saved' || hasOtherWork(source.folderId))) return 'work'
  const credential = topicFinalizeCredential()
  if (credential && sameFolderContext(source, credential.source) && history?.version === credential.sealedHistoryVersion) return 'sealed'
  if (version === 0) return 'empty'
  return checkedWork(source, version) ?? 'checking'
}

export function canRequestFinalize(state: ReturnType<typeof folderFinalizeState>): boolean {
  return state === 'work' || state === 'retry' || state === 'confirm'
}

export function useFolderFinalizeState(source: FolderContext | null) {
  const folderId = source?.folderId ?? ''
  const papers = useFolderPaperWrites(folderId)
  const other = useSyncExternalStore(subscribeWork, () => source !== null && hasOtherWork(folderId))
  const result = useTopicFinalizeView()
  const history = useSyncExternalStore(subscribeTopicHistoryProjectionChanges, historySnapshot)
  const version = history?.version ?? 0
  useSyncExternalStore(subscribeWorkCheck, () => source && checkedWork(source, version))
  const state = folderFinalizeState(source, papers.state !== 'saved' || other)
  useEffect(() => {
    if (source && state === 'checking') checkFolderWork(source, version)
  }, [source, version, state])
  const recheck = () => {
    if (source && state === 'unavailable') checkFolderWork(source, version, true)
  }
  return { state, result, papers, recheck } as const
}
