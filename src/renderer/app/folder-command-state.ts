import { useLibraryStore, type LibraryStore } from '../features/library/library.store'

/** [F-FOLDERFLOW-01] 只读已公布的范围。核实失败时页面为保稿仍挂载，
 * document 级命令也要检查，不能只依赖隐藏页面或禁用按钮。 */
export function folderCommandsBlocked(state: LibraryStore = useLibraryStore.getState()): boolean {
  return state.ctxState !== 'ready' || state.ctx === null || folderTransitionBlocked(state)
}

/** 已挂载的业务面：真正交换或重核期间只拒绝新命令，不拦原号核账和已接收的输入。
 * 首次装配由 App 的 ready 和上面的完整检查负责；普通只读预检不占交换窗口。 */
export function folderTransitionBlocked(state: LibraryStore = useLibraryStore.getState()): boolean {
  return state.pendingFolderId !== null || state.ctxError !== null || state.ctxState === 'verifying'
}

export function useFolderTransitionBlocked(): boolean {
  return useLibraryStore(folderTransitionBlocked)
}

export function useFolderCommandsBlocked(): boolean {
  return useLibraryStore(folderCommandsBlocked)
}

export function activeFolderId(): string | null {
  return useLibraryStore.getState().ctx?.folderId ?? null
}

export function useActiveFolderId(): string | null {
  return useLibraryStore((s) => s.ctx?.folderId ?? null)
}

/** 同一次范围发布中同步在场的图。避免先卸载选择器再挂回，丢掉已打开的菜单。 */
export function subscribeActiveFolder(sync: (folderId: string) => void): () => void {
  const current = useLibraryStore.getState().ctx
  if (current) sync(current.folderId)
  return useLibraryStore.subscribe(({ ctx }, prev) => {
    if (ctx && ctx.folderId !== prev.ctx?.folderId) sync(ctx.folderId)
  })
}
