/**
 * ReaderToolbarCommands —— 阅读器界面级保存与 undo/redo。
 *
 * ── 行为层 ──
 * - [B6] 命令态由 useActiveTabCommandState 响应式投影；入口仍调用
 *   reader-save-coordinator 现有命令。按钮处在目录开关与翻页组之间。
 * - [W11 片 U] 隔离档（topicHistoryIsolationActive）撤销/重做钮与 W8 键面同头：
 *   disabled/可点=课题级方向可执行态（useTopicToolbarHistory——同代只读投影派
 *   生），点击=runGlobalHistory 同一入场槽（runGlobalHistorySurface——与键面共
 *   用同一在途槽语义，不另造 per-control flight、不回落 B8 undoActiveTab）。
 *   常规档（隔离关/off/缺桥）零变化：照旧 B8 命令态与 undoActiveTab/redoActiveTab。
 * - [F-ANNOSAVE-01] 这是 reader 界面的唯一显式保存入口；批注编辑器只保留
 *   自动写、失败反馈与 Escape 失败重试。保存钮两档同命令（分档归片 F）。
 *
 * ── 架构层 ──
 * - 拆出自 ReaderToolbar，保持组件文件预算；命令入口不在本件重复守卫。
 */
import { ICON_REDO, ICON_UNDO } from '../../../shared/icons'
import { keepNativeButtonSpace } from '../../../shared/ui/native-button-keys'
import { SaveStateButton } from '../../../shared/ui/SaveStateButton'
import { topicHistoryIsolationActive } from '../../../shared/history/topic-history-client'
import { finalizeActiveTab, redoActiveTab, undoActiveTab } from '../state/reader-save-coordinator'
import { useActiveTabCommandState } from '../state/tab-dirty'
import { useTopicToolbarHistory } from '../../../app/topic-history/use-topic-history-toolbar'

export function ReaderToolbarCommands(): JSX.Element {
  const command = useActiveTabCommandState()
  // 两档 hook 均无条件调用（Rules of Hooks）；档位会话内恒定，按现值单选一路。
  const topic = useTopicToolbarHistory()
  const topicMode = topic.active

  return (
    <>
      <SaveStateButton
        testId="reader-toolbar-save"
        state={command.saveState}
        disabled={!command.canSave || command.saveState === 'saved'}
        /* [W5b] 隔离档实字标明定稿范围（裁决 10）；命令不变=本篇显式保存。
            常规构建不传——四态语义与图标不变（负向：无 W5 文案）。 */
        labelOverride={topicHistoryIsolationActive() ? '定稿本篇' : undefined}
        onClick={() => {
          void finalizeActiveTab()
        }}
      />
      <button
        type="button"
        className="rdr-tool-btn shrink-0 disabled:opacity-50"
        data-testid="reader-toolbar-undo"
        aria-label="撤销"
        title="撤销"
        onKeyDown={keepNativeButtonSpace}
        disabled={topicMode ? !topic.canUndo : !command.canUndo}
        onClick={() => {
          if (topicMode) topic.run('undo')
          else void undoActiveTab()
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
        disabled={topicMode ? !topic.canRedo : !command.canRedo}
        onClick={() => {
          if (topicMode) topic.run('redo')
          else void redoActiveTab()
        }}
      >
        {ICON_REDO}
        <span className="sr-only">重做</span>
      </button>
    </>
  )
}
