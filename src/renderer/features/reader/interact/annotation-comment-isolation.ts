/**
 * W4 隔离档批注 comment 写域件（仅隔离构建装配；模块级单例——annotation-draft-
 * registry 同口径）。职责三件：
 *
 * ── W1 正向命令面（裁决 3/4）──
 * - dispatchCommentSave：隔离档 comment 全部自动保存路径（1.5s 空闲、blur/flush/
 *   closeout 意图）的单入口。请求号在边界 prepare 段分配（入篇链前，沿 W2
 *   prepareTopicAnnotationCreate 先例），重试键=请求号+冻结载荷；意图任务经
 *   enqueueTabTask 排在在途写之后（FIFO 篇链）。每次成功且实际改变业务值的自动
 *   保存恰一条 W1 单元；无变化由 main 侧 noop 折叠为 no_change（零 SQL 写、零
 *   单元）；失败/拒绝走既有 markTabDirty+toast 呈现。取消与业务失败分流
 *   （W4-RR3 主控裁决）：判废/换代/放弃路径对本次尝试零凭据（已放弃任务不得重
 *   建高亮凭据），只有真实业务写失败保留失败凭据；已派发保存收到实际终态后同
 *   样先复核放弃资格再应用回显/呈现/凭据（W4-REV6-1 裁决——已到达 main 的命令
 *   照常登记确认，水位不缺口）。
 * - submitCommentSaveRaw：history 命令预 flush 的裸写体（链任务体内直调，不自行
 *   入链——单层入链契约）。判废在请求号分配前完成，防缺号。
 * - B8 记账（recordCommentEdit/touchCommentEditAfter）在隔离档停用（操作层零新增）；
 *   回显台账（recordTextOrdinaryEcho）保留——局部撤销的 expected 行仍从台账取。
 *
 * ── 失焦因果边界（裁决 5/简报入口段）──
 * - blur/closeout 同步段冻结课题代次、篇、批注身份、编辑代际、修订与结束值，
 *   为该修订取得篇链位置；执行时比较实际回显与冻结值，相等零写（main noop 折
 *   叠），不等（含旧写落后一修订、旧写失败）以事务内实读行为 expected 补写冻
 *   结新值。重复 blur、显式退出、切目标、卸载复用同一收口句柄（同注解+同冻结值
 *   命中即复用，不重复冻结不重复入链）。
 * - 篇级等待表（键=课题:篇:tab 实例）：登记于意图捕获（同步段），释放于意图任
 *   务终态；SelectionLayer 高亮在派发前等待同键全部句柄。
 *
 * ── 局部文本撤销和解（裁决 1/5）──
 * - 局部 Ctrl+Z/重做的实际逆写沿既有严格整行条件写；成功后派发 text-local-
 *   reconcile（零 SQL 写，协调器栈内结算），成功不新增全局正向记录。关联单元由
 *   提交回执登记的注解级关联表按 afterText 寻址；完全抵消响应携带的锚与原载荷
 *   由本件持有（renderer 不自记栈位），局部重做回传重挂。
 */
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import {
  currentReaderHistoryBackend,
  currentReaderHistoryWorkspaceId
} from '../../../shared/history/reader-history-backend'
import {
  cancelTopicHistoryRequest,
  topicHistoryIsolationActive
} from '../../../shared/history/topic-history-client'
import {
  prepareTopicAnnotationCommentSave,
  submitPreparedTopicAnnotationCommentSave,
  submitTopicTextLocalReconcile,
  type PreparedTopicAnnotationCommentSave
} from '../../../shared/history/topic-comment-client'
import { readerAnnotationCommentSaveChangeSchema } from '@shared/history/reader-topic-contract'
import type {
  TopicHistoryReconcileOutcome,
  TopicHistoryUnit
} from '@shared/history/topic-contract'
import { showToast } from '../../../shared/ui/Toast'
import {
  normalizeTextRawWriteResult,
  type TextHistoryCommandContext,
  type TextRawWriteResult
} from '../../../shared/history/text-history-command-context'
import { recordTextOrdinaryEcho } from '../../../shared/history/text-history-echo'
import type { Annotation } from '@shared/models/annotation'
import { useReaderStore } from '../state/reader.store'
import { ordinaryTextHistoryContext } from '../state/reader-text-ordinary-context'
import type { TextTargetKey } from '../state/reader-text-history'
import {
  annotationDraftSaved,
  annotationWriteGen,
  isAnnotationWriteLive
} from './annotation-draft-registry'

const COMMENT_SAVE_FAILED = '标注保存失败'

export function commentIsolationWriteActive(): boolean {
  return topicHistoryIsolationActive() && currentReaderHistoryBackend() !== 'off'
}

function storeAnnotationRow(paperId: string, annotationId: string): Annotation | null {
  return useReaderStore.getState().tabs?.[paperId]?.annotations?.find((item) => item.id === annotationId) ?? null
}

/** 冻结段行构造（裁决 4）：before=冻结段实读 store 行；after=before 仅替换 comment。 */
function freezeCommentRows(annotation: Annotation, comment: string): { before: Annotation; after: Annotation } {
  const before = storeAnnotationRow(annotation.paperId, annotation.id) ?? annotation
  return { before, after: { ...before, comment } }
}

export interface CommentIsolationWriteArgs {
  annotation: Annotation
  comment: string
  /** history 命令上下文（回显台账的覆盖单元来源）；裸写透传、意图任务缺省。 */
  historyContext?: TextHistoryCommandContext
}

/**
 * 隔离档 comment 写的统一回执面：store 回写、回显台账、草稿清表、失败呈现。
 * W4-RR3 取消与业务失败分流：判废/换代取消路径返回 cancelled（调用面对该次尝
 * 试零凭据，已放弃任务不得重建高亮凭据），只有真实业务写失败保留失败凭据。
 */
type CommentBookkeepingOutcome =
  | { kind: 'result'; result: TextRawWriteResult }
  | { kind: 'cancelled' }

async function submitWithBookkeeping(args: CommentIsolationWriteArgs & {
  prepared: PreparedTopicAnnotationCommentSave
  gen: number
}): Promise<CommentBookkeepingOutcome> {
  const { annotation, comment } = args
  // 删除作废（R5）：发 IPC 前以最新代际复核——已失效保存不发 IPC、不写行；
  // 已分配请求按原冻结载荷登记已取消终态（零业务写、无确认水位缺口）
  if (!isAnnotationWriteLive(annotation.id, args.gen)) {
    await cancelPrepared(args.prepared)
    return { kind: 'cancelled' }
  }
  let outcome: Awaited<ReturnType<typeof submitPreparedTopicAnnotationCommentSave>>
  // 实际终态是否已随响应收到（首发与同号核账重试任一成功返回均算——区别于
  // 两次传输失败的「结果未知」，未知时放弃需按原冻结载荷登记已取消终态防缺号，
  // R5 同口径；已观察实际终态的路径由 submitPrepared 完成登记确认，放弃零 cancel）
  let responseReceived = false
  try {
    outcome = await submitPreparedTopicAnnotationCommentSave(args.prepared)
    responseReceived = true
  } catch {
    // 丢回执沿 W1 惯例（按 ID 核账）：同号同载荷重试一次——先次已执行则共享终态
    // （只结算一次），未到达则本次执行；重试前再次复核代际（作废不补发）。
    if (!isAnnotationWriteLive(annotation.id, args.gen)) {
      await cancelPrepared(args.prepared)
      return { kind: 'cancelled' }
    }
    try {
      outcome = await submitPreparedTopicAnnotationCommentSave(args.prepared)
      responseReceived = true
    } catch {
      outcome = { done: false, reason: 'failed' }
    }
  }
  // W4-REV6-1（主控裁决）：保存已到达 main 后用户可能删除/放弃草稿——收到实际
  // 终态后、应用回显/错误呈现/发布凭据之前，重新核对原目标代际与放弃状态：
  // 已放弃→零凭据零呈现（已到达 main 的命令照常登记确认——登记与确认已随
  // submitPrepared 内的响应观察完成，水位不缺口；结果未知时补登记已取消终态，
  // 首发与同号重试成功返回同口径——REV7-1）；
  // 目标仍有效→按原语义（成功回显/失败凭据）处理。
  if (!isAnnotationWriteLive(annotation.id, args.gen)) {
    if (!responseReceived) await cancelPrepared(args.prepared)
    return { kind: 'cancelled' }
  }
  if (outcome.done && outcome.status === 'committed' && outcome.row !== null) {
    const saved = outcome.row
    applyCommentEcho(args, saved, comment)
    if (outcome.unit !== undefined) recordCommentUnitAssociation(annotation.id, annotation.paperId, outcome.unit)
    return { kind: 'result', result: { ok: true, row: saved } }
  }
  if (outcome.done && outcome.status === 'no_change') {
    // 值已在库（同值确认）：零新单元零写；回显行取 store 现值
    const echoRow = storeAnnotationRow(annotation.paperId, annotation.id)
    if (echoRow !== null) applyCommentEcho(args, echoRow, comment)
    return { kind: 'result', result: { ok: true, row: echoRow } }
  }
  useReaderStore.getState().markTabDirty(annotation.paperId)
  showToast(
    !outcome.done && outcome.detail !== undefined ? `${COMMENT_SAVE_FAILED}（${outcome.detail}）` : COMMENT_SAVE_FAILED,
    'error'
  )
  return { kind: 'result', result: { ok: false, row: null } }
}

function applyCommentEcho(
  args: CommentIsolationWriteArgs,
  saved: Annotation,
  comment: string
): void {
  useReaderStore.getState().updateAnnotation(saved)
  const context = args.historyContext
  const coveredUnits = context?.unitIds?.filter((unit) => unit.afterText === comment) ?? []
  if (context?.historyScope !== undefined) {
    recordTextOrdinaryEcho(context.historyScope, coveredUnits, saved, comment)
  }
  annotationDraftSaved(args.annotation.id, comment)
  useReaderStore.getState().clearTabDirty(args.annotation.paperId)
}

// ── 收口句柄与篇级等待表 ──

export type CommentCloseoutVerdict = 'ok' | 'failed'

/** 已分配不再提交的请求按原冻结载荷登记已取消终态（传输失败静默，不阻塞调用面）。 */
async function cancelPrepared(prepared: PreparedTopicAnnotationCommentSave): Promise<void> {
  await cancelTopicHistoryRequest(prepared).catch(() => undefined)
}

interface CloseoutEntry {
  annotationId: string
  frozenValue: string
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
/** 每篇每注解最新修订的权威终态（R3：失败保留至成功替代修订或显式放弃；等待
 *  面凭据不随句柄释放消失；键=篇级等待表同键）。W4-RR3：取消/换代/放弃路径零
 *  凭据——已放弃任务不得重建失败凭据，只有真实业务写失败保留。 */
const closeoutVerdictRecords = new Map<string, Map<string, CommentCloseoutVerdict>>()

function waitTableKey(workspaceId: string, paperId: string, tabInstanceId: string | undefined): string {
  return `${workspaceId}:${paperId}:${tabInstanceId ?? ''}`
}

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
 * 隔离档 comment 普通写单入口（裁决 3）：同注解存在未结算句柄且冻结值一致即复
 * 用（重复 blur/显式退出/切目标/卸载）；否则同步登记句柄后冻结准备并入链。返
 * 回 promise 永不 reject。回显覆盖单元在捕获刻补齐（单元已随 blur/close 关闭）。
 */
export function dispatchCommentSave(args: CommentIntentArgs): Promise<TextRawWriteResult> {
  const existing = closeoutsByAnnotation.get(args.annotation.id)
  if (existing !== undefined && existing.frozenValue === args.comment) {
    return existing.writePromise
  }
  const gen = annotationWriteGen(args.annotation.id)
  // 删除发起（代际作废）后不再创建保存意图（放弃草稿零写零分配）
  if (!isAnnotationWriteLive(args.annotation.id, gen)) {
    return Promise.resolve({ ok: false, row: null })
  }
  const workspaceId = currentReaderHistoryWorkspaceId()
  const tabInstanceId = useReaderStore.getState().tabs[args.annotation.paperId]?.instanceId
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
    inflightRequestId: existing?.requestId,
    settledRow: null,
    settledOk: false,
    writePromise: Promise.resolve({ ok: false, row: null }),
    verdict: Promise.resolve('failed')
  }
  // 同步登记后冻结准备并入链；句柄在微任务准备窗内已可见（重复收口不再二次冻结）
  closeoutsByAnnotation.set(args.annotation.id, entry)
  const pending = closeoutWaitTable.get(key) ?? new Set<Promise<CommentCloseoutVerdict>>()

  entry.writePromise = (async (): Promise<TextRawWriteResult> => {
    try {
      const rows = freezeCommentRows(args.annotation, args.comment)
      const prepared = await prepareTopicAnnotationCommentSave({
        workspaceId,
        paperId: args.annotation.paperId,
        annotationId: args.annotation.id,
        before: rows.before,
        after: rows.after
      })
      if (!prepared.done) {
        entry.settledOk = false
        args.settle?.(false)
        return { ok: false, row: null }
      }
      entry.requestId = prepared.prepared.request.request.requestId
      return await enqueueTabTask(args.annotation.paperId, async (): Promise<TextRawWriteResult> => {
        try {
          // 快照换代：旧意图判废零写；已分配请求按原冻结载荷登记已取消终态
          //（零业务写、无确认水位缺口）
          if (args.isGenerationCurrent !== undefined && !args.isGenerationCurrent()) {
            await cancelPrepared(prepared.prepared)
            return { ok: false, row: null }
          }
          const bookkeeping = await submitWithBookkeeping({
            annotation: args.annotation,
            comment: args.comment,
            historyContext: fallbackContext,
            prepared: prepared.prepared,
            gen
          })
          // W4-RR3 取消与业务失败分流：判废/换代取消路径零凭据（已放弃任务不得
          // 重建高亮凭据；既有真实失败凭据仍由 R3 语义保留至成功替代或显式放弃）；
          // 只有真实业务写失败保留失败凭据。修订终态权威记录同步落账（任务体内
          // ——等待面无微任务竞态）：成功替代同注解旧失败；判废/取消不产生凭据。
          if (bookkeeping.kind === 'cancelled') {
            entry.settledOk = false
            entry.settledRow = null
            args.settle?.(false)
            return { ok: false, row: null }
          }
          const result = bookkeeping.result
          const records = closeoutVerdictRecords.get(key) ?? new Map<string, CommentCloseoutVerdict>()
          records.set(args.annotation.id, verdictOf(result))
          closeoutVerdictRecords.set(key, records)
          const normalizedIntentResult = normalizeTextRawWriteResult(result)
          entry.settledOk = normalizedIntentResult.ok
          entry.settledRow = normalizedIntentResult.ok && normalizedIntentResult.row !== null
            ? normalizedIntentResult.row as Annotation
            : null
          args.settle?.(normalizedIntentResult.ok)
          return result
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
 * 高亮等待（SelectionLayer 隔离保存派发前）：等待同键全部未结算收口句柄终态。
 * 任一句柄明确失败=前序失败（文字/选区/错误呈现保留，高亮零派发）。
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
  // 替代修订放行；显式放弃清除记录
  const records = closeoutVerdictRecords.get(key)
  if (records !== undefined) {
    for (const verdict of records.values()) {
      if (verdict === 'failed') return 'failed'
    }
  }
  return 'ok'
}

/** 隔离档 comment 裸写体（history 命令预 flush 链任务体内直调——不自行入链）。 */
export async function submitCommentSaveRaw(args: CommentIsolationWriteArgs): Promise<TextRawWriteResult> {
  const gen = annotationWriteGen(args.annotation.id)
  if (!isAnnotationWriteLive(args.annotation.id, gen)) return { ok: false, row: null }
  const rows = freezeCommentRows(args.annotation, args.comment)
  const prepared = await prepareTopicAnnotationCommentSave({
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId: args.annotation.paperId,
    annotationId: args.annotation.id,
    before: rows.before,
    after: rows.after
  })
  if (!prepared.done) return { ok: false, row: null }
  const bookkeeping = await submitWithBookkeeping({ ...args, prepared: prepared.prepared, gen })
  return bookkeeping.kind === 'cancelled' ? { ok: false, row: null } : bookkeeping.result
}

// ── 局部文本撤销和解（裁决 1/5）──

interface CommentUnitAssociation {
  unitId: string
  beforeComment: string
  /** 当前有效后值（部分抵消改指后同步；重挂后恢复原后值）。 */
  afterComment: string
  originalAfterComment: string
  /** 完全抵消移栈后由协调器响应持有的重挂锚与原载荷。 */
  removed?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
}

const associationsByAnnotation = new Map<string, CommentUnitAssociation[]>()

/** comment 保存提交回执登记关联单元（局部撤销的和解目标单源）。 */
function recordCommentUnitAssociation(annotationId: string, paperId: string, unit: TopicHistoryUnit): void {
  if (unit.command !== 'annotation-comment-save') return
  const change = readerAnnotationCommentSaveChangeSchema.safeParse(unit.forward)
  if (!change.success) return
  const list = associationsByAnnotation.get(annotationId) ?? []
  list.push({
    unitId: unit.unitId,
    beforeComment: change.data.before.comment,
    afterComment: change.data.after.comment,
    originalAfterComment: change.data.after.comment
  })
  associationsByAnnotation.set(annotationId, list)
  void paperId
}

function applyReconcileOutcome(related: CommentUnitAssociation, reconcile: TopicHistoryReconcileOutcome): void {
  if (reconcile.outcome === 'removed') {
    if (reconcile.removedUnit === undefined) return
    related.removed = {
      anchor: reconcile.removedAnchor ?? { side: 'past', predecessorUnitId: null },
      unit: reconcile.removedUnit
    }
    return
  }
  if (reconcile.outcome === 'repointed') {
    const change = reconcile.repointedUnit === undefined
      ? undefined
      : readerAnnotationCommentSaveChangeSchema.safeParse(reconcile.repointedUnit.forward)
    if (change?.success) related.afterComment = change.data.after.comment
    return
  }
  if (reconcile.outcome === 'remounted') {
    related.removed = undefined
    related.afterComment = related.originalAfterComment
  }
}

export interface CommentReconcileArgs {
  annotationId: string
  paperId: string
  /** 局部命令方向；实际逆写已按严格整行条件写落库。 */
  direction: 'undo' | 'redo'
  /** 被逆转逻辑单元的 afterText（和解目标=关联后值与之相等的单元）。 */
  reversedFrom: string
  /** 实际逆写落库后的真实端态行（回执行，非伪行）。 */
  actualEndRow: Annotation
}

/** 测试隔离锚：清空收口句柄表、等待表、终态记录与关联表（生产代码不调用——resetTabLanes 同口径）。 */
export function resetCommentIsolationForTests(): void {
  closeoutsByAnnotation.clear()
  closeoutWaitTable.clear()
  closeoutVerdictRecords.clear()
  associationsByAnnotation.clear()
}

/**
 * 显式放弃（删除=放弃草稿语义）：清除该注解的修订终态记录——挂起中的排队保
 * 存经代际作废拦截并登记已取消终态，关联高亮前置随之解除。
 */
export function abandonCommentCloseout(annotationId: string): void {
  for (const records of closeoutVerdictRecords.values()) {
    records.delete(annotationId)
  }
}

/**
 * 局部撤销/重做实际逆写成功后的和解派发：一次 SQLite 逆写、零新增全局正向记
 * 录；协调器按实际端态做移栈/改指/重挂结算。结果未知沿 W1 惯例（同号核账），
 * 失败保留现状待下次局部命令再核。
 */
export function dispatchCommentTextReconcile(args: CommentReconcileArgs): void {
  if (!commentIsolationWriteActive()) return
  const list = associationsByAnnotation.get(args.annotationId)
  if (list === undefined) return
  const related = [...list].reverse().find((item) => item.afterComment === args.reversedFrom)
  if (related === undefined) return
  const source = args.direction === 'undo' ? 'local-undo' as const : 'local-redo' as const
  const remount = source === 'local-redo' && related.removed !== undefined
    ? { anchor: { ...related.removed.anchor }, unit: related.removed.unit }
    : undefined
  void submitTopicTextLocalReconcile({
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId: args.paperId,
    annotationId: args.annotationId,
    relatedUnitId: related.unitId,
    source,
    actualEndRow: args.actualEndRow,
    ...(remount === undefined ? {} : { remount })
  })
    .then((outcome) => {
      if (outcome.done) applyReconcileOutcome(related, outcome.reconcile)
    })
    .catch(() => undefined)
}
