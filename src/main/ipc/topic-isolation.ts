/**
 * W2 隔离课题历史 IPC 装配。只做 schema 校验、Result 折叠和 coordinator 转发；
 * 只有隔离构建且显式临时课题目录时由 bootstrap 注册。
 */
import { ipcMain } from 'electron'
import type { z } from 'zod'
import type { TopicHistoryRequest, TopicHistoryResponse, TopicHistorySnapshot } from '../../shared/history/topic-contract'
import {
  topicHistoryAckReqSchema,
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
}

type StartHandler = () => Promise<z.output<typeof topicHistoryStartResSchema>>
type SubmitHandler = (req: z.output<typeof topicHistorySubmitReqSchema>) => Promise<z.output<typeof topicHistoryResponseSchema>>
type SnapshotHandler = (req: z.output<typeof topicHistorySnapshotReqSchema>) => Promise<z.output<typeof topicHistorySnapshotSchema>>
type AcknowledgeHandler = (req: z.output<typeof topicHistoryAckReqSchema>) => Promise<{ ok: boolean }>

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
}
