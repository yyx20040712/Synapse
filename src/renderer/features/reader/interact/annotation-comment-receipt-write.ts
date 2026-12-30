/**
 * Task 5 / BR1 批注 comment 写记账与原件核账结果的业务应用域件（同域新增件，
 * 自 annotation-comment-isolation 拆出；提交记账体、篇级修订终态权威记录与回
 * 显应用在本件，裸写体另拆 annotation-comment-raw 叶件，函数与注释随代码迁移）。
 *
 * ── 提交记账体（普通写与裸写共用）──
 * - 发 IPC 前以最新代际复核（判废零写，已分配请求按原冻结载荷登记取消）；
 *   丢回执沿 W1 惯例同号补传一次（REV7-1 次数不变），收到实际终态后先复核放
 *   弃资格再应用回显/呈现/凭据（W4-REV6-1）。
 * - [Task5/BR1] 前驱未结不派本号（§2.3）：链任务体内先核前驱原件——核准（含
 *   noop/no_change 终态）后仍用已冻结的本号提交（不改载荷）；核实无结论或核
 *   账面判停（本派发过期/目标失效/判废协议账）才按原冻结信封登记取消让位（不
 *   吞号；取消通信亦失效转仅核销队列）；本次核实首次查明明确拒绝/回滚或
 *   no_change 无权威行（已应用业务面 done 且非 ok）同沿该取消让位路径——首次
 *   失败或待处理凭据与当前文字保留，不发送已取号后稿、不取替代号——已排分支
 *   不可忽略 applyReceiptCoreOutcome 的 stop/失败。
 * - [Task5/BR1] 双传无响应且目标存活→待核实：保留原件与原意图，落 pending 权
 *   威记录（裸写预写双断同样挡收口等待面），返回未成功、保稿/U，显示「标注
 *   保存结果待确认」，不冒充确定失败；不在本轮再取号、偷偷重试或签成功。判
 *   废路径的取消经仅核销回退（确认终态只结协议账，不造凭据）。
 *
 * ── 篇级修订终态权威记录 ──
 * 键=课题:篇:tab 实例、目标=注解：ok=已确认成功；failed=真实业务失败凭据；
 * pending=未结（待核实原件在途/当前稿欠写）。普通写与裸写同一落账面：裸写预
 * 写双断落 pending 挡收口等待面；裸写/普通写核实成功或独立写成功按 ok 升级解
 * 除同一目标 verdict（无回显不假清、判废零凭据）；成功结果一律升级（R3 成功
 * 替代语义），非成功不降级覆写已落账面。
 */
import { ANNOTATION_SAVE_FAILED } from '../reader-write-copy'
import { publishPaperFragmentInvalidation } from '../../../shared/paper-fragment-invalidation'
import {
  prepareTopicAnnotationCommentSave,
  submitPreparedTopicAnnotationCommentSave,
  type PreparedTopicAnnotationCommentSave
} from '../../../shared/history/topic-comment-client'
import { readAuthorityRow } from '../../../shared/history/topic-history-client'
import { showToast } from '../../../shared/ui/Toast'
import {
  normalizeTextRawWriteResult,
  type TextHistoryCommandContext,
  type TextRawWriteResult
} from '../../../shared/history/text-history-command-context'
import { recordTextOrdinaryEcho } from '../../../shared/history/text-history-echo'
import type { Annotation } from '@shared/models/annotation'
import { useReaderStore } from '../state/reader.store'
import { isAnnotationWriteLive } from './annotation-draft-registry'
import {
  detachedWriteVoided,
  settleDraftWriteAttempt,
  type DraftWriteAttempt,
  type DraftWriteFailureKind
} from './annotation-draft-retry'
import { recordCommentUnitAssociation } from './annotation-comment-reconcile'
import { cancelPreparedWithWriteOffFallback } from './annotation-comment-receipt-writeoff'
import { verifyReceiptOnce } from './annotation-comment-receipt-verify'
import {
  COMMENT_SAVE_PENDING,
  peekBlockingCommentReceipt,
  peekCommentReceipt,
  receiptRevisionUnchanged,
  receiptTargetLive,
  registerCommentReceipt,
  verifyReceiptNoChangeEchoRow,
  type PendingCommentReceipt,
  type ReceiptCoreOutcome,
  type ReceiptVerifyMode
} from './annotation-comment-receipt'
import type { CommentIsolationWriteArgs } from './annotation-comment-isolation'


/** 修订终态权威记录值：ok=已确认成功；failed=真实业务失败凭据；pending=未结
 *  （待核实原件在途/确认债/当前稿欠写）——收口等待面一律不放行（未结不放行
 *  高亮）。 */
export type ReceiptAwareVerdict = 'ok' | 'failed' | 'pending'

/** 篇级修订终态权威记录（键=篇级等待表同键；不随句柄释放消失——R3）。W4-RR3：
 *  判废/换代取消路径零凭据；pending=未结同样挡收口但不产生失败凭据语义。 */
const closeoutVerdictRecords = new Map<string, Map<string, ReceiptAwareVerdict>>()

/** 篇级等待表键（课题:篇:tab 实例；等待表与权威记录同键单源）。 */
export function waitTableKey(workspaceId: string, paperId: string, tabInstanceId: string | undefined): string {
  return `${workspaceId}:${paperId}:${tabInstanceId ?? ''}`
}

/** 权威记录落账（无篇级句柄的裸写体也经本单源落账）。 */
export function setAnnotationVerdict(key: string, annotationId: string, verdict: ReceiptAwareVerdict): void {
  const records = closeoutVerdictRecords.get(key) ?? new Map<string, ReceiptAwareVerdict>()
  records.set(annotationId, verdict)
  closeoutVerdictRecords.set(key, records)
}

/** 权威记录读面（收口等待面判定用）：任一目标非 ok=不放行。 */
export function paperVerdictBlocked(key: string): boolean {
  const records = closeoutVerdictRecords.get(key)
  if (records === undefined) return false
  for (const verdict of records.values()) {
    if (verdict !== 'ok') return true
  }
  return false
}

/** 目标权威记录清除（显式放弃=删除草稿语义；跨键摘除该注解条目）。 */
export function clearAnnotationVerdict(annotationId: string): void {
  for (const records of closeoutVerdictRecords.values()) {
    records.delete(annotationId)
  }
}

/** 测试隔离锚（权威记录整表清除；生产代码不调用——resetCommentIsolationForTests 委托）。 */
export function resetCommentVerdictsForTests(): void {
  closeoutVerdictRecords.clear()
}

function storeAnnotationRow(paperId: string, annotationId: string): Annotation | null {
  return useReaderStore.getState().tabs?.[paperId]?.annotations?.find((item) => item.id === annotationId) ?? null
}

/** 冻结段行构造（裁决 4）：before=冻结段实读 store 行；after=before 仅替换 comment。 */
export function freezeCommentRows(annotation: Annotation, comment: string): { before: Annotation; after: Annotation } {
  const before = storeAnnotationRow(annotation.paperId, annotation.id) ?? annotation
  return { before, after: { ...before, comment } }
}

/** 写结果回报随写身份（真实原因已由收口端先报时不覆盖——report 首次生效）；
 *  无身份写（总评宿主/无实例 tab）=零回报 */
export function reportWriteOutcome(attempt: DraftWriteAttempt | undefined, result: TextRawWriteResult, comment: string): void {
  if (attempt === undefined) return
  attempt.report(normalizeTextRawWriteResult(result).ok ? { ok: true, comment } : { ok: false, reason: null })
}

/** 收口入口的早退（删除已发起/无实例身份/课题换代）：离体重试身份按失效或裸失败回报 */
export function reportEarlyExit(attempt: DraftWriteAttempt | undefined): void {
  if (attempt === undefined) return
  if (attempt.detached && !attempt.isLive()) attempt.invalidate()
  else attempt.report({ ok: false, reason: null })
}

export type CommentBookkeepingOutcome =
  | { kind: 'result'; result: TextRawWriteResult }
  | { kind: 'cancelled' }
  | { kind: 'pending' }
  | { kind: 'held' }

export interface CommentWriteBookkeepingArgs extends CommentIsolationWriteArgs {
  prepared: PreparedTopicAnnotationCommentSave
  gen: number
  /** 篇级权威记录落账回调（裸写体经篇级键自建；普通写随句柄键传入） */
  recordVerdict?: (verdict: ReceiptAwareVerdict) => void
}

/**
 * 隔离档 comment 写的统一回执面：store 回写、回显台账、草稿清表、失败呈现。
 * W4-RR3 取消与业务失败分流：判废/换代取消路径返回 cancelled（调用面对该次尝
 * 试零凭据，已放弃任务不得重建高亮凭据），只有真实业务写失败保留失败凭据。
 */
export async function submitWithBookkeeping(args: CommentWriteBookkeepingArgs): Promise<CommentBookkeepingOutcome> {
  const { annotation, comment } = args
  // [Task5/BR1 §2.3] 前驱未结不派本号：链任务体内先核前驱原件——核准（含
  // no_change 终态）后仍用已冻结的本号提交（不改载荷）；核实无结论或核账面判
  // 停（本派发过期/目标失效/判废协议账）才按原冻结信封登记取消让位（取消通信
  // 亦失效转仅核销队列）；已应用业务面为明确失败（done 且非 ok——本次核实首
  // 次查明拒绝/回滚或 no_change 无权威行）同沿该取消让位路径：首次失败或待处
  // 理凭据与当前文字保留，不发送已取号后稿、不取替代号——已排分支不可忽略核
  // 账结果的 stop/失败。
  const blocker = peekBlockingCommentReceipt(annotation.id, args.prepared.request.request.requestId)
  if (blocker !== null) {
    const verified = await verifyReceiptOnce(blocker, 'write')
    if (verified.applied) {
      const face = await applyReceiptCoreOutcome(blocker, verified.outcome, {
        comment,
        attempt: args.attempt,
        historyContext: args.historyContext,
        recordVerdict: args.recordVerdict ?? null
      })
      if (
        (face.action === 'stop' ||
          (face.action === 'done' && !normalizeTextRawWriteResult(face.result).ok)) &&
        verified.outcome.kind !== 'unconcluded'
      ) {
        await cancelPreparedWithWriteOffFallback(args.prepared)
        return { kind: 'held' }
      }
    }
    if (verified.outcome.kind === 'unconcluded') {
      await cancelPreparedWithWriteOffFallback(args.prepared)
      return { kind: 'held' }
    }
  }
  // 删除作废（R5）：发 IPC 前以最新代际复核——已失效保存不发 IPC、不写行；
  // 已分配请求按原冻结载荷登记已取消终态（零业务写、无确认水位缺口）。
  // [F-CLOSERETRY-01] 离体重试身份失效（重挂替换/实例换代/目标缺席）同在此核对
  if (detachedWriteVoided(args.attempt) || !isAnnotationWriteLive(annotation.id, args.gen)) {
    await cancelPreparedWithWriteOffFallback(args.prepared)
    return { kind: 'cancelled' }
  }
  let outcome: Awaited<ReturnType<typeof submitPreparedTopicAnnotationCommentSave>>
  // 实际终态是否已随响应收到（首发与同号核账重试任一成功返回均算——区别于
  // 两次传输失败的「结果未知」，未知时按待核实原件保留，不再按确定失败处置）
  let responseReceived = false
  try {
    outcome = await submitPreparedTopicAnnotationCommentSave(args.prepared)
    responseReceived = true
  } catch {
    // 丢回执沿 W1 惯例（按 ID 核账）：同号同载荷重试一次——先次已执行则共享终态
    // （只结算一次），未到达则本次执行；重试前再次复核代际（作废不补发）。
    if (detachedWriteVoided(args.attempt) || !isAnnotationWriteLive(annotation.id, args.gen)) {
      await cancelPreparedWithWriteOffFallback(args.prepared)
      return { kind: 'cancelled' }
    }
    try {
      outcome = await submitPreparedTopicAnnotationCommentSave(args.prepared)
      responseReceived = true
    } catch {
      // 双传无响应：判废→REV7-1 恰一次原件 cancel（未确认转仅核销队列）；存活
      // →待核实原件（保信封保意图，落 pending 权威记录，不冒充确定失败）。
      if (detachedWriteVoided(args.attempt) || !isAnnotationWriteLive(annotation.id, args.gen)) {
        await cancelPreparedWithWriteOffFallback(args.prepared)
        return { kind: 'cancelled' }
      }
      if (!registerCommentReceipt(args.prepared, args.gen, args.attempt)) {
        // 未登记成功（链首已存在/形状不符）：本次信封按原冻结载荷登记取消让位
        // （不吞号；取消通信不可信转仅核销队列），目标仍由链首原件承载核实。
        await cancelPreparedWithWriteOffFallback(args.prepared)
      }
      useReaderStore.getState().markTabDirty(annotation.paperId)
      showToast(COMMENT_SAVE_PENDING, 'info')
      args.attempt?.report({ ok: false, reason: COMMENT_SAVE_PENDING, failureKind: 'unknown' })
      return { kind: 'pending' }
    }
  }
  // W4-REV6-1（主控裁决）：保存已到达 main 后用户可能删除/放弃草稿——收到实际
  // 终态后、应用回显/错误呈现/发布凭据之前，重新核对原目标代际与放弃状态：
  // 已放弃→零凭据零呈现（已到达 main 的命令照常登记确认——登记与确认已随
  // submitPrepared 内的响应观察完成，水位不缺口；结果未知时补登记已取消终态，
  // 首发与同号重试成功返回同口径——REV7-1）；
  // 目标仍有效→按原语义（成功回显/失败凭据）处理。
  if (detachedWriteVoided(args.attempt) || !isAnnotationWriteLive(annotation.id, args.gen)) {
    // [W10-F 返工2] 已收到响应且确证 committed（行在）但判废取消＝回显无处落——
    // 先于 applyCommentEcho 早退，此处按冻结篇补发片段失效（侧板读库对齐）；
    // 未收到响应（结果未知）走仅核销取消零发布；no_change 值已在库零新写亦零发布。
    if (responseReceived && outcome.done && outcome.status === 'committed' && outcome.row !== null) {
      publishPaperFragmentInvalidation(annotation.paperId)
    }
    if (!responseReceived) await cancelPreparedWithWriteOffFallback(args.prepared)
    return { kind: 'cancelled' }
  }
  if (outcome.done && outcome.status === 'committed' && outcome.row !== null) {
    const saved = outcome.row
    applyCommentEcho(args, saved, comment)
    if (outcome.unit !== undefined) {
      recordCommentUnitAssociation(annotation.id, annotation.paperId, outcome.unit, outcome.committedVersion ?? 0)
    }
    return { kind: 'result', result: { ok: true, row: saved } }
  }
  if (outcome.done && outcome.status === 'no_change') {
    // 值已在库（同值确认）：零新单元零写。[W9② 矩阵④] 回显行取 main 权威行通道
    // 实读行（readAuthorityRow——只读重拉零写零历史）：界面基线过时时不得以旧
    // store 行证明真实锚；权威行不可得（读失败/目标已不在）回退 store 现值不造行
    const echoRow = await readAuthorityRow(annotation.paperId, annotation.id) ?? storeAnnotationRow(annotation.paperId, annotation.id)
    if (echoRow !== null) applyCommentEcho(args, echoRow, comment)
    return { kind: 'result', result: { ok: true, row: echoRow } }
  }
  useReaderStore.getState().markTabDirty(annotation.paperId)
  const failureText = !outcome.done && outcome.detail !== undefined ? `${ANNOTATION_SAVE_FAILED}（${outcome.detail}）` : ANNOTATION_SAVE_FAILED
  showToast(failureText, 'error')
  // [Task 5 / BS] 主动重试资格只来自已收到回执的明确 rejected/failed 终态；无回执未知、
  // 读不到结算行（committed row=null）记未知；stale 等非明确失败无资格。
  let failureKind: DraftWriteFailureKind = 'unknown'
  if (responseReceived && !outcome.done) {
    failureKind = outcome.reason === 'rejected' || outcome.reason === 'failed' ? 'explicit' : 'stale'
  }
  args.attempt?.report({ ok: false, reason: failureText, failureKind })   // [F-CLOSERETRY-01] 真实失败原因
  return { kind: 'result', result: { ok: false, row: null } }
}

/** 隔离档 comment 写的统一回显面（原 isolation 本体随迁）：store 回写、回显台
 *  账、草稿清表；关旧 tab/离场在途写补发片段失效（侧板读库对齐）。 */
export function applyCommentEcho(
  args: CommentIsolationWriteArgs,
  saved: Annotation,
  comment: string
): void {
  useReaderStore.getState().updateAnnotation(saved)
  // [W10-F] 关旧 tab/离场在途写（w10-side-fragments 特殊格红证：写已提交、tab 已
  // 关、回显无处落→store 数组无变化、投影零发布）：按冻结篇补发片段失效，侧板
  // 仍读库对齐（不向新 tab 塞行）。tab 在场且吸收成功时投影已发布，此处零重复。
  const echoed = useReaderStore.getState().tabs[saved.paperId]?.annotations?.some(
    (x) => x.id === saved.id && x.updatedAt === saved.updatedAt
  )
  if (echoed !== true) publishPaperFragmentInvalidation(saved.paperId)
  const context = args.historyContext
  const coveredUnits = context?.unitIds?.filter((unit) => unit.afterText === comment) ?? []
  if (context?.historyScope !== undefined) {
    recordTextOrdinaryEcho(context.historyScope, coveredUnits, saved, comment)
  }
  // W3 等值清随写身份（不清被重挂替换的新条目）；成功结果同时回报该身份
  settleDraftWriteAttempt(args.attempt, true, comment, args.annotation.id)
  useReaderStore.getState().clearTabDirty(args.annotation.paperId)
}

export interface ReceiptOutcomeFace {
  comment: string
  attempt?: DraftWriteAttempt
  historyContext?: TextHistoryCommandContext
  recordVerdict: ((verdict: ReceiptAwareVerdict) => void) | null
  /** 派发刻到核账完成之间该篇修订已前进（本派发过期——回显/独立写一律让位给
   *  新修订自己的保存；判定用派发刻篇修订快照，不用正文或单一张本）。 */
  revisionAdvanced?: boolean
}

export type ReceiptFaceAction =
  | { action: 'done'; result: TextRawWriteResult }
  | { action: 'write-current'; beforeRow: Annotation | null }
  | { action: 'stop' }

/** 回显/独立写资格：同目标同值、修订票据未前进、派发刻后无新编辑。 */
function receiptEchoSafe(receipt: PendingCommentReceipt, face: ReceiptOutcomeFace): boolean {
  if (face.revisionAdvanced === true) return false
  if (face.comment !== receipt.frozenValue) return false
  return receiptRevisionUnchanged(receipt, face.attempt?.revision ?? null)
}

/**
 * 原件核账结果的业务面应用（核准才结算）：关联登记一次、精确回显、明确失败
 * 处置与待确认呈现；需要当前稿独立写时返回 write-current（beforeRow=committed
 * 的结算行或 cancelled/no_change 异稿的 null=现读行）。
 */
export async function applyReceiptCoreOutcome(
  receipt: PendingCommentReceipt,
  outcome: ReceiptCoreOutcome,
  face: ReceiptOutcomeFace
): Promise<ReceiptFaceAction> {
  switch (outcome.kind) {
    case 'committed': {
      if (!receiptTargetLive(receipt)) {
        // 实例替换/目标失效：旧结果不回填旧目标、不确认新修订（旧目标零回显）。
        face.recordVerdict?.('pending')
        return { action: 'stop' }
      }
      recordCommentUnitAssociation(receipt.annotationId, receipt.paperId, outcome.unit, outcome.committedVersion)
      if (receiptEchoSafe(receipt, face)) {
        applyCommentEcho(
          { annotation: receipt.frozenAfter, comment: face.comment, historyContext: face.historyContext, attempt: face.attempt },
          outcome.row,
          face.comment
        )
        face.recordVerdict?.('ok')
        return { action: 'done', result: { ok: true, row: outcome.row } }
      }
      if (face.revisionAdvanced === true) {
        // 本派发过期（核账期间已有新编辑）：不冒新修订之写——由新修订自己的保存处理。
        return { action: 'stop' }
      }
      // 新修订（含 ABA）：旧回执不清新草稿——当前稿独立验证/提交，保留新输入。
      return { action: 'write-current', beforeRow: outcome.row }
    }
    case 'no-change': {
      // 已知零写零单元不造关联；回显行核真实在场与同目标同值——读失败/缺席不报
      // 当前稿已存、不用新写复活；前驱核准后异稿（行在异值/派发过期）＝当前稿
      // 按现读行独立写。
      const echo = await verifyReceiptNoChangeEchoRow(receipt)
      if (echo.kind === 'found' && receiptEchoSafe(receipt, face)) {
        applyCommentEcho(
          { annotation: receipt.frozenAfter, comment: face.comment, historyContext: face.historyContext, attempt: face.attempt },
          echo.row,
          face.comment
        )
        face.recordVerdict?.('ok')
        return { action: 'done', result: { ok: true, row: echo.row } }
      }
      if (echo.kind === 'missing') {
        useReaderStore.getState().markTabDirty(receipt.paperId)
        face.recordVerdict?.('pending')
        return { action: 'done', result: { ok: false, row: null } }
      }
      if (!receiptTargetLive(receipt)) {
        face.recordVerdict?.('pending')
        return { action: 'stop' }
      }
      if (face.revisionAdvanced === true) return { action: 'stop' }
      return { action: 'write-current', beforeRow: null }
    }
    case 'closed-cancelled': {
      if (!receiptTargetLive(receipt)) {
        face.recordVerdict?.('pending')
        return { action: 'stop' }
      }
      if (face.revisionAdvanced === true) {
        // 原值已被用户更新取代：不补写旧值——新修订由其自己的保存处理。
        return { action: 'stop' }
      }
      // 原号已确认未达/未派发：本次独立有效保存按当前稿新号写（现读行作 before）。
      return { action: 'write-current', beforeRow: null }
    }
    case 'explicit-failure': {
      const failureText = outcome.reason !== null ? `${ANNOTATION_SAVE_FAILED}（${outcome.reason}）` : ANNOTATION_SAVE_FAILED
      useReaderStore.getState().markTabDirty(receipt.paperId)
      showToast(failureText, 'error')
      face.attempt?.report({ ok: false, reason: failureText, failureKind: 'explicit' })
      face.recordVerdict?.('failed')
      return { action: 'done', result: { ok: false, row: null } }
    }
    case 'protocol-only':
      // 判废协议账：零凭据零呈现（已放弃任务不得重建高亮凭据）。
      return { action: 'stop' }
    case 'unconcluded': {
      useReaderStore.getState().markTabDirty(receipt.paperId)
      showToast(COMMENT_SAVE_PENDING, 'info')
      face.attempt?.report({ ok: false, reason: COMMENT_SAVE_PENDING, failureKind: 'unknown' })
      face.recordVerdict?.('pending')
      return { action: 'stop' }
    }
    case 'dropped':
      return { action: 'stop' }
  }
}

/**
 * 链位内的当前稿独立写（已占链位——不再排自己）：核实/前驱结清后仍需写当前稿
 * 时按现有 prepare 构造新号（beforeRow=真实结算行或现读行基线）并直接提交；
 * 结果沿用提交记账体（取消/待核实零凭据由调用面按 kind 处置）。
 */
export async function followUpChainPositionWrite(args: Omit<CommentWriteBookkeepingArgs, 'prepared'> & {
  beforeRow: Annotation | null
  workspaceId: string
  originInstance: string
}): Promise<CommentBookkeepingOutcome> {
  const rows = args.beforeRow !== null
    ? { before: args.beforeRow, after: { ...args.beforeRow, comment: args.comment } }
    : freezeCommentRows(args.annotation, args.comment)
  const prepared = await prepareTopicAnnotationCommentSave({
    workspaceId: args.workspaceId,
    paperId: args.annotation.paperId,
    annotationId: args.annotation.id,
    before: rows.before,
    after: rows.after,
    originInstance: args.originInstance
  })
  if (!prepared.done) return { kind: 'result', result: { ok: false, row: null } }
  return submitWithBookkeeping({
    annotation: args.annotation,
    comment: args.comment,
    historyContext: args.historyContext,
    attempt: args.attempt,
    prepared: prepared.prepared,
    gen: args.gen,
    recordVerdict: args.recordVerdict
  })
}

/**
 * 写入口的原件前置（派发/裸写 verify-first 共用体）：已知未决原件先核；核实单
 * 飞共享结果（applied=false=共享在途，仅首次调用方应用业务面）。none=无未决原
 * 件——该复核契约只适用于入链前已见未决原件、轮到时才查空的普通写：调用面须
 * 先核对冻结刻会话/工作区/实例/写代仍绑定，才按原链位独立提交（换代 purge 不
 * 得在新代取号写旧稿）；裸预写本无此前捕获的原件，篇链内首次查空即无前驱，不
 * 涉该契约。
 */
export type EntryReceiptPlan =
  | { action: 'none' }
  | { action: 'verified'; receipt: PendingCommentReceipt; outcome: ReceiptCoreOutcome; applied: boolean }

export async function resolveEntryReceipt(annotationId: string, mode: ReceiptVerifyMode = 'write'): Promise<EntryReceiptPlan> {
  const receipt = peekCommentReceipt(annotationId)
  if (receipt === null) return { action: 'none' }
  const verified = await verifyReceiptOnce(receipt, mode)
  return { action: 'verified', receipt, outcome: verified.outcome, applied: verified.applied }
}
