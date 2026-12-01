/**
 * W2 隔离受控逆向入口。只在隔离构建挂测试驱动对象；不接工具栏，不改 B8
 * undo/redo。冻结投影顶与版本后才入 per-tab 链。
 */
import { HISTORY_ISOLATION_BUILD } from '../../../../shared/history/isolation-build'
import { currentReaderHistoryWorkspaceId, currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import {
  cancelTopicHistoryRequest,
  prepareTopicHistoryReverse,
  submitPreparedTopicHistoryReverse,
  type PreparedTopicHistoryReverse,
  type TopicHistoryOpOutcome,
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
  /**
   * [F-UNDOHIST-02 W7b/R6] 意图冻结时的结构代（reader 权威 epoch）。真实派发
   * 紧前复核：结构代已推进（如快照导入）而本意图未派发→按原冻结载荷取消原号
   * （零逆写、栈不移、确认水位不缺口）；已提交的回执在结构代推进后只跳过旧
   * UI 上下文应用（observe/ack 照常、不重发 SQL、不构造 W1 快照代次）。
   */
  epochAtFreeze?: number
}

function runDirection(
  pending: Map<string, ReverseEntry>, paperId: string, direction: 'undo' | 'redo'
): Promise<boolean> {
  const tabInstance = useReaderStore.getState().tabs[paperId]
  if (tabInstance === undefined || tabInstance.instanceId === undefined) return Promise.resolve(false)
  const instanceId: string = tabInstance.instanceId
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
      // W7d/R3-补编：originInstance=入口同步段读取的 tab 实例（第一次异步等待
      // 前绑定）；同号重试复用冻结信封（同号同载荷）。
      const prepared = await prepareTopicHistoryReverse({ workspaceId, paperId, direction, originInstance: instanceId })
      if (!prepared.done) return false
      frozen = prepared.prepared
      entry.prepared = frozen
      entry.epochAtFreeze = currentReaderAuthorityEpoch()
    }
    const request = frozen
    const epochAtFreeze = entry.epochAtFreeze
    const outcome = await enqueueTabTask(paperId, () => {
      // W7b/R6：真实派发紧前复核结构代——导入推进后过期未派发的冻结意图取消
      // 原冻结请求（同号同载荷登记已取消终态，零业务写）；新意图捕获新代不受
      // 影响（一次全局版本前进不否决下一次新意图）。
      if (epochAtFreeze !== undefined && currentReaderAuthorityEpoch() !== epochAtFreeze) {
        return cancelTopicHistoryRequest(request).then(
          (): TopicHistoryOpOutcome => ({ done: false as const, reason: 'stale' as const, detail: 'structure-epoch-stale' })
        )
      }
      return submitPreparedTopicHistoryReverse(request)
    })
    entry.prepared = undefined
    entry.epochAtFreeze = undefined
    // 成功与失败都不把旧标签页回执写入重开的同篇 tab。
    if (useReaderStore.getState().tabs[paperId]?.instanceId !== instanceId) return false
    if (!outcome.done) return false
    // W7b/R6：提交后照常 observe/ack（submitPrepared 内完成）；结构代已推进=
    // 旧回执只跳过旧 UI 上下文应用（权威值已随结构和解重读；不重发 SQL、不
    // 构造 W1 快照代次）。命令本体已提交，返回 true。
    if (epochAtFreeze !== undefined && currentReaderAuthorityEpoch() !== epochAtFreeze) return true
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
