import type { TopicHistoryFinalizeRequest } from '@shared/history/topic-contract'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '@shared/history/topic-isolation-surface'
import { unwrap } from '../../api/client'
import {
  acknowledgeReady, api, observeAndRefresh, peekTopicHistorySession, type TopicHistoryClientState
} from '../../shared/history/topic-history-client'

/**
 * 提交并观察（响应观察+连续确认尝试）；throw=丢回执——调用方转 outcome-unknown。
 */
export async function submitFinalizeRequest(
  session: TopicHistoryClientState,
  request: TopicHistoryFinalizeRequest
): Promise<{ status: string; reason?: string; committedVersion?: number }> {
  const response = topicHistoryResponseSchema.parse(
    await unwrap(api().submit({ generation: session.generation, request }))
  )
  // 先认原件，再推进投影与确认水位。异号回执不能替本号结算。
  if (response.requestId !== request.requestId || response.generation !== session.generation || response.unrecorded) {
    throw new Error('无法核实定稿请求')
  }
  if (response.currentGeneration !== session.generation || peekTopicHistorySession() !== session) {
    return { status: 'stale', reason: 'generation-stale' }
  }
  if (response.status === 'committed' && response.committedVersion !== request.finalize.expectedHistoryVersion + 1) {
    throw new Error('无法核实定稿版本')
  }
  await observeAndRefresh(session, response)
  await acknowledgeReady(session).catch(() => false)
  return {
    status: response.status,
    ...(response.reason === undefined ? {} : { reason: response.reason }),
    ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion })
  }
}

/**
 * W5r1（审核 #8）+W5r2（R2-P5）：权威回显确认——显式权威快照核对（不吞错：
 * 版本已推进到封口边界且同代）并**消费该快照**（projection.refresh 单调接受，
 * 恢复窗内投影未更新就报成功会让凭证谓词读到旧版本）+连续确认完成。任一失
 * 败=false（不得把未读到边界当作成功回显）。
 */
export async function confirmEcho(session: TopicHistoryClientState, committedVersion: number, requestId: number): Promise<boolean> {
  try {
    const snapshot = topicHistorySnapshotSchema.parse(
      await unwrap(api().snapshot({ generation: session.generation }))
    )
    if (snapshot.status !== 'active' || snapshot.generation !== session.generation || snapshot.currentGeneration !== session.generation) return false
    if (snapshot.version < committedVersion) return false
    session.projection.refresh(snapshot)
  } catch {
    return false
  }
  if (session.projection.localAcknowledgedRequestId < requestId) await acknowledgeReady(session).catch(() => false)
  return peekTopicHistorySession() === session && session.projection.localAcknowledgedRequestId >= requestId &&
    (session.projection.snapshot?.version ?? -1) >= committedVersion
}
