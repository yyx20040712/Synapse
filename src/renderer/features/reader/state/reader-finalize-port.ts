/**
 * [W5a-2] reader-finalize-port —— reader 领域收口端口（flush-only 段单源）。
 *
 * ── 行为层 ──
 * - flushTabForFinalize：提交该 tab 全部打开单元（挂载控制器——批注编辑器+总评
 *   面板，恒属活动篇；句柄=闭合单元+派发写+等待终态）→ 任一句柄终态 failed 即
 *   本次失败（不清账可重试）→ flushNotesForTab → drain 该 tab 写链 → 复查该
 *   tab 最新 IO（§4.3 #4：drain 兑现≠落库成功——IO 错误或无新编辑时的待写残留
 *   均=未落库）。零清账：不触 endCommentEditSession/clearRedo/clearTabTextRedo/
 *   finalizeTabUnfinalized（注释与行为自 reader-save-coordinator flush 段迁驻）。
 *   保存期间的新编辑按 revision 保持未定稿（unfinalized 轴与灰点清账归 R2——
 *   INV-187）；revisionAtEnd 供调用方捕获「保存期间有新编辑」判据。
 *   [L3b-r3] 可选写入轮次起点（课题定稿/本篇显式保存传入）：沿挂载句柄与
 *   flushNotesForTab 下传——轮内该篇实际写失败后不再派发；末次按轮复查该篇是否
 *   失败过（不因稍后状态转净报成功）。失败归因按句柄上报的失败目标区分：批注
 *   目标=标注写失败；总评目标=保存结果待确认（有未决原请求）或保存失败——不把
 *   总评待核实/保存失败一概报作「标注写失败」。未传起点的直接调用语义不变。
 * - readerTabCloseoutVerdict：全局定稿专用追加面（逐篇路径不调用）——等待该篇
 *   comment 收口句柄实际终态并读失败凭据（waitForPaperCommentCloseouts——凭据
 *   不随句柄释放消失；不把 failed/cancelled/not-ready/unknown 当 clean），加
 *   卸载残留草稿检查（hasPendingAnnotationDrafts）。手持无主失败草稿不静默丢。
 * - clearReaderTabUnfinalized：全局定稿成功后按捕获修订清 U（组合根调用；
 *   revision 已前进的新编辑不被旧回执误清——store.finalizeTabUnfinalized 判据）。
 *
 * ── 接口层 ──
 * - export async function flushTabForFinalize(paperId, revAtStart, round?): Promise<ReaderTabFlushOutcome>
 * - export async function readerTabCloseoutVerdict(input): Promise<'ok' | 'failed'>
 * - export function clearReaderTabUnfinalized(paperId, revAtStart): void
 * - export function noteCloseoutFailureReason(paperId): string（总评收口失败面文字）
 *
 * ── 架构层 ──
 * reader/state 域内件（reader-save-coordinator 同层——全局定稿组合根经本件
 * 消费 flush-only 段，不逐篇调用带 clearRedo 副作用的完整 finalizeTab；
 * 主控裁决 2）。
 */
import { allDraftFlushHandles, hasPendingAnnotationDrafts, type AnnotationDraftFlush } from '../interact/annotation-draft-registry'
import { waitForPaperCommentCloseouts } from '../interact/annotation-comment-isolation'
import { hasRegisteredPaperCloseoutWaits, waitForPaperCloseoutWaits } from '../../../shared/history/note-topic-ports'
import { papersFailedInRound, type WriteRound } from '../../../shared/history/write-round'
import { laneDrain } from '../../../shared/tab-write-lane'
import { flushNotesForTab, tabFlushError, tabNoteAwaitingVerify, tabNotePending } from './reader-close-tab'
import { useReaderStore } from './reader.store'
import type { TextFlushOptions } from './reader-text-controller-model'
import type { TextTargetKey } from './reader-text-history'

/** 句柄收口（同步 throw/异步 rejection 归 'failed'——tab-dirty 复扫先例；返回值=句柄终态） */
function runHandle(handle: AnnotationDraftFlush, options: TextFlushOptions): Promise<unknown> {
  return Promise.resolve()
    .then(() => handle(options))
    .catch(() => 'failed')
}

/**
 * 总评收口失败面文字（[L3b-r3]，课题定稿参与者收口共用）：有未决原请求=结果
 * 待确认（不得按失败重写）；否则=保存失败。
 */
export function noteCloseoutFailureReason(paperId: string): string {
  return tabNoteAwaitingVerify(paperId) ? '笔记保存结果待确认' : '笔记保存失败'
}

/**
 * 挂载句柄失败的归因（[L3b-r3]）：按上报的失败目标区分——批注目标失败=标注写
 * 失败；总评目标失败=保存结果待确认或保存失败；无上报（句柄抛出、宿主未接
 * reportFailure）=按 IO 查态，查态无果才用标注面兜底文字。
 */
function handleFailureReason(paperId: string, failedTargets: readonly TextTargetKey[]): string {
  if (failedTargets.some((target) => target.kind === 'annotation-comment')) return '标注写失败'
  if (failedTargets.some((target) => target.kind === 'paper-note')) return noteCloseoutFailureReason(paperId)
  return tabFlushError(paperId) ?? '标注写失败'
}

export interface ReaderTabFlushOutcome {
  ok: boolean
  /** 失败原因（IO 面单源文字——tabFlushError 同源）；成功=null */
  failureReason: string | null
  /** 复查时该 tab 的修订（捕获修订前进=保存期间有新编辑） */
  revisionAtEnd: number
}

/**
 * flush-only 段（reader-save-coordinator 的 finalizeTab 与 W5 全局收口共用；
 * 零清账）。返回 ok=false 时 redo/undo/U 全保留（原 finalizeTab 失败语义）。
 * round=写入轮次起点（[L3b-r3]；未传=沿既有收口语义）。
 */
export async function flushTabForFinalize(
  paperId: string,
  revAtStart: number,
  round?: WriteRound
): Promise<ReaderTabFlushOutcome> {
  const revisionAtEnd = (): number => useReaderStore.getState().tabs[paperId]?.editRevision ?? 0
  // 1. 提交该 tab 全部打开单元（挂载控制器恒属活动篇——非活动篇无挂载句柄，
  //    只 drain 其写链；clean 控制器零写）
  const handles = useReaderStore.getState().activeId === paperId ? allDraftFlushHandles() : []
  // [L3b-r3] 失败目标由各句柄上报（controller.flush 终态 failed 时按 target 上报）
  const failedTargets: TextTargetKey[] = []
  const options: TextFlushOptions = {
    retryFailed: false,
    bypassStructureConflict: true,
    reportFailure: (target) => { failedTargets.push(target) },
    ...(round === undefined ? {} : { round })
  }
  const states = await Promise.all(handles.map((handle) => runHandle(handle, options)))
  // #23：任一挂载句柄失败——立刻保留可见失败与显式重试，禁止总评收口在
  // 用户看见失败前自动二次写。
  if (states.some((s) => s === 'failed')) {
    return { ok: false, failureReason: handleFailureReason(paperId, failedTargets), revisionAtEnd: revisionAtEnd() }
  }
  // [B6 返工 4] 卸载后的失败总评不在挂载句柄表；flushNow 复用关闭流程的
  // 在途收敛/失败重试语义，再统一 drain 和复查 IO。
  await flushNotesForTab(paperId, { bypassStructureConflict: true }, round)
  // 2. drain 该 tab 写链（排队任务全部落定）
  await laneDrain(paperId)
  // [B4-A R2 §2.5 #20/#23] drain 后复查该 tab 最新 IO（§4.3 #4：drain 兑现≠
  // 落库成功）——IO 错误（标注写失败残留/总评保存失败）即失败；总评待写
  // 残留在保存期间无新编辑时同为未落库（revision 已前进=新编辑的待写，归
  // #22 后续调度，不作本次失败）。
  const newerEdits = revisionAtEnd() > revAtStart
  const flushError = tabFlushError(paperId)
  if (flushError !== null) {
    return { ok: false, failureReason: flushError, revisionAtEnd: revisionAtEnd() }
  }
  // [L3b-r3] 末次按轮复查：本轮该篇实际写失败过——不因稍后状态转净（新编辑清了
  // 失败态）而报成功
  if (papersFailedInRound(round).has(paperId)) {
    return { ok: false, failureReason: noteCloseoutFailureReason(paperId), revisionAtEnd: revisionAtEnd() }
  }
  if (!newerEdits && tabNotePending(paperId)) {
    return { ok: false, failureReason: '笔记尚未落库', revisionAtEnd: revisionAtEnd() }
  }
  return { ok: true, failureReason: null, revisionAtEnd: revisionAtEnd() }
}

/**
 * 全局定稿成功后按捕获身份清该篇 U（W5r1 审核 #9：核对原 workspace/paperId/
 * instanceId/修订——实例换代或修订前进不清；由组合根传入捕获身份）。
 */
export function clearReaderTabUnfinalized(
  paperId: string,
  revAtStart: number,
  identity?: { workspaceId: string; instanceId: string | undefined }
): void {
  const tab = useReaderStore.getState().tabs[paperId]
  if (tab === undefined) return
  if (identity !== undefined) {
    if (tab.instanceId !== identity.instanceId) return
    void identity.workspaceId
  }
  if ((tab.editRevision ?? 0) !== revAtStart) return
  useReaderStore.getState().finalizeTabUnfinalized(paperId, revAtStart)
}

/**
 * 全局定稿专用追加面（逐篇 finalizeTab 不调用）：comment 收口句柄实际终态+
 * 失败凭据（不随句柄释放消失）与卸载残留草稿检查。
 */
export async function readerTabCloseoutVerdict(input: {
  workspaceId: string
  paperId: string
  tabInstanceId: string | undefined
}): Promise<'ok' | 'failed'> {
  const verdict = await waitForPaperCommentCloseouts({
    workspaceId: input.workspaceId,
    paperId: input.paperId,
    tabInstanceId: input.tabInstanceId
  }).catch(() => 'failed' as const)
  if (verdict !== 'ok') return 'failed'
  // [W9①] 同篇总评收口句柄同待遇（notes 侧登记经共享等候口）——失败总评不静默
  // 定稿；零登记（notes 域未装配）=可等面为空，跳过且不新增微任务界
  if (hasRegisteredPaperCloseoutWaits()) {
    const noteVerdict = await waitForPaperCloseoutWaits({
      workspaceId: input.workspaceId,
      paperId: input.paperId,
      tabInstanceId: input.tabInstanceId
    }).catch(() => 'failed' as const)
    if (noteVerdict !== 'ok') return 'failed'
  }
  // 卸载残留（已尝试未落盘/恢复携带）草稿——手持无主失败草稿不静默丢
  if (hasPendingAnnotationDrafts()) return 'failed'
  return 'ok'
}

