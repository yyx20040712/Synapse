import { useEffect, type SyntheticEvent } from 'react'
import { topicFinalizeBusy } from './finalize-coordinator'
import { workspaceNavigationPending } from '../folder-navigation'

/** UI01：切库和 R15 定稿只拦新手势。不能用 inert 让已开的空笔记失焦，也不拦原拖拽落位和写入回执。 */
function blockNewEdit(event: SyntheticEvent | Event): void {
  if (!topicFinalizeBusy() && !workspaceNavigationPending()) return
  event.preventDefault()
  event.stopPropagation()
}

const guard = {
  onPointerDownCapture: blockNewEdit,
  onClickCapture: blockNewEdit,
  onDoubleClickCapture: blockNewEdit,
  onContextMenuCapture: blockNewEdit,
  onKeyDownCapture: blockNewEdit,
  onDropCapture: blockNewEdit
}

/** 图页在原画布宿主接入；文献库和阅读器由公共条与页面共同的父层接入。 */
export function useFinalizeInputGuard(enabled = true): typeof guard | undefined {
  useEffect(() => {
    if (!enabled) return
    document.addEventListener('beforeinput', blockNewEdit, true)
    return () => document.removeEventListener('beforeinput', blockNewEdit, true)
  }, [enabled])
  return enabled ? guard : undefined
}
