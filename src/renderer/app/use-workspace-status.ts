import { useEffect, useState, useSyncExternalStore } from 'react'
import type { FolderContext } from '@shared/history/folder-context'
import { readFolderWork } from '../shared/folder-context-client'
import { peekTopicHistorySession } from '../shared/history/topic-history-client'
import { subscribeTopicHistoryProjectionChanges } from '../shared/history/topic-history-projection'
import { sameFolderContext } from '../shared/history/renderer-history-source'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { writeErrorAlert } from '../features/lineage/lineage-write-failure'
import { useNoteDraftPending } from '../features/lineage/lineage-note-draft'
import { noteDraftIdentity } from '../features/lineage/lineage-note-draft-identity'
import { useFolderPaperWrites } from '../features/reader/state/use-folder-paper-writes'
import { topicFinalizeCredential } from './topic-finalize/finalize-coordinator'
import { getTopicFinalizeView, setTopicFinalizeView, useTopicFinalizeView } from './topic-finalize/result-store'
import { peekGlobalHistorySurfaceFlight, subscribeGlobalHistorySurface } from './topic-history/global-history-surface'

const writeLabels = {
  saved: '已保存', pending: '待保存', saving: '保存中', failed: '保存失败', unknown: '结果待确认'
}
type WriteState = keyof typeof writeLabels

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
  if (data.reverseUnknown || data.forwardWrite?.kind === 'unknown') return '结果待确认'
  return null
}

function historySnapshot() {
  return peekTopicHistorySession()?.projection.snapshot ?? null
}

interface EmptySidesCheck {
  source: FolderContext
  version: number
  result: '未定稿' | '无需定稿' | '无法核实'
}

/** D1：投影两侧都空仍可能有局部重做资格。只核有歧义的版本，不查询初始空库，
 * 不从按钮能否执行、已打开的篇或存量图推断。此结果不授予切换或写入权限。 */
function useFolderStatus(source: FolderContext, hasWork: boolean) {
  const result = useTopicFinalizeView()
  const history = useSyncExternalStore(subscribeTopicHistoryProjectionChanges, historySnapshot)
  const credential = topicFinalizeCredential()
  const covered = credential && sameFolderContext(source, credential.source) &&
    history?.generation === source.generation && history.version === credential.sealedHistoryVersion
  const modified = hasWork || Boolean(history?.past.length || history?.future.length)
  const version = history?.version ?? 0
  const [checked, setChecked] = useState<EmptySidesCheck>()
  const [attempt, retry] = useState(0)
  const check = result.kind !== 'busy' && result.kind !== 'unknown' && !modified && !covered && version > 0
  useEffect(() => {
    if (!check) return
    let current = true
    void readFolderWork({ expected: source }).then((work) => {
      if (!current) return
      const uncertain = work.version !== version || work.hasInFlight
      const remaining = work.hasHistory || work.hasRecoverableRemount
      setChecked({ source, version, result: uncertain ? '无法核实' : remaining ? '未定稿' : '无需定稿' })
    }, () => {
      if (current) setChecked({ source, version, result: '无法核实' })
    })
    return () => { current = false }
  }, [source, version, check, attempt])

  // 成功消息是上次操作的回执。新稿不能沿用该回执，原号核实也不能清新稿。
  useEffect(() => {
    if (result.kind === 'success' && modified && getTopicFinalizeView() === result) {
      setTopicFinalizeView({ kind: 'idle' })
    }
  }, [result, modified])

  let status = '无需定稿'
  if (result.kind === 'busy') status = '定稿中'
  else if (result.kind === 'unknown') status = '定稿结果待确认'
  else if (modified) status = '未定稿'
  else if (covered) status = '已定稿'
  else if (check) status = checked?.source === source && checked.version === version ? checked.result : '核实中'
  return { status, result, recheck: () => { setChecked(undefined); retry((n) => n + 1) } }
}

export function useWorkspaceStatus(source: FolderContext) {
  const { folderId } = source
  const papers = useFolderPaperWrites(folderId)
  const graph = useSyncExternalStore(lineageRegistry.subscribe, () => graphWrite(folderId))
  const outsideHistory = useSyncExternalStore(lineageRegistry.subscribe,
    () => lineageRegistry.entry(folderId)?.data.savedOutsideHistory === true)
  const draft = useNoteDraftPending() && noteDraftIdentity()?.folderId === folderId
  const reversing = useSyncExternalStore(subscribeGlobalHistorySurface, () => peekGlobalHistorySurfaceFlight() !== null)
  const states = [papers.state, graph]
  const state = states.includes('unknown') ? 'unknown' : states.includes('failed') ? 'failed'
    : reversing || states.includes('saving') ? 'saving' : draft || states.includes('pending') ? 'pending' : 'saved'
  const folder = useFolderStatus(source, state !== 'saved' || outsideHistory)
  const problem = useSyncExternalStore(lineageRegistry.subscribe, () => graphProblem(folderId))
  const writeLabel = problem && state === 'saved' ? '操作失败' : writeLabels[state]
  return { ...folder, writeLabel, graphIssue: problem ?? (graph === 'failed' ? '保存失败' : null), issues: papers.issues }
}
