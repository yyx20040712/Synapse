/**
 * [W5a-3] topic-finalize/finalize-coordinator —— 当前文件夹定稿状态机（单飞）。
 *
 * ── 状态与迁移（w5 实现计划 W5a-3；W5r1 审核返工修订）──
 * 缺传输（桥缺席）→unavailable；未绑定→会话失败；可用 idle→capturing→settling→checking→sealing→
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
 * ── 写入轮次（L3b-r3；renderer/shared/history/write-round）──
 * 普通新定稿通过入口门、排除 unknownFlight 后，在发布忙态和第一次 await 之前
 * 同步捕获参与者，由同一快照取严格轮涉及的身份（打开篇、在途及未打开的待写篇），沿
 * settleParticipants 下传：轮内某篇实际写失败后同轮收口不再为该篇派发；封口前
 * 末次按轮检查，本轮失败过的篇不被稍后转净的状态遮住。忙碌返回与同号核账路径
 * 不另取起点（不重新捕获/收口）。
 *
 * ── sealing 短窗口 ──
 * 最后修订核对、取号冻结与请求组装在同一无 await 段完成（renderer→main 的最后
 * 窗口）；等待 IPC 回执期间不接收新编辑，已接收的写按原归属保留——响应 committed 仅确认
 * 捕获修订向量，返回后有后续输入=当前态立即是「新修订未定稿」（凭证谓词按
 * 修订+实例身份比对，不以成功回执覆盖新 U）。
 *
 * ── 凭证（主控裁决 9；W5r1 #9 身份条件收紧）──
 * credential={source, workspaceId, sessionGeneration, sealedHistoryVersion, finalizeRequestId}
 * +捕获修订/实例向量。isCurrentFinalized()=当前课题 generation 匹配、投影版本
 * 未前进、reader tab 与 lineage entry 的修订且 tab 实例均与捕获一致。W5 无 UI
 * 消费（W6 才接）。
 *
 * ── 失败注入测试钩子（主控裁决 12，沿 W2/W3 先例）──
 * [W11-T 片 B] 已全退：原隔离构建受控的定稿测试钩子窗口及全部注入/延迟容器随
 * 真实 IO 测试世界（tests/{e2e,utils}/w11-t-finalize-io）建成退役——失败窗由真
 * 实写链承载（参与者写走 test-owned 传输/运行库真实事务），产品侧不再有钩子面
 * （各成员在测试消费者清零后才拆容器）。
 */
import {
  allocateTopicHistoryRequestId, ensureTopicHistorySession, peekTopicHistorySession, type TopicHistoryClientState
} from '../../shared/history/topic-history-client'
import { currentRendererHistorySource, sameFolderContext } from '../../shared/history/renderer-history-source'
import type { FolderContext } from '@shared/history/folder-context'
import { submitFinalizeRequest, confirmEcho } from './finalize-receipt'
import { settleTopicFinalizeIntent } from '../../shared/history/topic-finalize-intent-registry'
import {
  beginStrictWriteRound,
  endWriteRound,
  papersFailedInRound,
  type WriteRound
} from '../../shared/history/write-round'
import { recordTopicFinalizeBoundary } from '../../shared/history/topic-finalize-boundary'
import { clearTopicAssociationsBeforeBoundary } from './association-boundary'
import type { TopicHistoryFinalizeRequest } from '@shared/history/topic-contract'
import {
  captureParticipants,
  captureRoundIdentities,
  sourceParticipants,
  participantsChangedSinceCapture,
  settleParticipants,
  clearParticipantUnfinalized,
  finalizeCaptureVector,
  type FinalizeCapture,
  type FinalizeCaptureVector
} from './participants'
import { setTopicFinalizeView } from './result-store'
import { quitWriteBlocked } from '../quit-closing-gate'
import { isWorkspaceSwitchPreparing } from '../workspace-switch'
import { noteDraftPending } from '../../features/lineage/lineage-note-draft'
import { lineageCommandOutstanding } from '../../features/lineage/lineage-forward-exit'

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
  source: FolderContext
  workspaceId: string
  sessionGeneration: string
  sealedHistoryVersion: number
  finalizeRequestId: number
  /** 封口修订/实例向量：reader tab 与 lineage entry 的捕获修订（成功仅确认该向量）。 */
  capture: FinalizeCaptureVector
}

let busy = false
let credential: TopicFinalizeCredential | null = null
/**
 * 未完成核账的已发令请求（审核 #3/#8）：冻结请求与首次封口向量——同号核账
 * 的唯一入口；reason 区分丢回执与权威回显未确认（呈现不同文案）。
 */
interface UnknownFlight {
  generation: string
  request: TopicHistoryFinalizeRequest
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
/** 本轮写入轮次起点（普通新定稿取；结论出具后随 flight 结束注销）。 */
let activeRound: WriteRound | null = null
/** 当前相位（呈现/测试钩子读面）。 */
let phase: 'idle' | 'capturing' | 'settling' | 'checking' | 'sealing' | 'outcome-unknown' = 'idle'

export function topicFinalizeBusy(): boolean {
  return busy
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
  if (credential === null || !sameFolderContext(currentRendererHistorySource(), credential.source)) return false
  // 凭证只确认首次封口向量；任何新草稿或全 registry 未决正向写都不得复用。
  if (noteDraftPending() || lineageCommandOutstanding()) return false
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
    if (!before || entry.sessionGeneration !== before.sessionGeneration || entry.editRevision !== before.editRevision) return false
  }
  return true
}

/**
 * [F-FOLDERFLOW-01] 只读布尔事实：存在未完成核账的已发令定稿（丢回执/权威回显
 * 未确认——含首次 ACK 已成功而权威核实读未过的形态）。切换补核判定输入：不代
 * 确认，核账只走本件同号核账路径（runTopicGlobalFinalize）。
 */
export function hasTopicFinalizeUnknownFlight(): boolean {
  return unknownFlight !== null
}

/** 已提交但回显未确认时历史版本可能已前进；核原号只认请求携带的来源。 */
export function pendingFinalizeSource(): FolderContext | null {
  return unknownFlight?.request.source ?? null
}

/** 测试隔离锚（生产代码不调用）：清凭证与冻结请求。 */
export function resetTopicFinalizeCoordinatorForTests(): void {
  busy = false
  credential = null
  unknownFlight = null
  if (activeRound !== null) endWriteRound(activeRound)
  activeRound = null
  phase = 'idle'
}

/**
 * committed 的统一收口（审核 #8/#3/#5）：登记定稿边界（已提交事实——迟到回
 * 执/关联的判读即刻生效）；权威回显确认成功才建凭证并按首次封口向量清参与者
 * U 与边界前关联；确认失败=unconfirmed（不清账、凭证不建）。
 */
async function settleCommittedFinalize(
  session: TopicHistoryClientState,
  request: TopicHistoryFinalizeRequest,
  committedVersion: number,
  frozenCapture: FinalizeCapture
): Promise<TopicFinalizeOutcome> {
  recordTopicFinalizeBoundary({
    generation: session.generation,
    sealedVersion: committedVersion,
    finalizeRequestId: request.requestId
  })
  const echoConfirmed = await confirmEcho(session, committedVersion, request.requestId)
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
  const vector = finalizeCaptureVector(frozenCapture)
  credential = {
    source: request.source,
    workspaceId: session.workspaceId,
    sessionGeneration: session.generation,
    sealedHistoryVersion: committedVersion,
    finalizeRequestId: request.requestId,
    capture: vector
  }
  // 成功边界：按首次封口向量清参与者 U、按封口边界清旧 comment/总评关联（审核 #5：
  // 原代际+封口版本判旧——边界后新关联一律保留；总评侧=W11 片 F 补接遗留，即时生效）
  if (sameFolderContext(currentRendererHistorySource(), request.source)) clearParticipantUnfinalized(vector, request.source.folderId)
  clearTopicAssociationsBeforeBoundary({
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
  // W12-E2 02d：去档位门（唯一路由）——传输不可用（桥缺席）仍 unavailable，
  // 不回普通保存；桥在场后的会话/捕获失败=受控 failed（原语义不变）。
  if (window.apiHistoryIsolation === undefined) return { outcome: 'unavailable' }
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
      response = await submitFinalizeRequest(session, frozen.request)
      if (response.reason === 'request-reclaimed' && frozen.sealedVersion === undefined) {
        phase = 'outcome-unknown'
        return { outcome: 'unknown', message: '无法核实原定稿结果，请勿重复定稿' }
      }
    } catch {
      phase = 'outcome-unknown'
      return frozen.reason === 'echo-unconfirmed'
        ? { outcome: 'unconfirmed', message: '定稿已提交，权威回显待确认；请再次执行定稿完成核对' }
        : { outcome: 'unknown', message: '定稿结果未知：请再次执行定稿核对' }
    }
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
    return { outcome: 'failed', message: `当前文件夹未定稿：${reason}` }
  }
  // L3b-r3：在首次等待和忙态通知前，固定同一来源的参与者及已接收写入的结果。
  const source = currentRendererHistorySource()
  if (!source) return { outcome: 'failed', message: '请先核实当前文件夹' }
  phase = 'capturing'
  let session: TopicHistoryClientState
  let capture: FinalizeCapture
  let round: WriteRound
  try {
    capture = captureParticipants(source.workspaceId, source.generation, true)
    round = beginStrictWriteRound(captureRoundIdentities(capture))
    activeRound = round
    setTopicFinalizeView({ kind: 'busy' })
    session = await ensureTopicHistorySession()
  } catch {
    return { outcome: 'failed', message: '课题历史会话不可用，请重试' }
  }
  if (session.generation !== source.generation || session.workspaceId !== source.workspaceId ||
      !sameFolderContext(currentRendererHistorySource(), source) || participantsChangedSinceCapture(capture)) {
    return { outcome: 'changed', message: '保存期间有新修改，当前文件夹未定稿' }
  }
  const participants = sourceParticipants(capture, source.folderId)
  if (!participants) return { outcome: 'failed', message: '有其他文件夹的工作尚未完成，请核实后重试' }
  phase = 'settling'
  let settled
  try {
    settled = await settleParticipants(participants, round)
    capture.noteDraft = participants.noteDraft
  } catch {
    return { outcome: 'failed', message: '当前文件夹定稿：收口过程异常，请重试' }
  }
  phase = 'checking'
  if (!sameFolderContext(currentRendererHistorySource(), source) || participantsChangedSinceCapture(capture)) {
    return { outcome: 'changed', message: '保存期间有新修改，当前文件夹未定稿' }
  }
  if (!settled.ok) {
    const first = settled.failures[0]
    const label = first?.label ?? ''
    const message = first?.message ?? ''
    const detail = message === '' ? '' : ` ${message}`
    if (settled.anySuccess) {
      return { outcome: 'partial', message: `当前文件夹未定稿：${label}${detail}；已写入的修改已保留` }
    }
    return { outcome: 'failed', message: `当前文件夹未定稿：${label}${detail}` }
  }
  // L3b-r3：封口前末次按轮检查——本轮涉及篇有实际写失败即不封口（参与者收口
  // 已逐篇报失败；此处拦收口未报到的转净状态）
  if (papersFailedInRound(round).size > 0) {
    return { outcome: 'failed', message: '当前文件夹未定稿：本轮有保存失败的修改，请重试' }
  }
  // sealing：取号冻结与请求组装；最后修订核对在 checking 相位，与取号之间无
  // await——renderer→main 的最后窗口；发令前最后取消复核——#6
  phase = 'sealing'
  if (blockingGateHit()) {
    return { outcome: 'cancelled', message: '退出或课题切换进行中，定稿未执行' }
  }
  const snapshot = session.projection.snapshot
  if (peekTopicHistorySession() !== session || snapshot?.status !== 'active' || snapshot.generation !== session.generation) {
    return { outcome: 'cancelled', message: '课题历史会话已变化，定稿未执行' }
  }
  const requestId = allocateTopicHistoryRequestId(session)
  const request: TopicHistoryFinalizeRequest = {
    requestId, source, finalize: { kind: 'finalize-folder', expectedHistoryVersion: snapshot.version }
  }
  let response
  try {
    response = await submitFinalizeRequest(session, request)
  } catch {
    // 发令后证据不足：冻结首次封口向量（审核 #3）
    settleTopicFinalizeIntent(requestId)
    unknownFlight = { generation: session.generation, request, frozenCapture: capture, reason: 'receipt-lost' }
    phase = 'outcome-unknown'
    return { outcome: 'unknown', message: '定稿结果未知：请再次执行定稿核对' }
  }
  if (response.status === 'committed' && response.committedVersion !== undefined) {
    return await settleCommittedFinalize(session, request, response.committedVersion, capture)
  }
  if (response.status === 'stale' || response.status === 'cancelled') {
    return { outcome: 'cancelled', message: '课题历史会话已变化，定稿未执行' }
  }
  const reason = response.reason !== undefined ? response.reason : '定稿被拒绝'
  return { outcome: 'failed', message: `当前文件夹未定稿：${reason}` }
}

function present(outcome: TopicFinalizeOutcome, source: FolderContext | null): TopicFinalizeOutcome {
  switch (outcome.outcome) {
    case 'success':
      setTopicFinalizeView({ kind: 'success', message: '当前文件夹已定稿（撤销和重做已清空）' })
      break
    case 'failed':
    case 'partial': {
      // 已接收的写可能在等待期间推进历史。重试依据本轮结束时的版本，来源仍取开始时的原件。
      const snapshot = peekTopicHistorySession()?.projection.snapshot
      const retry = source && snapshot?.generation === source.generation ? { source, version: snapshot.version } : null
      setTopicFinalizeView({ kind: outcome.outcome, message: outcome.message, ...(retry && { retry }) })
      break
    }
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

/** 当前文件夹定稿单飞入口（图按钮/图页 Ctrl+S 共用；busy 立即返回不排队）。 */
export async function runTopicGlobalFinalize(): Promise<TopicFinalizeOutcome> {
  if (busy) return { outcome: 'busy' }
  busy = true
  try {
    const source = pendingFinalizeSource() ?? currentRendererHistorySource()
    const outcome = await runFinalize()
    return present(outcome, source)
  } finally {
    busy = false
    phase = 'idle'
    // L3b-r3：结论已出具，本轮注销（其后落定的失败不归本轮）
    if (activeRound !== null) {
      endWriteRound(activeRound)
      activeRound = null
    }
  }
}
