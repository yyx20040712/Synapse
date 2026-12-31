/** 课题历史专用桥。常规启动即装配，不向页面开放任意通道。 */
import { ipcRenderer } from 'electron'
import type { TopicHistoryIsolationApi } from '../shared/history/topic-isolation-surface'
import {
  TOPIC_HISTORY_EVICTED_CHANNEL,
  topicHistoryAckReqSchema,
  topicHistoryCancelReqSchema,
  topicHistoryEvictedEventSchema,
  topicHistorySnapshotReqSchema,
  topicHistorySubmitReqSchema,
  type TopicHistoryEvictedEvent
} from '../shared/history/topic-isolation-surface'
import {
  TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL,
  topicScopeBoundaryReqSchema
} from '../shared/history/topic-scope-boundary'

export function buildTopicHistoryIsolationApi(): TopicHistoryIsolationApi {
  return {
    start: () => ipcRenderer.invoke('topic-history/start'),
    submit: (req) =>
      ipcRenderer.invoke('topic-history/submit', topicHistorySubmitReqSchema.parse(req)),
    snapshot: (req) =>
      ipcRenderer.invoke('topic-history/snapshot', topicHistorySnapshotReqSchema.parse(req)),
    acknowledge: (req) =>
      ipcRenderer.invoke('topic-history/acknowledge', topicHistoryAckReqSchema.parse(req)),
    cancel: (req) =>
      ipcRenderer.invoke('topic-history/cancel', topicHistoryCancelReqSchema.parse(req)),
    // W7d/R3：关页作用域边界幂等提交（严格 schema 出站；回执由 IPC 装配侧校验）
    scopeBoundary: (req) =>
      ipcRenderer.invoke(TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL, topicScopeBoundaryReqSchema.parse(req)),
    // G 投影缺口：单向清除事件订阅（订退成对；接收侧 schema 兜底，损毁帧丢弃）
    onEvicted: (listener: (event: TopicHistoryEvictedEvent) => void) => {
      const forward = (_event: unknown, raw: unknown): void => {
        const parsed = topicHistoryEvictedEventSchema.safeParse(raw)
        if (parsed.success) listener(parsed.data)
      }
      ipcRenderer.on(TOPIC_HISTORY_EVICTED_CHANNEL, forward)
      return () => {
        ipcRenderer.removeListener(TOPIC_HISTORY_EVICTED_CHANNEL, forward)
      }
    }
  }
}
