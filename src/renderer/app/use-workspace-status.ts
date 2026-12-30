import { useEffect, useSyncExternalStore } from 'react'
import type { FolderContext } from '@shared/history/folder-context'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { writeErrorAlert } from '../features/lineage/lineage-write-failure'
import { useNoteDraftPending } from '../features/lineage/lineage-note-draft'
import { noteDraftIdentity } from '../features/lineage/lineage-note-draft-identity'
import { useFolderFinalizeState } from './topic-finalize/folder-finalize-state'
import { getTopicFinalizeView, setTopicFinalizeView } from './topic-finalize/result-store'
import { peekGlobalHistorySurfaceFlight, subscribeGlobalHistorySurface } from './topic-history/global-history-surface'
import { SAVE_LABEL } from '../shared/save-status'

type WriteState = keyof typeof SAVE_LABEL

/** 会话 data 原地更新，订阅值必须取标量；不能为了显示状态物化未读的图。 */
function graphWrite(folderId: string): WriteState {
  const data = lineageRegistry.entry(folderId)?.data
  if (!data) return 'saved'
  if (data.forwardWrite?.kind === 'unknown' || data.reverseUnknown) return 'unknown'
  if (data.forwardWrite?.kind === 'pending' || data.inflight) return 'saving'
  if (data.forwardWrite || (data.saveStatus === 'error' && data.lastWriteErrorSource === 'save')) return 'failed'
  return data.queue.length > 0 || lineageRegistry.dragPending(folderId) ? 'pending' : 'saved'
}

/** 明确拒绝的撤销/重做仍要报告原方向，但不是新的普通待写，也不参与退出门。 */
function graphProblem(folderId: string): string | null {
  const data = lineageRegistry.entry(folderId)?.data
  if (!data) return null
  const alert = writeErrorAlert({
    saveStatus: data.saveStatus, lastWriteError: data.lastWriteError, lastWriteErrorSource: data.lastWriteErrorSource,
    reverseUnknown: data.reverseUnknown, forwardUnknown: data.forwardWrite?.kind === 'unknown'
  })
  if (alert.kind === 'alert') return alert.text
  if (data.reverseUnknown || data.forwardWrite?.kind === 'unknown') return SAVE_LABEL.unknown
  return null
}

const FOLDER_STATUS = {
  busy: '定稿中', confirm: '定稿结果待确认', retry: '未定稿', work: '未定稿', sealed: '已定稿',
  empty: '无需定稿', checking: '核实中', unavailable: '无法核实', blocked: '核实中'
} as const

export function useWorkspaceStatus(source: FolderContext) {
  const { folderId } = source
  const { state: folder, result, papers, recheck } = useFolderFinalizeState(source)
  const graph = useSyncExternalStore(lineageRegistry.subscribe, () => graphWrite(folderId))
  const draft = useNoteDraftPending() && noteDraftIdentity()?.folderId === folderId
  const reversing = useSyncExternalStore(subscribeGlobalHistorySurface, () => peekGlobalHistorySurfaceFlight() !== null)
  const states = [papers.state, graph]
  const state: WriteState = states.includes('unknown') ? 'unknown' : states.includes('failed') ? 'failed'
    : reversing || states.includes('saving') ? 'saving' : draft || states.includes('pending') ? 'pending' : 'saved'
  // 成功消息是上次操作的回执。新稿不能沿用该回执，原号核实也不能清新稿。
  useEffect(() => {
    if (result.kind === 'success' && folder === 'work' && getTopicFinalizeView() === result) {
      setTopicFinalizeView({ kind: 'idle' })
    }
  }, [result, folder])
  const problem = useSyncExternalStore(lineageRegistry.subscribe, () => graphProblem(folderId))
  const writeLabel = problem && state === 'saved' ? '操作失败' : SAVE_LABEL[state]
  return { status: FOLDER_STATUS[folder], result, recheck, writeState: state, writeLabel, graphIssue: problem ?? (graph === 'failed' ? SAVE_LABEL.failed : null), issues: papers.issues }
}
