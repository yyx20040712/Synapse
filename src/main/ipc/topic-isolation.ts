/**
 * W2 隔离课题历史 IPC 装配。只做 schema 校验、Result 折叠和 coordinator 转发；
 * 只有隔离构建且显式临时课题目录时由 bootstrap 注册。
 */
import { ipcMain } from 'electron'
import type { z } from 'zod'
import type { TopicHistoryRequest, TopicHistoryResponse, TopicHistorySnapshot } from '../../shared/history/topic-contract'
import {
  topicHistoryAckReqSchema,
  topicHistoryCancelReqSchema,
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotReqSchema,
  topicHistorySnapshotSchema,
  topicHistoryStartReqSchema,
  topicHistoryStartResSchema,
  topicHistorySubmitReqSchema
} from '../../shared/history/topic-isolation-surface'
import { makeChannelHandler } from './register'

type Coordinator = {
  newSession: (workspaceId: string) => { workspaceId: string; sessionGeneration: string }
  submit: (generation: string, request: TopicHistoryRequest) => Promise<TopicHistoryResponse>
  getSnapshot: (generation: string) => TopicHistorySnapshot
  acknowledgeThrough: (generation: string, requestId: number) => boolean
  /** 返回登记后的实际终态响应；响应形状由 topicHistoryCancelResSchema 校验。 */
  cancelRequest: (generation: string, request: TopicHistoryRequest) => unknown
}

type StartHandler = () => Promise<z.output<typeof topicHistoryStartResSchema>>
type SubmitHandler = (req: z.output<typeof topicHistorySubmitReqSchema>) => Promise<z.output<typeof topicHistoryResponseSchema>>
type SnapshotHandler = (req: z.output<typeof topicHistorySnapshotReqSchema>) => Promise<z.output<typeof topicHistorySnapshotSchema>>
type AcknowledgeHandler = (req: z.output<typeof topicHistoryAckReqSchema>) => Promise<{ ok: boolean }>
type CancelHandler = (req: z.output<typeof topicHistoryCancelReqSchema>) => Promise<z.output<typeof topicHistoryCancelResSchema>>

export function registerTopicHistoryIsolationIpc(input: {
  coordinator: Coordinator
  workspaceId: () => string
  /** 组合根在启动和换库成功后显式更新；IPC 只读当前绑定。 */
  generation: () => string
}): void {
  const start: StartHandler = async () => topicHistoryStartResSchema.parse({
    workspaceId: input.workspaceId(),
    snapshot: input.coordinator.getSnapshot(input.generation())
  })
  const submit: SubmitHandler = async (req) => topicHistoryResponseSchema.parse(
    await input.coordinator.submit(req.generation, req.request as TopicHistoryRequest)
  )
  const snapshot: SnapshotHandler = async (req) =>
    topicHistorySnapshotSchema.parse(input.coordinator.getSnapshot(req.generation))
  const acknowledge: AcknowledgeHandler = async (req) => ({
    ok: input.coordinator.acknowledgeThrough(req.generation, req.requestId)
  })
  const cancel: CancelHandler = async (req) => {
    // 已分配未到达的请求登记已取消终态（零业务写）；响应携带登记后的实际终态，
    // renderer 观察后并入连续确认水位推进（W4-RR1）；未知/未登记状态原样返回
    return topicHistoryCancelResSchema.parse(
      input.coordinator.cancelRequest(req.generation, req.request as TopicHistoryRequest)
    )
  }

  ipcMain.handle('topic-history/start', (_event, rawRequest) =>
    makeChannelHandler(topicHistoryStartReqSchema, start)(rawRequest)
  )
  ipcMain.handle('topic-history/submit', (_event, rawRequest) =>
    makeChannelHandler(topicHistorySubmitReqSchema, submit)(rawRequest)
  )
  ipcMain.handle('topic-history/snapshot', (_event, rawRequest) =>
    makeChannelHandler(topicHistorySnapshotReqSchema, snapshot)(rawRequest)
  )
  ipcMain.handle('topic-history/acknowledge', (_event, rawRequest) =>
    makeChannelHandler(topicHistoryAckReqSchema, acknowledge)(rawRequest)
  )
  ipcMain.handle('topic-history/cancel', (_event, rawRequest) =>
    makeChannelHandler(topicHistoryCancelReqSchema, cancel)(rawRequest)
  )
}
