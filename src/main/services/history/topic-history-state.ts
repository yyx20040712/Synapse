/**
 * Shared in-process state types and small helpers for the topic coordinator.
 */
import type {
  TopicHistoryEvent,
  TopicHistoryReconcileOutcome,
  TopicHistoryRequest,
  TopicHistoryRequestStatus,
  TopicHistoryResponse,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { freezeTopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { TopicHistoryStack } from './topic-history-stack'

export const TERMINAL_STATUSES: readonly TopicHistoryRequestStatus[] = [
  'committed',
  'no_change',
  'rejected',
  'failed',
  'cancelled'
]

export interface DeferredResponse {
  resolve: (response: TopicHistoryResponse) => void
  promise: Promise<TopicHistoryResponse>
}

export interface TopicRequestRecord {
  request: TopicHistoryRequest
  status: TopicHistoryRequestStatus
  reason?: string
  settledUnit?: TopicHistoryUnit
  committedVersion?: number
  /** W4 和解结算结果；重试复用同一终态时随响应原样返回。 */
  reconcile?: TopicHistoryReconcileOutcome
  response: DeferredResponse
}

export interface TopicSessionState {
  generation: string
  active: boolean
  version: number
  stack: TopicHistoryStack
  requests: Map<number, TopicRequestRecord>
  acknowledgedRequestId: number
  commandQueue: Promise<void>
  domainQueues: Map<TopicHistoryUnit['domain'], Promise<void>>
  listeners: Set<(event: TopicHistoryEvent) => void>
  publishFault: boolean
}

export function createDeferredResponse(): DeferredResponse {
  let resolve!: (response: TopicHistoryResponse) => void
  const promise = new Promise<TopicHistoryResponse>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { resolve, promise }
}

export function isTerminal(status: TopicHistoryRequestStatus): boolean {
  return TERMINAL_STATUSES.includes(status)
}

export function isForwardRequest(
  request: TopicHistoryRequest
): request is Extract<TopicHistoryRequest, { unit: TopicHistoryUnit }> {
  return 'unit' in request
}

export function isReconcileRequest(
  request: TopicHistoryRequest
): request is Extract<TopicHistoryRequest, { reconcile: unknown }> {
  return 'reconcile' in request
}

export function requestCommand(request: TopicHistoryRequest): string {
  if (isForwardRequest(request)) return request.unit.command
  if (isReconcileRequest(request)) return request.reconcile.kind
  return request.direction
}

export function requestUnitId(request: TopicHistoryRequest): string {
  if (isForwardRequest(request)) return request.unit.unitId
  if (isReconcileRequest(request)) return request.reconcile.relatedUnitId
  return request.expectedUnitId
}

export function cloneRequest(request: TopicHistoryRequest): TopicHistoryRequest {
  if (isForwardRequest(request)) {
    return { requestId: request.requestId, unit: freezeTopicHistoryUnit(request.unit) }
  }
  if (isReconcileRequest(request)) {
    return {
      requestId: request.requestId,
      reconcile: {
        ...request.reconcile,
        ...(request.reconcile.remount === undefined ? {} : {
          remount: {
            ...request.reconcile.remount,
            unit: freezeTopicHistoryUnit(request.reconcile.remount.unit)
          }
        })
      }
    }
  }
  return { ...request }
}
