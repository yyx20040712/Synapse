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
import type { Annotation } from '../../../shared/models/annotation'
import {
  topicHistorySnapshotSchema,
  topicHistoryStartResSchema
} from '../../../shared/history/topic-isolation-surface'
import type { TopicHistoryRequest, TopicHistorySnapshot, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { annotationListResSchema } from '../../../shared/ipc/schemas'
import { unwrap } from '../../api/client'
import { currentReaderHistoryBackend } from './reader-history-backend'
import { TopicHistoryProjection } from './topic-history-projection'
// F5 残留（r4）：绑定安装新代时剪旧代作用域边界待确认条目（单点观察口；
// topic-scope-boundary 反向经本件取桥——函数级引用，运行期无初始化环）。
import { notifyTopicScopeBoundaryGenerationSwitch } from './topic-scope-boundary'
import {
  clearTopicFinalizeIntents,
  registerTopicFinalizeIntent,
  settleTopicFinalizeIntent
} from './topic-finalize-intent-registry'
import { peekTopicFinalizeBoundary } from './topic-finalize-boundary'

// W7 返工 F8：请求构建件（prepare 族与冻结对象类型，注释随迁）迁至
// topic-reader-request——本体只留传输/观察/确认与结算判读；此处薄接再导出
// （消费者 import 面零改动）。
export {
  prepareTopicAnnotationCreate,
  prepareTopicHistoryReverse,
  prepareTopicNodeMove,
  prepareTopicHistoryUnitReverse
} from './topic-reader-request'
export type {
  PreparedTopicAnnotationCreate,
  PreparedTopicHistoryReverse,
  FrozenTopicNodeMove,
  PreparedTopicNodeMove,
  PreparedTopicHistoryUnitReverse,
  PreparedTopicHistoryUnitResult
} from './topic-reader-request'
import type {
  PreparedTopicAnnotationCreate,
  PreparedTopicHistoryReverse,
  FrozenTopicNodeMove,
  PreparedTopicHistoryUnitReverse
} from './topic-reader-request'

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
  // W5：会话首次绑定=旧代意图随会话消亡（main newSession 已清账本，旧代不再可核账）
  clearTopicFinalizeIntents()
  // F5 残留（r4）：绑定安装新代=权威当前代切换观察口——丢弃严格更旧代的作用
  // 域边界待确认条目（代际剪枝单点；边界响应处理内不做代际剪枝，迟到终态只
  // 摘自身条目）。
  notifyTopicScopeBoundaryGenerationSwitch(snapshot.generation)
  state = { generation: snapshot.generation, workspaceId, nextRequestId: 1, projection }
  return state
}

/**
 * W5：请求号分配单点（全部课题历史请求号经此分配）。分配即登记在途意图；
 * settle 点=响应终态观察（observeAndRefresh）与取消核账
 * （cancelTopicHistoryRequest）——回显 bookkeeping 窗不在此等待，由全局定稿
 * 参与者的修订/IO 复核兜底（reader/lineage closeout 端口）。丢回执且未核账
 * 的号保持 pending（结果未知不得清）。
 */
export function allocateTopicHistoryRequestId(session: ClientState): number {
  const requestId = session.nextRequestId
  session.nextRequestId += 1
  registerTopicFinalizeIntent({ requestId, generation: session.generation })
  return requestId
}

/** W5 只读读面：当前绑定会话（未绑定=null）——定稿凭证谓词用，不改绑定。 */
export function peekTopicHistorySession(): ClientState | null {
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

/** W4/W3 逆向准备的权威投影同步（单一同步路径——topic-reader-request 共用）。 */
export async function syncSnapshot(): Promise<ClientState> {
  const session = await ensureTopicHistorySession()
  const snapshot = topicHistorySnapshotSchema.parse(await unwrap(api().snapshot({ generation: session.generation })))
  if (snapshot.generation !== session.generation) throw new Error('课题历史代际已变化')
  session.projection.refresh(snapshot)
  return session
}

/** W4/W3 逆向准备失败折叠（行为面单源——topic-reader-request 共用）。 */
export function failure(reason: TopicHistoryFailureReason, detail?: string) {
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
  // 投影重读是响应观察的尽力跟进（失败不反改业务终态——W5r2 审核 R2-P3：
  // 刷新异常不得使已获终态的意图永久残留假在途；刷新失败造成的水位落后由
  // main 侧严格确认水位门兜底，不阻塞本表释放）
  try {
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
  } catch {
    // 刷新失败——意图释放与业务终态判定不依赖投影重读成功
  }
  // 意图释放：响应携带实际终态且已观察即释放（result_unknown 只出现在取消
  // 响应，由 cancelTopicHistoryRequest 按核账结果判定释放时机——未获确认保留
  // 可核账路径）。确认（ack）失败的兜底=main 严格确认水位门拒绝定稿。
  settleTopicFinalizeIntent(response.requestId)
}

/** 已观察终态的最大连续水位确认；缺口保留在既有账本等待补齐。 */
export async function acknowledgeReady(session: ClientState): Promise<boolean> {
  const requestId = session.projection.continuousAcknowledgementRequestId()
  if (requestId === null) return true
  const ack = await unwrap(api().acknowledge({ generation: session.generation, requestId }))
  if (!ack.ok) return false
  return session.projection.acknowledgeThrough(requestId)
}

/**
 * W5r4（审核）：回显时点的当前权威业务行读取（main 权威行通道）——返回行=null
 * 行不存在（判空/none 不复活）。旧回执仅用于定位 annotationId 与触发回显；
 * 回显内容必须取验证后的当前权威行（正文、锚等全部字段均为当前值）。
 */
async function readAuthorityRow(
  paperId: string,
  annotationId: string | null
): Promise<Annotation | null> {
  if (annotationId === null) return null
  try {
    const res = await window.api.reader.listAnnotations({ paperId })
    if (!res.ok) return null
    const parsedRows = annotationListResSchema.safeParse(res.data)
    if (!parsedRows.success) return null
    return parsedRows.data.find((row) => row.id === annotationId) ?? null
  } catch {
    // 权威行读失败=无法确认行存在——保守判不存在（不复活）
    return null
  }
}

/** create 单元的批注 id（回显行核对键；comment-save 单元无此语义返回 null）。 */
function annotationIdOfCreateUnit(unit: TopicHistoryUnit | undefined): string | null {
  if (unit === undefined) return null
  const change = readerAnnotationCreateChangeSchema.safeParse(unit.forward)
  if (change.success && change.data.annotation !== null) return change.data.annotation.id
  const undo = readerAnnotationDeleteChangeSchema.safeParse(unit.inverse.undo)
  return undo.success ? undo.data.annotationId : null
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
    // W5r1（审核偏离 1）：取消核账完成（终态观察+确认尝试完毕）才释放意图；
    // result_unknown/unrecorded 保持 pending（结果未知不得清）。
    settleTopicFinalizeIntent(response.requestId)
  }
  return response.status === 'cancelled'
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
  if (newer && unit === undefined) {
    // W5r1（审核 #2）+W5r3（审核 R3-P1）：定稿边界判读按**当前权威业务行**——
    // 曾撤销事件集不是当前状态（撤销后重做行仍在）。回显时点读权威行：
    // 行存在=定稿过期的仍存行（settledUnit 回显）；行不存在=已撤销判空。
    // 无边界=已撤销实体（W2 语义——判空）。
    const boundary = peekTopicFinalizeBoundary(prepared.session.generation)
    if (
      boundary !== null &&
      (response.committedVersion ?? 0) <= boundary.sealedVersion
    ) {
      // W5r4：回显内容取验证后的当前权威行（正文/锚等全部字段=当前值）——
      // 旧回执载荷仅用于定位 annotationId 与触发回显
      const authorityRow = await readAuthorityRow(
        (response.settledUnit ?? unit)?.scopeId[0] ?? '',
        annotationIdOfCreateUnit(response.settledUnit ?? unit)
      )
      if (authorityRow !== null) return { done: true, annotation: authorityRow }
    }
    return { done: true, annotation: null }
  }
  const annotation = createFromUnit(unit)
  if (annotation === null) return failure('stale')
  void confirmationOk
  return { done: true, annotation }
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
  if (newer && current === undefined) {
    // W5r1（审核 #2）+W5r3（R3-P1 对照面）：redo 提交在定稿边界前——按**当前
    // 权威业务行**判读（撤销后重做的行仍在库必须回显）：行存在=settledUnit
    // 回显；行不存在=后续已撤销（判 none 不复活）；无边界=已撤销实体判 none。
    const boundary = peekTopicFinalizeBoundary(prepared.session.generation)
    if (
      boundary !== null &&
      (response.committedVersion ?? 0) <= boundary.sealedVersion &&
      settled !== undefined
    ) {
      // W5r4：upsert 内容取验证后的当前权威行（正文/锚等全部字段=当前值）——
      // 旧回执载荷仅用于定位 annotationId 与触发回显；实例或投影已更新时不得
      // 用旧载荷覆盖
      const authorityRow = await readAuthorityRow(
        settled.scopeId[0] ?? '',
        annotationIdOfCreateUnit(settled)
      )
      if (authorityRow !== null) return { done: true, apply: { type: 'upsert', annotation: authorityRow } }
    }
    return { done: true, apply: { type: 'none' } }
  }
  const annotation = createFromUnit(current)
  if (annotation === null) return failure('stale')
  void confirmationOk
  return { done: true, apply: { type: 'upsert', annotation } }
}

export async function submitPreparedTopicNodeMove(
  prepared: FrozenTopicNodeMove
): Promise<TopicHistoryUnitOutcome> {
  const session = prepared.session
  const request = prepared.request ?? {
    generation: session.generation,
    request: {
      requestId: allocateTopicHistoryRequestId(session),
      // W7c/R3-补编：来源实例身份随正向信封（strict 必填——main 结算面据此登
      // 记单元 sourceInstance，恢复替换边界按它等值匹配清除）
      originInstance: prepared.originInstance,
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

export async function submitPreparedTopicHistoryUnitReverse(
  prepared: PreparedTopicHistoryUnitReverse
): Promise<TopicHistoryUnitOutcome> {
  const request = prepared.request ?? {
    generation: prepared.session.generation,
    request: {
      requestId: allocateTopicHistoryRequestId(prepared.session),
      direction: prepared.direction,
      expectedUnitId: prepared.expectedUnitId,
      expectedHistoryVersion: prepared.expectedHistoryVersion,
      originInstance: prepared.originInstance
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
