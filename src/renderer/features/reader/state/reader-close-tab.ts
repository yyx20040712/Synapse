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
 * - flush 成功且 U=1（#26）：phase=confirm 显示冻结二选文案
 *   「当前文件未被标记为已保存，是否确认关闭？」——是=关闭并清史（#27，清账
 *   归 reader.store.closeTab 接缝）、否=留下（#28，tab 栈原样）。
 * - flush 成功且 U=0（#25）：直接放行（不弹窗）。
 * - 对话框决策经 chooseCloseTabDecision 注入（CloseTabDialogHost 消费）；
 *   confirm 相 ESC/遮罩关闭=否（Dialog onClose 契约），error 相=留下。
 * - tab IO 查态（tabFlushError/tabNotePending）：flush/finalize 收口后的落库判定
 *   单源（INV-141：不把 Promise fulfilled 等同已落库）——显式保存 drain 后经
 *   同一查态复查（§4.3 #4、§2.5 #23）。
 * - [F-CLOSERETRY-01] 关闭重试编排：首次 flush 与 'retry' 决策分路——首次经
 *   firstFlushPhase 收敛后复查本 paper 离体失败条目（逐篇寻址，真实原因优先于
 *   通用 dirty 文字）；重试经 retryFlushPhase 取本篇可执行身份快照经原写端消费
 *   （原篇链排队、同身份在途共享、失效回报具体原因不放行），再沿原 flush 复查。
 *   本件是重试叶子的宿主（存活事实注入自 reader.store——叶子不 import store）；
 *   单飞/重入/挂载句柄复扫语义零变。
 *
 * ── 接口层 ──
 * - export function requestCloseTab(paperId, onAccepted?): Promise<boolean>
 *   （[F6/W7d] onAccepted=已定「关闭」后的可选收尾回调，隔离档 TabBar 注入；
 *   异常不改变 boolean 结果——记日志＋置 historyFault 锁）
 * - export type CloseTabDecision
 * - export function chooseCloseTabDecision(paperId, decision): void
 * - export function tabFlushError(paperId): string | null
 * - export function tabNotePending(paperId): boolean
 * - export function tabNoteAwaitingVerify(paperId): boolean（[L3b-r3] 未决原请求只读面）
 * - export function flushNotesForTab(paperId, options?, round?)（[L3b-r3] 可选写入轮次起点）
 *
 * ── 架构层 ──
 * - reader/state 域（reader.store/notes.store 经既有组合白名单消费——
 *   tab-dirty 同型先例）；决策等待=模块级 waiter（不进 store——单值瞬态）。
 * - 被保存协调器（reader-save-coordinator）引用：协调器不得直引 notes.store
 *   （check-quality 跨域红线），IO 查态经本件白名单面取。
 */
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
import { useReaderStore } from './reader.store'
import { startTabClosing, tabClosingFlight } from './tab-closing-gate'
import type { TabClosingState } from './tab-state'

/** 无具体异常时的领域兜底文字（标注面——本文件内单源） */
const ANNOTATION_WRITE_FAILED = '标注写失败'

/** 对话框决策：confirm 相=是(true)/否(false)；error 相=重试('retry')/留下(false) */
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

/** 等待用户决策（flush 失败的重试/留下、U 二选的是/否） */
function awaitDecision(paperId: string): Promise<CloseTabDecision> {
  return new Promise((resolve) => {
    decisionWaiters.set(paperId, resolve)
  })
}

function setClosing(paperId: string, closing: TabClosingState): void {
  useReaderStore.getState().setTabClosing(paperId, closing)
}

/**
 * tab IO 查态（INV-141：不把 Promise fulfilled 等同已落库）——收口后落库判定单源：
 * 标注面失败残留（TabState.dirty）/ 总评保存失败（saveFailed）。返回真实失败
 * 原因（<reason> 进关闭冻结文案）或 null=无 IO 错误。
 */
export function tabFlushError(paperId: string): string | null {
  if (useReaderStore.getState().tabs[paperId]?.dirty === true) return ANNOTATION_WRITE_FAILED
  if (useNotesStore.getState().noteByPaper[paperId]?.saveFailed === true) return '笔记保存失败'
  return null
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
function closeFlushError(paperId: string): string | null {
  return tabFlushError(paperId) ?? (tabNotePending(paperId) ? '笔记尚未落库' : null)
}

/**
 * ACTIVE tab 挂载句柄复扫收敛（R1 语义原样迁入）：每轮快照全量句柄 flush
 * （clean=no-op 零写；全 {saved,clean} 且无新句柄=稳定止）；failed/达顶未收敛
 * →markTabDirty（IO 失败残留——错误面原因单源）；每轮顶部+达顶前活动位守卫
 * （关 A 在途窗内切走即停——close 不越权消费新活动篇句柄）。
 * 返回 null=收敛；字符串=失败原因（IO 面）。
 */
async function flushMountedDraftHandles(paperId: string): Promise<string | null> {
  const seen = new Set<unknown>()
  for (let round = 0; round < 3; round++) {
    if (useReaderStore.getState().activeId !== paperId) {
      return null
    }
    const handles = allDraftFlushHandles()
    for (const h of handles) {
      seen.add(h)
    }
    const states = await Promise.all(
      handles.map((flush) => Promise.resolve().then(() => flush()).then((s) => s, () => 'failed'))
    )
    if (states.some((s) => s === 'failed')) {
      useReaderStore.getState().markTabDirty(paperId)
      return ANNOTATION_WRITE_FAILED
    }
    const unsettled = states.some((s) => s === 'dirty' || s === 'saving')
    const fresh = allDraftFlushHandles().some((h) => !seen.has(h))
    if (!unsettled && !fresh) {
      return null
    }
  }
  if (useReaderStore.getState().activeId !== paperId) {
    return null
  }
  useReaderStore.getState().markTabDirty(paperId)
  return '标注写未收敛'
}

/** 预 flush 一步（#24）：句柄+notes+laneDrain；返回失败原因或 null */
async function closeFlushPhase(paperId: string): Promise<string | null> {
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
 * 返回 null=仍可重试；字符串=具体失效原因。
 */
function detachedDraftHost(key: AnnotationDraftKey, instanceId: string): string | null {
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
async function firstFlushPhase(paperId: string): Promise<string | null> {
  const flushError = await closeFlushPhase(paperId)
  const failures = detachedDraftFailures(paperId, detachedDraftHost)
  if (failures.length > 0) return detachedFailureText(failures)
  return flushError
}

/**
 * [F-CLOSERETRY-01] 重试 flush（#29 'retry'）：取本篇可执行身份快照逐个消费（经
 * 原篇链排队、同身份在途共享该次结果；失效身份回报具体原因且本轮不放行），再沿
 * 原 flush 复查挂载句柄/总评/IO——成功整篇重查其他条目，不是「一个成功=清全篇」。
 */
async function retryFlushPhase(paperId: string): Promise<string | null> {
  const { invalid, remaining } = await retryDetachedDraftFailures(paperId, detachedDraftHost)
  if (invalid !== null) return invalid
  if (remaining.length > 0) return detachedFailureText(remaining)
  const flushError = await closeFlushPhase(paperId)
  if (flushError !== null) return flushError
  const stillPending = detachedDraftFailures(paperId, detachedDraftHost)
  return stillPending.length > 0 ? detachedFailureText(stillPending) : null
}

/**
 * 关 tab 请求（关闭叉/Delete 键两入口共用）：返回 true=应关闭（调用方执行
 * closeTab——清史接缝在 store）；false=留下/冻结。
 * 重入（该 tab 关闭流程在途）：返回首入的同一 promise——不二次 flush、同终态。
 * [F6/W7d] onAccepted：已定「关闭」后的可选收尾回调（隔离档由 TabBar 注入
 * 编排器——store 移除与作用域边界提交在原 finally 释 closing 前完成交接；常规
 * 档缺省=行为零变）。回调异常不改变已通过的关闭结果：记日志＋置 historyFault
 * 锁（后续边界提交零调用——R3.3 良性降级），boolean 语义零改动。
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
    let error = await firstFlushPhase(paperId)
    // #29 失败：真实错误+重试/留下（无「放弃未落库修改」径）
    while (error !== null) {
      setClosing(paperId, { phase: 'error', error })
      const decision = await awaitDecision(paperId)
      if (decision !== 'retry') {
        return false
      }
      setClosing(paperId, { phase: 'flushing', error: null })
      error = await retryFlushPhase(paperId)
    }
    // #25/#26：成功后按 U 分流（灰点=unfinalized 单源——§10.1）
    let accepted: boolean
    if (useReaderStore.getState().tabs[paperId]?.unfinalized === true) {
      setClosing(paperId, { phase: 'confirm', error: null })
      // #27/#28：是=关闭并清史；否=留下（tab 栈原样）
      accepted = (await awaitDecision(paperId)) === true
    } else {
      accepted = true
    }
    // [F6/W7d] 两个 true 出口的可选收尾（U=0 直通/U=1「是」）；留页（否）、
    // flush 失败留下与重试途中零调用。回调在原 finally 释 closing 前完成交接。
    if (accepted && onAccepted !== undefined) runAcceptedCallback(onAccepted, paperId)
    return accepted
  } finally {
    // 流程终结：相位回 none（各出口与异常路径同）；在途表随 promise settle 出表
    setClosing(paperId, { phase: 'none', error: null })
    decisionWaiters.delete(paperId)
  }
}
