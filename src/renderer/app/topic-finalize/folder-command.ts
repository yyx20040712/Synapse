/**
 * [Task 8 / R22] 定稿当前文件夹的唯一用户入口——阅读器与文献库顶部的
 * FolderFinalizeButton、脉络图原保存槽的同一按钮、图页 Ctrl+S 三处共用。
 *
 * ── 行为层 ──
 * 依次判定，任一成立即拒绝：不进入协调器、不产生结果行、不收起通知。
 * - folderCommandsBlocked：已公布范围不可用，或正在交换／重核。document 级入口
 *   也要检查，不能只依赖禁用按钮或隐藏页面。
 * - quitWriteBlocked：退出收口中。
 * - composingInput：任一编辑宿主正在组词。
 * - topicFinalizeBusy：已有定稿在途（单飞，不排队不重跑）。
 * - [RW4] 当前夹无工作、资格尚未核实且没有原号核账或同来源重试义务。
 * 全部通过＝接受：先收起「尚未切换」通知（用户已用定稿回应它），再交
 * runTopicGlobalFinalize。被拒的切换目标不在这里保存，定稿后不重提；悬浮笔记
 * 草稿由定稿协调器的参与者统一收口，本入口不预提交。
 *
 * ── 接口层 ──
 * - export function requestFolderFinalize(): boolean（返回是否接受）
 *
 * ── 架构层 ──
 * app 组合根件：只编排既有判据与命令，不持状态。事件自身的 isComposing 与
 * defaultPrevented 属于键盘入口，由键盘入口在匹配按键时先行判断。
 */
import { folderCommandsBlocked } from '../folder-command-state'
import { dismissFolderNotice } from '../FolderNavigationNotice'
import { quitWriteBlocked } from '../quit-closing-gate'
import { composingInput } from '../../shared/navigation-input'
import { currentRendererHistorySource } from '../../shared/history/renderer-history-source'
import { canRequestFinalize, folderFinalizeState } from './folder-finalize-state'
import { runTopicGlobalFinalize, topicFinalizeBusy } from './finalize-coordinator'

export function requestFolderFinalize(): boolean {
  if (folderCommandsBlocked() || quitWriteBlocked() || composingInput() || topicFinalizeBusy()) return false
  if (!canRequestFinalize(folderFinalizeState(currentRendererHistorySource()))) return false
  dismissFolderNotice()
  void runTopicGlobalFinalize()
  return true
}
