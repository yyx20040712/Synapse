/**
 * [B4-A R1 §11.1/§4.2/§4.3] reader-history-commands —— 操作层 undo/redo 执行器
 * （API 执行自 annotation-undo 外迁驻本件；§11.1 预算 ≤340）。
 *
 * ── 行为层（§2.5 #12-#19、§4.2/§4.3）──
 * - 请求序：同 tab 请求排队不并发（#13d——在途期间的新 undo/redo 请求排在其后
 *   逐个执行；不按下标误弹栈）。每步=closing gate → 复合链任务（§4.3 链序；与
 *   autosave/删除互斥；history 在途输入合法，后续任务由写链接管）→ 成功才 settle
 *   移栈+文本 target 代际失效；失败两栈不动（#18）。
 * - [B4-A 回炉三 A] 复合链任务——命令起步即入链占位（与文本层 R5 同构；「history
 *   请求前的 drain」由链位承载，不再 await laneDrain 后才入链——否则等待窗内入链的
 *   同标注新写抢占链位、先落库后被反向写覆盖）。任务体内：①预 flush——命令起步时
 *   经注册表取本 tab 挂载控制器（批注编辑器+总评面板）的裸预 flush体并直调
 *   （TextController.flushPendingRaw：提交打开单元+裸 persist 待写值，值捕获时点=
 *   命令起步；#13/#14：失败即止，不弹栈不反向写）→ ②peek 栈顶（空栈 no-op；预
 *   flush 落库的操作项已在栈）→ ③反向写（裸体直调）。起步后入链的写一律排在
 *   本任务之后（#13/#16b：新值后落库）。
 * - 三类执行（§4.2）：create 的 undo=delete 当前映射 id、redo=saveAnnotation
 *   重建；delete 的 undo=saveAnnotation 重建、redo=delete；comment-edit 的
 *   undo=update before、redo=update after。reader 沿用「重建得新 id」合约：
 *   每次重建成功后双栈全部同旧 id 引用原地 remap（失败零 remap）。
 * - 文本代际：操作层恢复 annotation 后递增该 target 的 contentGeneration 并清旧
 *   文本 past/future（§3 操作层行）；comment-edit 恢复携带已落库值——挂载中的
 *   编辑器据此采用外部值。
 * - 操作层历史命令终止批注编辑合并会话（其后新输入开启新操作项，§4.2）。
 * - 冻结门（undo/redo 逆写=用户动作，冻结期拒绝——入口与排队项起步各查一次，
 *   栈不变零 api）：全局 quit 门 + 目标 tab 关闭在途门（§2.5 #12、§10.1——按
 *   paperId 寻址，他 tab 关闭不冻结本 tab）。busy 含 history 在途（仅作运行中
 *   指示，不禁用命令）。
 * - 执行器不 apply store（store 同步归调用侧 reader.store——单向依赖防环）。
 *
 * ── 接口层 ──
 * - export type OpHistoryOutcome / OpHistoryFailReason
 * - export function undoTabOperations(paperId) / redoTabOperations(paperId)
 * - export function opHistoryInFlight(paperId): boolean
 * - export function invalidateAnnotationText(paperId, annotationId): void
 *
 * ── 架构层 ──
 * - import annotation-undo（纯栈）/reader-text-history/tab-write-lane/
 *   annotation-draft-registry；**不 import reader.store**（防环——apply 由调用侧执行）。
 */
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { tabWriteBlocked } from './tab-closing-gate'
import { notifyReaderCommandState } from './reader-command-state'
import { allDraftRawPreflushes, draftRawPreflushBlocked, type OpChainStartSnapshot } from '../interact/annotation-draft-registry'
import type { OpApply } from './annotation-undo'
import { bumpTextGeneration } from './reader-text-history'
import { currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import { runSharedOpHistory } from './reader-op-run'

export type OpHistoryFailReason = 'empty' | 'busy' | 'write-failed' | 'api-failed'

export type OpHistoryOutcome =
  | { done: false; reason: OpHistoryFailReason }
  | { done: true; apply: OpApply }

/** per-tab 请求链（在途+排队串行——#13d 排队不并发） */
const opChains = new Map<string, Promise<unknown>>()
/** per-tab 执行中步数（busy 指示——finalize 的重复命令拒绝判据之一） */
const opRunning = new Map<string, number>()

/** 操作层 undo/redo 是否在途（协调器命令状态投影） */
export function opHistoryInFlight(paperId: string): boolean {
  return (opRunning.get(paperId) ?? 0) > 0
}

/** 标注被删除：其文本 target 代际失效（旧文本 past/future 不再可撤——§4.2） */
export function invalidateAnnotationText(paperId: string, annotationId: string): void {
  bumpTextGeneration({ paperId, kind: 'annotation-comment', annotationId })
}

async function runOpHistory(
  paperId: string,
  direction: 'undo' | 'redo',
  applyToStore?: (outcome: OpHistoryOutcome) => void,
  atEnqueue?: OpChainStartSnapshot
): Promise<OpHistoryOutcome> {
  // 排队项起步时冻结期已到：拒绝（栈不变零 api）
  if (quitWriteBlocked() || tabWriteBlocked(paperId)) return { done: false, reason: 'busy' }
  // [F-NOTESRAW-01] 排队项起步复核：本篇挂载总评有待写而宿主未就绪——不提交打开
  // 单元、不建复合任务、不逆写（零 api）
  if (draftRawPreflushBlocked(paperId)) return { done: false, reason: 'busy' }
  opRunning.set(paperId, (opRunning.get(paperId) ?? 0) + 1)
  notifyReaderCommandState(paperId)
  // W12-E2 02b：唯一路由——恒走共享执行体（在途计数与命令态通知在 finally 保序）
  try {
    const outcome = await runSharedOpHistory(paperId, direction, applyToStore, atEnqueue)
    return outcome
  } finally {
    const rest = (opRunning.get(paperId) ?? 1) - 1
    if (rest <= 0) opRunning.delete(paperId)
    else opRunning.set(paperId, rest)
    notifyReaderCommandState(paperId)
  }
}

function chainOp(
  paperId: string,
  direction: 'undo' | 'redo',
  applyToStore?: (outcome: OpHistoryOutcome) => void
): Promise<OpHistoryOutcome> {
  // 冻结门：用户命令入口即拒（不排队）
  if (quitWriteBlocked() || tabWriteBlocked(paperId)) {
    return Promise.resolve({ done: false, reason: 'busy' })
  }
  // [F-NOTESRAW-01] 入队前准入：本篇挂载总评有待写而宿主未就绪即拒（零写零入链；
  // 排队项起步复核在 runOpHistory / runSharedOpHistory）
  if (draftRawPreflushBlocked(paperId)) {
    return Promise.resolve({ done: false, reason: 'busy' })
  }
  // [回炉 B1] 准入同步段捕获起步快照与入队刻代际（每请求不可变、随命令闭包传递；
  // 轮到执行时只作已落定核对与换代判废，不再另取新草稿/新序号/新代际）
  const atEnqueue: OpChainStartSnapshot = {
    epoch: currentReaderAuthorityEpoch(),
    starts: new Map(allDraftRawPreflushes(paperId).map((h) => [h, h.captureStart?.() ?? null]))
  }
  const run = (): Promise<OpHistoryOutcome> => runOpHistory(paperId, direction, applyToStore, atEnqueue)
  const next = (opChains.get(paperId) ?? Promise.resolve()).then(run, run)
  const guarded = next.catch(() => undefined)
  opChains.set(paperId, guarded)
  // 链空即清（tab 关闭后不留条目）
  void guarded.then(() => {
    if (opChains.get(paperId) === guarded) opChains.delete(paperId)
  })
  return next
}

/** 操作层 undo（批注 create/delete/comment-edit 三类逆操作） */
export function undoTabOperations(
  paperId: string,
  applyToStore?: (outcome: OpHistoryOutcome) => void
): Promise<OpHistoryOutcome> {
  return chainOp(paperId, 'undo', applyToStore)
}

/** 操作层 redo（三类顺操作） */
export function redoTabOperations(
  paperId: string,
  applyToStore?: (outcome: OpHistoryOutcome) => void
): Promise<OpHistoryOutcome> {
  return chainOp(paperId, 'redo', applyToStore)
}
