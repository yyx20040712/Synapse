/** 隔离构建专用的最小课题历史桥；常规构建不调用本装配。 */
import { ipcRenderer } from 'electron'
import type { TopicHistoryIsolationApi } from '../shared/history/topic-isolation-surface'
import {
  topicHistoryAckReqSchema,
  topicHistoryCancelReqSchema,
  topicHistorySnapshotReqSchema,
  topicHistorySubmitReqSchema
} from '../shared/history/topic-isolation-surface'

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
      ipcRenderer.invoke('topic-history/cancel', topicHistoryCancelReqSchema.parse(req))
  }
}
