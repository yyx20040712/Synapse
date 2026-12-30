// b3: P7-H
/**
 * [F-UIRES-03 C1→F-ESC-01→F-VISFB-66] useLineageEscapeKey —— 脉络页 Esc
 * 全局层序键盘接线（LineagePage 拆件——组件 250 行红线）。[UI02] 线型是样式，
 * 取消当前操作或选择不复位样式。
 *
 * 层序（设计稿 v1.13 §2 C2+F-ESC-01 扩面）：INPUT/IME 组词（原生优先——
 * 文本框 Esc=改名取消/对话框关闭等自治）＞对话框层（让路探测 document
 * [role=dialog] 在场=no-op——Dialog 自治 document keydown 关闭〔脏确认框
 * 等共享 Dialog 族；注册序=单口（LineagePage 挂载）先于 Dialog 开态注册
 * →让路检查时 Dialog DOM 必在场〕）＞菜单层（让路探测 [role=menu] 在场
 * =no-op——EdgeMenu〔edge/vertex 两态〕+LineageNodeMenu 各自自治 Esc 监听
 * 关闭；LineTypeMenu 色板无该 role 不误伤）＞在手手势＞色板＞选线＞选卡。
 * 一次 Esc 只关最上层；无面=no-op。
 * [F-VISFB-66] 旧目标选取提示条族（data-esc-family 标记
 * +自治 Esc）已随右键链路退役删除——探测集=[role=dialog]/[role=menu]；
 * 画线 dragging 期 Esc=会话级一次性消费（useDrawLine——R19，不达本单口）。
 */
import { useEffect } from 'react'
import { useLineageViewStore } from './lineage-view.store'

export function canEscapeCanvas(e: KeyboardEvent): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return false
  const target = e.target
  if (target instanceof HTMLElement && (target.matches('input, textarea') || target.isContentEditable)) return false
  return document.querySelector('[role="dialog"], [role="menu"]') === null
}

export function useLineageEscapeKey(clearSelection?: () => void): void {
  useEffect(() => {
    const onEsc = (e: KeyboardEvent): void => {
      if (!canEscapeCanvas(e)) return
      const view = useLineageViewStore.getState()
      if (!view.escapeStep()) {
        if (clearSelection === undefined) return
        clearSelection()
      }
      e.preventDefault()
    }
    // 在 document 的手势、选线监听之后处理。前一层消费后不再清卡片选择。
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [clearSelection])
}
