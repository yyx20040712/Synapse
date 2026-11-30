/**
 * [W5a-3] topic-finalize/finalize-coordinator —— 课题全局定稿状态机（单飞）。
 *
 * ── 状态与迁移（w5 实现计划 W5a-3；W5r1 审核返工修订）──
 * 未绑定/隔离关闭→不可执行；可用 idle→capturing→settling→checking→sealing→
 * 已知终态（success/failed/partial/changed/cancelled/unknown/unconfirmed）。
 * 任一在途相位的重复按钮或快捷键立即返回 busy，不排队、不重跑；普通 IO saving
 * 并非 busy，正是要等的对象。每个已知终态释放该 flight。
 *
 * ── W5r1 审核修订 ──
 * - #6：共享入口与最终同步封口复核 quit 冻结与课题切换准备——封口前取消零清
 *   史（cancelled）；请求已发令（交付 main）后只按原请求核账，不伪报取消。
 * - #7：启动/捕获/收口异常（未发令）统一映射受控失败终态（可显式重试），UI
 *   不卡 busy；只有清史发令后证据不足才进入 outcome-unknown。
 * - #8：提交与回显分离——committed 后显式完成权威快照核对与连续确认
 *   （confirmEcho）才建凭证并按原范围清账；确认失败=unconfirmed 终态（保留
 *   已提交事实与边界登记，不发新命令）。
 * - #3：丢回执/回显未确认冻结「首次封口向量」（unknownFlight.frozenCapture）
 *   ——同号核账不再重新捕获/收口，复用原向量仅确认原封口；重试窗口中的新修
 *   订按新修订保留，不补认作已定稿、不扩大关联清理范围（关联按边界判读）。
 *
 * ── sealing 短窗口 ──
 * 最后修订核对、取号冻结与请求组装在同一无 await 段完成（renderer→main 的最后
 * 窗口）；等待 IPC 回执期间的新用户编辑按原归属保留——响应 committed 仅确认
 * 捕获修订向量，返回后有后续输入=当前态立即是「新修订未定稿」（凭证谓词按
 * 修订+实例身份比对，不以成功回执覆盖新 U）。
 *
 * ── 凭证（主控裁决 9；W5r1 #9 身份条件收紧）──
 * credential={workspaceId, sessionGeneration, sealedHistoryVersion, finalizeRequestId}
 * +捕获修订/实例向量。isCurrentFinalized()=当前课题 generation 匹配、投影版本
 * 未前进、reader tab 与 lineage entry 的修订且 tab 实例均与捕获一致。W5 无 UI
 * 消费（W6 才接）。
 *
 * ── 失败注入测试钩子（主控裁决 12——隔离构建受控入口，沿 W2/W3 先例；W11
 * 前移除并在回执申报命名与机制）──
 * window.__synapseW5FinalizeTestHooks：state()/deferReaderTabFlush()/
 * injectReaderTabFlushFailure()/injectLineageCloseoutFailure()。钩子只注入参与
 * 者延迟与失败，不代按按钮（定稿 debug 捷径仍禁）。
 */
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api,
  ensureTopicHistorySession,
  observeAndRefresh,
  peekTopicHistorySession,
  topicHistoryIsolationActive,
  type TopicHistoryClientState,
  type TopicHistorySubmitResponseData
} from '../../shared/history/topic-history-client'
import { settleTopicFinalizeIntent } from '../../shared/history/topic-finalize-intent-registry'
import { recordTopicFinalizeBoundary } from '../../shared/history/topic-finalize-boundary'
import { clearCommentAssociationsBeforeBoundary } from '../../features/reader/interact/annotation-comment-isolation'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import {
  topicHistoryRequestSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '@shared/history/topic-isolation-surface'
import {
  captureParticipants,
  recaptureParticipants,
  settleParticipants,
  clearParticipantUnfinalized,
  type FinalizeCapture
} from './participants'
import { setTopicFinalizeView } from './result-store'
import { currentReaderHistoryBackend } from '../../shared/history/reader-history-backend'
import { HISTORY_ISOLATION_BUILD } from '@shared/history/isolation-build'
import { quitWriteBlocked } from '../quit-closing-gate'
import { isWorkspaceSwitchPreparing } from '../workspace-switch'
import { unwrap } from '../../api/client'

export type TopicFinalizeOutcome =
  | { outcome: 'busy' }
  | { outcome: 'unavailable' }
  | { outcome: 'success'; sealedHistoryVersion: number; finalizeRequestId: number }
  | { outcome: 'failed'; message: string }
  | { outcome: 'partial'; message: string }
  | { outcome: 'changed'; message: string }
  | { outcome: 'cancelled'; message: string }
  | { outcome: 'unknown'; message: string }
  | { outcome: 'unconfirmed'; message: string }

export interface TopicFinalizeCredential {
  workspaceId: string
  sessionGeneration: string
  sealedHistoryVersion: number
  finalizeRequestId: number
  /** 封口修订/实例向量：reader tab 与 lineage entry 的捕获修订（成功仅确认该向量）。 */
  capture: FinalizeCapture
}

let flight: Promise<TopicFinalizeOutcome> | null = null
let credential: TopicFinalizeCredential | null = null
/**
 * 未完成核账的已发令请求（审核 #3/#8）：冻结请求与首次封口向量——同号核账
 * 的唯一入口；reason 区分丢回执与权威回显未确认（呈现不同文案）。
 */
interface UnknownFlight {
  generation: string
  request: TopicHistoryRequest
  frozenCapture: FinalizeCapture
  reason: 'receipt-lost' | 'echo-unconfirmed'
  /**
   * W5r2（审核 R2-P4）：已知提交版本（echo-unconfirmed 时=committed 响应携带
   * 的封口版本）。请求号被确认回收后重放返回 request-reclaimed——恢复核对按
   * 该版本+原封口向量确认，不依赖重放。
   */
  sealedVersion?: number
}
let unknownFlight: UnknownFlight | null = null
/** 当前相位（呈现/测试钩子读面）。 */
let phase: 'idle' | 'capturing' | 'settling' | 'checking' | 'sealing' | 'outcome-unknown' = 'idle'

export function topicFinalizeBusy(): boolean {
  return flight !== null
}

export function topicFinalizePhase(): typeof phase {
  return phase
}

export function topicFinalizeCredential(): TopicFinalizeCredential | null {
  return credential
}

/**
 * 只读凭证谓词（裁决 9 等价实现；W5r1 #9 身份条件）：generation 与课题匹配、
 * 投影版本未前进（无后续 W1 已提交正向单元）、reader tab 与 lineage entry 的
 * 修订且 tab 实例均与首次封口向量一致。不靠 U OR/栈空/单篇按钮。
 */
export function isCurrentFinalized(): boolean {
  if (credential === null) return false
  const session = peekTopicHistorySession()
  if (session === null) return false
  if (session.generation !== credential.sessionGeneration) return false
  if (session.workspaceId !== credential.workspaceId) return false
  const snapshot = session.projection.snapshot
  if (snapshot === null || snapshot.version !== credential.sealedHistoryVersion) return false
  // 参与者修订+实例向量：任一捕获修订前进或实例换代=有未定稿的新编辑
  const current = captureParticipants(credential.workspaceId, credential.sessionGeneration)
  for (const tab of current.readerTabs) {
    const before = credential.capture.readerTabs.find((item) => item.paperId === tab.paperId)
    if (before === undefined) return false
    if (tab.editRevision !== before.editRevision || tab.instanceId !== before.instanceId) return false
  }
  for (const entry of current.lineageEntries) {
    const before = credential.capture.lineageEntries.find((item) => item.folderId === entry.folderId)
    if (before === undefined || entry.editRevision !== before.editRevision) return false
  }
  return true
}

/** 测试隔离锚（生产代码不调用）：清凭证与冻结请求。 */
export function resetTopicFinalizeCoordinatorForTests(): void {
  flight = null
  credential = null
  unknownFlight = null
  phase = 'idle'
}

function finalizeRequest(requestId: number, expectedHistoryVersion: number): TopicHistoryRequest {
  return { requestId, finalize: { kind: 'finalize-topic', expectedHistoryVersion } }
}

/**
 * 提交并观察（响应观察+连续确认尝试）；throw=丢回执——调用方转 outcome-unknown。
 */
async function submitFinalizeRequest(
  session: TopicHistoryClientState,
  request: TopicHistoryRequest
): Promise<{ status: string; reason?: string; committedVersion?: number }> {
  const response: TopicHistorySubmitResponseData = topicHistoryResponseSchema.parse(
    await unwrap(api().submit({ generation: session.generation, request }))
  )
  await observeAndRefresh(session, response).catch(() => undefined)
  if (response.currentGeneration !== session.generation) {
    return { status: 'stale', reason: 'generation-stale' }
  }
  await acknowledgeReady(session).catch(() => false)
  return {
    status: response.status,
    ...(response.reason === undefined ? {} : { reason: response.reason }),
    ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion })
  }
}

/**
 * W5r1（审核 #8）+W5r2（R2-P5）：权威回显确认——显式权威快照核对（不吞错：
 * 版本已推进到封口边界且同代）并**消费该快照**（projection.refresh 单调接受，
 * 恢复窗内投影未更新就报成功会让凭证谓词读到旧版本）+连续确认完成。任一失
 * 败=false（不得把未读到边界当作成功回显）。
 */
async function confirmEcho(session: TopicHistoryClientState, committedVersion: number): Promise<boolean> {
  try {
    const snapshot = topicHistorySnapshotSchema.parse(
      await unwrap(api().snapshot({ generation: session.generation }))
    )
    if (snapshot.generation !== session.generation) return false
    if (snapshot.version < committedVersion) return false
    session.projection.refresh(snapshot)
  } catch {
    return false
  }
  return await acknowledgeReady(session).catch(() => false)
}

/**
 * committed 的统一收口（审核 #8/#3/#5）：登记定稿边界（已提交事实——迟到回
 * 执/关联的判读即刻生效）；权威回显确认成功才建凭证并按首次封口向量清参与者
 * U 与边界前关联；确认失败=unconfirmed（不清账、凭证不建）。
 */
async function settleCommittedFinalize(
  session: TopicHistoryClientState,
  request: TopicHistoryRequest,
  committedVersion: number,
  frozenCapture: FinalizeCapture
): Promise<TopicFinalizeOutcome> {
  recordTopicFinalizeBoundary({
    generation: session.generation,
    sealedVersion: committedVersion,
    finalizeRequestId: request.requestId
  })
  const echoConfirmed = await confirmEcho(session, committedVersion)
  if (!echoConfirmed) {
    unknownFlight = {
      generation: session.generation,
      request,
      frozenCapture,
      reason: 'echo-unconfirmed',
      sealedVersion: committedVersion
    }
    phase = 'outcome-unknown'
    return { outcome: 'unconfirmed', message: '定稿已提交，权威回显待确认；请再次执行定稿完成核对' }
  }
  credential = {
    workspaceId: session.workspaceId,
    sessionGeneration: session.generation,
    sealedHistoryVersion: committedVersion,
    finalizeRequestId: request.requestId,
    capture: frozenCapture
  }
  // 成功边界：按首次封口向量清参与者 U、按封口边界清旧 comment 关联（审核
  // #5：按原代际+封口版本判旧——边界后新关联一律保留）
  clearParticipantUnfinalized(frozenCapture)
  clearCommentAssociationsBeforeBoundary({
    generation: session.generation,
    sealedVersion: committedVersion
  })
  return {
    outcome: 'success',
    sealedHistoryVersion: committedVersion,
    finalizeRequestId: request.requestId
  }
}

/** W5r1（审核 #6）：发令前的共享取消复核（quit 冻结/课题切换准备中）。 */
function blockingGateHit(): boolean {
  return quitWriteBlocked() || isWorkspaceSwitchPreparing()
}

async function runFinalize(): Promise<TopicFinalizeOutcome> {
  if (!topicHistoryIsolationActive()) return { outcome: 'unavailable' }
  // #6：共享入口复核（按钮禁用不能阻止已运行的 flight 或键盘入口之外的新触发）
  if (blockingGateHit()) {
    return { outcome: 'cancelled', message: '退出或课题切换进行中，定稿未执行' }
  }
  // #3：同号核账路径——原封口已提交 main，不再重新捕获/收口（重试窗口新编辑
  // 按新修订保留），只复核发令前取消并按原请求核账。
  if (unknownFlight !== null) {
    const frozen = unknownFlight
    phase = 'sealing'
    setTopicFinalizeView({ kind: 'busy' })
    const session = peekTopicHistorySession()
    if (session === null || session.generation !== frozen.generation) {
      unknownFlight = null
      return { outcome: 'cancelled', message: '课题历史会话已变化，原定稿请求作废' }
    }
    if (blockingGateHit()) {
      return { outcome: 'cancelled', message: '退出或课题切换进行中，定稿核对未执行' }
    }
    let response
    try {
      response = await submitFinalizeRequest(
        session,
        topicHistoryRequestSchema.parse(frozen.request) as TopicHistoryRequest
      )
    } catch {
      phase = 'outcome-unknown'
      return frozen.reason === 'echo-unconfirmed'
        ? { outcome: 'unconfirmed', message: '定稿已提交，权威回显待确认；请再次执行定稿完成核对' }
        : { outcome: 'unknown', message: '定稿结果未知：请再次执行定稿核对' }
    }
    console.log('PROBE-R2-RETRY-RESP', response.status, response.reason, response.committedVersion)
    unknownFlight = null
    if (response.status === 'committed' && response.committedVersion !== undefined) {
      return await settleCommittedFinalize(session, frozen.request, response.committedVersion, frozen.frozenCapture)
    }
    // W5r2（审核 R2-P4）：request-reclaimed=该号已执行且确认回收——用冻结的
    // 已知提交版本+原封口向量完成确认（不重放请求）；其余 stale=代际变化。
    if (
      response.status === 'stale' &&
      response.reason === 'request-reclaimed' &&
      frozen.sealedVersion !== undefined
    ) {
      return await settleCommittedFinalize(session, frozen.request, frozen.sealedVersion, frozen.frozenCapture)
    }
    if (response.status === 'stale' || response.status === 'cancelled') {
      return { outcome: 'cancelled', message: '课题历史会话已变化，定稿未执行' }
    }
    const reason = response.reason !== undefined ? response.reason : '定稿被拒绝'
    return { outcome: 'failed', message: `课题未定稿：${reason}` }
  }
  phase = 'capturing'
  setTopicFinalizeView({ kind: 'busy' })
  // #7：启动/捕获失败（未发令）=受控失败终态，可显式重试
  let session: TopicHistoryClientState
  let capture: FinalizeCapture
  try {
    session = await ensureTopicHistorySession()
    capture = captureParticipants(session.workspaceId, session.generation)
  } catch {
    return { outcome: 'failed', message: '课题历史会话不可用，请重试' }
  }
  phase = 'settling'
  let settled
  try {
    settled = await settleParticipants(capture)
  } catch {
    return { outcome: 'failed', message: '课题定稿：收口过程异常，请重试' }
  }
  phase = 'checking'
  const recaptured = recaptureParticipants(capture)
  if (recaptured.changed) {
    return { outcome: 'changed', message: '保存期间有新修改，课题未定稿' }
  }
  if (!settled.ok) {
    const first = settled.failures[0]
    const label = first?.label ?? ''
    const message = first?.message ?? ''
    const detail = message === '' ? '' : ` ${message}`
    if (settled.anySuccess) {
      return { outcome: 'partial', message: `课题未定稿：${label}${detail}；已写入的修改已保留` }
    }
    return { outcome: 'failed', message: `课题未定稿：${label}${detail}` }
  }
  // sealing：最后核对、取号冻结与请求组装在同一无 await 段完成（最后修订核对
  // 与取号之间不 await——renderer→main 的最后窗口；发令前最后取消复核——#6）
  phase = 'sealing'
  const finalCheck = recaptureParticipants(capture)
  if (finalCheck.changed) {
    return { outcome: 'changed', message: '保存期间有新修改，课题未定稿' }
  }
  if (blockingGateHit()) {
    return { outcome: 'cancelled', message: '退出或课题切换进行中，定稿未执行' }
  }
  const snapshot = session.projection.snapshot
  if (snapshot === null || snapshot.generation !== session.generation) {
    return { outcome: 'cancelled', message: '课题历史会话已变化，定稿未执行' }
  }
  const requestId = allocateTopicHistoryRequestId(session)
  const request = { generation: session.generation, request: finalizeRequest(requestId, snapshot.version) }
  let response
  try {
    response = await submitFinalizeRequest(
      session,
      topicHistoryRequestSchema.parse(request.request) as TopicHistoryRequest
    )
  } catch {
    // 发令后证据不足：冻结首次封口向量（审核 #3）
    settleTopicFinalizeIntent(requestId)
    unknownFlight = { generation: session.generation, request: request.request, frozenCapture: capture, reason: 'receipt-lost' }
    phase = 'outcome-unknown'
    return { outcome: 'unknown', message: '定稿结果未知：请再次执行定稿核对' }
  }
  if (response.status === 'committed' && response.committedVersion !== undefined) {
    return await settleCommittedFinalize(session, request.request, response.committedVersion, capture)
  }
  if (response.status === 'stale' || response.status === 'cancelled') {
    return { outcome: 'cancelled', message: '课题历史会话已变化，定稿未执行' }
  }
  const reason = response.reason !== undefined ? response.reason : '定稿被拒绝'
  return { outcome: 'failed', message: `课题未定稿：${reason}` }
}

function present(outcome: TopicFinalizeOutcome): TopicFinalizeOutcome {
  switch (outcome.outcome) {
    case 'success':
      setTopicFinalizeView({ kind: 'success', message: '课题已定稿（全局撤销/重做已清空）' })
      break
    case 'failed':
      setTopicFinalizeView({ kind: 'failed', message: outcome.message })
      break
    case 'partial':
      setTopicFinalizeView({ kind: 'partial', message: outcome.message })
      break
    case 'changed':
      setTopicFinalizeView({ kind: 'changed', message: outcome.message })
      break
    case 'cancelled':
      setTopicFinalizeView({ kind: 'cancelled', message: outcome.message })
      break
    case 'unknown':
      setTopicFinalizeView({ kind: 'unknown', message: outcome.message })
      break
    case 'unconfirmed':
      setTopicFinalizeView({ kind: 'unknown', message: outcome.message })
      break
    default:
      break
  }
  return outcome
}

/** 课题全局定稿单飞入口（图按钮/图页 Ctrl+S 共用；busy 立即返回不排队）。 */
export async function runTopicGlobalFinalize(): Promise<TopicFinalizeOutcome> {
  if (flight !== null) return { outcome: 'busy' }
  const run = runFinalize()
  flight = run
  try {
    const outcome = await run
    return present(outcome)
  } finally {
    flight = null
    phase = 'idle'
  }
}

// ── 失败注入测试钩子（隔离构建受控入口；W11 前移除——裁决 12）──

const deferredReaderFlushes = new Map<string, Promise<void>>()
const deferredReaderReleases = new Map<string, () => void>()
const injectedReaderFailures = new Set<string>()
const injectedLineageFailures = new Set<string>()

export interface W5FinalizeTestHooks {
  state(): { phase: typeof phase; busy: boolean; credential: TopicFinalizeCredential | null }
  /** 延迟某篇的 flush-only 段（e2e 驱动「主侧收口前新修订」竞态）；返回释放句柄。 */
  deferReaderTabFlush(paperId: string): { release(): void }
  /** 注入某篇下一次 flush-only 失败（e2e 失败呈现场景）。 */
  injectReaderTabFlushFailure(paperId: string): void
  /** 注入某图下一次收口失败。 */
  injectLineageCloseoutFailure(folderId: string): void
}

export function installW5FinalizeTestHooks(): void {
  if (!HISTORY_ISOLATION_BUILD || currentReaderHistoryBackend() === 'off') return
  const hooks: W5FinalizeTestHooks = {
    state: () => ({ phase, busy: flight !== null, credential }),
    deferReaderTabFlush: (paperId: string) => {
      let release!: () => void
      const gate = new Promise<void>((resolvePromise) => {
        release = resolvePromise
      })
      deferredReaderFlushes.set(paperId, gate)
      deferredReaderReleases.set(paperId, release)
      return {
        release: () => {
          deferredReaderFlushes.delete(paperId)
          deferredReaderReleases.delete(paperId)
          release()
        }
      }
    },
    injectReaderTabFlushFailure: (paperId: string) => {
      injectedReaderFailures.add(paperId)
    },
    injectLineageCloseoutFailure: (folderId: string) => {
      injectedLineageFailures.add(folderId)
    }
  }
  ;(window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks = hooks
}

/** flush 前的延迟门（participants 在 flush-only 前等待；无门=null——生产路径恒 null）。 */
export function consumeReaderFlushGate(paperId: string): Promise<void> | null {
  return deferredReaderFlushes.get(paperId) ?? null
}

/** 注入的 flush 失败凭据（一次性消费；生产路径恒 false）。 */
export function consumeReaderFlushFailure(paperId: string): boolean {
  return injectedReaderFailures.delete(paperId)
}

/** 注入的图收口失败凭据（一次性消费）。 */
export function consumeLineageCloseoutFailure(folderId: string): boolean {
  return injectedLineageFailures.delete(folderId)
}
