/**
 * [B4-A R1] AnnotationEditorActions —— 批注编辑器动作行纯接线件（自
 * AnnotationEditor 拆出 2026-11-23——§11.1 拆件：父件 ≤140/本件 ≤170）。
 *
 * ── 行为层 ──
 * - [F-VISFB-13 A5] 单工具行原样迁驻：撤销/重做 + 右侧（失败提示/删除/取消）——
 *   撤销/重做/删除/取消图标+title 同源（data-testid 受锁锚零变）；sr-only
 *   span 保留命令名称；[R21] 只有失败与待核实用图标和态语，不显示成功标记。
 * - [B6 F-ANNOSAVE-01] 局部保存钮退役。
 *   failed 重试=二次 Escape（flush）；tab 定稿=工具栏保存/Ctrl+S。
 * - 纯受控：全部动作经 props 上交，零状态零副作用。
 */
import { commandLabel, HISTORY_NAME } from '../../../shared/ui/command-label'
import { ICON_REDO, ICON_RETRY, ICON_TRASH, ICON_UNDO, ICON_X } from '../../../shared/icons'
import { ANNOTATION_BTN_CLASS as btn } from '../anchors/annotation-style'
import { SAVE_LABEL, type EditorSaveState } from '../../../shared/save-status'
import { useAnnotationDeleteHint } from './use-annotation-delete-hint'

const DELETE_NAME = '删除'
const CANCEL_NAME = '取消'

export function AnnotationEditorActions(props: {
  saveState: EditorSaveState
  verificationText?: string
  busy: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo(): void
  onRedo(): void
  onDelete(): void
  onCancel(): void
}): JSX.Element {
  const { saveState, busy, canUndo, canRedo, onUndo, onRedo, onDelete, onCancel } = props
  const { describedBy, hint } = useAnnotationDeleteHint(saveState !== 'clean' && saveState !== 'saved')
  return (
    <div className="flex flex-wrap items-center gap-1">
      <button
        type="button"
        className={`${btn} syn-icon-btn`}
        style={{ borderColor: 'var(--border)' }}
        data-testid="annotation-editor-undo"
        {...commandLabel(HISTORY_NAME.undo)}
        disabled={!canUndo}
        onClick={onUndo}
      >
        {ICON_UNDO}
        <span className="sr-only">{HISTORY_NAME.undo}</span>
      </button>
      <button
        type="button"
        className={`${btn} syn-icon-btn`}
        style={{ borderColor: 'var(--border)' }}
        data-testid="annotation-editor-redo"
        {...commandLabel(HISTORY_NAME.redo)}
        disabled={!canRedo}
        onClick={onRedo}
      >
        {ICON_REDO}
        <span className="sr-only">{HISTORY_NAME.redo}</span>
      </button>
      {saveState === 'failed' ? (
        <span
          data-testid="annotation-saved-flag"
          title={props.verificationText ?? SAVE_LABEL.failed}
          className="ml-auto syn-status-icon"
          style={{ color: 'var(--danger)' }}
        >
          {ICON_RETRY}
          <span className="sr-only">{props.verificationText ?? SAVE_LABEL.failed}</span>
        </span>
      ) : <span className="ml-auto" />}
      <button
        type="button"
        className={`${btn} syn-icon-btn`}
        style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
        disabled={busy}
        {...commandLabel(DELETE_NAME)}
        aria-describedby={describedBy}
        onClick={onDelete}
      >
        {ICON_TRASH}
        <span className="sr-only">{DELETE_NAME}</span>
      </button>
      <button
        type="button"
        className={`${btn} syn-icon-btn`}
        style={{ borderColor: 'var(--border)' }}
        disabled={busy}
        {...commandLabel(CANCEL_NAME)}
        onClick={onCancel}
      >
        {ICON_X}
        <span className="sr-only">{CANCEL_NAME}</span>
      </button>
      {hint}
    </div>
  )
}
