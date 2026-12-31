/**
 * W9③ 隔离课题历史的批注独立删除客户端（冻结/判读分件——plan §6 预算行「批注
 * 删除分新件」）。请求号沿 W2/W4 先例在边界 prepare 段分配，重试键=请求号+冻结
 * 载荷（同号同载荷共享一次执行及终态）；响应观察与连续确认复用 topic-history-
 * client 单源。正向载荷携带冻结整行 expected（main 事务内严格比对非空实读行、
 * 删后核缺席）；响应只判终态——回显/墓碑/代际失效由调用面按原实例处理。
 */
import type { Annotation } from '../../../shared/models/annotation'
import type { TopicHistoryIpcUnit } from '../../../shared/history/topic-isolation-surface'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { unwrap } from '../../api/client'
import { currentRendererHistorySource } from './renderer-history-source'
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api,
  ensureTopicHistorySession,
  failure,
  observeAndRefresh,
  type TopicHistoryClientState,
  type TopicHistoryFailureReason,
  type TopicHistorySubmitResponseData
} from './topic-history-client'

export interface PreparedTopicAnnotationDelete {
  session: TopicHistoryClientState
  request: { generation: string; request: TopicHistoryRequest }
  unitId: string
}

export type TopicAnnotationDeleteOutcome =
  | { done: true; status: 'committed'; unit?: TopicHistoryUnit; committedVersion?: number }
  // reason='unknown'（[W9③-B3 返工]）：双 transport 失败=结果未知，不是明确失败
  // ——保原号（prepared 经 retainUnknown 保留），后续同目标删除只重用原请求核账
  | { done: false; reason: TopicHistoryFailureReason | 'unknown'; detail?: string }

/**
 * [W9③-B3 返工] 结果未知的原号保留面（按标注 id 单槽）。统一状态机「已派发→
 * 传输丢失：客户端为结果未知，不是写失败——保原号、冻结值、代际和 owner；同号
 * 向原会话核账；确证终态后释放」。unknown 终态保留 prepared；后续同目标删除
 * 只重用原请求（同号同载荷核账——已提交则共享原终态零二次落库），明确终态后
 * 释放。tab 实例/工作区已换代时不复用（旧请求随边界失效——释放走全新冻结）。
 */
const retainedUnknown = new Map<string, PreparedTopicAnnotationDelete>()

export function retainUnknownTopicAnnotationDelete(annotationId: string, prepared: PreparedTopicAnnotationDelete): void {
  retainedUnknown.set(annotationId, prepared)
}

export function peekRetainedTopicAnnotationDelete(annotationId: string): PreparedTopicAnnotationDelete | null {
  return retainedUnknown.get(annotationId) ?? null
}

export function releaseRetainedTopicAnnotationDelete(annotationId: string): void {
  retainedUnknown.delete(annotationId)
}

/** 测试复位（进程级单槽——各测试件 afterEach 清） */
export function resetRetainedTopicAnnotationDeletesForTests(): void {
  retainedUnknown.clear()
}

/**
 * 分配请求号即冻结独立删除载荷（expected=冻结整行——删除发起前的实读快照）；
 * 后续同号重试必须复用返回请求。
 * [T6.3-B] 接纳刻冻结已核实的活动夹上下文（第一次等待之前）；缺失=取号前拒绝。
 */
export async function prepareTopicAnnotationDelete(input: {
  workspaceId: string
  paperId: string
  annotationId: string
  /** 冻结整行 expected（W9③ 矩阵③——main 事务内核指纹，updatedAt 独立刷新不参与）。 */
  row: Annotation
  /** W7d/R3-补编：意图创建时绑定的来源实例（TabState.instanceId；strict 必填）。 */
  originInstance: string
}): Promise<{ done: true; prepared: PreparedTopicAnnotationDelete } | { done: false; reason: TopicHistoryFailureReason; detail?: string }> {
  const source = currentRendererHistorySource()
  if (source === null) return failure('unavailable', 'history-source-missing')
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== input.workspaceId) return failure('stale')
  const requestId = allocateTopicHistoryRequestId(session)
  const unit: TopicHistoryIpcUnit = {
    unitId: crypto.randomUUID(),
    domain: 'reader',
    scopeId: [input.paperId],
    command: 'annotation-delete',
    forward: {
      kind: 'annotation-delete',
      workspaceId: input.workspaceId,
      paperId: input.paperId,
      annotationId: input.annotationId,
      annotation: structuredClone(input.row)
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  return {
    done: true,
    prepared: {
      session,
      request: { generation: session.generation, request: { requestId, unit, originInstance: input.originInstance, source } },
      unitId: unit.unitId
    }
  }
}

/**
 * 提交已准备的独立删除；传输失败沿 W1 惯例（按 ID 核账）同号同载荷重试一次——
 * 先次已执行则共享终态（只结算一次），未到达则本次执行；两次均传输失败=结果
 * 未知（保原号，不伪记终态）。
 */
export async function submitPreparedTopicAnnotationDelete(
  prepared: PreparedTopicAnnotationDelete
): Promise<TopicAnnotationDeleteOutcome> {
  let response: TopicHistorySubmitResponseData
  try {
    response = await unwrap(api().submit(prepared.request))
  } catch {
    try {
      response = await unwrap(api().submit(prepared.request))
    } catch {
      // [W9③-B3 返工] 双 transport 失败=结果未知（单列终态）——不折成普通 failed
      // （原缺陷：折入 failed 后 flow 走明确失败补偿且回补草稿释放 prepared，
      // 下一次手势以新号重发普通删除，破坏结果未知保原号核账）
      return { done: false, reason: 'unknown' }
    }
  }
  await observeAndRefresh(prepared.session, response).catch(() => undefined)
  if (response.currentGeneration !== prepared.session.generation) return failure('stale')
  await acknowledgeReady(prepared.session).catch(() => false)
  if (response.status === 'committed') {
    return {
      done: true,
      status: 'committed',
      ...(response.settledUnit === undefined ? {} : { unit: response.settledUnit }),
      ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion })
    }
  }
  const reason: TopicHistoryFailureReason =
    response.status === 'stale' || response.status === 'cancelled' ? 'stale' :
    response.status === 'rejected' ? 'rejected' : 'failed'
  return { done: false, reason, ...(response.reason === undefined ? {} : { detail: response.reason }) }
}
