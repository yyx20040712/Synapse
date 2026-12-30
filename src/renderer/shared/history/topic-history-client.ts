/**
 * W2 隔离课题历史客户端。复用 W1 只读投影管理代际、版本与连续确认；
 * 请求号在分配意图时立即消费，拒绝也可用同号同载荷重试。
 */
import type { Annotation } from '../../../shared/models/annotation'
import {
  topicHistorySnapshotSchema,
  topicHistoryStartResSchema
} from '../../../shared/history/topic-isolation-surface'
import type { TopicHistoryRequest, TopicHistorySnapshot } from '../../../shared/history/topic-contract'
import { unwrap } from '../../api/client'
import { TopicHistoryProjection } from './topic-history-projection'
// F5 残留（r4）：绑定安装新代时剪旧代作用域边界待确认条目（单点观察口；
// topic-scope-boundary 反向经本件取桥——函数级引用，运行期无初始化环）。
import { notifyTopicScopeBoundaryGenerationSwitch } from './topic-scope-boundary'
import {
  clearTopicFinalizeIntents,
  registerTopicFinalizeIntent,
  settleTopicFinalizeIntent
} from './topic-finalize-intent-registry'
// W11 片 E：权威快照成功刷新后的本地清理派发单点（关联域件经注册口消费）。
import { runTopicProjectionSweeps } from './topic-projection-sweep'
import { verifyEchoRow } from './topic-echo-row-verify'

// W7 返工 F8：请求构建件（prepare 族与冻结对象类型，注释随迁）迁至
// topic-reader-request——本体只留传输/观察/确认与结算判读；此处薄接再导出
// （消费者 import 面零改动）。
export {
  prepareTopicAnnotationCreate,
  prepareTopicHistoryReverseFromTop,
  prepareTopicHistoryUnitReverse
} from './topic-reader-request'
export type {
  PreparedTopicAnnotationCreate,
  PreparedTopicHistoryReverse,
  PreparedTopicHistoryUnitReverse,
  PreparedTopicHistoryUnitResult
} from './topic-reader-request'
// W8/S4：reader 逆写 detailed 判读出口再导出（执行体经本件取真实 status/定位
// 资格——整体 mock 本件的测试按出口面替换，判读本体不旁路）。isLocateEligible
// Commit 单源在 topic-locate-eligibility（W8 返工 r1：reader/lineage 两域共用
// 的无状态纯谓词模块——本件再导出保持既有 import 面零改动）。
export { submitPreparedTopicHistoryReverseDetailed } from './topic-reader-reverse-result'
export { isLocateEligibleCommit } from './topic-locate-eligibility'
export type { TopicHistoryReverseDetailedResult, TopicHistoryReverseApply } from './topic-reader-reverse-result'
import type {
  PreparedTopicAnnotationCreate,
  PreparedTopicHistoryReverse,
  PreparedTopicHistoryUnitReverse
} from './topic-reader-request'

// W8/S4：reader 逆写判读件（submitPreparedTopicHistoryReverseDetailed 及随附
// 注释迁 topic-reader-reverse-result——原导出薄适配，既有 W2 返回形态零改动；
// 函数级引用，运行期无初始化环）。仅新调用（reader 共享执行体）经 detailed 出口
// 取定位资格与 settledUnit/validated apply。
import { submitPreparedTopicHistoryReverseDetailed } from './topic-reader-reverse-result'
import type { TopicHistoryReverseApply } from './topic-reader-reverse-result'

export type TopicHistoryFailureReason = 'unavailable' | 'empty' | 'busy' | 'rejected' | 'failed' | 'stale'
export type TopicAnnotationCreateOutcome =
  | { done: true; annotation: Annotation | null }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }
export type TopicHistoryOpOutcome =
  | { done: true; apply: TopicHistoryReverseApply }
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

// W12-E2 01 批中性拆件＋02a 翻转：传输门迁 topic-history-transport、纯回显件
// 迁 topic-history-echo——此处原地再导出，既有 import 面零改动（行为与注释随
// 迁，见两新件头注）。本件内部仍经同一单源取 api 与回显取锚（不复制实现）。
// 02a：topicBusinessAssemblyActive 谓词删除（组合根改完整验桥，见 transport）。
import { api } from './topic-history-transport'
import { annotationIdOfCreateUnit, createFromUnit } from './topic-history-echo'
export { api, topicHistoryIsolationActive } from './topic-history-transport'
export {
  annotationIdOfCreateUnit,
  createFromUnit,
  readAuthorityRow,
  removeIdFromUnit
} from './topic-history-echo'

export function resetTopicHistoryClientForTests(): void {
  state = null
  startFlight = null
}

function bindSnapshot(workspaceId: string, snapshot: TopicHistorySnapshot, acknowledgedRequestId: number): ClientState {
  if (state !== null) {
    if (state.generation !== snapshot.generation || state.workspaceId !== workspaceId) {
      throw new Error('课题历史会话已绑定，禁止重绑')
    }
    state.projection.refresh(snapshot)
    // W11 片 E：同代重绑的权威刷新同样派发本地清理。
    runTopicProjectionSweeps(snapshot)
    return state
  }
  if (snapshot.status !== 'active') throw new Error('课题历史会话不可用')
  const projection = new TopicHistoryProjection()
  // 同代重载只恢复已确认前缀，尚未确认的请求不能从版本或栈深推算。
  projection.rebind(snapshot, acknowledgedRequestId)
  // W11 片 E：绑定即权威快照刷新——本地清理订阅同同步段派发（旧代死镜像随
  // 新代空栈/权威缺席一并摘除）。
  runTopicProjectionSweeps(snapshot)
  // W5：会话首次绑定=旧代意图随会话消亡（main newSession 已清账本，旧代不再可核账）
  clearTopicFinalizeIntents()
  // F5 残留（r4）：绑定安装新代=权威当前代切换观察口——丢弃严格更旧代的作用
  // 域边界待确认条目（代际剪枝单点；边界响应处理内不做代际剪枝，迟到终态只
  // 摘自身条目）。
  notifyTopicScopeBoundaryGenerationSwitch(snapshot.generation)
  state = { generation: snapshot.generation, workspaceId, nextRequestId: acknowledgedRequestId + 1, projection }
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
      return bindSnapshot(started.workspaceId, started.snapshot, started.acknowledgedRequestId)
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
  // W11 片 E：权威快照成功刷新的同同步段派发本地清理（缺席判死无迟到窗）。
  runTopicProjectionSweeps(snapshot)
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
        // W11 片 E：此处不派发本地清理——同一响应的和解移除镜像在响应返回后才
        // 登记（dispatch*TextReconcile 的 then 段），先清会误删刚移除单元的合法
        // 镜像；清理只在显式权威拉取点（bind/syncSnapshot）执行，判死同样以
        // 权威快照为准。
      }
    } catch {
    // 刷新失败——意图释放与业务终态判定不依赖投影重读成功
  }
  // 意图释放：响应携带实际终态且已观察即释放（result_unknown 只出现在取消
  // 响应，由 cancelTopicHistoryRequest 按核账结果判定释放时机——未获确认保留
  // 可核账路径）。确认（ack）失败的兜底=main 严格确认水位门拒绝定稿。
  // [Task5/BR1-S2] 释放前核会话绑定：观察/刷新等待窗内改绑（旧代响应迟到）时
  // 本号属旧代——不释放新代同号意图（新代绑定已清旧代意图，跨代释放=误释）。
  if (state === session) settleTopicFinalizeIntent(response.requestId)
}

/** 已观察终态的最大连续水位确认；缺口保留在既有账本等待补齐。 */
export async function acknowledgeReady(session: ClientState): Promise<boolean> {
  const requestId = session.projection.continuousAcknowledgementRequestId()
  if (requestId === null) return true
  const ack = await unwrap(api().acknowledge({ generation: session.generation, requestId }))
  if (!ack.ok) return false
  return session.projection.acknowledgeThrough(requestId)
}

// ── [SA3] 普通回执共用后缀（总评/批注/图正向写共用）：两个等待点=响应观察与
// 连续确认，调用方在原位置 await，不提前发确认。响应当前代≠本会话代返回
// null（非数据库回滚，调用方按各自 stale 表示落定）；确认失败折叠 false
// （非业务失败，不得当作已确认——严格定稿仍须检查连续水位，不以本返回值
// 代替核实）。

/** [SA3] 普通回执观察：observeAndRefresh，刷新失败不反改业务终态。 */
export function observeOrdinaryReply(session: ClientState, response: SubmitResponse): Promise<void> {
  return observeAndRefresh(session, response).catch(() => undefined)
}

/** [SA3] 普通回执连续确认：同代才发送 ACK。 */
export function confirmOrdinaryReply(session: ClientState, response: SubmitResponse): Promise<boolean> | null {
  if (response.currentGeneration !== session.generation) return null
  return acknowledgeReady(session).catch(() => false)
}

// ── [F-FOLDERFLOW-01] 切换前确认水位补核（同源确认逻辑；调用面=app/workspace-switch-ack）──

/** 补确认有界等待（ms）：ACK 与只读 start 核实共用同一时限，过期按未完成处理。 */
const TOPIC_HISTORY_CONFIRM_TIMEOUT_MS = 5000

/**
 * [F-FOLDERFLOW-01] 同源补确认（单出口 boolean）：发送真实 ACK(through)——与普通
 * 确认同一传输调用源（api().acknowledge，普通 acknowledgeReady 语义不变）——严格
 * 正回包后直接严格解析只读 start，同课题、active 同代、主端确认末号=through，
 * 且会话与已分配末号未变才经 acknowledgeThrough 推进本地水位。有界等待：超时/
 * 传输失败/错形统一 false（一次 catch 转可重试提示；主端重复确认幂等），过期晚
 * 回执不推进（推进只在本函数末段同源路径），timer 随 finally 清理。
 */
export async function confirmTopicHistoryThroughStart(session: ClientState, through: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('课题历史确认等待超时')), TOPIC_HISTORY_CONFIRM_TIMEOUT_MS)
    })
    // ACK：传输失败与主端 not-ok 同判为未确认（同源调用折叠，防晚回执悬挂）；
    // 超时经 deadline reject——晚回执结果被丢弃（不推进）
    const ackOk = await Promise.race([
      unwrap(api().acknowledge({ generation: session.generation, requestId: through })).then((ack) => ack.ok),
      deadline
    ])
    if (!ackOk) return false
    // 只读 start 严格核实（同一时限余量——超出即未完成，不推进）
    const started = topicHistoryStartResSchema.parse(await Promise.race([unwrap(api().start()), deadline]))
    if (
      started.snapshot.status !== 'active' ||
      started.snapshot.generation !== session.generation ||
      started.workspaceId !== session.workspaceId ||
      started.acknowledgedRequestId !== through
    ) {
      return false
    }
    // 等待窗内换代/新取号：不推进本地（下次补核按新事实判定）
    if (peekTopicHistorySession() !== session || session.nextRequestId - 1 !== through) return false
    return session.projection.acknowledgeThrough(through)
  } catch {
    return false
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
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
    // W11 片 E（截深≠业务行消失；W5r1 审核 #2/W5r3 R3-P1 的统一判读）：提交回
    // 执迟到窗内单元可能已不在当前投影——已撤销/定稿清史/容量截深/分支清理/
    // 边界清除都可能，「历史已不可撤」不等于行不在库。按原代（本分支已在同代
    // 守卫内）与提交回执冻结的 settledUnit 定位 annotationId，读当前权威行核
    // 实：行在=仍存行（回显当前值，不拿旧载荷覆盖）；行确定不在=已撤销/已删
    // （判空不复活，W2 语义保留）；读失败=未确认（不伪造已撤销终态，返回失败
    // 保草稿/选区）。
    const settledRef = response.settledUnit
    const annotationId = annotationIdOfCreateUnit(settledRef)
    if (annotationId === null) return { done: true, annotation: null }
    const verification = await verifyEchoRow(settledRef?.scopeId[0] ?? '', annotationId)
    if (verification.kind === 'found') return { done: true, annotation: verification.row }
    if (verification.kind === 'unreadable') return failure('unavailable', 'echo-authority-row-unreadable')
    // 确定缺席或权威行通道缺席（环境未装配）——沿用既有保守判读（判空不复活）
    return { done: true, annotation: null }
  }
  const annotation = createFromUnit(unit)
  if (annotation === null) return failure('stale')
  void confirmationOk
  return { done: true, annotation }
}

export async function submitPreparedTopicHistoryReverse(prepared: PreparedTopicHistoryReverse): Promise<TopicHistoryOpOutcome> {
  // W8/S4：判读本体迁 topic-reader-reverse-result（本导出薄适配）——既有 W2
  // 精确返回形态逐位保留（done:false 折叠与 apply 三型不变）。
  const outcome = await submitPreparedTopicHistoryReverseDetailed(prepared)
  return outcome.done ? { done: true, apply: outcome.apply } : outcome
}

export async function submitPreparedTopicHistoryUnitReverse(
  prepared: PreparedTopicHistoryUnitReverse
): Promise<TopicHistoryUnitOutcome> {
  // [T6.3-B] 信封顶层的已核实活动夹上下文=prepare 接纳刻冻结值；运行期缺失
  // =占号前拒绝（零意图零占号零提交，不得默认主图）。已派发原件（prepared.
  // request 在场）按同号同载荷重发核账——原冻结上下文/原实例不改签。
  let request = prepared.request
  if (request === undefined) {
    if (prepared.source === undefined) {
      return { done: false, reason: 'stale', detail: 'history-source-missing' }
    }
    request = {
      generation: prepared.session.generation,
      request: {
        requestId: allocateTopicHistoryRequestId(prepared.session),
        direction: prepared.direction,
        expectedUnitId: prepared.expectedUnitId,
        expectedHistoryVersion: prepared.expectedHistoryVersion,
        originInstance: prepared.originInstance,
        source: prepared.source
      } satisfies TopicHistoryRequest
    }
    prepared.request = request
  }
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
