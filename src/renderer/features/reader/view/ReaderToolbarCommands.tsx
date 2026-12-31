/**
 * ReaderToolbarCommands —— 阅读器命令栏：保存本篇｜撤销｜重做。
 *
 * ── 行为层 ──
 * - [B6] 命令态由 useActiveTabCommandState 响应式投影；保存入口仍调用
 *   reader-save-coordinator 现有命令。按钮处在目录开关与翻页组之间。
 * - [Task 8 / R22] 保存钮名「保存本篇」（title/aria-label/sr-only 三处同名，经
 *   SaveStateButton 的 labelOverride 承载）：只保存当前这一篇，不清文件夹历史。
 *   文件夹定稿在途时禁用（结果 store 的 busy 投影，与定稿钮同源）。可见提示列
 *   名称与 Ctrl+S（阅读器 Ctrl+S 保存本篇）。本栏不挂文件夹定稿钮：阅读器的
 *   定稿钮在顶部公共栏。
 * - [W11 片 U→W12-E2 02d 唯一语义] 撤销/重做钮与 W8 键面同头：disabled/可点=
 *   课题级方向可执行态（useTopicToolbarHistory——同代只读投影派生），点击=
 *   runGlobalHistory 同一入场槽（runGlobalHistorySurface——与键面共用同一在途
 *   槽语义，不另造 per-control flight、不触 B8 undoActiveTab/redoActiveTab）。
 *   [Task 8] 两钮与脉络图、顶部公共栏同源 WorkspaceHistoryButtons。
 * - [F-ANNOSAVE-01] 这是 reader 界面的唯一显式保存入口；批注编辑器只保留
 *   自动写、失败反馈与 Escape 失败重试。
 *
 * ── 架构层 ──
 * - 拆出自 ReaderToolbar，保持组件文件预算；命令入口不在本件重复守卫。
 */
import { folderTransitionBlocked, useFolderTransitionBlocked } from '../../../app/folder-command-state'
import { useTopicFinalizeView } from '../../../app/topic-finalize/result-store'
import { WorkspaceHistoryButtons } from '../../../app/WorkspaceCommands'
import { SAVE_PAPER } from '../../../shared/save-status'
import { SaveStateButton } from '../../../shared/ui/SaveStateButton'
import { finalizeActiveTab } from '../state/reader-save-coordinator'
import { useActiveTabCommandState } from '../state/tab-dirty'

export function ReaderToolbarCommands(): JSX.Element {
  const changingFolder = useFolderTransitionBlocked()
  const command = useActiveTabCommandState()
  // [Task 8] 文件夹定稿在途=保存本篇禁用（与定稿钮读同一结果 store 的 busy 投影）。
  const folderFinalizing = useTopicFinalizeView().kind === 'busy'

  return (
    <>
      <SaveStateButton
        testId="reader-toolbar-save"
        state={command.saveState}
        disabled={changingFolder || folderFinalizing || !command.canSave || command.saveState === 'saved'}
        labelOverride={SAVE_PAPER}
        tip={[`${SAVE_PAPER}（Ctrl+S）`]}
        onClick={() => {
          if (!folderTransitionBlocked()) void finalizeActiveTab()
        }}
      />
      <WorkspaceHistoryButtons surface="reader" />
    </>
  )
}
