/**
 * W4 隔离课题历史的批注 comment 保存与局部文本和解客户端。请求号沿 W2 先例
 * 在边界 prepare 段分配，重试键=请求号+冻结载荷（同号同载荷共享一次执行及终
 * 态）；响应观察与连续确认复用 topic-history-client 单源。
 */
import {
  readerAnnotationCommentSaveChangeSchema
} from '../../../shared/history/reader-topic-contract'
import type { Annotation } from '../../../shared/models/annotation'
import type { Note } from '../../../shared/models/note'
import {
  topicHistorySnapshotSchema,
  type TopicHistoryIpcReconcileOutcome,
  type TopicHistoryIpcUnit
} from '../../../shared/history/topic-isolation-surface'
import type {
  TopicHistoryRequest,
  TopicHistoryReconcileOutcome,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { unwrap } from '../../api/client'
import { observePreparingWrite } from '../navigation-input'
import { noteTopicTabInstanceId } from './note-topic-ports'
import { currentRendererHistorySource } from './renderer-history-source'
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api,
  ensureTopicHistorySession,
  observeAndRefresh,
  type TopicHistoryClientState,
  type TopicHistorySubmitResponseData
} from './topic-history-client'
import type { TopicHistoryFailureReason } from './topic-history-client'

export interface PreparedTopicAnnotationCommentSave {
  session: TopicHistoryClientState
  request: { generation: string; request: TopicHistoryRequest }
  unitId: string
}

export type TopicCommentSaveOutcome =
  | { done: true; status: 'committed'; row: Annotation | null; unit?: TopicHistoryUnit; committedVersion?: number }
  | { done: true; status: 'no_change'; row: null }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }

/**
 * 分配请求号即冻结 comment 保存载荷（before=冻结段实读行，after=before 仅替换
 * comment）；后续同号重试必须复用返回请求。
 */
export async function prepareTopicAnnotationCommentSave(input: {
  workspaceId: string
  paperId: string
  annotationId: string
  before: Annotation
  after: Annotation
  /** W7d/R3-补编：意图创建时绑定的来源实例（TabState.instanceId；strict 必填，
   *  main 结算面登记为单元 sourceInstance——截止集等值匹配的传输面）。 */
  originInstance: string
}): Promise<{ done: true; prepared: PreparedTopicAnnotationCommentSave } | { done: false; reason: TopicHistoryFailureReason; detail?: string }> {
  // [T6.3-B] 接纳刻冻结已核实的活动夹上下文（第一次等待之前）；缺失=取号前拒绝
  const source = currentRendererHistorySource()
  if (source === null) return { done: false, reason: 'unavailable', detail: 'history-source-missing' }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== input.workspaceId) return { done: false, reason: 'stale' }
  const requestId = allocateTopicHistoryRequestId(session)
  const unit: TopicHistoryIpcUnit = {
    unitId: crypto.randomUUID(),
    domain: 'reader',
    scopeId: [input.paperId],
    command: 'annotation-comment-save',
    forward: {
      kind: 'annotation-comment-save',
      workspaceId: input.workspaceId,
      paperId: input.paperId,
      annotationId: input.annotationId,
      before: structuredClone(input.before),
      after: structuredClone(input.after)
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

function failure(reason: TopicHistoryFailureReason, detail?: string): TopicCommentSaveOutcome {
  return { done: false, reason, ...(detail === undefined ? {} : { detail }) }
}

function committedRowFromResponse(response: TopicHistorySubmitResponseData, unitId: string): Annotation | null {
  const unit: TopicHistoryUnit | undefined = response.settledUnit
  if (unit === undefined || unit.unitId !== unitId) return null
  const parsed = readerAnnotationCommentSaveChangeSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data.after : null
}

/** 提交已准备的 comment 保存；提交面零写意图外不吞——失败按 reason 返回。 */
export async function submitPreparedTopicAnnotationCommentSave(
  prepared: PreparedTopicAnnotationCommentSave
): Promise<TopicCommentSaveOutcome> {
  const response = await unwrap(api().submit(prepared.request))
  await observeAndRefresh(prepared.session, response).catch(() => undefined)
  if (response.currentGeneration !== prepared.session.generation) return failure('stale')
  const confirmationOk = await acknowledgeReady(prepared.session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed') {
    return {
      done: true,
      status: 'committed',
      row: committedRowFromResponse(response, prepared.unitId),
      ...(response.settledUnit === undefined ? {} : { unit: response.settledUnit }),
      ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion })
    }
  }
  if (response.status === 'no_change') return { done: true, status: 'no_change', row: null }
  const reason: TopicHistoryFailureReason =
    response.status === 'stale' || response.status === 'cancelled' ? 'stale' :
    response.status === 'rejected' ? 'rejected' : 'failed'
  return failure(reason, response.reason)
}

export type TopicTextReconcileOutcome =
  | { done: true; reconcile: TopicHistoryReconcileOutcome; committedVersion?: number }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }

function toIpcOutcome(outcome: TopicHistoryReconcileOutcome): TopicHistoryIpcReconcileOutcome {
  return outcome as TopicHistoryIpcReconcileOutcome
}

/**
 * 提交局部文本和解命令（走协调器 commandQueue，零 SQL 写）。期望版本取提交
 * 时刻的权威投影版本；版本冲突刷新快照后以新请求号重试一次（幂等：移栈结果
 * 由协调器按单元现状裁决，重挂同号只插一次）。W9①：目标分型扩总评——
 * annotationId（批注）与 noteId（总评）恰居其一，缺填/双填拒绝。
 * [T6.3-B] 信封身份（顶层已核实活动夹上下文 + 真实来源实例）在派发入口同步
 * 读取并冻结：版本冲突重试换号不换身份（不改签）；缺失=第一次占号之前拒绝
 * （零占号零提交）。来源实例=该篇 tab 实例（组合端口，与正向信封同源——
 * main 核原件实例等值，跨实例不得移除/改指/重挂原件）。
 */
export function submitTopicTextLocalReconcile(input: Parameters<typeof reconcileText>[0]): Promise<TopicTextReconcileOutcome> {
  return observePreparingWrite(reconcileText(input))
}

async function reconcileText(input: {
  workspaceId: string
  paperId: string
  annotationId?: string
  noteId?: string
  relatedUnitId: string
  source: 'local-undo' | 'local-redo'
  actualEndRow: Annotation | Note
  remount?: {
    anchor: { side: 'past'; predecessorUnitId: string | null }
    unit: TopicHistoryUnit
  }
}): Promise<TopicTextReconcileOutcome> {
  const originInstance = noteTopicTabInstanceId(input.paperId)
  const folderSource = currentRendererHistorySource()
  if (originInstance === undefined || folderSource === null) {
    return {
      done: false,
      reason: 'unavailable',
      detail: originInstance === undefined ? 'history-origin-instance-missing' : 'history-source-missing'
    }
  }
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== input.workspaceId) return { done: false, reason: 'stale' }
  if ((input.annotationId === undefined) === (input.noteId === undefined)) {
    return { done: false, reason: 'rejected', detail: 'reconcile-target-ambiguous' }
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snapshot = session.projection.snapshot
    const expectedHistoryVersion = snapshot?.version ?? 0
    const requestId = allocateTopicHistoryRequestId(session)
    const request: TopicHistoryRequest = {
      requestId,
      originInstance,
      source: folderSource,
      reconcile: {
        kind: 'text-local-reconcile',
        workspaceId: input.workspaceId,
        paperId: input.paperId,
        ...(input.annotationId !== undefined
          ? { annotationId: input.annotationId }
          : { noteId: input.noteId ?? '' }),
        relatedUnitId: input.relatedUnitId,
        source: input.source,
        actualEndRow: structuredClone(input.actualEndRow),
        expectedHistoryVersion,
        ...(input.remount === undefined ? {} : {
          remount: {
            anchor: { ...input.remount.anchor },
            unit: structuredClone(input.remount.unit) as unknown as TopicHistoryIpcUnit
          }
        })
      }
    }
    const response = await unwrap(api().submit({ generation: session.generation, request }))
    await observeAndRefresh(session, response).catch(() => undefined)
    if (response.currentGeneration !== session.generation) return { done: false, reason: 'stale' }
    const confirmationOk = await acknowledgeReady(session).catch(() => false)
    void confirmationOk
    if (response.status === 'committed') {
      return {
        done: true,
        reconcile: toIpcOutcome(response.reconcile ?? { outcome: 'unchanged' }),
        ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion })
      }
    }
    if (response.status === 'no_change') {
      return { done: true, reconcile: toIpcOutcome(response.reconcile ?? { outcome: 'unchanged' }) }
    }
    const versionConflict = response.status === 'rejected' && response.reason === 'history-version-conflict'
    if (!versionConflict || attempt === 1) {
      const reason: TopicHistoryFailureReason =
        response.status === 'stale' || response.status === 'cancelled' ? 'stale' :
        response.status === 'rejected' ? 'rejected' : 'failed'
      return { done: false, reason, ...(response.reason === undefined ? {} : { detail: response.reason }) }
    }
    const refreshed = topicHistorySnapshotSchema.parse(
      await unwrap(api().snapshot({ generation: session.generation }))
    )
    if (refreshed.generation !== session.generation) return { done: false, reason: 'stale' }
    session.projection.refresh(refreshed)
  }
  return { done: false, reason: 'failed' }
}
