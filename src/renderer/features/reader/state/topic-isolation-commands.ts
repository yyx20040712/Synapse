/**
 * W2 隔离受控逆向入口（测试驱动）。只在测试构建挂测试驱动对象；不接工具栏，
 * 不改 B8 undo/redo。冻结投影顶与版本后才入 per-tab 链。W8/S3 起 runDirection、
 * ReverseEntry 与 pending 单源迁至 topic-reader-reverse（键盘全局命令与 W2
 * 共用同一执行体与 pending；dispose/test reset 亦在共用 owner）——本件只装
 * 测试开关与薄包装。
 *
 * W11 片 A：原同处本件的总评 tab 实例桥（W9① 业务面）迁至
 * note-topic-bridge-assembly——由业务装配态驱动，不再随测试驱动安装；测试
 * 全局命令对象继续留在测试开关后（退役在 T 片）。
 */
import { HISTORY_ISOLATION_BUILD } from '../../../../shared/history/isolation-build'
import { topicHistoryIsolationActive } from '../../../shared/history/topic-history-client'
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
  window.__synapseW2TopicHistory = {
    undo: (paperId) => runReaderReverse(paperId, 'undo'),
    redo: (paperId) => runReaderReverse(paperId, 'redo')
  }
}
