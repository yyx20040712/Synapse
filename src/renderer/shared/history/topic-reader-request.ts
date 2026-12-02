/**
 * W7 返工 F8：课题历史请求构建件（自 topic-history-client 迁出——原「分配请
 * 求号即冻结载荷」命令构造块及其注释；行为逐位一致，本体只留传输/观察/确认
 * 与结算判读）。prepare 族共享的会话绑定/权威投影同步/请求号分配/失败折叠
 * 单源仍在 topic-history-client（函数声明式导出——模块环为声明期已初始化的
 * 函数引用，运行时零 TDZ 面）。
 * W8/S3：reader 逆变的「读顶+构造」拆为共享构造核心——原 prepareTopicHistory
 * Reverse 指名入口与键盘变体 prepareTopicHistoryReverseFromTop 共用；变体只
 * 消费上游已冻结的顶描述符，不重读顶。
 */
import type { LineageNodeMove } from '../../../shared/history/lineage-topic-contract'
import type { AnnotationInput } from '../../../shared/models/annotation'
import type { TopicHistoryIpcUnit } from '../../../shared/history/topic-isolation-surface'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { FrozenReverseTop } from './topic-reverse-top'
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

/**
 * W8/S3：W2 指名入口与键盘变体共享的构造核心——占号即冻结 expectedUnitId/
 * expectedHistoryVersion/originInstance；后续同号重试必须复用返回请求。
 */
function buildPreparedTopicHistoryReverse(input: {
  session: TopicHistoryClientState
  direction: 'undo' | 'redo'
  selected: TopicHistoryUnit
  expectedHistoryVersion: number
  originInstance: string
}): { done: true; prepared: PreparedTopicHistoryReverse } {
  const requestId = allocateTopicHistoryRequestId(input.session)
  const request: TopicHistoryRequest = {
    requestId,
    direction: input.direction,
    expectedUnitId: input.selected.unitId,
    expectedHistoryVersion: input.expectedHistoryVersion,
    originInstance: input.originInstance
  }
  return {
    done: true,
    prepared: { session: input.session, request: { generation: input.session.generation, request }, selected: input.selected }
  }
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
  return buildPreparedTopicHistoryReverse({
    session,
    direction: input.direction,
    selected,
    expectedHistoryVersion: snapshot.version,
    originInstance: input.originInstance
  })
}

/**
 * W8/S3：键盘全局命令的 reader 逆转变体——上游已冻结顶描述符（共享读顶一次
 * syncSnapshot 的单读结果，见 topic-reverse-top），本变体不得再读顶/重同步；
 * 直接复用同一构造核心冻结 expectedUnitId/expectedHistoryVersion/originInstance
 * 并占号。只允许 reader、单元素有效 scope；paperId 从 top.selected.scopeId[0]
 * 取。上层选择与 prepare 之间另一域推进时仍以冻结旧 id/版本提交——冲突由
 * main 的 history-top-conflict 拒绝，不产生替换请求。
 */
export async function prepareTopicHistoryReverseFromTop(input: {
  workspaceId: string
  top: FrozenReverseTop
  originInstance: string
}): Promise<{ done: true; prepared: PreparedTopicHistoryReverse } | { done: false; reason: TopicHistoryFailureReason; detail?: string }> {
  const { session, direction, selected, version } = input.top
  if (session.workspaceId !== input.workspaceId) return failure('stale')
  if (selected.domain !== 'reader' || selected.scopeId.length !== 1) return failure('empty')
  return buildPreparedTopicHistoryReverse({
    session,
    direction,
    selected,
    expectedHistoryVersion: version,
    originInstance: input.originInstance
  })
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
  /**
   * W8/S2：已冻结顶描述符（readTopicReverseTop 单读结果，见 topic-reverse-top）。
   * 有它不 restack、不另读一次顶——上层选择与 prepare 间栈推进时仍以冻结旧
   * id/版本提交，冲突由 main 的 history-top-conflict 拒绝；W3 无参数仍自行 sync
   * （原路径行为逐位不变）。domain+单项 scope+scopeId===调用方传入 scopeId 是
   * 唯一所属图判断：错图立即 empty，不占请求号、不查较深层。
   */
  top?: FrozenReverseTop
}): Promise<PreparedTopicHistoryUnitResult> {
  const frozen = input.top
  let session: TopicHistoryClientState
  let selected: TopicHistoryUnit
  let version: number
  if (frozen !== undefined) {
    session = frozen.session
    selected = frozen.selected
    version = frozen.version
  } else {
    session = await syncSnapshot()
    if (session.workspaceId !== input.workspaceId) return failure('stale')
    const snapshot = session.projection.snapshot
    if (snapshot === null) return failure('stale')
    const next = input.direction === 'undo' ? session.projection.nextUndo() : snapshot.future.at(0)
    if (next === null || next === undefined) return failure('empty')
    selected = next
    version = snapshot.version
  }
  if (session.workspaceId !== input.workspaceId) return failure('stale')
  if (selected.domain !== input.domain || selected.scopeId.length !== 1 || selected.scopeId[0] !== input.scopeId) {
    return failure('empty')
  }
  return {
    done: true,
    prepared: {
      session,
      direction: frozen !== undefined ? frozen.direction : input.direction,
      domain: input.domain,
      scopeId: input.scopeId,
      expectedUnitId: selected.unitId,
      expectedHistoryVersion: version,
      originInstance: input.originInstance,
      selected: structuredClone(selected)
    }
  }
}
