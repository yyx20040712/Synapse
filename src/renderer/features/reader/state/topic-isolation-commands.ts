/**
 * W2 隔离受控逆向入口。只在隔离构建挂测试驱动对象；不接工具栏，不改 B8
 * undo/redo。冻结投影顶与版本后才入 per-tab 链。W8/S3 起 runDirection、
 * ReverseEntry 与 pending 单源迁至 topic-reader-reverse（键盘全局命令与 W2
 * 共用同一执行体与 pending；dispose/test reset 亦在共用 owner）——本件只装
 * 隔离门与薄包装。
 */
import { HISTORY_ISOLATION_BUILD } from '../../../../shared/history/isolation-build'
import { topicHistoryIsolationActive } from '../../../shared/history/topic-history-client'
import { installNoteTopicBridge } from '../../../shared/history/note-topic-ports'
import { useReaderStore } from './reader.store'
import { runReaderReverse } from './topic-reader-reverse'

interface IsolationCommands {
  undo(paperId: string): Promise<boolean>
  redo(paperId: string): Promise<boolean>
}

declare global {
  interface Window {
    __synapseW2TopicHistory?: IsolationCommands
  }
}

export function installTopicHistoryIsolationCommands(): void {
  if (!HISTORY_ISOLATION_BUILD || !topicHistoryIsolationActive()) return
  // W9①：reader→notes 单向组合端口（总评 W1 正向信封 originInstance 的 tab 实例
  // 来源；组合根一次安装——notes 域不反向 import reader.store）
  installNoteTopicBridge({
    tabInstanceIdOf: (paperId) => useReaderStore.getState().tabs[paperId]?.instanceId
  })
  window.__synapseW2TopicHistory = {
    undo: (paperId) => runReaderReverse(paperId, 'undo'),
    redo: (paperId) => runReaderReverse(paperId, 'redo')
  }
}
