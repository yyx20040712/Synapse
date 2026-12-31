/**
 * 课题历史 IPC 随常规启动注册。只做 schema 校验、Result 折叠和 coordinator 转发；
 * start 只读组合根已绑定的活动课题及同代确认进度。
 */
import { ipcMain, BrowserWindow } from 'electron'
import type { z } from 'zod'
import type { TopicHistoryRequest, TopicHistoryResponse, TopicHistorySnapshot } from '../../shared/history/topic-contract'
import {
  TOPIC_HISTORY_EVICTED_CHANNEL,
  topicHistoryAckReqSchema,
  topicHistoryCancelReqSchema,
  topicHistoryCancelResSchema,
  topicHistoryEvictedEventSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotReqSchema,
  topicHistorySnapshotSchema,
  topicHistoryStartReqSchema,
  topicHistoryStartResSchema,
  topicHistorySubmitReqSchema,
  type TopicHistoryEvictedEvent
} from '../../shared/history/topic-isolation-surface'
import {
  TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL,
  topicScopeBoundaryReqSchema,
  topicScopeBoundaryResSchema
} from '../../shared/history/topic-scope-boundary'
import { makeChannelHandler } from './register'

type Coordinator = {
  newSession: (workspaceId: string) => { workspaceId: string; sessionGeneration: string }
  submit: (generation: string, request: TopicHistoryRequest) => Promise<TopicHistoryResponse>
  getSnapshot: (generation: string) => TopicHistorySnapshot
  getAcknowledgedRequestId: (generation: string) => number | undefined
  acknowledgeThrough: (generation: string, requestId: number) => boolean
  /** 返回登记后的实际终态响应；响应形状由 topicHistoryCancelResSchema 校验。 */
  cancelRequest: (generation: string, request: TopicHistoryRequest) => unknown
}

type StartHandler = () => Promise<z.output<typeof topicHistoryStartResSchema>>
type SubmitHandler = (req: z.output<typeof topicHistorySubmitReqSchema>) => Promise<z.output<typeof topicHistoryResponseSchema>>
type SnapshotHandler = (req: z.output<typeof topicHistorySnapshotReqSchema>) => Promise<z.output<typeof topicHistorySnapshotSchema>>
type AcknowledgeHandler = (req: z.output<typeof topicHistoryAckReqSchema>) => Promise<{ ok: boolean }>
type CancelHandler = (req: z.output<typeof topicHistoryCancelReqSchema>) => Promise<z.output<typeof topicHistoryCancelResSchema>>
type ScopeBoundaryHandler = (req: z.output<typeof topicScopeBoundaryReqSchema>) => z.output<typeof topicScopeBoundaryResSchema> | Promise<z.output<typeof topicScopeBoundaryResSchema>>

export function registerTopicHistoryIsolationIpc(input: {
  coordinator: Coordinator
  workspaceId: () => string
  /** 组合根在启动和换库成功后显式更新；IPC 只读当前绑定。 */
  generation: () => string
  /** W7d/R3：关页作用域边界幂等提交，由课题历史组合根提供。 */
  scopeBoundary: ScopeBoundaryHandler
}): void {
  const start: StartHandler = async () => {
    const generation = input.generation()
    return topicHistoryStartResSchema.parse({
      workspaceId: input.workspaceId(),
      acknowledgedRequestId: input.coordinator.getAcknowledgedRequestId(generation),
      snapshot: input.coordinator.getSnapshot(generation)
    })
  }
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
  // W7d/R3（单相协议）：关页作用域边界幂等提交。同步段清除＋截止集登记，响应
  // 即回执；丢回执由 renderer 同 boundaryId 重放（服务侧幂等记账返回原终态）。
  ipcMain.handle(TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL, (_event, rawRequest) =>
    makeChannelHandler(topicScopeBoundaryReqSchema, async (req) =>
      topicScopeBoundaryResSchema.parse(await input.scopeBoundary(req))
    )(rawRequest)
  )
}

/**
 * G 投影缺口：隔离单向清除事件发送口（main→renderer，无请求/响应回执）。
 * 协调器清除同步段登记后经组合根注入的 onEvicted 调用；schema 兜底校验，
 * 损毁帧丢弃不抛出（单向事件丢帧由下一次选顶/核账取权威承接）。
 */
export function sendTopicHistoryEvicted(event: TopicHistoryEvictedEvent): void {
  const payload = topicHistoryEvictedEventSchema.parse(event)
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(TOPIC_HISTORY_EVICTED_CHANNEL, payload)
  }
}
