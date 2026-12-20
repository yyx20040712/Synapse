/**
 * [F-CLOSERETRY-01] annotation-draft-retry —— 已卸载批注草稿的重试身份与离体资格
 * （叶子件；定案=docs/design/2026-11-27_b6-reader-toolbar-save-design.md §5.2，
 * 合同=docs/invariants.md INV-141）。
 *
 * ── 行为层 ──
 * - 唯一地址 K={paperId, annotationId, draftId}：draftId 是 renderer 会话内一次编辑器
 *   挂载绑定的不可复用身份（同 id 同值重挂也不是同一 K）。绑定时记下课题、tab 实例、
 *   批注写代际与文本代际。重挂由新身份接管（仍活的旧身份把尝试/失败记录交给它）；旧
 *   身份的迟到 cleanup/回执按身份比对后忽略——不删、不置失败、不重排新身份。
 * - 数据持有方仍是 annotation-draft-registry（正文快照 {comment,failed}）；本件只持
 *   「谁可以经哪个既有写口处理这份草稿」：冻结目标行、写前基线（可证明的 expected）
 *   与固定写端。不保留已销毁的控制器、DOM 或第二份可编辑正文，自身不含写路。
 * - 尝试：挂载期普通写/裸预写派发时绑定原 K 与所写值；写体按原回显回报——成功等值
 *   清条目，失败记录真实原因（null=无具体异常的裸失败）。反向写不建尝试。
 *   主动保存只对已收到 rejected/failed 的明确失败直接重试。结果未知时，存活重挂
 *   继承该事实，后续普通失败不能覆盖。起步快照还固定能核实原请求的身份和起点已
 *   失效的失败身份；核实取得终态后才解除对应的未知标记。没有原件的未知、stale、
 *   裸失败和读不到结算行不获得重试资格。用户选择关页重试时仍逐条处理本篇失败。
 * - 离体资格（关闭复查的「本篇失败条目」）：已卸载 ∧ 身份仍活 ∧ 正文在场 ∧ 实际尝试
 *   过 ∧ 失败未恢复。未尝试 dirty 不获资格；总评键不建身份。
 * - 只读呈报面（Task 8 / A）：peekDetachedDraftFailures 供文件夹写投影读取同一批
 *   失败条目，peekMountedDraftFailure 读取重挂后挂在挂载身份上的失败原因；两者都
 *   不带本件读面的惰性清理（撤失效身份、吸收文本代际基线）。
 * - 失效三段守卫：注册前（卸载交接）/实际 IPC 前/回执作用于 store 前——失效即撤可
 *   执行体并给出具体原因，只传回身份与原因，不留可重放载荷。
 * - tab 实例与目标在场的存活事实由宿主注入（本件不 import store——防
 *   reader.store→注册表→reader.store 环）。
 *
 * ── 接口层 ──
 * - export interface AnnotationDraftKey / DraftWriteAttempt / DraftHostLiveness
 * - export type DetachedDraftWrite / DraftWriteOutcome
 * - export const DETACHED_DRAFT_REASONS
 * - export function bindAnnotationDraftRetry / detachAnnotationDraftRetry /
 *   releaseAnnotationDraftRetries
 * - export function beginDraftWriteAttempt / settleDraftWriteAttempt / detachedWriteVoided
 * - export function detachedDraftFailures / snapshotDetachedDraftEntries /
 *   retryDetachedDraftFailures / peekDetachedDraftFailures / peekMountedDraftFailure
 */
import type { Annotation } from '@shared/models/annotation'
import { laneDrain } from '../../../shared/tab-write-lane'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { textGeneration } from '../state/reader-text-history'
import { annotationDraftSaved, annotationWriteGen, isAnnotationWriteLive, peekAnnotationDraft } from './annotation-draft-registry'
import { notifyDraftIo } from './draft-io-state'

export interface AnnotationDraftKey { paperId: string; annotationId: string; draftId: number }

/** 失败回报的资格来源：explicit=收到明确 rejected/failed 终态；unknown=无回执/缺结算行；
 *  stale=已观察但非明确失败；缺省=裸失败等无资格。 */
export type DraftWriteFailureKind = 'explicit' | 'unknown' | 'stale'
export type DraftWriteOutcome =
  | { ok: true; comment: string }
  | { ok: false; reason: string | null; failureKind?: DraftWriteFailureKind }

/** 写体两端的窄参数：随写携带的身份与冻结基线；写路（篇链/收口）仍由写体自己决定 */
export interface DraftWriteAttempt {
  readonly key: AnnotationDraftKey
  /** 本条批注的输入修订；存活重挂继承，同字回改仍产生不同修订。 */
  readonly revision?: number
  /** 离体重试=true：写体在 IPC 前/回执前核对身份，并以冻结基线作 expected */
  readonly detached: boolean
  /** 离体时的可证明 expected（该身份最后已知落库行）；挂载期写=undefined（沿写体现值） */
  readonly expectedRow: Annotation | undefined
  isLive(): boolean
  /** 撤可执行体并回报失效原因（失效结果只含身份与原因） */
  invalidate(): string
  /** 真实结果回报：首次生效；身份已被替换/已撤的迟到回报忽略 */
  report(outcome: DraftWriteOutcome): void
}

/** 宿主注入的存活事实：null=该身份的 tab 实例与目标标注仍在场；字符串=失效原因 */
export type DraftHostLiveness = (key: AnnotationDraftKey, instanceId: string) => string | null

/** 固定写端：批注现有 flush 写端（常规 autosaveComment→篇链→writeTask；隔离档 dispatchCommentSave 收口） */
export type DetachedDraftWrite = (comment: string, attempt: DraftWriteAttempt) => Promise<boolean>

export const DETACHED_DRAFT_REASONS = {
  deleted: '原批注已删除，不可重试', stale: '批注草稿代际已失效，不可重试',
  workspace: '课题已切换，不可重试', tab: '所在标签页已关闭或重新打开，不可重试'
} as const

interface DraftRetryRecord {
  key: AnnotationDraftKey; workspaceId: string; instanceId: string
  /** 绑定刻的批注写代际与文本代际（删除发起/结构事件/操作层恢复旧文即失配）。
   *  textGenKnown=false=绑定刻无文本会话（代际 0 仅是「尚未存在」）：隔离档首写经
   *  ordinaryTextHistoryContext 首建会话使代际 0→1 属合法生命周期而非失效——首次
   *  存活评估时吸收为基线，此后严格比对（已有会话的重挂捕获即真基线，立即严格） */
  gen: number; textGen: number; textGenKnown: boolean
  target: Annotation; write: DetachedDraftWrite; detached: boolean
  /** 写前已知落库正文（离体时的可证明 expected） */
  persistedComment: string
  revision: number
  attempted: boolean; failed: boolean
  /** 最近一次失败的真实原因；null=无具体异常的裸失败 */
  failure: string | null
  /** 明确失败资格：收到 rejected/failed 回执且无未知事实；主动保存只重试此类身份 */
  explicitFailure: boolean
  /** 无回执/缺结算行未知事实：粘性（后续普通失败不覆盖），存活重挂继承 */
  unknown: boolean
  /** 本轮失效原因（撤可执行体后保留——关闭错误轮据此不放行） */
  invalid: string | null
  /** 同一身份的在途重试（共享/等待该次结果） */
  flight: Promise<string | null> | null
}

/** 本篇失败条目快照：comment=本轮待写正文；reason=真实失败原因（null=裸失败，调用方用领域兜底文字） */
export type DetachedDraftFailure = { key: AnnotationDraftKey; comment: string; reason: string | null }
/** 同步快照条目：deadReason=起点已失效原因（随本轮保留，不先被过滤查询摘除） */
export type DetachedDraftSnapshotEntry = DetachedDraftFailure & { deadReason: string | null }

let nextDraftId = 1
/** annotationId → 当前身份记录（重挂即替换） */
const records = new Map<string, DraftRetryRecord>()
/** paperId → annotationId 集（逐篇查询——关闭 B 不枚举 A；空集随关 tab/整体释放清出） */
const papers = new Map<string, Set<string>>()

/** 撤身份记录（只撤仍是当前身份的记录——不触碰已接管的新身份） */
function forget(rec: DraftRetryRecord): void {
  if (records.get(rec.key.annotationId) !== rec) return
  records.delete(rec.key.annotationId)
  papers.get(rec.key.paperId)?.delete(rec.key.annotationId)
}

/**
 * 身份存活：本件自持事实（当前身份/墓碑/写代际/文本代际/课题）＋宿主注入事实；null=活。
 * absorb=false 为只读评估（Task 8 / A 文件夹写投影）：尚未吸收文本代际基线的身份
 * 此刻不比较也不写入——基线仍留给写路径的首次评估吸收，投影读取不改变它。
 */
function livenessOf(rec: DraftRetryRecord, host?: DraftHostLiveness, absorb = true): string | null {
  const { annotationId: id, paperId } = rec.key
  if (records.get(id) !== rec) return DETACHED_DRAFT_REASONS.stale
  if (!isAnnotationWriteLive(id, annotationWriteGen(id))) return DETACHED_DRAFT_REASONS.deleted
  if (annotationWriteGen(id) !== rec.gen) return DETACHED_DRAFT_REASONS.stale
  const textGen = textGeneration({ paperId, kind: 'annotation-comment', annotationId: id })
  if (rec.textGenKnown) {
    if (textGen !== rec.textGen) return DETACHED_DRAFT_REASONS.stale
  } else if (absorb) {
    rec.textGen = textGen
    rec.textGenKnown = true
  }
  if (currentReaderHistoryWorkspaceId() !== rec.workspaceId) return DETACHED_DRAFT_REASONS.workspace
  return host?.(rec.key, rec.instanceId) ?? null
}

/**
 * 写体结果按身份结算（原 report 体内迁驻——行为零变）：真实结果首次生效；成功等值
 * 清条目；失败记录真实原因与资格（裸失败不抹既有真实原因，未知事实粘性）。
 */
function applyDraftWriteOutcome(rec: DraftRetryRecord, outcome: DraftWriteOutcome): void {
  rec.failed = !outcome.ok
  // 裸失败（reason=null）不抹既有真实原因——共享在途收口的迟到同值结果
  // （reportWriteOutcome 零原因回报）不得覆盖首发写已记录的可显示错误
  rec.failure = outcome.ok ? null : (outcome.reason ?? rec.failure)
  if (outcome.ok) {
    rec.explicitFailure = false
    annotationDraftSaved(rec.key.annotationId, outcome.comment)
    return
  }
  // 未知事实一经出现即保留事实（后续普通失败不覆盖）；明确失败仅在无未知时获资格；
  // stale 撤资格；裸失败不产生资格也不抹既有真实失败/未知事实。
  if (outcome.failureKind === 'unknown') {
    rec.unknown = true
    rec.explicitFailure = false
  } else if (outcome.failureKind === 'explicit') {
    if (!rec.unknown) rec.explicitFailure = true
  } else if (outcome.failureKind === 'stale') {
    rec.explicitFailure = false
  }
}

/** 离体条目的失败判定（写路径与只读投影共用）：实际尝试过且回执或草稿表记失败 */
function isDetachedFailure(rec: DraftRetryRecord, body: ReturnType<typeof peekAnnotationDraft>): boolean {
  return rec.attempted && (rec.failed || body?.failed === true)
}

function makeAttempt(rec: DraftRetryRecord, comment: string, detached: boolean, host: DraftHostLiveness | undefined): DraftWriteAttempt {
  let settled = false
  rec.attempted = true
  return {
    key: rec.key,
    revision: rec.revision,
    detached,
    expectedRow: detached ? { ...rec.target, comment: rec.persistedComment } : undefined,
    isLive: () => livenessOf(rec, host) === null,
    invalidate: (): string => {
      settled = true
      return (rec.invalid = livenessOf(rec, host) ?? DETACHED_DRAFT_REASONS.stale)
    },
    report: (outcome) => {
      if (settled || records.get(rec.key.annotationId) !== rec) return
      settled = true
      applyDraftWriteOutcome(rec, outcome)
      // [Task 8 / A] 身份的失败/未知事实变更后发布只读通知（文件夹写投影据此重读）
      notifyDraftIo(rec.key.paperId)
    }
  }
}

/** 挂载绑定：生成 K 并记下课题/tab 实例/批注写代际/文本代际。无实例身份=不建（fail-closed，
 *  dispatchCommentSave 同口径——生产 tab 恒有 instanceId，缺席仅测试夹具或异常态） */
export function bindAnnotationDraftRetry(input: { target: Annotation; instanceId: string | undefined; write: DetachedDraftWrite }): AnnotationDraftKey | null {
  const { target, instanceId, write } = input
  if (instanceId === undefined) return null
  const { id: annotationId, paperId } = target
  const prev = records.get(annotationId)
  // 重挂接管：旧身份仍活时继承其尝试与失败记录（同一份未落库正文的真实原因）；已失效的不继承
  const live = prev?.instanceId === instanceId && prev.key.paperId === paperId && livenessOf(prev) === null ? prev : null
  const key: AnnotationDraftKey = { paperId, annotationId, draftId: nextDraftId }
  nextDraftId += 1
  records.set(annotationId, {
    key, workspaceId: currentReaderHistoryWorkspaceId(), instanceId, gen: annotationWriteGen(annotationId),
    textGen: textGeneration({ paperId, kind: 'annotation-comment', annotationId }),
    textGenKnown: textGeneration({ paperId, kind: 'annotation-comment', annotationId }) !== 0,
    target, write, detached: false, persistedComment: target.comment, attempted: live?.attempted ?? false,
    revision: live?.revision ?? 0,
    failed: live?.failed ?? false, failure: live?.failure ?? null,
    explicitFailure: live?.explicitFailure ?? false, unknown: live?.unknown ?? false,
    invalid: null, flight: null
  })
  papers.set(paperId, new Set([...(papers.get(paperId) ?? []), annotationId]))
  return key
}

/** 卸载交接：persistedComment=控制器最后已知落库正文——有残留时登记离体资格（注册前核对
 *  自身存活；无可证明基线或已失效=撤可执行体）；null=无残留卸载，撤本身份 */
export function detachAnnotationDraftRetry(key: AnnotationDraftKey | null, persistedComment: string | null): void {
  if (key === null) return
  const rec = records.get(key.annotationId)
  if (rec === undefined || rec.key.draftId !== key.draftId) return
  if (persistedComment === null || livenessOf(rec) !== null) {
    forget(rec)
    return
  }
  rec.detached = true
  rec.persistedComment = persistedComment
}

/** 关 tab（closeOne）按原实例释放本篇身份：同 paperId 重开的新实例条目不动；无参=closeAll 整体释放 */
export function releaseAnnotationDraftRetries(paperId?: string, instanceId?: string): void {
  for (const annotationId of [...(paperId === undefined ? records.keys() : papers.get(paperId) ?? [])]) {
    const rec = records.get(annotationId)
    if (rec !== undefined && (paperId === undefined || rec.instanceId === instanceId)) forget(rec)
  }
}

/** 只跟踪当前挂载的用户修改。失焦、重新提交和同篇其他目标的修改不推进该修订。 */
export function markDraftEdited(key: AnnotationDraftKey | null): void {
  if (key === null) return
  const rec = records.get(key.annotationId)
  if (rec?.key.draftId === key.draftId) rec.revision += 1
}

/**
 * [Task5/BR1-S2 核后资格] 原件核实结论（真实终态已证）解除当前身份的未知粘滞。
 * 只按当前 K 的已核证据解除这一次未知——普通 explicit 回报不得解除（未知事实
 * 只让位于已核事实，不对所有 explicit 取消 unknown）；身份被重挂替换时不动作。
 */
export function resolveDraftWriteUnknownByReceipt(annotationId: string): void {
  const rec = records.get(annotationId)
  if (rec !== undefined) rec.unknown = false
}

/** 挂载期写派发：绑定原 K 与所写值（无身份=undefined——总评宿主/无实例 tab） */
export function beginDraftWriteAttempt(key: AnnotationDraftKey | null, comment: string): DraftWriteAttempt | undefined {
  const rec = key === null ? undefined : records.get(key.annotationId)
  return rec !== undefined && rec.key.draftId === key?.draftId ? makeAttempt(rec, comment, false, undefined) : undefined
}

/** 写端口回执结算：有身份=按身份回报（写体未先报时兜底：成功等值清/失败=裸失败）；无身份=原等值清 */
export function settleDraftWriteAttempt(attempt: DraftWriteAttempt | undefined, ok: boolean, comment: string, registryKey: string): void {
  if (attempt === undefined) {
    if (ok) annotationDraftSaved(registryKey, comment)
    return
  }
  attempt.report(ok ? { ok: true, comment } : { ok: false, reason: null })
}

/** 写体两端的离体身份核对：失效即撤可执行体并记下具体原因（true=本次写作废——零写/零回显） */
export function detachedWriteVoided(attempt: DraftWriteAttempt | undefined): boolean {
  if (attempt === undefined || !attempt.detached || attempt.isLive()) return false
  attempt.invalidate()
  return true
}

/** 已结算、无正文且无失败凭据、无在途重试的残留身份：不是失败稿，显式快照不将其
 *  当失效失败呈报。空串正文也是稿——只按条目是否存在判，不按正文真值。 */
function isSettledEmptyDraft(rec: DraftRetryRecord, body: ReturnType<typeof peekAnnotationDraft>): boolean {
  return rec.attempted && !rec.failed && rec.failure === null && rec.flight === null && body === null
}

/** 本篇离体条目快照（逐篇寻址——不靠 tab 的 dirty 位、不用全表判定）。deadReason=
 *  起点已失效的具体原因（身份随即撤出——失效进快照不静默吞）；null=存活待重试。
 *  [F-CLOSERETRY-01 回炉 B2] 重试轮以此为本轮快照：错误相后、入队前的失效不被
 *  过滤式查询吞掉（当前错误轮不得因条目刚消失而放行或退通用文字）。
 *  显式保存只允许明确失败重试或按现存原件核实。未知而无原件、裸失败、stale
 *  和缺结算行不获得重写资格，保留为失败余量。 */
type CanVerify = (paperId: string, annotationId: string, instanceId: string) => boolean

function detachedDraftEntries(
  paperId: string,
  host: DraftHostLiveness,
  canVerify?: CanVerify
): DetachedDraftSnapshotEntry[] {
  const activeRetry = canVerify !== undefined
  const out: DetachedDraftSnapshotEntry[] = []
  for (const annotationId of [...(papers.get(paperId) ?? [])]) {
    const rec = records.get(annotationId)
    if (rec === undefined) {
      papers.get(paperId)?.delete(annotationId)
      continue
    }
    if (!rec.detached) continue
    const body = peekAnnotationDraft(annotationId)
    if (activeRetry && isSettledEmptyDraft(rec, body)) {
      forget(rec)
      continue
    }
    const failed = isDetachedFailure(rec, body)
    const dead = livenessOf(rec, host)
    if (dead !== null) {
      forget(rec)
      // 默认关页/呈报沿用原全量；主动保存仅保留失效的失败身份以便报错拦成功
      if (!activeRetry || failed) {
        out.push({ key: rec.key, comment: body?.comment ?? '', reason: rec.failure, deadReason: dead })
      }
      continue
    }
    if (body === null) {
      forget(rec)
      continue
    }
    if (!failed) continue
    if (activeRetry && (!rec.explicitFailure || rec.unknown) && !canVerify(paperId, annotationId, rec.instanceId)) continue
    out.push({ key: rec.key, comment: body.comment, reason: rec.failure, deadReason: null })
  }
  return out
}

/** 本篇离体失败条目（呈报/余量复查用——只含存活可寻址身份）；已失效身份的呈报由
 *  重试轮的 outcomes 承载，不留可重放载荷 */
export function detachedDraftFailures(paperId: string, host: DraftHostLiveness): DetachedDraftFailure[] {
  return detachedDraftEntries(paperId, host)
    .filter((entry) => entry.deadReason === null)
    .map(({ key, comment, reason }) => ({ key, comment, reason }))
}

/**
 * [Task 8 / A] 只读本篇离体失败条目（文件夹写投影消费）：与 detachedDraftFailures
 * 同一失败与存活判定，但不撤身份、不清 papers 残键、不吸收文本代际基线，也不
 * 返回正文。读取因此不改变此后写路径（关页、显式保存）的起点快照与结论——带惰性
 * 清理的 detachedDraftFailures 会把起点已失效的失败身份先撤走，使显式保存少一次
 * 该有的失败。在途重试中的身份（flight 非 null）结果未定，不计入。
 */
export function peekDetachedDraftFailures(
  paperId: string,
  host: DraftHostLiveness
): Array<{ key: AnnotationDraftKey; reason: string | null }> {
  const out: Array<{ key: AnnotationDraftKey; reason: string | null }> = []
  for (const annotationId of papers.get(paperId) ?? []) {
    const rec = records.get(annotationId)
    if (rec === undefined || !rec.detached || rec.flight !== null) continue
    const body = peekAnnotationDraft(annotationId)
    if (body === null || !isDetachedFailure(rec, body)) continue
    if (livenessOf(rec, host, false) !== null) continue
    out.push({ key: rec.key, reason: rec.failure })
  }
  return out
}

/**
 * [Task 8 / A] 只读本篇挂载期失败身份的真实原因（文件夹写投影消费）：失败稿重挂
 * 后由挂载身份接管离体记录（detached=false），失败与原因落在挂载身份上——调用方
 * 据控制器的 failed 态判定后从这里取同一份原因。只读：不撤身份、不吸收文本代际
 * 基线；在途重试中的身份结果未定，不计入。无挂载失败身份=null。
 */
export function peekMountedDraftFailure(paperId: string, host: DraftHostLiveness): { key: AnnotationDraftKey; reason: string | null } | null {
  for (const annotationId of papers.get(paperId) ?? []) {
    const rec = records.get(annotationId)
    if (rec === undefined || rec.detached || rec.flight !== null || !rec.failed) continue
    if (livenessOf(rec, host, false) !== null) continue
    return { key: rec.key, reason: rec.failure }
  }
  return null
}

/**
 * 显式保存起点快照：在首个 await 前同步固定本篇明确失败、有未决原件的身份与
 * 起点失效的失败事实（含 deadReason——不先用 detachedDraftFailures 过滤吞失效）。
 * 按篇寻址，不枚举他篇。未知且无原件、裸失败、stale 或无结算行保留失败余量；
 * 已结算空残留不进入快照。调用方只消费这份快照，不在 drain 后重扫新失败。
 */
export function snapshotDetachedDraftEntries(
  paperId: string, host: DraftHostLiveness, canVerify: CanVerify = () => false
): DetachedDraftSnapshotEntry[] {
  return detachedDraftEntries(paperId, host, canVerify)
}

async function retryOf(rec: DraftRetryRecord, comment: string, host: DraftHostLiveness): Promise<string | null> {
  if (rec.flight !== null) return rec.flight
  const flight = (async (): Promise<string | null> => {
    const dead = livenessOf(rec, host)                              // 入队前核对：未派发→零写，只回具体原因
    if (dead !== null) {
      forget(rec)
      return dead
    }
    const attempt = makeAttempt(rec, comment, true, host)
    // 写端自入篇链（或隔离档收口）：排在前序写之后，链位复判；兑现≠落库——按真实结果回报
    const ok = await rec.write(comment, attempt).catch(() => false)
    attempt.report(ok ? { ok: true, comment } : { ok: false, reason: null })
    return rec.invalid
  })()
  rec.flight = flight
  void flight.then(() => {
    if (rec.flight === flight) rec.flight = null
  })
  return flight
}

async function retrySnapshotEntry(entry: DetachedDraftSnapshotEntry, host: DraftHostLiveness): Promise<string | null> {
  if (entry.deadReason !== null) return entry.deadReason
  const rec = records.get(entry.key.annotationId)
  // 快照后记录被重挂替换/释放：旧身份不得重放，保留失效原因供本轮判失败
  if (rec === undefined || rec.key.draftId !== entry.key.draftId) return DETACHED_DRAFT_REASONS.stale
  return retryOf(rec, entry.comment, host)
}

/** 关闭重试轮：取本篇条目快照（含起点已失效身份及其原因——B2）逐个消费（存活身份
 *  经原篇链排队；同一身份在途共享该次结果），等篇链落定后整篇复查。invalid=本轮失效
 *  的具体原因（起点失效与链位失效同权进 outcomes——条目刚消失不放行）；
 *  remaining=仍失败的存活条目（整篇复查——不是「一个成功=清全篇」）。
 *  可选 fixedEntries=调用方起点同步固定的快照（显式保存用；缺省沿关闭轮现场取）。 */
export async function retryDetachedDraftFailures(
  paperId: string,
  host: DraftHostLiveness,
  fixedEntries?: readonly DetachedDraftSnapshotEntry[]
): Promise<{ invalid: string | null; remaining: DetachedDraftFailure[] }> {
  const entries = fixedEntries ?? detachedDraftEntries(paperId, host)
  const outcomes = await Promise.all(entries.map((entry) => retrySnapshotEntry(entry, host)))
  await laneDrain(paperId)
  return { invalid: outcomes.find((reason) => reason !== null) ?? null, remaining: detachedDraftFailures(paperId, host) }
}
