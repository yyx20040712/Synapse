import { useEffect, type SyntheticEvent } from 'react'
import { topicFinalizeBusy } from './finalize-coordinator'

/** R15 只拦新手势。不能用 inert 让已开的空笔记失焦，也不拦原拖拽落位和写入回执。 */
function blockEditDuringFinalize(event: SyntheticEvent | Event): void {
  if (!topicFinalizeBusy()) return
  // 选图入口自己说明拒绝原因，不吞掉它的点击。
  if (event.target instanceof Element && event.target.closest('.nav-graph')) return
  event.preventDefault()
  event.stopPropagation()
}

const guard = {
  onPointerDownCapture: blockEditDuringFinalize,
  onClickCapture: blockEditDuringFinalize,
  onDoubleClickCapture: blockEditDuringFinalize,
  onContextMenuCapture: blockEditDuringFinalize,
  onKeyDownCapture: blockEditDuringFinalize,
  onDropCapture: blockEditDuringFinalize
}

/** 图页在原画布宿主接入；文献库和阅读器由公共条与页面共同的父层接入。 */
export function useFinalizeInputGuard(enabled = true): typeof guard | undefined {
  useEffect(() => {
    if (!enabled) return
    document.addEventListener('beforeinput', blockEditDuringFinalize, true)
    return () => document.removeEventListener('beforeinput', blockEditDuringFinalize, true)
  }, [enabled])
  return enabled ? guard : undefined
}
