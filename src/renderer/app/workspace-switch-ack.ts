/**
 * [F-FOLDERFLOW-01] workspace-switch-ack —— 切换前确认水位补核（prepareWorkspaceSwitch
 * 末端分支；选择课题与创建即切共用同一入口）。
 *
 * ── 同步判定（runPrepare 尾部直接 return 其结果；只有欠确认才进入异步流程）──
 * - 无绑定会话 → true：常态，零新增 IPC/点击/异步空跳。
 * - 存在未核账定稿（unknownFlight——含首次 ACK 已成功而权威核实读未过的形态）
 *   → 不得代确认，警示回原处再次执行定稿完成核对，false。此查先于 L=N 常态
 *   豁免（空参与者与两侧空时 W6 照常收口，缺这道查会漏拦）。
 * - 本地已确认末号 L===已分配末号 N → true 常态放行。
 * - L<N：有未决意图（已分配未观察终态的请求）或连续已观察终态未达 N（缺号）
 *   → 提示稍后重试，false；否则进入异步补核（Promise<false>——本轮总不留放行）。
 *
 * ── 异步补核（confirmTopicHistoryThroughStart 单出口 boolean）──
 * 补真实 ACK(N)：同源传输、严格正回包后严格解析只读 start（同课题、active 同代、
 * 主端确认末号 H=N）且会话与已分配末号未变才推进本地 L。true=已核实——本轮仍
 * 返回 false 并提示「已核实保存结果，请再次选择目标课题」（不自动续切、无重发
 * 业务、无补空取消——下次走原门）；false=统一转可重试提示（主端重复确认幂等）。
 *
 * ── 架构层 ──
 * - app 组合根件（workspace-switch 同层）：提示经共享 toast-store 出面；确认
 *   单源=renderer/shared/history/topic-history-client（普通 acknowledgeReady
 *   语义不变）。
 */
import { showToast } from '../shared/ui/toast-store'
import {
  confirmTopicHistoryThroughStart,
  peekTopicHistorySession
} from '../shared/history/topic-history-client'
import { hasUnsettledTopicFinalizeIntents } from '../shared/history/topic-finalize-intent-registry'
import { hasTopicFinalizeUnknownFlight } from './topic-finalize/finalize-coordinator'

const CONFIRMED_MESSAGE = '已核实保存结果，请再次选择目标课题'
const FINALIZE_PENDING_MESSAGE = '当前文件夹定稿结果待核对，请先再次执行定稿完成核对'
const UNSETTLED_MESSAGE = '课题仍有未核实的保存记录，请稍后重试切换课题'
const CONFIRM_FAILED_MESSAGE = '保存结果核实未完成，请稍后重试切换课题'

/**
 * 切换前确认水位判定（workspace-switch runPrepare 尾部调用；同步面直达结论，
 * 仅欠确认返回异步补核 Promise）。true=可以 switch（常态）；false/Promise<false>
 * =本轮留在原处（补核分支——含补核成功的「再次选择目标课题」，不自动续切）。
 */
export function confirmSwitchWriteConfirmations(): boolean | Promise<false> {
  const session = peekTopicHistorySession()
  if (session === null) return true
  // 未核账定稿先于 L=N 常态豁免（首次 ACK 已成功、权威核实未过仍拦——不代确认）
  if (hasTopicFinalizeUnknownFlight()) {
    showToast(FINALIZE_PENDING_MESSAGE, 'info')
    return false
  }
  const allocatedLastRequestId = session.nextRequestId - 1
  if (session.projection.localAcknowledgedRequestId !== allocatedLastRequestId) {
    // 欠确认（L<N）：缺号/未决意图留页重试；连续已观察终态齐备才补核
    if (
      hasUnsettledTopicFinalizeIntents() ||
      session.projection.continuousAcknowledgementRequestId() !== allocatedLastRequestId
    ) {
      showToast(UNSETTLED_MESSAGE, 'error')
      return false
    }
    return confirmTopicHistoryThroughStart(session, allocatedLastRequestId).then((confirmed) => {
      showToast(confirmed ? CONFIRMED_MESSAGE : CONFIRM_FAILED_MESSAGE, confirmed ? 'info' : 'error')
      return false as const
    })
  }
  return true
}
