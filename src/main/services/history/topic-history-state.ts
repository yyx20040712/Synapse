/**
 * Shared in-process state types and small helpers for the topic coordinator.
 */
import type {
  TopicHistoryEvent,
  TopicHistoryForwardRequest,
  TopicHistoryReconcileRequest,
  TopicHistoryReconcileOutcome,
  TopicHistoryRequest,
  TopicHistoryRequestStatus,
  TopicHistoryResponse,
  TopicHistoryReverseRequest,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { freezeTopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { FolderContext } from '../../../shared/history/folder-context'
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

/**
 * W5 重挂资格（主控裁决 3）：W4 真实 removed 结算登记的可重挂凭据（unitId→
 * 原锚+冻结载荷）。合法 remount 消费（settlement 核实后删除）；全局定稿成功
 * 全表失效；换代（newSession）随会话自然废弃。不是第三个业务栈。
 */
export interface TopicRemountGrant {
  anchor: { side: 'past'; predecessorUnitId: string | null }
  unit: TopicHistoryUnit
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
  /** W5 最近一次成功定稿边界（committedVersion=定稿后的新版本；undefined=未定稿）。 */
  lastFinalizedVersion?: number
  /** W5 重挂资格表（W4 removed 登记；定稿成功/换代失效）。 */
  remountGrants: Map<string, TopicRemountGrant>
  /**
   * G/R1：delete-entities 登记的会话内永久已删实体键（entityKeySetId 规范形）。
   * 换代（newSession）随会话废弃；finalize 不解禁。
   */
  deletedKeys: Set<string>
  /**
   * G/R3：expire-scope 截止集（domain→来源实例身份闭集，等值判定）。随会话
   * 销毁；finalize 不解禁。
   */
  expiredInstances: Map<TopicHistoryUnit['domain'], Set<string>>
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

/** W5 全局定稿请求判别（零领域写；enqueue 路由到 commandQueue）。 */
export function isFinalizeRequest(
  request: TopicHistoryRequest
): request is Extract<TopicHistoryRequest, { finalize: unknown }> {
  return 'finalize' in request
}

export function requestCommand(request: TopicHistoryRequest): string {
  if (isForwardRequest(request)) return request.unit.command
  if (isReconcileRequest(request)) return request.reconcile.kind
  if (isFinalizeRequest(request)) return request.finalize.kind
  return request.direction
}

export function requestUnitId(request: TopicHistoryRequest): string {
  if (isForwardRequest(request)) return request.unit.unitId
  if (isReconcileRequest(request)) return request.reconcile.relatedUnitId
  if (isFinalizeRequest(request)) return ''
  return request.expectedUnitId
}

/**
 * [T6.3-B] 顶层来源 C 的深拷贝（冻结形状——同号 cloneRequest 冻结来源与身份，
 * canonical 等值区分不同来源；调用方后改原对象不串账本）。TS 生产请求必带
 * source；运行时缺省（未迁移合成夹具）保持键缺席，不产生 undefined 幽灵键。
 */
function cloneSource(source: FolderContext): FolderContext | undefined {
  return source === undefined ? undefined : Object.freeze({ ...source })
}

export function cloneRequest(request: TopicHistoryRequest): TopicHistoryRequest {
  if (isForwardRequest(request)) {
    return {
      requestId: request.requestId,
      unit: freezeTopicHistoryUnit(request.unit),
      // W7d/R3-补编：来源实例身份随冻结载荷携带（同号同载荷比较与 admit/结算
      // 登记都读克隆件；运行时缺省成员不落键——不产生 undefined 幽灵键）
      ...(request.originInstance === undefined ? {} : { originInstance: request.originInstance }),
      // [T6.3-B] 顶层来源 C 随冻结载荷深拷贝（canonical 等值区分来源）
      ...(request.source === undefined ? {} : { source: cloneSource(request.source) })
    } as TopicHistoryForwardRequest
  }
  if (isReconcileRequest(request)) {
    return {
      requestId: request.requestId,
      // [T6.3-B] 和解信封的来源实例与顶层来源 C 同规则冻结
      ...(request.originInstance === undefined ? {} : { originInstance: request.originInstance }),
      ...(request.source === undefined ? {} : { source: cloneSource(request.source) }),
      reconcile: {
        ...request.reconcile,
        ...(request.reconcile.remount === undefined ? {} : {
          remount: {
            ...request.reconcile.remount,
            unit: freezeTopicHistoryUnit(request.reconcile.remount.unit)
          }
        })
      }
    } as TopicHistoryReconcileRequest
  }
  if (isFinalizeRequest(request)) {
    return Object.freeze({
      requestId: request.requestId,
      source: Object.freeze({ ...request.source }),
      finalize: Object.freeze({ ...request.finalize })
    })
  }
  return {
    ...request,
    ...(request.source === undefined ? {} : { source: cloneSource(request.source) })
  } as TopicHistoryReverseRequest
}
