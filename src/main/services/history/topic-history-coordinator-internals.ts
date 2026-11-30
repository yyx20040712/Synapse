/**
 * 协调器共享内部面：响应构造、终态登记与事件发布。W5 定稿结算
 * （topic-history-finalize）与协调器同域复用；函数与注释自
 * topic-history-coordinator 迁出，行为逐位一致。current=当前活跃会话
 * （可能是另一代——响应的 currentGeneration/currentVersion 语义保持原值）。
 */
import type {
  TopicHistoryEvent,
  TopicHistoryReconcileOutcome,
  TopicHistoryResponse,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { isTerminal, type TopicRequestRecord, type TopicSessionState } from './topic-history-state'

export function buildResponse(
  current: TopicSessionState | undefined,
  generation: string,
  requestId: number,
  status: TopicHistoryResponse['status'],
  reason?: string,
  committedVersion?: number,
  unrecorded?: true,
  settledUnit?: TopicHistoryUnit,
  reconcile?: TopicHistoryReconcileOutcome
): TopicHistoryResponse {
  return {
    ...(settledUnit === undefined ? {} : { settledUnit }),
    generation,
    requestId,
    status,
    ...(reason === undefined ? {} : { reason }),
    ...(committedVersion === undefined ? {} : { committedVersion }),
    ...(unrecorded ? { unrecorded } : {}),
    ...(reconcile === undefined ? {} : { reconcile }),
    currentGeneration: current?.generation ?? '',
    currentVersion: current?.version ?? 0
  }
}

export function finishRecord(
  current: TopicSessionState | undefined,
  session: TopicSessionState,
  record: TopicRequestRecord,
  status: TopicHistoryResponse['status'],
  reason?: string,
  committedVersion?: number
): void {
  if (isTerminal(record.status)) return
  record.status = status
  record.reason = reason
  record.committedVersion = committedVersion
  record.response.resolve(
    buildResponse(
      current,
      session.generation,
      record.request.requestId,
      status,
      reason,
      committedVersion,
      undefined,
      record.settledUnit,
      record.reconcile
    )
  )
}

export function publishSession(session: TopicSessionState): boolean {
  let published = true
  const snapshot = session.stack.snapshot()
  const event: TopicHistoryEvent = {
    generation: session.generation,
    version: session.version,
    past: snapshot.past,
    future: snapshot.future
  }
  for (const listener of session.listeners) {
    try {
      listener(event)
    } catch {
      published = false
    }
  }
  return published
}
