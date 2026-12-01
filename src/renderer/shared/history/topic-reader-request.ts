/**
 * W7 返工 F8：课题历史请求构建件（自 topic-history-client 迁出——原「分配请
 * 求号即冻结载荷」命令构造块及其注释；行为逐位一致，本体只留传输/观察/确认
 * 与结算判读）。prepare 族共享的会话绑定/权威投影同步/请求号分配/失败折叠
 * 单源仍在 topic-history-client（函数声明式导出——模块环为声明期已初始化的
 * 函数引用，运行时零 TDZ 面）。
 */
import type { LineageNodeMove } from '../../../shared/history/lineage-topic-contract'
import type { AnnotationInput } from '../../../shared/models/annotation'
import type { TopicHistoryIpcUnit } from '../../../shared/history/topic-isolation-surface'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import {
  allocateTopicHistoryRequestId,
  ensureTopicHistorySession,
  failure,
  syncSnapshot,
  type TopicHistoryClientState,
  type TopicHistoryFailureReason
} from './topic-history-client'

export type { TopicHistoryClientState }

/** 分配请求号即冻结正向载荷；后续同号重试必须复用返回请求。 */
export async function prepareTopicAnnotationCreate(input: {
  workspaceId: string
  paperId: string
  annotation: AnnotationInput
  /** W7d/R3-补编：意图创建时绑定的来源实例（TabState.instanceId；必填——
   *  strict schema 拒绝缺省，main 结算面登记为单元 sourceInstance）。 */
  originInstance: string
}): Promise<{ done: true; prepared: PreparedTopicAnnotationCreate } | { done: false; reason: TopicHistoryFailureReason; detail?: string }> {
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== input.workspaceId) return failure('stale')
  const requestId = allocateTopicHistoryRequestId(session)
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
      request: { generation: session.generation, request: { requestId, unit, originInstance: input.originInstance } },
      unitId: unit.unitId
    }
  }
}

export interface PreparedTopicAnnotationCreate {
  session: TopicHistoryClientState
  request: { generation: string; request: TopicHistoryRequest }
  unitId: string
}

export interface PreparedTopicHistoryReverse {
  session: TopicHistoryClientState
  request: { generation: string; request: TopicHistoryRequest }
  selected: TopicHistoryUnit
}

/** 逆向必须在入篇链前取投影顶并冻结版本；拒绝也保留同号重试能力。 */
export async function prepareTopicHistoryReverse(input: {
  workspaceId: string
  paperId: string
  direction: 'undo' | 'redo'
  /** W7d/R3-补编：意图创建时绑定的来源实例（TabState.instanceId；strict 必填）。 */
  originInstance: string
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
  const requestId = allocateTopicHistoryRequestId(session)
  const request: TopicHistoryRequest = {
    requestId,
    direction: input.direction,
    expectedUnitId: selected.unitId,
    expectedHistoryVersion: snapshot.version,
    originInstance: input.originInstance
  }
  return { done: true, prepared: { session, request: { generation: session.generation, request }, selected } }
}

/** W3 与 reader 共用请求序号、投影及连续确认；请求号留给图链内实际提交。 */
export interface FrozenTopicNodeMove {
  change: LineageNodeMove
  /** W7c/R3-补编：来源图会话身份（strict 必填——随冻结对象复用，同号同载荷）。 */
  originInstance: string
  session: TopicHistoryClientState
  request?: { generation: string; request: TopicHistoryRequest }
}

export type PreparedTopicNodeMove =
  | { done: true; prepared: FrozenTopicNodeMove }
  | { done: false; reason: 'stale'; detail?: string }

export async function prepareTopicNodeMove(change: LineageNodeMove, originInstance: string): Promise<PreparedTopicNodeMove> {
  const frozen = structuredClone(change)
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== frozen.workspaceId) return { done: false, reason: 'stale' }
  return { done: true, prepared: { change: frozen, originInstance, session } }
}

export interface PreparedTopicHistoryUnitReverse {
  session: TopicHistoryClientState
  direction: 'undo' | 'redo'
  domain: TopicHistoryUnit['domain']
  scopeId: string
  expectedUnitId: string
  expectedHistoryVersion: number
  /** W7d：逆向信封的来源实例身份（reader=tab 实例；lineage=图会话身份——
   *  strict schema 必填，随信封冻结携带）。 */
  originInstance: string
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
  /** W7d：意图创建时绑定的来源实例身份（strict 必填；lineage 传图会话身份）。 */
  originInstance: string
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
      originInstance: input.originInstance,
      selected: structuredClone(selected)
    }
  }
}
