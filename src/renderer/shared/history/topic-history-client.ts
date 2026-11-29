/**
 * W2 隔离课题历史客户端。复用 W1 只读投影管理代际、版本与连续确认；
 * 请求号在分配意图时立即消费，拒绝也可用同号同载荷重试。
 */
import { HISTORY_ISOLATION_BUILD } from '../../../shared/history/isolation-build'
import {
  readerAnnotationCreateChangeSchema,
  readerAnnotationDeleteChangeSchema,
  readerAnnotationCommentSaveChangeSchema
} from '../../../shared/history/reader-topic-contract'
import type { LineageNodeMove } from '../../../shared/history/lineage-topic-contract'
import type { Annotation, AnnotationInput } from '../../../shared/models/annotation'
import {
  topicHistorySnapshotSchema,
  topicHistoryStartResSchema,
  type TopicHistoryIpcUnit
} from '../../../shared/history/topic-isolation-surface'
import type { TopicHistoryRequest, TopicHistorySnapshot, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { unwrap } from '../../api/client'
import { currentReaderHistoryBackend } from './reader-history-backend'
import { TopicHistoryProjection } from './topic-history-projection'

export type TopicHistoryFailureReason = 'unavailable' | 'empty' | 'busy' | 'rejected' | 'failed' | 'stale'
export type TopicAnnotationCreateOutcome =
  | { done: true; annotation: Annotation | null }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }
export type TopicHistoryOpOutcome =
  | { done: true; apply: { type: 'none' } | { type: 'remove'; id: string } | { type: 'upsert'; annotation: Annotation } }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }
export type TopicHistoryUnitOutcome =
  | { done: true; response: SubmitResponse }
  | { done: false; reason: 'empty' | 'stale' | 'rejected' | 'failed'; detail?: string }

interface ClientState {
  generation: string
  workspaceId: string
  nextRequestId: number
  projection: TopicHistoryProjection
}
export type { ClientState as TopicHistoryClientState }

let state: ClientState | null = null
let startFlight: Promise<ClientState> | null = null

export function topicHistoryIsolationActive(): boolean {
  return HISTORY_ISOLATION_BUILD && window.apiHistoryIsolation !== undefined && currentReaderHistoryBackend() !== 'off'
}

export function resetTopicHistoryClientForTests(): void {
  state = null
  startFlight = null
}

/** W4 客户端共用：隔离桥可用性门（不可用抛错，行为面单源=本件）。 */
export function api() {
  if (!topicHistoryIsolationActive() || window.apiHistoryIsolation === undefined) {
    throw new Error('课题历史隔离传输不可用')
  }
  return window.apiHistoryIsolation
}

function bindSnapshot(workspaceId: string, snapshot: TopicHistorySnapshot): ClientState {
  if (state !== null) {
    if (state.generation !== snapshot.generation || state.workspaceId !== workspaceId) {
      throw new Error('课题历史会话已绑定，禁止重绑')
    }
    state.projection.refresh(snapshot)
    return state
  }
  if (snapshot.status !== 'active') throw new Error('课题历史会话不可用')
  const projection = new TopicHistoryProjection()
  projection.rebind(snapshot)
  state = { generation: snapshot.generation, workspaceId, nextRequestId: 1, projection }
  return state
}

/** start 只绑定当前代；并发调用共享同一单飞，不产生第二代绑定。 */
export async function ensureTopicHistorySession(): Promise<ClientState> {
  if (state !== null) return state
  if (startFlight === null) {
    startFlight = (async () => {
      const started = topicHistoryStartResSchema.parse(await unwrap(api().start()))
      return bindSnapshot(started.workspaceId, started.snapshot)
    })()
  }
  try {
    return await startFlight
  } catch (error) {
    startFlight = null
    throw error
  }
}

async function syncSnapshot(): Promise<ClientState> {
  const session = await ensureTopicHistorySession()
  const snapshot = topicHistorySnapshotSchema.parse(await unwrap(api().snapshot({ generation: session.generation })))
  if (snapshot.generation !== session.generation) throw new Error('课题历史代际已变化')
  session.projection.refresh(snapshot)
  return session
}

function failure(reason: TopicHistoryFailureReason, detail?: string) {
  return { done: false as const, reason, ...(detail === undefined ? {} : { detail }) }
}

type SubmitResponse = Extract<Awaited<ReturnType<ReturnType<typeof api>['submit']>>, { ok: true }>['data']
export type { SubmitResponse as TopicHistorySubmitResponseData }

/** W4 客户端共用：响应观察与连续确认水位（行为面单源=本件）。 */
export async function observeAndRefresh(session: ClientState, response: SubmitResponse): Promise<void> {
  session.projection.observeResponse({
    requestId: response.requestId,
    generation: response.generation,
    currentGeneration: response.currentGeneration,
    currentVersion: response.currentVersion,
    status: response.status,
    ...(response.reason === undefined ? {} : { reason: response.reason }),
    ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion }),
    ...(response.unrecorded === undefined ? {} : { unrecorded: response.unrecorded })
  })
  const current = session.projection.snapshot
  if (
    response.currentGeneration === session.generation &&
    current !== null &&
    response.currentVersion > current.version
  ) {
    const snapshot = topicHistorySnapshotSchema.parse(
      await unwrap(api().snapshot({ generation: session.generation }))
    )
    session.projection.refresh(snapshot)
  }
}

/** 已观察终态的最大连续水位确认；缺口保留在既有账本等待补齐。 */
export async function acknowledgeReady(session: ClientState): Promise<boolean> {
  const requestId = session.projection.continuousAcknowledgementRequestId()
  if (requestId === null) return true
  const ack = await unwrap(api().acknowledge({ generation: session.generation, requestId }))
  if (!ack.ok) return false
  return session.projection.acknowledgeThrough(requestId)
}

function createFromUnit(unit: TopicHistoryUnit | undefined): Annotation | null {
  if (unit === undefined) return null
  const parsed = readerAnnotationCreateChangeSchema.safeParse(unit.forward)
  return parsed.success && parsed.data.annotation !== null ? parsed.data.annotation : null
}

function removeIdFromUnit(unit: TopicHistoryUnit | undefined): string | null {
  if (unit === undefined) return null
  const parsed = readerAnnotationDeleteChangeSchema.safeParse(unit.inverse.undo)
  return parsed.success ? parsed.data.annotationId : null
}

/** 分配请求号即冻结正向载荷；后续同号重试必须复用返回请求。 */
export async function prepareTopicAnnotationCreate(input: {
  workspaceId: string
  paperId: string
  annotation: AnnotationInput
}): Promise<{ done: true; prepared: PreparedTopicAnnotationCreate } | { done: false; reason: TopicHistoryFailureReason; detail?: string }> {
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== input.workspaceId) return failure('stale')
  const requestId = session.nextRequestId
  session.nextRequestId += 1
  const unit: TopicHistoryIpcUnit = {
    unitId: crypto.randomUUID(),
    domain: 'reader',
    scopeId: [input.paperId],
    command: 'annotation-create',
    forward: {
      kind: 'annotation-create',
      workspaceId: input.workspaceId,
      paperId: input.paperId,
      input: input.annotation
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  return {
    done: true,
    prepared: {
      session,
      request: { generation: session.generation, request: { requestId, unit } },
      unitId: unit.unitId
    }
  }
}

export interface PreparedTopicAnnotationCreate {
  session: ClientState
  request: { generation: string; request: TopicHistoryRequest }
  unitId: string
}

export async function submitPreparedTopicAnnotationCreate(
  prepared: PreparedTopicAnnotationCreate
): Promise<TopicAnnotationCreateOutcome> {
  const response = await unwrap(api().submit(prepared.request))
  await observeAndRefresh(prepared.session, response).catch(() => undefined)
  if (response.currentGeneration !== prepared.session.generation) return failure('stale')
  const confirmationOk = await acknowledgeReady(prepared.session).catch(() => false)
  if (response.status !== 'committed') {
    const reason: TopicHistoryFailureReason =
      response.status === 'stale' || response.status === 'cancelled' ? 'stale' :
      response.status === 'rejected' || response.status === 'no_change' ? 'rejected' : 'failed'
    return failure(reason, response.reason)
  }
  const snapshot = prepared.session.projection.snapshot
  // 已知更晚端态优先；原提交仍结算确认，但不得复活已撤销实体。
  const newer = snapshot !== null && snapshot.version > (response.committedVersion ?? response.currentVersion)
  const unit = newer ? snapshot.past.find((candidate) => candidate.unitId === prepared.unitId)
    : response.settledUnit ?? snapshot?.past.find((candidate) => candidate.unitId === prepared.unitId)
  if (newer && unit === undefined) return { done: true, annotation: null }
  const annotation = createFromUnit(unit)
  if (annotation === null) return failure('stale')
  void confirmationOk
  return { done: true, annotation }
}

export interface PreparedTopicHistoryReverse {
  session: ClientState
  request: { generation: string; request: TopicHistoryRequest }
  selected: TopicHistoryUnit
}

/**
 * W4：已分配而不再提交的请求按原冻结载荷登记已取消终态（零业务写）。
 * W4-RR1：取消与 committed/no_change/rejected 同为终态——按请求 ID 观察实际终
 * 态后并入连续确认水位推进（观察→acknowledgeReady）；unknown/result_unknown/
 * unrecorded 不入投影账本（不得把未知、未登记或失败伪记为已取消，结果未知待
 * 业务真实终态补齐）。返回是否登记为已取消终态。
 */
export async function cancelTopicHistoryRequest(prepared: {
  session: ClientState
  request: { generation: string; request: TopicHistoryRequest }
}): Promise<boolean> {
  const response = await unwrap(api().cancel(prepared.request as Parameters<ReturnType<typeof api>['cancel']>[0]))
  if (response.status !== 'result_unknown' && !response.unrecorded) {
    prepared.session.projection.observeResponse({
      requestId: response.requestId,
      generation: response.generation,
      currentGeneration: response.currentGeneration,
      currentVersion: response.currentVersion,
      status: response.status,
      ...(response.reason === undefined ? {} : { reason: response.reason }),
      ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion })
    })
    await acknowledgeReady(prepared.session).catch(() => false)
  }
  return response.status === 'cancelled'
}

/** 逆向必须在入篇链前取投影顶并冻结版本；拒绝也保留同号重试能力。 */
export async function prepareTopicHistoryReverse(input: {
  workspaceId: string
  paperId: string
  direction: 'undo' | 'redo'
}): Promise<{ done: true; prepared: PreparedTopicHistoryReverse } | { done: false; reason: TopicHistoryFailureReason; detail?: string }> {
  const session = await syncSnapshot()
  if (session.workspaceId !== input.workspaceId) return failure('stale')
  const snapshot = session.projection.snapshot
  if (snapshot === null) return failure('stale')
  const undoTop = input.direction === 'undo' ? session.projection.nextUndo() : null
  const selected = input.direction === 'undo' ? undoTop : snapshot.future.at(0)
  if (selected === null || selected === undefined || selected.domain !== 'reader' || selected.scopeId[0] !== input.paperId) {
    return failure('empty')
  }
  const requestId = session.nextRequestId
  session.nextRequestId += 1
  const request: TopicHistoryRequest = {
    requestId,
    direction: input.direction,
    expectedUnitId: selected.unitId,
    expectedHistoryVersion: snapshot.version
  }
  return { done: true, prepared: { session, request: { generation: session.generation, request }, selected } }
}

export async function submitPreparedTopicHistoryReverse(prepared: PreparedTopicHistoryReverse): Promise<TopicHistoryOpOutcome> {
  const response = await unwrap(api().submit(prepared.request))
  await observeAndRefresh(prepared.session, response).catch(() => undefined)
  if (response.currentGeneration !== prepared.session.generation) return failure('stale')
  const confirmationOk = await acknowledgeReady(prepared.session).catch(() => false)
  if (response.status !== 'committed') {
    const reason: TopicHistoryFailureReason =
      response.status === 'stale' || response.status === 'cancelled' ? 'stale' :
      response.status === 'rejected' || response.status === 'no_change' ? 'rejected' : 'failed'
    return failure(reason, response.reason)
  }
  const snapshot = prepared.session.projection.snapshot
  const request = prepared.request.request
  if (!('direction' in request)) return failure('stale')
  const direction = request.direction
  const settled = response.settledUnit ?? (
    direction === 'undo'
      ? snapshot?.future.find((candidate) => candidate.unitId === prepared.selected.unitId)
      : snapshot?.past.find((candidate) => candidate.unitId === prepared.selected.unitId))
  // W4：comment 保存单元的逆向按结算载荷更新原 tab（撤销回前值行、重做写后值
  // 行；重建重映射后的最新载荷优先），入口成功返回并可从实际顶继续推进。
  const commentUnit = settled !== undefined && settled.command === 'annotation-comment-save'
    ? settled
    : (direction === 'undo'
        ? snapshot?.future.find((candidate) => candidate.unitId === prepared.selected.unitId && candidate.command === 'annotation-comment-save')
        : snapshot?.past.find((candidate) => candidate.unitId === prepared.selected.unitId && candidate.command === 'annotation-comment-save'))
  if (commentUnit !== undefined) {
    const change = readerAnnotationCommentSaveChangeSchema.safeParse(commentUnit.forward)
    if (!change.success) return failure('stale')
    void confirmationOk
    return {
      done: true,
      apply: { type: 'upsert', annotation: direction === 'undo' ? change.data.before : change.data.after }
    }
  }
  if (direction === 'undo') {
    const id = removeIdFromUnit(prepared.selected)
    if (id === null) return failure('stale')
    void confirmationOk
    return { done: true, apply: { type: 'remove', id } }
  }
  const newer = snapshot !== null && snapshot.version > (response.committedVersion ?? response.currentVersion)
  const current = newer ? snapshot.past.find((candidate) => candidate.unitId === prepared.selected.unitId) : settled
  if (newer && current === undefined) return { done: true, apply: { type: 'none' } }
  const annotation = createFromUnit(current)
  if (annotation === null) return failure('stale')
  void confirmationOk
  return { done: true, apply: { type: 'upsert', annotation } }
}

/** W3 与 reader 共用请求序号、投影及连续确认；请求号留给图链内实际提交。 */
export interface FrozenTopicNodeMove {
  change: LineageNodeMove
  session: ClientState
  request?: { generation: string; request: TopicHistoryRequest }
}

export type PreparedTopicNodeMove =
  | { done: true; prepared: FrozenTopicNodeMove }
  | { done: false; reason: 'stale'; detail?: string }

export async function prepareTopicNodeMove(change: LineageNodeMove): Promise<PreparedTopicNodeMove> {
  const frozen = structuredClone(change)
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.workspaceId) return { done: false, reason: 'stale' }
  return { done: true, prepared: { change: frozen, session } }
}

export async function submitPreparedTopicNodeMove(
  prepared: FrozenTopicNodeMove
): Promise<TopicHistoryUnitOutcome> {
  const session = prepared.session
  const request = prepared.request ?? {
    generation: session.generation,
    request: {
      requestId: session.nextRequestId++,
      unit: {
        unitId: crypto.randomUUID(),
        domain: 'lineage',
        command: 'node-move',
        scopeId: [prepared.change.folderId],
        forward: structuredClone(prepared.change),
        inverse: {
          undo: structuredClone(prepared.change),
          redo: structuredClone(prepared.change)
        }
      } satisfies TopicHistoryUnit
    }
  }
  prepared.request = request
  const response = await unwrap(api().submit(request))
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) return { done: false, reason: 'stale' }
  const confirmationOk = await acknowledgeReady(session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed' || response.status === 'no_change') return { done: true, response }
  return {
    done: false,
    reason: response.status === 'stale' || response.status === 'cancelled'
      ? 'stale'
      : response.status === 'rejected' ? 'rejected' : 'failed',
    ...(response.reason === undefined ? {} : { detail: response.reason })
  }
}

export interface PreparedTopicHistoryUnitReverse {
  session: ClientState
  direction: 'undo' | 'redo'
  domain: TopicHistoryUnit['domain']
  scopeId: string
  expectedUnitId: string
  expectedHistoryVersion: number
  selected: TopicHistoryUnit
  request?: { generation: string; request: TopicHistoryRequest }
}

export type PreparedTopicHistoryUnitResult =
  | { done: true; prepared: PreparedTopicHistoryUnitReverse }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }

/** 逆向先取权威投影顶；scope 相同且身份版本冻结后，才允许进入领域链。 */
export async function prepareTopicHistoryUnitReverse(input: {
  workspaceId: string
  domain: TopicHistoryUnit['domain']
  scopeId: string
  direction: 'undo' | 'redo'
}): Promise<PreparedTopicHistoryUnitResult> {
  const session = await syncSnapshot()
  if (session.workspaceId !== input.workspaceId) return failure('stale')
  const snapshot = session.projection.snapshot
  if (snapshot === null) return failure('stale')
  const selected = input.direction === 'undo' ? session.projection.nextUndo() : snapshot.future.at(0)
  if (selected === null || selected === undefined || selected.domain !== input.domain ||
      selected.scopeId.length !== 1 || selected.scopeId[0] !== input.scopeId) {
    return failure('empty')
  }
  return {
    done: true,
    prepared: {
      session,
      direction: input.direction,
      domain: input.domain,
      scopeId: input.scopeId,
      expectedUnitId: selected.unitId,
      expectedHistoryVersion: snapshot.version,
      selected: structuredClone(selected)
    }
  }
}

export async function submitPreparedTopicHistoryUnitReverse(
  prepared: PreparedTopicHistoryUnitReverse
): Promise<TopicHistoryUnitOutcome> {
  const request = prepared.request ?? {
    generation: prepared.session.generation,
    request: {
      requestId: prepared.session.nextRequestId++,
      direction: prepared.direction,
      expectedUnitId: prepared.expectedUnitId,
      expectedHistoryVersion: prepared.expectedHistoryVersion
    } satisfies TopicHistoryRequest
  }
  prepared.request = request
  const response = await unwrap(api().submit(request))
  await observeAndRefresh(prepared.session, response).catch(() => undefined)
  if (response.currentGeneration !== prepared.session.generation) return { done: false, reason: 'stale' }
  const confirmationOk = await acknowledgeReady(prepared.session).catch(() => false)
  void confirmationOk
  if (response.status === 'committed' || response.status === 'no_change') return { done: true, response }
  return {
    done: false,
    reason: response.status === 'stale' || response.status === 'cancelled'
      ? 'stale'
      : response.status === 'rejected' ? 'rejected' : 'failed',
    ...(response.reason === undefined ? {} : { detail: response.reason })
  }
}
