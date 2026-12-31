/**
 * [B4-A R2 §10.2/§11.1→R08] CloseTabDialogHost —— 关 tab 确认与失败 Dialog 宿主
 * （复用共享 Dialog；R08 确认文案与按钮单源）。
 *
 * ── 行为层（§2.5 #26-#29）──
 * - 订阅 reader.store：找 closing.phase='confirm'/'error' 的 tab（closingTabs
 *   互斥保证至多一个）渲染 Dialog；none/flushing 无渲染（flushing 不弹窗）。
 * - confirm 相（保存成功且 U=1）：文案=「修改已自动保存。关闭后，将无法撤销
 *   或重做本次打开期间对该文献批注和笔记的修改。」操作=取消/关闭——关闭=放行
 *   清史（#27）、取消=留在当前 tab（#28）；标题叉/ESC/遮罩=取消。
 * - error 相（flush 失败）：已知失败文案=「有修改未能落库：<reason>。请重试保存
 *   后再关闭。」；总评或批注原请求结果待确认时，按 closing 的目标标记显示
 *   待确认与重试核实说明，不套失败文案。操作=重试/留在当前 tab——重试=重走
 *   flush；ESC/遮罩=留下（#29：无「放弃未落库修改」径）。
 *
 * ── 接口层 ──
 * - export function CloseTabDialogHost(): JSX.Element | null
 * - export const CLOSE_TAB_CONFIRM_TEXT / closeTabErrorText(reason)
 *   （R08 文案单源——单测逐字锚）
 *
 * ── 架构层 ──
 * - reader/view 纯受控件（决策经 reader-close-tab.chooseCloseTabDecision 上交）
 */
import { Dialog } from '../../../shared/ui/Dialog'
import { useShallow } from 'zustand/react/shallow'
import { useReaderStore } from '../state/reader.store'
import { chooseCloseTabDecision } from '../state/reader-close-tab'

/** [B4-A R2 §10.2→R08] 关页确认文案（单源——单测逐字锚） */
export const CLOSE_TAB_CONFIRM_TEXT = '修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。'

/** [B4-A R2 §10.2→R08] 失败文案（<reason>=真实失败原因——reader-close-tab 查态单源） */
export function closeTabErrorText(reason: string): string {
  return `有修改未能落库：${reason}。请重试保存后再关闭。`
}

/** [R08/A1] 原请求结果待确认时只说明如何核实，不判定已经失败。 */
const VERIFY_HINT = '请重试以核实原保存结果，再关闭本篇。'

/** closing 待决 tab 投影（confirm/error 相；至多一个——closingTabs 互斥） */
function useClosingTab(): {
  paperId: string
  phase: 'confirm' | 'error'
  error: string | null
  awaitingVerify: boolean
} | null {
  return useReaderStore(
    useShallow((s) => {
      for (const id of s.order) {
        const closing = s.tabs[id]?.closing
        if (closing?.phase === 'confirm' || closing?.phase === 'error') {
          return {
            paperId: id,
            phase: closing.phase,
            error: closing.error,
            awaitingVerify: closing.noteAwaitingVerify === true || closing.commentAwaitingVerify === true
          }
        }
      }
      return null
    })
  )
}

export function CloseTabDialogHost(): JSX.Element | null {
  const pending = useClosingTab()
  if (pending === null) return null
  const { paperId, phase, awaitingVerify } = pending
  if (phase === 'confirm') {
    return (
      <Dialog
        open
        title="关闭确认"
        onClose={() => chooseCloseTabDecision(paperId, false)}
      >
        <p>{CLOSE_TAB_CONFIRM_TEXT}</p>
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            className="syn-btn syn-btn-secondary"
            onClick={() => chooseCloseTabDecision(paperId, false)}
          >
            取消
          </button>
          <button
            type="button"
            className="syn-btn syn-btn-primary"
            data-testid="close-tab-confirm-yes"
            onClick={() => chooseCloseTabDecision(paperId, true)}
          >
            关闭
          </button>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog
      open
      title="关闭失败"
      onClose={() => chooseCloseTabDecision(paperId, false)}
    >
      <p>{awaitingVerify ? `${pending.error}。${VERIFY_HINT}` : closeTabErrorText(pending.error ?? '未知错误')}</p>
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          className="syn-btn syn-btn-secondary"
          onClick={() => chooseCloseTabDecision(paperId, false)}
        >
          留在当前 tab
        </button>
        <button
          type="button"
          className="syn-btn syn-btn-primary"
          data-testid="close-tab-retry"
          onClick={() => chooseCloseTabDecision(paperId, 'retry')}
        >
          重试
        </button>
      </div>
    </Dialog>
  )
}
