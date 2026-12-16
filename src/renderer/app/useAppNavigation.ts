import { useCallback, useRef, useState } from 'react'
import { ApiClientError } from '../api/client'
import { useLibraryStore } from '../features/library/library.store'
import { useReaderStore } from '../features/reader/state/reader.store'
import { resolveActiveFolderContext, selectActiveFolderContext } from '../shared/folder-context-client'
import { showToast } from '../shared/ui/Toast'
import { cancelFolderNavigation } from './folder-navigation'
import { quitUserCommandFrozen } from './quit-closing-gate'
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
  const intent = useRef(0)
  // [F-FOLDERFLOW-01] 离开课题页不会取消已发出的切换。同步拒绝，不排队重放。
  const switching = useRef(false)
  const onSwitchPending = useCallback((pending: boolean) => {
    switching.current = pending
    if (pending) {
      intent.current++
      cancelFolderNavigation()
    }
  }, [])

  const changeView = useCallback((next: ViewId) => {
    intent.current++
    if (view === 'workspaces' && next !== view && switching.current) {
      showToast('正在切换课题，请稍后再试', 'info')
      return
    }
    if (view !== next) cancelFolderNavigation(next === 'library' ? 'library' : 'other')
    // [F-VISFB-15①面3/63] 阅读器和图的草稿先交回原对象，不以换页代替真关闭。
    switchViewWithFlush(view, next, setView)
  }, [view])

  // 侧栏没有新篇载荷，阅读器会恢复上次的活动实例。带篇的打开事件由原入口核实，
  // 不用上一个标签拦截新篇。等待期间的其他导航、换夹和重开都会使本次意图失效。
  function onRailView(next: ViewId): void {
    const reader = useReaderStore.getState()
    const paperId = reader.activeId
    if (next !== 'reader' || view === 'reader' || paperId === null || switching.current) {
      changeView(next)
      return
    }
    const entry = reader.tabs[paperId]
    const { ctx, pendingFolderId } = useLibraryStore.getState()
    if (!entry || !ctx || pendingFolderId !== null || quitUserCommandFrozen()) return
    const request = ++intent.current
    const isCurrent = (): boolean => {
      const now = useReaderStore.getState()
      const library = useLibraryStore.getState()
      return request === intent.current && !switching.current && !quitUserCommandFrozen() &&
        library.ctx === ctx && library.ctxState === 'ready' && !library.ctxError && library.pendingFolderId === null &&
        now.activeId === paperId && now.tabs[paperId]?.instanceId === entry.instanceId
    }
    void selectActiveFolderContext({ kind: 'select', expected: ctx, targetFolderId: ctx.folderId, paperId }).then(
      () => { if (isCurrent()) changeView(next) },
      (error: unknown) => {
        if (isCurrent()) showToast(error instanceof ApiClientError ? error.message : '无法核实文献所属文件夹，请重试', 'error')
      }
    )
  }
  return { view, changeView, onRailView, onSwitchPending }
}
