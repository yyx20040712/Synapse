/**
 * W3 隔离受控图历史入口。只在隔离构建注入测试驱动对象；不接工具栏，
 * 不替换 B8 undo/redo。moveNode 仍走现有图 store 与真实图链。
 */
import { HISTORY_ISOLATION_BUILD } from '../../../shared/history/isolation-build'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { useLineageStore } from './lineage.store'

interface IsolationCommands {
  moveNode(nodeId: string, x: number, y: number): void
  undo(): Promise<boolean>
  redo(): Promise<boolean>
}

declare global {
  interface Window {
    __synapseW3TopicHistory?: IsolationCommands
  }
}

export function installLineageTopicHistoryCommands(): void {
  if (!HISTORY_ISOLATION_BUILD || !topicHistoryIsolationActive()) return
  const store = useLineageStore.getState()
  window.__synapseW3TopicHistory = {
    moveNode: (nodeId, x, y) => store.moveNode(nodeId, x, y),
    undo: () => store.isolationHistory('undo'),
    redo: () => store.isolationHistory('redo')
  }
}
