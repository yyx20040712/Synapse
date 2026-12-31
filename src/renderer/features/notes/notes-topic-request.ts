/**
 * notes-topic-request —— 总评 W1 正向写的私有请求件：未决原件与原号核实
 * （L3b-r3；自 notes-topic-write 拆出——请求面与篇级收口句柄分离，后者留驻
 * notes-topic-write）。
 *
 * ── 物理写单口 ──
 * writeNoteViaTopic：隔离档总评全部普通写与命令前预写的物理写单口。每次成功且
 * 实际改变业务值的保存恰一条 W1 单元；同值/缺行空正文由 main 侧折叠为
 * no_change（零 SQL 零单元）。失败抛回（persistence.write 统一记失败与 onFailed），
 * 零降级普通 IPC。来源实例=原打开篇的 tab 实例（组合端口；缺席 fail-closed）。
 *
 * ── 未决原件 ──
 * 请求号在篇链任务体内分配；分配即登记一笔原件：课题代、冻结请求（请求号、
 * 单元、载荷、来源实例）、输入修订与回显回调。取得明确终态（已提交、无变化、
 * 拒绝、失败、取消、陈旧）即注销；两次传输都未取得终态、核实仍未知、未登记或
 * 缺可信结算时保留——该篇此后的普通写与预写都先处理它，不另取号。
 *
 * ── 先处理同篇的未决前驱 ──
 * - 原件代际≠当前会话代：丢弃（换代不复用旧请求）。
 * - 用原号原件调底层 cancel 核实；不经会先确认回收、只返回布尔的
 *   cancelTopicHistoryRequest：
 *   · 已登记取消（未达/未派发）、陈旧或明确非提交终态：观察该终态、按连续前缀
 *     确认、释放意图，原件了结，随后允许新号存当前稿。
 *   · 已提交：取消响应不带结算行——先不确认回收，用原号原件 submit 复领真实
 *     settledUnit；核单元身份、命令、篇与提交版本后，按原路径一次登记关联、
 *     观察、确认并回显。同修订同正文不重复写；新修订以已结算行为基线另发请求
 *     （同字新修订不由旧回执清除）。
 *   · 传输两次失败、result_unknown、unknown、unrecorded、复领缺可信结算：留原
 *     件与意图，本次写按失败呈现（不无限等待、不自动换号、不以正文相等推断已
 *     提交）。确认通信单独失败不反改已提交终态（意图已观察释放，确认由后续
 *     acknowledgeReady 补齐）。
 *
 * ── 权威代际复查（L3b-r3 返工 1，独立审核 I-1；T6.3-N 扩及无前驱）──
 * persistence.write 只在写体入口核对接纳刻权威代际；会话等待（无前驱首写的
 * 惰性 start()）、原号核实（cancel）与复领（submit）同为异步窗口，结构事件可
 * 在窗口内推进权威代际。等待与结算窗完成后、回显与取号之前以同一接纳刻代际
 * 统一复查（无前驱同样复查——迟到回执禁结算不等于允许旧任务先提交，INV-196）：
 * 已进=本次写过期——不回显旧前驱（旧代行不得记成当前代权威行、不推进因果基线
 * 与 savedAt）、不分配请求号、不提交；抛 NoteWriteExpired，调用面按过期回执
 * 落定（不是写失败，不记本轮失败），草稿保留，下一次独立保存以新代际重新起步。
 * 有前驱时前驱自身的账（关联、观察、确认、注销原件）照常了结——它记录的是已
 * 发生的事实，与权威代际无关。
 *
 * ── 传输 ──
 * 首次传输失败只用原号原件重交一次（提交、核实与复领同规则）；再失败上抛。
 *
 * ── 架构层 ──
 * notes 域内部件；import api/client、renderer/shared/history 客户端面与总评关联
 * 件（notes-topic-reconcile 不回引本件，零环）。
 */
import { api as notesApi, unwrap } from '../../api/client'
import {
  acknowledgeReady,
  allocateTopicHistoryRequestId,
  api as topicApi,
  confirmOrdinaryReply,
  ensureTopicHistorySession,
  observeAndRefresh,
  observeOrdinaryReply,
  type TopicHistoryClientState,
  type TopicHistorySubmitResponseData
} from '../../shared/history/topic-history-client'
import { settleTopicFinalizeIntent } from '../../shared/history/topic-finalize-intent-registry'
import { noteTopicTabInstanceId } from '../../shared/history/note-topic-ports'
import { currentRendererHistorySource } from '../../shared/history/renderer-history-source'
import { currentReaderAuthorityEpoch, currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { readerNoteSaveChangeSchema } from '@shared/history/reader-topic-contract'
import type {
  TopicHistoryCancelResponse,
  TopicHistoryIpcUnit
} from '@shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '@shared/history/topic-contract'
import type { Note } from '@shared/models/note'
import type { WriteIdentity } from '../../shared/history/write-round'
import { recordNoteUnitAssociation } from './notes-topic-reconcile'

/** 一次总评写的输入（persistence 在篇链任务体内提供）。 */
export interface NoteTopicWriteInput {
  workspaceId: string
  paperId: string
  /** 接纳刻冻结的正文 */
  content: string
  /** 输入修订（宿主编辑序号快照）；与前驱同修订同正文=不重复写。 */
  revision: number
  /** 接纳刻权威代际（persistence.write 写体入口核对的同一值）：前驱结算后复查，
   *  已进=本次写过期（见头注「权威代际复查」）。 */
  authorityEpochAtDispatch?: number
  /** 物理基线取值：前驱结算、回显推进后取有效值（缺行=null）。 */
  expectedRow(): Note | null
  /** 已结算前驱的回显回喂（权威回显、因果基线与宿主未保存标记）。 */
  echo(row: Note): void
}

interface NoteRequestOriginal {
  generation: string
  workspaceId: string
  /** 冻结请求：同号同载荷重交与核实的唯一依据。 */
  request: TopicHistoryRequest
  unit: TopicHistoryIpcUnit
  revision: number
  content: string
  echo(row: Note): void
}

/** 已了结的前驱中「已提交」一支的结算结果（供同修订判定；非同修订时回显）。 */
interface PriorCommit {
  row: Note
  revision: number
  content: string
  echo(row: Note): void
}

/**
 * [L3b-r3 返工 1；T6.3-N 扩及无前驱] 过期信号：会话等待或前驱结算窗完成后接纳刻
 * 权威代际已进（结构事件发生在惰性 start()、原号核实/复领的异步窗口内）。不是
 * 写失败——调用面按过期回执落定，不记本轮失败。
 */
export class NoteWriteExpired extends Error {
  constructor() {
    super('总评隔离写接纳后权威代际已进')
    this.name = 'NoteWriteExpired'
  }
}

/** 未决原件（键=篇）：前驱未了结时后继不取号，同篇同时至多一笔。 */
const originals = new Map<string, NoteRequestOriginal>()

const UNRESOLVED = '总评原请求核实未决'
/** 提交回执的明确终态（status 入投影终态集合者；stale=未执行即作废）。 */
const DEFINITE = new Set(['committed', 'no_change', 'rejected', 'failed', 'cancelled', 'stale'])

/** 核实调用体（冻结请求原样入信封；信封类型=传输面的 IPC 形状，与提交面同源）。 */
type CancelCall = Parameters<ReturnType<typeof topicApi>['cancel']>[0]
function cancelCall(prior: NoteRequestOriginal): CancelCall {
  return { generation: prior.generation, request: prior.request } as CancelCall
}

/**
 * 传输规则：首次失败只用同一请求重交一次，再失败上抛（提交、核实与复领同规则）。
 * 三处调用点各以「try 首发／catch 重交」内联两次 await，不套异步包装——无前驱的
 * 首次提交沿原跳数落定（收口面的微任务排空深度不变）。
 */
/**
 * 取消回执的终态观察（cancelTopicHistoryRequest 同构）：终态入投影、按连续
 * 前缀确认、释放意图。只用于非提交终态——已提交一支须先复领结算行。
 */
async function observeCancelTerminal(session: TopicHistoryClientState, response: TopicHistoryCancelResponse): Promise<void> {
  // result_unknown 不入投影账本（结果未知不得伪记为终态）——调用面已排除，此处守类型
  if (response.status === 'result_unknown') return
  session.projection.observeResponse({
    requestId: response.requestId,
    generation: response.generation,
    currentGeneration: response.currentGeneration,
    currentVersion: response.currentVersion,
    status: response.status,
    ...(response.reason === undefined ? {} : { reason: response.reason }),
    ...(response.committedVersion === undefined ? {} : { committedVersion: response.committedVersion })
  })
  await acknowledgeReady(session).catch(() => false)
  settleTopicFinalizeIntent(response.requestId)
}

/**
 * 复领回执的可信结算判读：已提交、带结算单元、单元身份与命令与篇同原件一致、
 * 提交版本同取消回执、载荷属本课题本篇。任一不符=null（不以正文相等推断）。
 */
function trustedSettlement(
  paperId: string,
  prior: NoteRequestOriginal,
  session: TopicHistoryClientState,
  response: TopicHistorySubmitResponseData,
  committedVersion: number | undefined
): Note | null {
  const settled = response.settledUnit
  if (
    response.status !== 'committed' ||
    response.currentGeneration !== session.generation ||
    settled === undefined ||
    response.committedVersion === undefined ||
    response.committedVersion !== committedVersion ||
    settled.unitId !== prior.unit.unitId ||
    settled.domain !== 'reader' ||
    settled.command !== 'paper-note-save' ||
    settled.scopeId.length !== 1 ||
    settled.scopeId[0] !== paperId
  ) {
    return null
  }
  const change = readerNoteSaveChangeSchema.safeParse(settled.forward)
  if (!change.success || change.data.workspaceId !== prior.workspaceId || change.data.paperId !== paperId) return null
  return change.data.after
}

/** 用原号原件复领已提交的结算单元（取消响应不带结算行，故先不确认回收）。 */
async function reclaimOriginal(
  paperId: string,
  prior: NoteRequestOriginal,
  session: TopicHistoryClientState,
  committedVersion: number | undefined
): Promise<Note> {
  let response: TopicHistorySubmitResponseData
  try {
    response = await unwrap(topicApi().submit({ generation: prior.generation, request: prior.request }))
  } catch {
    try {
      response = await unwrap(topicApi().submit({ generation: prior.generation, request: prior.request }))
    } catch {
      throw new Error(UNRESOLVED)
    }
  }
  const row = trustedSettlement(paperId, prior, session, response, committedVersion)
  const settled = response.settledUnit
  if (row === null || settled === undefined || response.committedVersion === undefined) throw new Error(UNRESOLVED)
  recordNoteUnitAssociation(paperId, settled, response.committedVersion)
  await observeAndRefresh(session, response).catch(() => undefined)
  // 确认是尽力跟进：通信单独失败不改判已提交终态，后续 acknowledgeReady 补齐
  const confirmationOk = await acknowledgeReady(session).catch(() => false)
  void confirmationOk
  originals.delete(paperId)
  return row
}

/**
 * 先处理同篇的未决前驱。了结=返回（已提交一支携结算行）；未了结=抛出——
 * 调用方按失败呈现且不取新号。
 */
async function settlePriorOriginal(
  paperId: string,
  session: TopicHistoryClientState
): Promise<PriorCommit | null> {
  const prior = originals.get(paperId)
  if (prior === undefined) return null
  if (prior.generation !== session.generation) {
    // 换代不复用旧请求：旧代账本随会话消亡，意图已随会话绑定清理
    originals.delete(paperId)
    return null
  }
  let cancel: TopicHistoryCancelResponse
  try {
    cancel = await unwrap(topicApi().cancel(cancelCall(prior)))
  } catch {
    try {
      cancel = await unwrap(topicApi().cancel(cancelCall(prior)))
    } catch {
      throw new Error(UNRESOLVED)
    }
  }
  if (cancel.unrecorded === true) throw new Error(UNRESOLVED)
  if (cancel.status === 'committed') {
    const row = await reclaimOriginal(paperId, prior, session, cancel.committedVersion)
    return { row, revision: prior.revision, content: prior.content, echo: prior.echo }
  }
  // result_unknown / unknown：仍未知——留原件与意图
  if (!DEFINITE.has(cancel.status)) throw new Error(UNRESOLVED)
  await observeCancelTerminal(session, cancel)
  originals.delete(paperId)
  return null
}

/**
 * 总评物理写单口（唯一路由）：失败抛回（persistence.write 统一记失败与 onFailed），
 * 零降级。返回行=事务内实读回显（committed）或只读权威行校验的在场行（no_change
 * 同值——真实 updatedAt 消 P，不捏造）；null=缺行且目标空文的零业务写确认（调用
 * 面保后来 P、不调用真写回调）。
 */
export async function writeNoteViaTopic(input: NoteTopicWriteInput): Promise<Note | null> {
  const originInstance = noteTopicTabInstanceId(input.paperId)
  // [T6.3-B] 接纳刻冻结已核实的活动夹上下文（第一次等待之前读取；会话等待
  // 与前驱结算窗内活动夹变化不回读新值——提交仍用此处冻结值）
  const folderSource = currentRendererHistorySource()
  // 无前驱时沿原顺序：实例/来源缺席 fail-closed 在会话启动之前（零意图零分配）
  if (!originals.has(input.paperId) && originInstance === undefined) throw new Error('总评隔离写缺少 tab 实例身份')
  if (!originals.has(input.paperId) && folderSource === null) throw new Error('总评隔离写缺少已核实活动夹来源')
  const session = await ensureTopicHistorySession()
  if (session.workspaceId !== input.workspaceId) throw new Error('总评隔离写课题已变化')
  // 无未决前驱不进入核实（同步判空）；会话等待（无前驱首写的惰性 start()）与
  // 前驱结算同为异步窗，其后统一复查（下一行）
  const prior = originals.has(input.paperId) ? await settlePriorOriginal(input.paperId, session) : null
  // [T6.3-N] 会话等待与前驱结算的异步窗内权威代际可能已进：过期操作不回显旧
  // 前驱、不取号、不提交（INV-196：旧任务即使业务正文相同也不提交；头注
  // 「权威代际复查」）——先于同修订短路、回显与请求号分配
  if (currentReaderAuthorityEpoch() !== input.authorityEpochAtDispatch) throw new NoteWriteExpired()
  // 同修订同正文：前驱已提交即本次内容已在库——不重复写、不另取号（结算行沿普通
  // 成功回喂路径回显）
  if (prior !== null && prior.revision === input.revision && prior.content === input.content) return prior.row
  if (originInstance === undefined) throw new Error('总评隔离写缺少 tab 实例身份')
  // [T6.3-B] 前驱了结后的新号路径同样要求已核实的活动夹上下文（取号前拒绝；
  // 已接收的复领走原冻结请求，不经此处）
  if (folderSource === null) throw new Error('总评隔离写缺少已核实活动夹来源')
  // 新修订：前驱结算行先回显（权威基线、因果基线与宿主未保存标记），本笔以其为基线
  prior?.echo(prior.row)
  // 前驱已结算：按其回显推进后的因果基线冻结本笔 expected
  const expectedRow = input.expectedRow()
  const requestId = allocateTopicHistoryRequestId(session)
  const unit: TopicHistoryIpcUnit = {
    unitId: crypto.randomUUID(),
    domain: 'reader',
    scopeId: [input.paperId],
    command: 'paper-note-save',
    forward: {
      kind: 'paper-note-save',
      workspaceId: input.workspaceId,
      paperId: input.paperId,
      contentMd: input.content,
      expectedRow: expectedRow === null ? null : structuredClone(expectedRow)
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  const request: TopicHistoryRequest = { requestId, unit, originInstance, source: folderSource }
  originals.set(input.paperId, {
    generation: session.generation,
    workspaceId: input.workspaceId,
    request,
    unit,
    revision: input.revision,
    content: input.content,
    echo: input.echo
  })
  let response: TopicHistorySubmitResponseData
  try {
    response = await unwrap(topicApi().submit({ generation: session.generation, request }))
  } catch {
    // 丢回执沿 W1 惯例（按 ID 核账）：同号同载荷重试一次——先次已执行则共享终态
    //（只结算一次），未到达则本次执行；再失败按业务失败呈现，原件保留待核实
    try {
      response = await unwrap(topicApi().submit({ generation: session.generation, request }))
    } catch {
      throw new Error('总评隔离写传输失败')
    }
  }
  if (response.unrecorded !== true && DEFINITE.has(response.status)) originals.delete(input.paperId)
  await observeOrdinaryReply(session, response)
  const ack = confirmOrdinaryReply(session, response)
  if (ack === null) throw new Error('总评隔离写课题已变化')
  await ack
  if (response.status === 'committed') {
    const settled = response.settledUnit
    const parsed = settled !== undefined && settled.unitId === unit.unitId
      ? readerNoteSaveChangeSchema.safeParse(settled.forward)
      : { success: false as const }
    if (!parsed.success || settled === undefined) throw new Error('总评隔离写回执缺少结算行')
    if (response.committedVersion !== undefined) {
      recordNoteUnitAssociation(input.paperId, settled, response.committedVersion)
    }
    return parsed.data.after
  }
  if (response.status === 'no_change') {
    // 无变化分型：只读权威行校验当前修订——不捏造 Note/时戳消 P
    const row = await unwrap(notesApi.notes.get({ paperId: input.paperId }))
    if (expectedRow === null && row === null && input.content === '') return null
    if (row !== null && row.id === expectedRow?.id && row.contentMd === input.content) return row
    throw new Error('总评无变化回执缺少可证实端态')
  }
  throw new Error(`总评隔离写未提交：${response.status}${response.reason === undefined ? '' : `（${response.reason}）`}`)
}

/** 本次写的身份（接纳刻冻结）：课题、篇与打开实例——缺席留空段，不编造。 */
export function noteWriteIdentity(paperId: string): WriteIdentity {
  return { workspaceId: currentReaderHistoryWorkspaceId(), paperId, instanceId: noteTopicTabInstanceId(paperId) }
}

/** 该篇有未决原请求（已发出、终态未核实）：保存结果待确认，不得按失败重写。 */
export function noteSaveAwaitingVerify(paperId: string): boolean {
  return originals.has(paperId)
}

/** 测试隔离锚（生产代码不调用；resetNoteTopicWriteForTests 统一调用）：清未决原件。 */
export function resetNoteTopicOriginalsForTests(): void {
  originals.clear()
}
