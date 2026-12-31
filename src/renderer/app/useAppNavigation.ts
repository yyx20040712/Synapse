import { useCallback, useEffect, useState } from 'react'
import { ApiClientError } from '../api/client'
import { useLibraryStore } from '../features/library/library.store'
import { restoreReaderFromRail } from '../features/reader/reader-navigation'
import { resolveActiveFolderContext } from '../shared/folder-context-client'
import { showToast } from '../shared/ui/Toast'
import {
  cancelFolderNavigation, canLeaveEditor, currentNavigationId, setWorkspaceNavigationPending, workspaceNavigationPending
} from './folder-navigation'
import { quitUserCommandFrozen } from './quit-closing-gate'
import { canStartNavigation } from './folder-work'
import type { ViewId } from './Rail'
import { switchViewWithFlush } from './view-flush'

// 只有实际 switch 失败才需要核实装配。主进程可能尚未关库，也可能已经改了磁盘指针。
export async function checkWorkspaceAfterFailure(): Promise<void> {
  const library = useLibraryStore.getState()
  if (library.ctx === null) return
  try {
    const current = await resolveActiveFolderContext(library.ctx.workspaceId)
    library.installActiveContext(current)
  } catch (error) {
    library.failContextVerify(error instanceof ApiClientError ? error.message : '无法核实原课题，请重新选择课题')
  }
}

export function useAppNavigation() {
  const [view, setView] = useState<ViewId>('library')
  useEffect(() => () => {
    cancelFolderNavigation()
    setWorkspaceNavigationPending(false)
  }, [])

  // 已核准事件只执行效果。不能在订阅端再次领号，或取消刚交给惰性阅读器的锚。
  const changeView = useCallback((next: ViewId) => {
    if (next === view || quitUserCommandFrozen()) return
    if (workspaceNavigationPending()) {
      showToast('正在切换课题，请稍后再试', 'info')
      return
    }
    // [F-VISFB-15①面3/63] 阅读器和图的草稿先交回原对象，不以换页代替真关闭。
    if (!canLeaveEditor()) return
    const request = currentNavigationId()
    switchViewWithFlush(view, next, (destination) => {
      if (request === currentNavigationId() && !quitUserCommandFrozen() && !workspaceNavigationPending() && canLeaveEditor()) {
        setView(destination)
      }
    })
  }, [view])

  // 裸侧栏恢复只允许当前夹的原实例，不按旧签的所属夹自动切走。
  function onRailView(next: ViewId): void {
    if (workspaceNavigationPending()) return changeView(next)
    // 空阅读器不经过选篇判定。定稿时先拒绝业务切换，再考虑取消原导航。
    // 从库查看设置不换工作范围；导入快照仍须由结构写门核实定稿回执。
    const inspectSettings = view === 'library' && next === 'settings'
    if (!inspectSettings && !canStartNavigation()) return
    cancelFolderNavigation(next === 'library' ? 'library' : 'other')
    if (next === 'reader' && view !== 'reader') restoreReaderFromRail(() => changeView(next))
    else changeView(next)
  }
  return { view, changeView, onRailView, onSwitchPending: setWorkspaceNavigationPending }
}
