/**
 * W2 隔离受控逆向入口。只在隔离构建挂测试驱动对象；不接工具栏，不改 B8
 * undo/redo。冻结投影顶与版本后才入 per-tab 链。
 */
import { HISTORY_ISOLATION_BUILD } from '../../../../shared/history/isolation-build'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import {
  prepareTopicHistoryReverse,
  submitPreparedTopicHistoryReverse,
  type PreparedTopicHistoryReverse,
  topicHistoryIsolationActive
} from '../../../shared/history/topic-history-client'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { useReaderStore } from './reader.store'

interface IsolationCommands {
  undo(paperId: string): Promise<boolean>
  redo(paperId: string): Promise<boolean>
}

declare global {
  interface Window {
    __synapseW2TopicHistory?: IsolationCommands
  }
}

interface ReverseEntry {
  prepared?: PreparedTopicHistoryReverse
  running?: Promise<boolean>
}

function runDirection(
  pending: Map<string, ReverseEntry>, paperId: string, direction: 'undo' | 'redo'
): Promise<boolean> {
  const instanceId = useReaderStore.getState().tabs[paperId]?.instanceId
  if (instanceId === undefined) return Promise.resolve(false)
  const workspaceId = currentReaderHistoryWorkspaceId()
  const key = JSON.stringify([workspaceId, paperId, instanceId, direction])
  const entry = pending.get(key) ?? {}
  if (entry.running !== undefined) return entry.running
  // W2：异步准备前占住入口；未知结果只保留冻结请求，不占篇链。
  pending.set(key, entry)
  entry.running = executeDirection().finally(() => {
    entry.running = undefined
    if (entry.prepared === undefined && pending.get(key) === entry) pending.delete(key)
  })
  return entry.running

  async function executeDirection(): Promise<boolean> {
    let frozen = entry.prepared
    if (frozen === undefined) {
      const prepared = await prepareTopicHistoryReverse({ workspaceId, paperId, direction })
      if (!prepared.done) return false
      frozen = prepared.prepared
      entry.prepared = frozen
    }
    const request = frozen
    const outcome = await enqueueTabTask(paperId, () =>
      submitPreparedTopicHistoryReverse(request)
    )
    entry.prepared = undefined
    // 成功与失败都不把旧标签页回执写入重开的同篇 tab。
    if (useReaderStore.getState().tabs[paperId]?.instanceId !== instanceId) return false
    if (!outcome.done) return false
    const tab = useReaderStore.getState().tabs[paperId]
    if (tab === undefined) return true
    const apply = outcome.apply
    if (apply.type === 'none') return true
    const next =
      apply.type === 'remove'
        ? tab.annotations.filter((item) => item.id !== apply.id)
        : tab.annotations.some((item) => item.id === apply.annotation.id)
          ? tab.annotations.map((item) => item.id === apply.annotation.id ? apply.annotation : item)
          : [...tab.annotations, apply.annotation]
    useReaderStore.setState({
      tabs: {
        ...useReaderStore.getState().tabs,
        [paperId]: { ...tab, annotations: next, unfinalized: true, editRevision: (tab.editRevision ?? 0) + 1 }
      }
    })
    return true
  }
}

export function installTopicHistoryIsolationCommands(): void {
  if (!HISTORY_ISOLATION_BUILD || !topicHistoryIsolationActive()) return
  const pending = new Map<string, ReverseEntry>()
  window.__synapseW2TopicHistory = {
    undo: (paperId) => runDirection(pending, paperId, 'undo'),
    redo: (paperId) => runDirection(pending, paperId, 'redo')
  }
}
