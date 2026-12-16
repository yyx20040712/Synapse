// b3: P7-H
/**
 * [B4-A R1 §11.1/§4.1/§10.4] reader-save-coordinator —— per-tab 协调命令层
 * （逻辑统一、物理分层的协调面：统一 finalize、操作层 undo/redo 命令入口；
 * 纯协调不持历史——值栈驻 reader-text-history、操作栈驻 annotation-undo、
 * 写链驻 tab-write-lane）。
 *
 * ── 行为层 ──
 * - finalizeTab（显式保存 Ctrl+S / §3 显式保存行、§2.5 #20-#23）：flush-only
 *   段（[W5a-2] 迁驻 reader-finalize-port.flushTabForFinalize——提交该 tab
 *   全部打开单元 → 等待写终态 → drain → 复查 IO）→ 成功清该 tab 所有文本
 *   redo 与操作 redo（undo 均保留）+ 结束批注编辑合并会话。重复命令拒绝：
 *   同对象已有 finalize 或 history 在途（#20——普通写 saving 不排斥）。保存
 *   期间的新编辑按 revision 保持未定稿（unfinalized 轴与灰点清账归 R2——
 *   INV-187）。冻结门两道：全局 quit 门 + 目标 tab 关闭在途（§10.1「closing
 *   令保存禁用」）。[W5a-2] flush-only 段单源=reader-finalize-port（全局定稿
 *   只复用 flush-only 段、不触发本件清账——主控裁决 2）。
 *   [L3b-r3] 写入轮次起点：准入后、通知与第一次等待之前同步取严格轮（身份=本
 *   tab 打开实例），沿 flush-only 段下传——本轮内该篇实际写失败后同轮收口不再
 *   派发、不报成功；下一次独立保存取新起点。忙碌返回（重复命令拒绝）不另取。
 * - undoActiveTab/redoActiveTab（§10.4 ReaderHistoryCommands）：操作层命令
 *   （非 editable 焦点入口——textarea 内为文本层接管，不经本口）；布尔结果=
 *   完整动作成功（非 promise 兑现）。执行+store 同步收口单点=reader.store。
 *
 * ── 接口层 ──
 * - export function finalizeTab(paperId): Promise<boolean>
 * - export function finalizeActiveTab(): Promise<boolean>
 * - export function undoActiveTab(): Promise<boolean>
 * - export function redoActiveTab(): Promise<boolean>
 *
 * ── 架构层 ──
 * reader/state 域内组装（注册表句柄/lane/双栈/reader.store 全同域）；总评
 * 经注册表句柄与 per-tab lane 接入，本件不新增跨域 import——IO 查态（含总评
 * pending/saveFailed）经 reader-close-tab 的 notes 白名单面取；flush-only
 * 段经 reader-finalize-port（同域）；写入轮次起点经 renderer/shared/history。
 */
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'
import { beginStrictWriteRound, endWriteRound, type WriteIdentity } from '../../../shared/history/write-round'
import { clearRedo, endCommentEditSession } from './annotation-undo'
import { notifyReaderCommandState } from './reader-command-state'
import { opHistoryInFlight } from './reader-history-commands'
import { useReaderStore } from './reader.store'
import { clearTabTextRedo } from './reader-text-history'
import { flushTabForFinalize } from './reader-finalize-port'
import { tabWriteBlocked } from './tab-closing-gate'

/** finalize 在途的 tab（#20 重复命令拒绝判据） */
const finalizing = new Set<string>()

/** [B4-A R2 §10.4] finalize 是否在途（HistoryCommandState.busy 投影输入之一） */
export function finalizeInFlight(paperId: string): boolean {
  return finalizing.has(paperId)
}

/** 显式保存的写入身份：课题、篇与该 tab 打开实例（没有实例=空段，不编造）。 */
function tabWriteIdentity(paperId: string): WriteIdentity {
  return {
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId,
    instanceId: useReaderStore.getState().tabs[paperId]?.instanceId
  }
}

/**
 * 显式保存（tab 级 finalize）：flush-only 段（提交/等待/复查——单源=
 * reader-finalize-port.flushTabForFinalize）→ 成功清该 tab 文本 redo+操作 redo。
 * 返回完整动作成功（布尔≠promise 兑现）。
 */
export async function finalizeTab(paperId: string): Promise<boolean> {
  // closing gate：显式保存=用户命令，冻结期拒绝（全局 quit 门 + 目标 tab 关闭在途）
  if (quitWriteBlocked() || tabWriteBlocked(paperId)) return false
  // #20：同对象已有 finalize 或 history 在途时拒绝重复命令
  if (finalizing.has(paperId) || opHistoryInFlight(paperId)) return false
  finalizing.add(paperId)
  // [L3b-r3] 本轮起点：准入后、通知与第一次等待之前同步取（严格轮，出具结论即注销）
  const round = beginStrictWriteRound([tabWriteIdentity(paperId)])
  notifyReaderCommandState(paperId)
  try {
    // [B4-A R2 §2.5 #20] 捕获 finalizeRevision（保存期间有新编辑的判据——#22）
    const revAtStart = useReaderStore.getState().tabs[paperId]?.editRevision ?? 0
    const outcome = await flushTabForFinalize(paperId, revAtStart, round)
    if (!outcome.ok) return false
    // 3. 成功清该 tab 所有文本 redo 与操作 redo；undo 均保留（§3 显式保存行）；
    //    显式保存结束批注编辑合并会话（定稿后的新输入开启新操作项，§4.2）
    endCommentEditSession(paperId)
    clearRedo(paperId)
    clearTabTextRedo(paperId)
    // [B4-A R2 §2.5 #21-#22] 定稿清 U：仅保存期间无新编辑（revision 未前进）；
    // 期间的新编辑灰点不得被旧保存回执误清
    useReaderStore.getState().finalizeTabUnfinalized(paperId, revAtStart)
    return true
  } finally {
    endWriteRound(round)
    finalizing.delete(paperId)
    notifyReaderCommandState(paperId)
  }
}

/** 活动 tab 显式保存（Ctrl+S 单源入口——页面非 editable 与 textarea 内共用） */
export function finalizeActiveTab(): Promise<boolean> {
  const paperId = useReaderStore.getState().activeId
  if (paperId === null) return Promise.resolve(false)
  return finalizeTab(paperId)
}

/** 操作层 undo 命令（§10.4；执行+store 同步收口单点=reader.store.undo） */
export async function undoActiveTab(): Promise<boolean> {
  const store = useReaderStore.getState()
  if (store.activeId === null) return false
  return store.undo()
}

/** 操作层 redo 命令（§10.4；执行+store 同步收口单点=reader.store.redo） */
export async function redoActiveTab(): Promise<boolean> {
  const store = useReaderStore.getState()
  if (store.activeId === null) return false
  return store.redo()
}
