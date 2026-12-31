/**
 * [SR-UI-02] Dialog —— 对话框（工单：done / weak）
 *
 * ── 行为层 ──
 * - 模态遮罩 + 居中卡片；ESC/点遮罩关闭（onClose）；内部表单阻止冒泡
 * - 标题栏 + 内容（children）+ 底部按钮槽（actions: ReactNode）
 * - [T6.3/F-FOLDERFLOW-01] 键盘真模态边界：打开即落焦卡面（不默认聚焦任何
 *   按钮——危险操作不获焦点；卡内已有焦点则不夺）；Tab/Shift+Tab 圈禁卡内
 *   环绕，不落到弹窗背后；嵌套弹窗仅最上层响应 Esc 与 Tab 圈禁；关闭恢复
 *   打开前焦点（非顶层关闭不夺仍开着的最上层弹窗焦点）；IME 组词期按键
 *   照旧不处理（isComposing 守卫）
 *
 * ── 接口层 ──
 * - export function Dialog(props: { open: boolean; title: string;
 *     onClose(): void; children: ReactNode; actions?: ReactNode }): JSX.Element | null
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - open=false 返回 null；不用 <dialog> 元素（样式可控性）
 */
import { commandLabel } from './command-label'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { ICON_X } from '../icons'

/** 已打开卡面栈（末位=最上层，挂载序=叠放序）——嵌套弹窗仅最上层响应按键 */
const openCards: HTMLElement[] = []

/** 卡内可聚焦元素（X 关闭钮恒在场=候选非空；disabled 与隐藏输入除外） */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Dialog(props: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  actions?: ReactNode
}): JSX.Element | null {
  const { open, title, onClose, children, actions } = props
  const cardRef = useRef<HTMLDivElement | null>(null)
  // onClose 最新引用（监听只随 open 建卸，重渲染不重排弹窗栈）
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open) return
    const card = cardRef.current
    if (card === null) return
    openCards.push(card)
    const previous = document.activeElement
    // 首次落焦=卡面（tabIndex=-1，不默认聚焦任何按钮）；卡内已有焦点
    // （消费者自行落焦）则不夺
    if (!(previous instanceof HTMLElement && card.contains(previous))) card.focus()
    return () => {
      const wasTop = openCards[openCards.length - 1] === card
      const idx = openCards.lastIndexOf(card)
      if (idx !== -1) openCards.splice(idx, 1)
      // 关闭恢复打开前焦点；非顶层关闭不夺仍开着的最上层弹窗焦点
      if (wasTop && previous instanceof HTMLElement) previous.focus()
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      // [F-FOLDER-02·T1 复审 P2-T1] IME 组词期 Esc=取消候选词非关闭意图——
      // 不关对话框（AnnotationEditor.tsx:82-91 同型守卫；此处为 document 原生
      // 监听，直接读 isComposing）
      if (e.isComposing) return
      const card = cardRef.current
      if (card === null || openCards[openCards.length - 1] !== card) return
      if (e.key === 'Escape') {
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab') return
      // Tab/Shift+Tab 卡内环绕：末尾→首、起始→末，焦点不在卡内（含卡面
      // 本体）同律进入；中段按键交给浏览器自然移动
      const items = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      const active = document.activeElement
      const idx =
        active instanceof HTMLElement && card.contains(active) ? items.indexOf(active) : -1
      if (!e.shiftKey && (idx === -1 || idx === items.length - 1)) {
        e.preventDefault()
        ;(items[0] ?? card).focus()
      } else if (e.shiftKey && (idx === -1 || idx === 0)) {
        e.preventDefault()
        ;(items[items.length - 1] ?? card).focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (!open) {
    return null
  }
  return (
    <div
      className="fixed inset-0 z-(--z-pop) flex items-center justify-center bg-black/40 p-4"
      // 点遮罩关闭；卡片内部（含表单）阻止冒泡防误关
      onClick={onClose}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="flex max-h-[80vh] w-[32rem] max-w-full flex-col rounded-lg border shadow-xl"
        // R3-TH1：卡面=radius-l+shadow-3（mockup 弹窗档）；头檐=玻璃底+blur+
        // 金 hairline 底边——style 覆盖同名 tailwind 工具类（rounded-lg/shadow-xl）
        // outline 抑制=卡面为键盘落焦点而非可视焦点环载体（子控件各自保留）
        style={{
          background: 'var(--panel)',
          borderColor: 'var(--border)',
          borderRadius: 'var(--radius-l)',
          boxShadow: 'var(--shadow-3)',
          outline: 'none'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-2 text-xs"
          style={{
            borderColor: 'var(--gold)',
            background: 'var(--panel-glass)',
            backdropFilter: 'blur(8px)'
          }}
        >
          <span>{title}</span>
          {/* [F-UIRES-02 批 B] 关闭 X 图标化（杠杆=覆盖全域 9 对话框）：
              ICON_X+title/aria-label 同源「关闭对话框」——文字 ✕ 退役 */}
          <button
            type="button"
            {...commandLabel('关闭对话框')}
            className="syn-icon-btn rounded px-1 text-xs"
            style={{ color: 'var(--text-dim)' }}
            onClick={onClose}
          >
            {ICON_X}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-4 py-3 text-xs">{children}</div>
        {actions !== undefined && (
          <div
            className="flex justify-end gap-2 border-t px-4 py-2"
            style={{ borderColor: 'var(--border)' }}
          >
            {actions}
          </div>
        )}
      </div>
    </div>
  )
}
