/**
 * W4 隔离档批注 comment 写域件（仅隔离构建装配；模块级单例——annotation-draft-
 * registry 同口径）。职责三件：
 *
 * ── W1 正向命令面（裁决 3/4）──
 * - dispatchCommentSave：隔离档 comment 全部自动保存路径（1.5s 空闲、blur/flush/
 *   closeout 意图）的单入口。请求号在边界 prepare 段分配（入篇链前，沿 W2
 *   prepareTopicAnnotationCreate 先例），重试键=请求号+冻结载荷＋输入修订；意
 *   图任务经 enqueueTabTask 排在在途写之后（FIFO 篇链）。每次成功且实际改变业
 *   务值的自动保存恰一条 W1 单元；无变化由 main 侧 noop 折叠为 no_change（零
 *   SQL 写、零单元）；失败/拒绝走既有 markTabDirty+toast 呈现。取消与业务失败
 *   分流（W4-RR3 主控裁决）：判废/换代/放弃路径对本次尝试零凭据（已放弃任务不
 *   得重建高亮凭据），只有真实业务写失败保留失败凭据；已派发保存收到实际终态
 *   后同样先复核放弃资格再应用回显/呈现/凭据（W4-REV6-1 裁决——已到达 main 的
 *   命令照常登记确认，水位不缺口）。
 * - submitCommentSaveRaw：裸写体迁驻 annotation-comment-raw 叶件（本件薄
 *   接再导出，消费面零改动）；判废在请求号分配前完成，防缺号。
 * - B8 记账（recordCommentEdit/touchCommentEditAfter）在隔离档停用（操作层零新增）；
 *   回显台账（recordTextOrdinaryEcho）保留——局部撤销的 expected 行仍从台账取。
 *
 * ── 失焦因果边界（裁决 5/简报入口段）──
 * - blur/closeout 同步段冻结课题代次、篇、批注身份、编辑代际、修订与结束值，
 *   为该修订取得篇链位置；执行时比较实际回显与冻结值，相等零写（main noop 折
 *   叠），不等（含旧写落后一修订、旧写失败）以事务内实读行为 expected 补写冻
 *   结新值。重复 blur、显式退出、切目标、卸载复用同一收口句柄（同注解+同冻结
 *   值+同输入修订命中即复用；同字回改也是新修订，不复用同值 flight）。
 * - 篇级等待表（键=课题:篇:tab 实例）：登记于意图捕获（同步段），释放于意图任
 *   务终态；SelectionLayer 高亮在派发前等待同键全部句柄。
 *
 * ── [Task 5 / BR1] 存活批注双传无响应的原件核实主路径 ──
 * - 双传无响应且目标存活→待核实：冻结原件（信封＋前后行＋修订票据）登记待核
 *   实原件表（annotation-comment-receipt），返回未成功、保稿/U，落 pending 权
 *   威记录（裸写预写双断同样挡等待面），显示「标注保存结果待确认」，不冒充确
 *   定失败；取消/换代不建业务失败凭据（判废路径恰一次原件 cancel——REV7-1 次
 *   数不变，未确认转仅核销队列）。
 * - 下次有资格的本目标操作（普通写/裸写）先核原件：committed 原信封复领严格
 *   验证后观察→确认→只释放本号；no_change 权威行回显；已登记取消结原账后本次
 *   独立有效保存新号写；明确失败保留原原因。核实中入链的后稿（新值失焦/同字
 *   回改失焦/卸载）不被前驱吞掉：前驱结清后 plan=none 按原链位独立提交（真实
 *   结算行/实读基线作 before）；核实未知仍拦，已占号各自取消让位。
 * - 入口已知未决时先以原号占本次链位；普通写取号时点不变（prepare 仍在入链
 *   前）；核实后仍需独立写当前稿才在同一链位按现有 prepare 构造新号（窄例外
 *   ——ADR-0034 决策 12 的既有裁决面不变）。
 *
 * ── 关闭重试的离体写（[F-CLOSERETRY-01]）──
 * - 已卸载失败草稿的关闭重试经同一 dispatchCommentSave 收口（不包第二层篇链、
 *   不改请求号/台账流程）；随写携带的重试身份（attempt）在发 IPC 前、回执作用于 store 前
 *   核对存活——失效即撤可执行体并回报具体原因（零写/零迟到回显），真实业务结果（含
 *   detail）回报给该身份进关闭错误态；同一在途收口按原语义共享该次结果。
 *
 * ── 局部文本撤销和解（裁决 1/5）──
 * - 局部 Ctrl+Z/重做的实际逆写沿既有严格整行条件写；成功后派发 text-local-
 *   reconcile（零 SQL 写，协调器栈内结算），成功不新增全局正向记录。关联单元由
 *   提交回执登记的注解级关联表按 afterText 寻址；完全抵消响应携带的锚与原载荷
 *   由本件持有（renderer 不自记栈位），局部重做回传重挂。
 */
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { prepareTopicAnnotationCommentSave } from '../../../shared/history/topic-comment-client'
import {
  normalizeTextRawWriteResult,
  type TextHistoryCommandContext,
  type TextRawWriteResult
} from '../../../shared/history/text-history-command-context'
import type { Annotation } from '@shared/models/annotation'
import { useReaderStore } from '../state/reader.store'
import { ordinaryTextHistoryContext } from '../state/reader-text-ordinary-context'
import { textGeneration, type TextTargetKey } from '../state/reader-text-history'
import { peekTopicHistorySession } from '../../../shared/history/topic-history-client'
import {
  annotationWriteGen,
  isAnnotationWriteLive
} from './annotation-draft-registry'
import type { DraftWriteAttempt } from './annotation-draft-retry'
import {
  resetCommentAssociationsForTests
} from './annotation-comment-reconcile'
import {
  cancelPreparedWithWriteOffFallback,
  resetCommentWriteOffsForTests
} from './annotation-comment-receipt-writeoff'
import {
  clearAnnotationVerdict,
  paperVerdictBlocked,
  resetCommentVerdictsForTests,
  setAnnotationVerdict,
  waitTableKey
} from './annotation-comment-receipt-write'
import {
  peekCommentReceipt,
  resetCommentReceiptsForTests
} from './annotation-comment-receipt'
import {
  applyReceiptCoreOutcome,
  followUpChainPositionWrite,
  freezeCommentRows,
  reportEarlyExit,
  reportWriteOutcome,
  resolveEntryReceipt,
  submitWithBookkeeping,
  type CommentBookkeepingOutcome,
  type ReceiptAwareVerdict
} from './annotation-comment-receipt-write'

// W12-E2 02b：comment 选档器（commentIsolationWriteActive）删除——唯一路由下
// 全部批注写走真实意图冻结/ordinary/裸预写/同号核账/关闭等待；不可用按失败保草稿。

export interface CommentIsolationWriteArgs {
  annotation: Annotation
  comment: string
  /** history 命令上下文（回显台账的覆盖单元来源）；裸写透传、意图任务缺省。 */
  historyContext?: TextHistoryCommandContext
  /** [F-CLOSERETRY-01] 本次写的重试身份（关闭重试的离体写在场）：收口端在 IPC 前/回执前
   *  核对其存活并把真实结果回报给它。 */
  attempt?: DraftWriteAttempt
}

// 裸写体迁驻 annotation-comment-raw 叶件（本件薄接再导出保持既有消费面零改
// 动——annotation-popups-actions 的 import 零改动）；篇级权威记录在 receipt-write。
export { submitCommentSaveRaw } from './annotation-comment-raw'

// ── 收口句柄与篇级等待表 ──

export type CommentCloseoutVerdict = 'ok' | 'failed'

interface CloseoutEntry {
  annotationId: string
  frozenValue: string
  /** 捕获刻随写身份的输入修订（同字回改也是新修订——句柄复用判据的一部分）。 */
  revision: number | null
  /** 冻结段分配的请求号；捕获时已有前序在途请求则记录其号（在途请求冻结面）。 */
  requestId?: number
  inflightRequestId?: number
  writePromise: Promise<TextRawWriteResult>
  verdict: Promise<CommentCloseoutVerdict>
  settledRow: Annotation | null
  settledOk: boolean
}

const closeoutsByAnnotation = new Map<string, CloseoutEntry>()
const closeoutWaitTable = new Map<string, Set<Promise<CommentCloseoutVerdict>>>()

function releaseWaitTable(key: string, verdict: Promise<CommentCloseoutVerdict>): void {
  const pending = closeoutWaitTable.get(key)
  if (pending === undefined) return
  pending.delete(verdict)
  if (pending.size === 0) closeoutWaitTable.delete(key)
}

/** 回显已确认或最新版已提交在等待面同待遇（都放行高亮）；明确失败/判废=failed。 */
function verdictOf(result: TextRawWriteResult): CommentCloseoutVerdict {
  return normalizeTextRawWriteResult(result).ok ? 'ok' : 'failed'
}

export interface CommentIntentArgs extends CommentIsolationWriteArgs {
  /** 控制器编辑代际（快照换代/宿主恢复推进后旧意图判废零写）；意图边界必传，
   *  普通写路径缺省（B8 语义：控制器自身状态已随换代重基）。 */
  isGenerationCurrent?(): boolean
  /** blur/closeout 意图的控制器账面结算（writeNow 路径经返回值自行 settle）。 */
  settle?: (ok: boolean) => void
}

/**
 * 隔离档 comment 普通写单入口（裁决 3）：同注解存在未结算句柄且冻结值与输入修
 * 订一致即复用（重复 blur/显式退出/切目标；同字回改也是新修订——不复用同值
 * flight）；否则同步登记句柄后冻结准备并入链。已知未决原件时先以原号占本次链
 * 位（verify-first 入口——本入口不再取新号）。返回 promise 永不 reject。回显覆
 * 盖单元在捕获刻补齐（单元已随 blur/close 关闭）。
 */
export function dispatchCommentSave(args: CommentIntentArgs): Promise<TextRawWriteResult> {
  const attemptRevision = args.attempt?.revision ?? null
  const existing = closeoutsByAnnotation.get(args.annotation.id)
  if (existing !== undefined && existing.frozenValue === args.comment && existing.revision === attemptRevision) {
    // [F-CLOSERETRY-01] 同一在途收口共享该次结果：后到的离体重试身份随它回报（不另起写）
    const attempt = args.attempt
    if (attempt !== undefined) void existing.writePromise.then((result) => reportWriteOutcome(attempt, result, args.comment))
    return existing.writePromise
  }
  const gen = annotationWriteGen(args.annotation.id)
  // 删除发起（代际作废）后不再创建保存意图（放弃草稿零写零分配）
  if (!isAnnotationWriteLive(args.annotation.id, gen)) {
    reportEarlyExit(args.attempt)
    return Promise.resolve({ ok: false, row: null })
  }
  const workspaceId = currentReaderHistoryWorkspaceId()
  const tabInstanceId = useReaderStore.getState().tabs[args.annotation.paperId]?.instanceId
  // W7d/R3-补编：无实例身份=无受控写身份——零意图零分配（fail-closed；生产
  // 隔离档 tab 恒有 instanceId，此径仅测试夹具或异常态可达）。
  if (tabInstanceId === undefined) {
    reportEarlyExit(args.attempt)
    return Promise.resolve({ ok: false, row: null })
  }
  const key = waitTableKey(workspaceId, args.annotation.paperId, tabInstanceId)
  const target: TextTargetKey = {
    paperId: args.annotation.paperId,
    kind: 'annotation-comment',
    annotationId: args.annotation.id
  }
  const fallbackContext = args.historyContext ?? ordinaryTextHistoryContext(target, args.comment, 0)
  const entry: CloseoutEntry = {
    annotationId: args.annotation.id,
    frozenValue: args.comment,
    revision: attemptRevision,
    inflightRequestId: existing?.requestId,
    settledRow: null,
    settledOk: false,
    writePromise: Promise.resolve({ ok: false, row: null }),
    verdict: Promise.resolve('failed')
  }
  // 同步登记后冻结准备并入链；句柄在微任务准备窗内已可见（重复收口不再二次冻结）
  closeoutsByAnnotation.set(args.annotation.id, entry)
  const pending = closeoutWaitTable.get(key) ?? new Set<Promise<CommentCloseoutVerdict>>()
  const receiptAtEntry = peekCommentReceipt(args.annotation.id)
  // 派发刻篇修订快照（同步段——首个 await 前）：核账完成时前进=本派发已过期
  // （回显/独立写让位给新修订自己的保存；不按正文或单一张本判定）。
  const tabRevisionAtEntry = useReaderStore.getState().tabs[args.annotation.paperId]?.editRevision ?? 0
  const textGenerationAtEntry = textGeneration(target)
  const revisionAdvanced = (): boolean =>
    (useReaderStore.getState().tabs[args.annotation.paperId]?.editRevision ?? 0) !== tabRevisionAtEntry
  // 记账落账（句柄终态→等待面权威记录；face 已落 pending/failed 时不降级覆写，
  // 成功结果一律升级为 ok——R3 成功替代语义）
  let verdictRecorded = false
  const recordVerdict = (verdict: ReceiptAwareVerdict): void => {
    // 成功结果一律升级落账（R3 成功替代语义）；非成功不降级覆写已落账面
    if (verdictRecorded && verdict !== 'ok') return
    verdictRecorded = true
    setAnnotationVerdict(key, args.annotation.id, verdict)
  }
  const settleEntryOutcome = (bookkeeping: CommentBookkeepingOutcome): TextRawWriteResult => {
    if (bookkeeping.kind === 'cancelled') {
      entry.settledOk = false
      entry.settledRow = null
      args.settle?.(false)
      reportWriteOutcome(args.attempt, { ok: false, row: null }, args.comment)
      return { ok: false, row: null }
    }
    if (bookkeeping.kind === 'pending' || bookkeeping.kind === 'held') {
      entry.settledOk = false
      entry.settledRow = null
      recordVerdict('pending')
      useReaderStore.getState().markTabDirty(args.annotation.paperId)
      args.settle?.(false)
      reportWriteOutcome(args.attempt, { ok: false, row: null }, args.comment)
      return { ok: false, row: null }
    }
    const result = bookkeeping.result
    const normalizedIntentResult = normalizeTextRawWriteResult(result)
    recordVerdict(normalizedIntentResult.ok ? 'ok' : verdictOf(result))
    entry.settledOk = normalizedIntentResult.ok
    entry.settledRow = normalizedIntentResult.ok && normalizedIntentResult.row !== null
      ? normalizedIntentResult.row as Annotation
      : null
    args.settle?.(normalizedIntentResult.ok)
    return result
  }
  entry.writePromise = (async (): Promise<TextRawWriteResult> => {
    try {
      // [Task5/BR1] 已知未决原件：先以原号占本次链位（verify-first 入口——本入
      // 口不取新号），核准后仍需独立写当前稿才在同一链位按现有 prepare 构造新号。
      if (receiptAtEntry !== null) {
        return await enqueueTabTask(args.annotation.paperId, async (): Promise<TextRawWriteResult> => {
          try {
            // 快照换代：旧意图判废零写——本目标原件按仅核销口径核账（cancel 一
            // 次，未确认保留原件与意图），已占请求无（本入口未分配号）零取消。
            if (args.isGenerationCurrent !== undefined && !args.isGenerationCurrent()) {
              await resolveEntryReceipt(args.annotation.id, 'write-off')
              reportWriteOutcome(args.attempt, { ok: false, row: null }, args.comment)
              return { ok: false, row: null }
            }
            const plan = await resolveEntryReceipt(args.annotation.id)
            if (plan.action === 'none') {
              // [BR1-S3] 前驱已由同代前驱合法结清（后稿已在链中）时才按原链位独
              // 立提交（实读基线作 before）：执行前核对冻结刻会话仍绑定、工作区/
              // 实例/批注写代仍活、文本代未失效且派发后无新编辑——换代 purge（当
              // 前会话已非冻结代）不得在新代取号写旧稿，直接让位并保持未结。
              const stale =
                peekTopicHistorySession()?.generation !== receiptAtEntry.generation ||
                currentReaderHistoryWorkspaceId() !== workspaceId ||
                useReaderStore.getState().tabs[args.annotation.paperId]?.instanceId !== tabInstanceId ||
                !isAnnotationWriteLive(args.annotation.id, gen) ||
                textGeneration(target) !== textGenerationAtEntry ||
                revisionAdvanced()
              if (stale) {
                entry.settledOk = false
                entry.settledRow = null
                args.settle?.(false)
                reportWriteOutcome(args.attempt, { ok: false, row: null }, args.comment)
                return { ok: false, row: null }
              }
              const write = await followUpChainPositionWrite({
                annotation: args.annotation,
                comment: args.comment,
                historyContext: fallbackContext,
                attempt: args.attempt,
                gen,
                beforeRow: null,
                workspaceId,
                originInstance: tabInstanceId,
                recordVerdict
              })
              return settleEntryOutcome(write)
            }
            if (!plan.applied) {
              // 同代单飞共享在途核实：业务面随首次调用方应用，本调用方零凭据零回显
              entry.settledOk = false
              entry.settledRow = null
              args.settle?.(false)
              reportWriteOutcome(args.attempt, { ok: false, row: null }, args.comment)
              return { ok: false, row: null }
            }
            const face = await applyReceiptCoreOutcome(plan.receipt, plan.outcome, {
              comment: args.comment,
              attempt: args.attempt,
              historyContext: fallbackContext,
              recordVerdict,
              revisionAdvanced: revisionAdvanced()
            })
            if (face.action === 'stop') {
              entry.settledOk = false
              entry.settledRow = null
              args.settle?.(false)
              reportWriteOutcome(args.attempt, { ok: false, row: null }, args.comment)
              return { ok: false, row: null }
            }
            if (face.action === 'done') return settleEntryOutcome({ kind: 'result', result: face.result })
            const bookkeeping = await followUpChainPositionWrite({
              annotation: args.annotation,
              comment: args.comment,
              historyContext: fallbackContext,
              attempt: args.attempt,
              gen,
              beforeRow: face.beforeRow,
              workspaceId,
              originInstance: tabInstanceId,
              recordVerdict
            })
            return settleEntryOutcome(bookkeeping)
          } finally {
            if (closeoutsByAnnotation.get(args.annotation.id) === entry) {
              closeoutsByAnnotation.delete(args.annotation.id)
            }
            releaseWaitTable(key, entry.verdict)
          }
        })
      }
      const rows = freezeCommentRows(args.annotation, args.comment)
      const prepared = await prepareTopicAnnotationCommentSave({
        workspaceId,
        paperId: args.annotation.paperId,
        annotationId: args.annotation.id,
        before: rows.before,
        after: rows.after,
        originInstance: tabInstanceId
      })
      if (!prepared.done) {
        entry.settledOk = false
        args.settle?.(false)
        reportEarlyExit(args.attempt)
        return { ok: false, row: null }
      }
      entry.requestId = prepared.prepared.request.request.requestId
      return await enqueueTabTask(args.annotation.paperId, async (): Promise<TextRawWriteResult> => {
        try {
          // 快照换代：旧意图判废零写；已分配请求按原冻结载荷登记已取消终态
          //（零业务写、无确认水位缺口；取消通信亦失效转仅核销队列）
          if (args.isGenerationCurrent !== undefined && !args.isGenerationCurrent()) {
            await cancelPreparedWithWriteOffFallback(prepared.prepared)
            reportWriteOutcome(args.attempt, { ok: false, row: null }, args.comment)
            return { ok: false, row: null }
          }
          // W4-RR3 取消与业务失败分流：判废/换代取消路径零凭据（已放弃任务不得
          // 重建高亮凭据；既有真实失败凭据仍由 R3 语义保留至成功替代或显式放弃）；
          // 只有真实业务写失败保留失败凭据。修订终态权威记录同步落账（任务体内
          // ——等待面无微任务竞态）：成功替代同注解旧失败；判废/取消不产生凭据。
          const bookkeeping = await submitWithBookkeeping({
            annotation: args.annotation,
            comment: args.comment,
            historyContext: fallbackContext,
            attempt: args.attempt,
            prepared: prepared.prepared,
            gen,
            recordVerdict
          })
          return settleEntryOutcome(bookkeeping)
        } finally {
          if (closeoutsByAnnotation.get(args.annotation.id) === entry) {
            closeoutsByAnnotation.delete(args.annotation.id)
          }
          releaseWaitTable(key, entry.verdict)
        }
      })
    } catch {
      entry.settledOk = false
      args.settle?.(false)
      reportEarlyExit(args.attempt)
      releaseWaitTable(key, entry.verdict)
      if (closeoutsByAnnotation.get(args.annotation.id) === entry) {
        closeoutsByAnnotation.delete(args.annotation.id)
      }
      return { ok: false, row: null }
    }
  })()
  entry.verdict = entry.writePromise.then(
    (result) => verdictOf(result),
    () => 'failed' as const
  )
  pending.add(entry.verdict)
  closeoutWaitTable.set(key, pending)
  return entry.writePromise
}

/**
 * 高亮等待（SelectionLayer 隔离保存派发前）与同轮保存复查共用面：只等待同键全
 * 部未结算收口句柄终态并按权威记录判定——不发核实、不补写、不代核旧稿（主控
 * 裁决：已卸载未决原件的正向识别与原 K 写端完成由关页/离体接线承担；本篇仅核
 * 销与待确认集合在收口决策轮同步起步消费）。任一句柄明确失败或未结（待核实/
 * 确认债/欠写）=不放行（未结不放行高亮）。
 */
export async function waitForPaperCommentCloseouts(input: {
  workspaceId: string
  paperId: string
  tabInstanceId: string | undefined
}): Promise<'ok' | 'failed'> {
  const key = waitTableKey(input.workspaceId, input.paperId, input.tabInstanceId)
  const pending = [...(closeoutWaitTable.get(key) ?? [])]
  if (pending.length > 0) {
    await Promise.all(pending.map((verdict) => verdict.catch(() => 'failed' as const)))
  }
  // 修订终态权威记录不随句柄释放消失（R3）：先失败后点击不放行，同注解成功
  // 替代修订放行；pending=未结同样不放行；显式放弃清除记录
  if (paperVerdictBlocked(key)) return 'failed'
  return 'ok'
}

// ── 局部文本撤销和解（裁决 1/5）——关联表/和解派发迁驻 annotation-comment-
// ── reconcile（[W5a-2] 本件触 500 硬限拆件；函数与注释随代码迁移，消费面经
// ── 本件 re-export 兼容——annotation-popups-actions 的 import 零改动）──
export {
  dispatchCommentTextReconcile,
  clearCommentAssociationsBeforeBoundary
} from './annotation-comment-reconcile'

/** 测试隔离锚：清空收口句柄表、等待表、终态记录、原件核实面与关联表（生产代码不调用——resetTabLanes 同口径）。 */
export function resetCommentIsolationForTests(): void {
  closeoutsByAnnotation.clear()
  closeoutWaitTable.clear()
  resetCommentVerdictsForTests()
  resetCommentReceiptsForTests()
  resetCommentWriteOffsForTests()
  resetCommentAssociationsForTests()
}

/**
 * 显式放弃（删除=放弃草稿语义）：清除该注解的修订终态记录——挂起中的排队保
 * 存经代际作废拦截并登记已取消终态，关联高亮前置随之解除。待核实原件不清
 * （同代意图不因删除清——仅核销/删除核实面按原信封核账）。
 */
export function abandonCommentCloseout(annotationId: string): void {
  clearAnnotationVerdict(annotationId)
}
