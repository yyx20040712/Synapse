/**
 * ReaderToolbarCommands —— 阅读器界面级保存与 undo/redo。
 *
 * ── 行为层 ──
 * - [B6] 命令态由 useActiveTabCommandState 响应式投影；保存入口仍调用
 *   reader-save-coordinator 现有命令。按钮处在目录开关与翻页组之间。
 * - [W11 片 U→W12-E2 02d 唯一语义] 撤销/重做钮与 W8 键面同头：disabled/可点=
 *   课题级方向可执行态（useTopicToolbarHistory——同代只读投影派生），点击=
 *   runGlobalHistory 同一入场槽（runGlobalHistorySurface——与键面共用同一在途
 *   槽语义，不另造 per-control flight、不触 B8 undoActiveTab/redoActiveTab）。
 * - [F-ANNOSAVE-01] 这是 reader 界面的唯一显式保存入口；批注编辑器只保留
 *   自动写、失败反馈与 Escape 失败重试。保存钮恒载「定稿本篇」实字（W5b 裁决
 *   10），命令=本篇 finalizeActiveTab 不变。
 *
 * ── 架构层 ──
 * - 拆出自 ReaderToolbar，保持组件文件预算；命令入口不在本件重复守卫。
 */
import { folderTransitionBlocked, useFolderTransitionBlocked } from '../../../app/folder-command-state'
import { ICON_REDO, ICON_UNDO } from '../../../shared/icons'
import { keepNativeButtonSpace } from '../../../shared/ui/native-button-keys'
import { SaveStateButton } from '../../../shared/ui/SaveStateButton'
import { finalizeActiveTab } from '../state/reader-save-coordinator'
import { useActiveTabCommandState } from '../state/tab-dirty'
import { useTopicToolbarHistory } from '../../../app/topic-history/use-topic-history-toolbar'

export function ReaderToolbarCommands(): JSX.Element {
  const changingFolder = useFolderTransitionBlocked()
  const command = useActiveTabCommandState()
  const topic = useTopicToolbarHistory()

  return (
    <>
      <SaveStateButton
        testId="reader-toolbar-save"
        state={command.saveState}
        disabled={changingFolder || !command.canSave || command.saveState === 'saved'}
        /* [W5b] 恒载定稿范围实字（裁决 10）；命令不变=本篇显式保存。 */
        labelOverride="定稿本篇"
        onClick={() => {
          if (!folderTransitionBlocked()) void finalizeActiveTab()
        }}
      />
      <button
        type="button"
        className="rdr-tool-btn shrink-0 disabled:opacity-50"
        data-testid="reader-toolbar-undo"
        aria-label="撤销"
        title="撤销"
        onKeyDown={keepNativeButtonSpace}
        disabled={!topic.canUndo}
        onClick={() => {
          topic.run('undo')
        }}
      >
        {ICON_UNDO}
        <span className="sr-only">撤销</span>
      </button>
      <button
        type="button"
        className="rdr-tool-btn shrink-0 disabled:opacity-50"
        data-testid="reader-toolbar-redo"
        aria-label="重做"
        title="重做"
        onKeyDown={keepNativeButtonSpace}
        disabled={!topic.canRedo}
        onClick={() => {
          topic.run('redo')
        }}
      >
        {ICON_REDO}
        <span className="sr-only">重做</span>
      </button>
    </>
  )
}
