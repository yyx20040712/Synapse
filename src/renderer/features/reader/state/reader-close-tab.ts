/**
 * [B4-A R2 §11.1/§2.5 #24-#29/§10.2] reader-close-tab —— 关 tab closing 状态机、
 * 预 flush 与二选/失败决策（自 tab-dirty.ts 迁出——IO/U 选择器留驻彼件）。
 *
 * ── 行为层（§2.5 #24-#29）──
 * - requestCloseTab：closing gate 冻结期拒；重入返回表内同一在途 promise（#24
 *   「重入只返回同一关闭 promise，不二次写」——在途表驻 tab-closing-gate，重入
 *   方与首入方同终态）；phase=flushing → 提交该 tab 文本并 flush：
 *   ACTIVE tab 挂载句柄复扫收敛（R1 flushMountedDraftHandles 语义原样迁入：
 *   每轮全量句柄 flush、新句柄/未落定续轮、轮上限 3、每轮活动位守卫）→
 *   notes flushNow → laneDrain → 查态。
 * - 冻结：关闭流程在途期间该 tab 的用户命令入口被 tab-closing-gate 拒绝（文本
 *   输入/保存/undo-redo/新标注操作——#1/#2/#12/#20）；本流程自身的预 flush 经
 *   收口面通行（豁免面清单见 tab-closing-gate 头注）。流程在途期间相位恒为
 *   flushing/confirm/error，终结时回 none（异常路径同——finally）。
 * - flush 失败（#29）：phase=error 携真实失败原因，只提供重试/留下——旧的
 *   「确认放弃未落库修改」路径已删除（§10.2）；重试=重走 flushing；留下=
 *   phase=none 返回 false（U/H/R 原样）。
 * - flush 成功且 U=1（#26）：phase=confirm 供 UI 按 R08 呈现关闭后果（自动保存
 *   已确认且尚未主动确认时说明关闭后无法撤销/重做本次打开期间对批注和笔记的
 *   修改）——确认=关闭并清史（#27，清账归 reader.store.closeTab 接缝）、
 *   取消=留下（#28，tab 栈原样）。
 * - flush 成功且 U=0（#25）：直接放行（不弹窗；含只浏览、主动保存后无新编辑或
 *   现行封口已覆盖的免询路径）。
 * - 对话框决策经 chooseCloseTabDecision 注入（CloseTabDialogHost 消费）；
 *   confirm 相 ESC/遮罩关闭=取消（Dialog onClose 契约），error 相=留下。
 * - tab IO 查态（tabFlushError/tabNotePending）：flush/finalize 收口后的落库判定
 *   单源（INV-141：不把 Promise fulfilled 等同已落库）——显式保存 drain 后经
 *   同一查态复查（§4.3 #4、§2.5 #23）。总评未决原请求单独归因（结果待确认，
 *   不按失败重写）；挂载句柄按 reportFailure 上报目标区分批注与总评失败，仅
 *   总评独败不置标注脏且不清既有真脏，混合/无归因/抛错保留标注保护；
 *   error 相的未决由 TabClosingState.noteAwaitingVerify 投影给对话框。
 * - [F-CLOSERETRY-01] 关闭重试编排：首次 flush 与 'retry' 决策分路——首次经
 *   firstFlushPhase 收敛后复查本 paper 离体失败条目（逐篇寻址，真实原因优先于
 *   通用 dirty 文字）；重试经 retryFlushPhase 取本篇可执行身份快照经原写端消费
 *   （原篇链排队、同身份在途共享、失效回报具体原因不放行），再沿原 flush 复查。
 *   本件是重试叶子的宿主（存活事实注入自 reader.store——叶子不 import store）；
 *   单飞/重入/挂载句柄复扫语义零变。
 *
 * ── 接口层 ──
 * - export function requestCloseTab(paperId, onAccepted?): Promise<boolean>
 *   （[F6/W7d] TabBar 常接注入 scopeHandover 作为 onAccepted：已定「关闭」后
 *   的收尾回调，在原 finally 释 closing 前完成 store 移除与作用域边界提交；
 *   参数保留可选以兼容直接调用；异常不改变 boolean 结果——记日志＋置
 *   historyFault 锁）
 * - export type CloseTabDecision
 * - export function chooseCloseTabDecision(paperId, decision): void
 * - export function tabFlushError(paperId): string | null
 * - export function tabNotePending(paperId): boolean
 * - export function tabNoteAwaitingVerify(paperId): boolean（[L3b-r3] 未决原请求只读面）
 * - export function commentAwaitingVerify(paperId): boolean（[F-FOLDERFLOW-01] 原实例
 *   批注原请求未决的只读布尔；离夹检查与定稿旁夹检查共用）
 * - export function noteCloseoutFailureReason(paperId): string（总评收口失败面文字，
 *   reader-finalize-port 再导出保持调用面）
 * - export function flushNotesForTab(paperId, options?, round?)（[L3b-r3] 可选写入轮次起点）
 * - [Task 8 / A] 文件夹写投影的只读面（不写任何状态）：export const
 *   ANNOTATION_WRITE_FAILED / export function tabNoteSaving(paperId): boolean /
 *   subscribeTabNotes(listener): () => void / tabIoIssue(paperId): TabIoIssue | null
 *
 * ── 架构层 ──
 * - reader/state 域（reader.store/notes.store 经既有组合白名单消费——
 *   tab-dirty 同型先例）；决策等待=模块级 waiter（不进 store——单值瞬态）。
 * - 被保存协调器（reader-save-coordinator）引用：协调器不得直引 notes.store
 *   （check-quality 跨域红线），IO 查态经本件白名单面取。
 */
import { NOTE_AWAITING_VERIFY, NOTE_SAVE_FAILED } from '../reader-write-copy'
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { laneDrain } from '../../../shared/tab-write-lane'
import { markTopicScopeBoundaryFault } from '../../../shared/history/topic-scope-boundary'
import type { WriteRound } from '../../../shared/history/write-round'
import { useNotesStore } from '../../notes/notes.store'
import {
  DETACHED_DRAFT_REASONS,
  detachedDraftFailures,
  retryDetachedDraftFailures,
  type AnnotationDraftKey,
  type DetachedDraftFailure
} from '../interact/annotation-draft-retry'
import { allDraftFlushHandles } from '../interact/annotation-draft-registry'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { COMMENT_SAVE_PENDING, hasPendingCommentSave } from '../interact/annotation-comment-receipt'
import { writeOffPaperCommentReceipts } from '../interact/annotation-comment-receipt-writeoff'
import { useReaderStore } from './reader.store'
import { startTabClosing, tabClosingFlight } from './tab-closing-gate'
import type { TabClosingState } from './tab-state'
import type { TextFlushOptions } from './reader-text-controller-model'
import type { TextTargetKey } from './reader-text-history'

/** 无具体异常时的领域兜底文字（标注面——本文件内单源；Task 8 / A 起供写投影的离体稿兜底共用） */
export const ANNOTATION_WRITE_FAILED = '标注写失败'

/** error 进冻结文案，未决的目标类型随失败相交给对话框。 */
type CloseFlushFailure = Pick<TabClosingState, 'noteAwaitingVerify' | 'commentAwaitingVerify'> & { error: string }

/**
 * 该篇原实例批注有未决原请求（双传无响应、原件待核实）。离体原件只由重试入口
 * 消费；此处只读本篇状态，防止其他标注成功清 dirty 后误关。
 * [F-FOLDERFLOW-01] 导出供离夹检查与定稿的旁夹检查按布尔判「结果未知」——这两处
 * 不再经关页错误文字 tabFlushError 推断是否阻塞。
 */
export function commentAwaitingVerify(paperId: string): boolean {
  const tab = useReaderStore.getState().tabs[paperId]
  if (tab?.instanceId === undefined) return false
  return tab.annotations.some((row) => hasPendingCommentSave(paperId, row.id, tab.instanceId))
}

/** 对话框决策：confirm 相=确认(true)/取消(false)；error 相=重试('retry')/留下(false) */
export type CloseTabDecision = boolean | 'retry'

/** 待决对话框的决策 waiter（每 tab 至多一个——在途表单飞保证） */
const decisionWaiters = new Map<string, (d: CloseTabDecision) => void>()

/** 注入决策（对话框按钮/ESC）；无等待者=no-op（迟到决策不误伤下一轮） */
export function chooseCloseTabDecision(paperId: string, decision: CloseTabDecision): void {
  const waiter = decisionWaiters.get(paperId)
  if (waiter === undefined) return
  decisionWaiters.delete(paperId)
  waiter(decision)
}

/** 等待用户决策（flush 失败的重试/留下、U 二选的确认/取消） */
function awaitDecision(paperId: string): Promise<CloseTabDecision> {
  return new Promise((resolve) => {
    decisionWaiters.set(paperId, resolve)
  })
}

function setClosing(paperId: string, closing: TabClosingState): void {
  useReaderStore.getState().setTabClosing(paperId, closing)
}

/** 总评失败归因：有未决原请求=结果待确认（不得按失败重写）；否则=保存失败。
 *  仅读取等待落定后的查态，不把正常传输中的 originals 当失败。 */
function noteCloseoutFailure(paperId: string): CloseFlushFailure {
  return tabNoteAwaitingVerify(paperId)
    ? { error: NOTE_AWAITING_VERIFY, noteAwaitingVerify: true }
    : { error: NOTE_SAVE_FAILED }
}

/**
 * 总评收口失败面文字（[L3b-r3]，课题定稿/本篇保存与关页共用）：有未决原请求=
 * 结果待确认；否则=保存失败。
 */
export function noteCloseoutFailureReason(paperId: string): string {
  return noteCloseoutFailure(paperId).error
}

/**
 * tab IO 查态（INV-141：不把 Promise fulfilled 等同已落库）——收口后落库判定单源：
 * 标注面失败残留（TabState.dirty）/ 总评保存失败（saveFailed；未决原请求报
 * 「笔记保存结果待确认」）。返回真实失败原因（<reason> 进关闭冻结文案）或
 * null=无 IO 错误。
 */
function tabFlushFailure(paperId: string): CloseFlushFailure | null {
  // 保留写入通道的错误标记；关闭对话框在本轮收口后另外核对原件和提示原因。
  if (useReaderStore.getState().tabs[paperId]?.dirty === true) return { error: ANNOTATION_WRITE_FAILED }
  if (commentAwaitingVerify(paperId)) return { error: COMMENT_SAVE_PENDING, commentAwaitingVerify: true }
  if (useNotesStore.getState().noteByPaper[paperId]?.saveFailed === true) return noteCloseoutFailure(paperId)
  return null
}

export function tabFlushError(paperId: string): string | null {
  return tabFlushFailure(paperId)?.error ?? null
}

/** 该篇总评草稿是否仍有未落库编辑（notes pending 镜像——Q 面） */
export function tabNotePending(paperId: string): boolean {
  return useNotesStore.getState().noteByPaper[paperId]?.pending === true
}

/** [L3b-r3] 该篇总评有未决原请求（已发出、终态未核实）——收口失败归因的白名单面：
 *  待核实不同于保存失败，不得报作「标注写失败」。 */
export function tabNoteAwaitingVerify(paperId: string): boolean {
  return useNotesStore.getState().noteSaveAwaitingVerify(paperId)
}

/** [Task 8 / A] 该篇总评是否写在途（派发置位、结算复位）——文件夹写投影据此把
 *  「已取号仍在传输」的普通在途与未决原请求分开。 */
export function tabNoteSaving(paperId: string): boolean {
  return useNotesStore.getState().noteByPaper[paperId]?.saving === true
}

/** [Task 8 / A] 总评草稿态变化订阅（noteByPaper 引用变化即通知）：文件夹写投影在
 *  reader 域经本白名单面订阅，不直连 notes.store。只读，不写任何状态。 */
export function subscribeTabNotes(listener: () => void): () => void {
  return useNotesStore.subscribe((state, prev) => {
    if (state.noteByPaper !== prev.noteByPaper) listener()
  })
}

/** [Task 8 / A] 篇级 IO 问题的档位与真实原因（文件夹写投影消费） */
export interface TabIoIssue {
  state: 'failed' | 'unknown'
  message: string
}

/**
 * [Task 8 / A] 该篇未确认或失败的 IO（只读查态；无问题=null）。归档：未确认 > 失败。
 * - 批注原请求未决（同实例待核实原件）→ 未确认；
 * - 总评原请求未决且该篇总评不在途 → 未确认（在途即普通写，不按未决报）；
 * - 其余经 tabFlushError（标注写失败／笔记保存失败）→ 失败。
 * 离体失败稿不在此面（见 interact/annotation-draft-retry 的只读呈报面）。
 */
export function tabIoIssue(paperId: string): TabIoIssue | null {
  if (commentAwaitingVerify(paperId)) return { state: 'unknown', message: COMMENT_SAVE_PENDING }
  if (tabNoteAwaitingVerify(paperId) && !tabNoteSaving(paperId)) {
    return { state: 'unknown', message: noteCloseoutFailureReason(paperId) }
  }
  const failure = tabFlushFailure(paperId)
  return failure === null ? null : { state: 'failed', message: failure.error }
}

/**
 * [B6 返工 4] finalize 的总评结算白名单面：复用 notes.flushNow 的在途收敛、
 * 失败重试与 clean no-op 语义；协调器不直引 notes.store。
 * [L3b-r3] round=写入轮次起点（课题定稿/显式保存传入：本轮已失败的篇不再派发）；
 * 未传=notes 收口入口取默认轮（关页、退出、切换的重试语义不变）。
 */
export async function flushNotesForTab(
  paperId: string,
  options?: { bypassStructureConflict?: boolean },
  round?: WriteRound
): Promise<void> {
  try {
    const flushNow = useNotesStore.getState().flushNow
    if (round === undefined) await flushNow(paperId, options)
    else await flushNow(paperId, options, round)
  } catch {
    // flushNow rejection=收口失败——按后续 IO 查态呈现，禁未处理 rejection。
  }
}

/** 关闭预 flush 查态：IO 错误或总评待写残留（首载门控篇零写派发等）均为未落库 */
function closeFlushError(paperId: string): CloseFlushFailure | null {
  return tabFlushFailure(paperId) ?? (tabNotePending(paperId) ? { error: '笔记尚未落库' } : null)
}

/**
 * ACTIVE tab 挂载句柄复扫收敛（R1 语义原样迁入）：每轮快照全量句柄 flush
 * （clean=no-op 零写；全 {saved,clean} 且无新句柄=稳定止）；failed/达顶未收敛
 * →markTabDirty（IO 失败残留——错误面原因单源）；每轮顶部+达顶前活动位守卫
 * （关 A 在途窗内切走即停——close 不越权消费新活动篇句柄）。首轮顶部与
 * closeFlushPhase 的活动位守卫同同步段（其间无让出），沿用该次守卫不重查；
 * 等待后的续轮与达顶前照常重查。
 * [L3b-r3] 每句柄经 reportFailure 上报失败目标：仅总评独败不置标注脏（不清既有
 * 真脏），按等待落定后的未决查态报待确认；批注目标、无归因、抛错、混合失败
 * 与既有标注脏仍保留标注保护。默认重试选项不变（只加 reportFailure）。
 * 返回 null=收敛；失败面含原因与未决投影。
 */
async function flushMountedDraftHandles(paperId: string): Promise<CloseFlushFailure | null> {
  const seen = new Set<unknown>()
  for (let round = 0; round < 3; round++) {
    // 首轮沿 closeFlushPhase 同同步段的活动位守卫；等待后的续轮必须重查
    if (round > 0 && useReaderStore.getState().activeId !== paperId) {
      return null
    }
    const handles = allDraftFlushHandles()
    for (const h of handles) {
      seen.add(h)
    }
    const results = await Promise.all(
      handles.map((flush) => {
        const reported: TextTargetKey[] = []
        // 不传 retryFailed/bypassStructureConflict/round：保持既有默认重试次数
        const options: TextFlushOptions = { reportFailure: (target) => { reported.push(target) } }
        return Promise.resolve()
          .then(() => flush(options))
          .then(
            (state) => ({ state, reported, threw: false }),
            () => ({ state: 'failed', reported, threw: true })
          )
      })
    )
    const failed = results.filter((result) => result.state === 'failed')
    if (failed.length > 0) {
      const annotationProtected =
        useReaderStore.getState().tabs[paperId]?.dirty === true ||
        failed.some((result) =>
          result.threw ||
          result.reported.length === 0 ||
          result.reported.some((target) => target.kind === 'annotation-comment'))
      if (annotationProtected) {
        useReaderStore.getState().markTabDirty(paperId)
        return { error: ANNOTATION_WRITE_FAILED }
      }
      return noteCloseoutFailure(paperId)
    }
    const unsettled = results.some((result) => result.state === 'dirty' || result.state === 'saving')
    const fresh = allDraftFlushHandles().some((h) => !seen.has(h))
    if (!unsettled && !fresh) {
      return null
    }
  }
  if (useReaderStore.getState().activeId !== paperId) {
    return null
  }
  useReaderStore.getState().markTabDirty(paperId)
  return { error: '标注写未收敛' }
}

/** 预 flush 一步（#24）：句柄+notes+laneDrain；返回失败面或 null */
async function closeFlushPhase(paperId: string): Promise<CloseFlushFailure | null> {
  if (useReaderStore.getState().activeId === paperId) {
    const handleError = await flushMountedDraftHandles(paperId)
    if (handleError !== null) return handleError
  }
  try {
    await useNotesStore.getState().flushNow(paperId)
  } catch {
    // flushNow rejection=收口失败——按查态面呈现（禁未处理 rejection）
  }
  await laneDrain(paperId)
  return closeFlushError(paperId)
}

/**
 * [F-CLOSERETRY-01] 离体失败条目的宿主存活注入：tab 实例与标注在场的事实单源=
 * reader.store（重试叶子不 import store 防环——本件是 store 与叶子之间的宿主）。
 * 导出供同域 reader-save-coordinator 复用（本篇保存复核离体批注共用同一存活
 * 判定，不复制第二份）。返回 null=仍可重试；字符串=具体失效原因。
 */
export function detachedDraftHost(key: AnnotationDraftKey, instanceId: string): string | null {
  const tab = useReaderStore.getState().tabs[key.paperId]
  if (tab === undefined || tab.instanceId !== instanceId) return DETACHED_DRAFT_REASONS.tab
  if (!tab.annotations.some((item) => item.id === key.annotationId)) return DETACHED_DRAFT_REASONS.deleted
  return null
}

/** 离体失败条目呈报文字：真实原因优先（null 原因=领域兜底） */
function detachedFailureText(failures: DetachedDraftFailure[]): string {
  return failures[0]?.reason ?? ANNOTATION_WRITE_FAILED
}

/**
 * [F-CLOSERETRY-01] 首次 flush：照旧收敛挂载句柄/总评/已入链写后，复查本 paper
 * 的离体失败条目（逐篇寻址——不靠 dirty 位推测失败对象、不用全表判定）；已有
 * 离体失败先呈真实原因，不把首次进框当作用户已点重试。
 */
async function firstFlushPhase(paperId: string): Promise<CloseFlushFailure | null> {
  const flushError = await closeFlushPhase(paperId)
  const failures = detachedDraftFailures(paperId, detachedDraftHost)
  if (failures.length > 0) return { error: detachedFailureText(failures) }
  return flushError
}

/**
 * [F-CLOSERETRY-01] 重试 flush（#29 'retry'）：取本篇可执行身份快照逐个消费（经
 * 原篇链排队、同身份在途共享该次结果；失效身份回报具体原因且本轮不放行），再沿
 * 原 flush 复查挂载句柄/总评/IO——成功整篇重查其他条目，不是「一个成功=清全篇」。
 */
async function retryFlushPhase(paperId: string): Promise<CloseFlushFailure | null> {
  const { invalid, remaining } = await retryDetachedDraftFailures(paperId, detachedDraftHost)
  if (invalid !== null) return { error: invalid }
  if (remaining.length > 0) return { error: detachedFailureText(remaining) }
  const flushError = await closeFlushPhase(paperId)
  if (flushError !== null) return flushError
  const stillPending = detachedDraftFailures(paperId, detachedDraftHost)
  return stillPending.length > 0 ? { error: detachedFailureText(stillPending) } : null
}

/**
 * 关 tab 请求（关闭叉/Delete 键两入口共用）：返回 true=应关闭（调用方执行
 * closeTab——清史接缝在 store）；false=留下/冻结。
 * 重入（该 tab 关闭流程在途）：返回首入的同一 promise——不二次 flush、同终态。
 * [F6/W7d] onAccepted：已定「关闭」后的可选收尾回调（TabBar 常接注入
 * scopeHandover 编排器——store 移除与作用域边界提交在原 finally 释 closing 前
 * 完成交接；参数保留可选以兼容直接调用）。回调异常不改变已通过的关闭结果：
 * 记日志＋置 historyFault 锁（后续边界提交零调用——R3.3 良性降级），
 * boolean 语义零改动。
 */
export function requestCloseTab(paperId: string, onAccepted?: (paperId: string) => void): Promise<boolean> {
  // [F-VISFB-64] closing gate：冻结期关 tab 命令整体拒绝（不触发 flush 写面）
  if (quitWriteBlocked()) return Promise.resolve(false)
  // #24 重入：同一在途关闭 promise（不二次写）
  const inFlight = tabClosingFlight(paperId)
  if (inFlight !== undefined) return inFlight
  // 流程本体的同步前段（相位=flushing、句柄快照）不让出控制权，登记与起步同在
  // 本同步段内完成——其后的任何重入都命中在途表
  const flight = closeTabFlow(paperId, onAccepted)
  return startTabClosing(paperId, flight)
}

/** [F6/W7d] 收尾回调异常处置：关闭结果保持已通过值，锁后续隔离边界提交。 */
function runAcceptedCallback(onAccepted: (paperId: string) => void, paperId: string): void {
  try {
    onAccepted(paperId)
  } catch (error) {
    console.warn('[reader-close-tab] 关页收尾回调异常（关闭结果保持；historyFault 锁置位）', error)
    markTopicScopeBoundaryFault()
  }
}

/** 关闭流程本体（#24-#29）：在途登记与重入由 requestCloseTab 承担 */
async function closeTabFlow(paperId: string, onAccepted?: (paperId: string) => void): Promise<boolean> {
  try {
    setClosing(paperId, { phase: 'flushing', error: null })
    let flush = firstFlushPhase
    // #29 失败：真实错误+重试/留下（无「放弃未落库修改」径）。先处理上次取消未收到
    // 终态的号；批注和总评的待核实标记只投影到 error 相，不能套用落库失败文案。
    while (true) {
      const writeOff = writeOffPaperCommentReceipts({ workspaceId: currentReaderHistoryWorkspaceId(), paperId })?.catch(() => false)
      let error = await flush(paperId)
      if ((writeOff && !await writeOff) || commentAwaitingVerify(paperId)) {
        error = { error: COMMENT_SAVE_PENDING, commentAwaitingVerify: true }
      }
      if (error === null) break
      setClosing(paperId, { phase: 'error', ...error })
      const decision = await awaitDecision(paperId)
      if (decision !== 'retry') {
        return false
      }
      setClosing(paperId, { phase: 'flushing', error: null })
      flush = retryFlushPhase
    }
    // #25/#26：成功后按 U 分流（灰点=unfinalized 单源——§10.1）
    let accepted: boolean
    if (useReaderStore.getState().tabs[paperId]?.unfinalized === true) {
      setClosing(paperId, { phase: 'confirm', error: null })
      // #27/#28：确认=关闭并清史；取消=留下（tab 栈原样）
      accepted = (await awaitDecision(paperId)) === true
    } else {
      accepted = true
    }
    // [F6/W7d] 两个 true 出口的可选收尾（U=0 直通/U=1 确认）；留页（取消）、
    // flush 失败留下与重试途中零调用。回调在原 finally 释 closing 前完成交接。
    if (accepted && onAccepted !== undefined) runAcceptedCallback(onAccepted, paperId)
    return accepted
  } finally {
    // 流程终结：相位回 none（各出口与异常路径同）；在途表随 promise settle 出表
    setClosing(paperId, { phase: 'none', error: null })
    decisionWaiters.delete(paperId)
  }
}
