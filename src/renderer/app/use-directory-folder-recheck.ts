import { useCallback, useEffect, useRef } from 'react'
import { MAIN_GRAPH_ID } from '@shared/models/lineage'
import { useLibraryStore } from '../features/library/library.store'
import { lineageFolderReconcile } from '../features/lineage/lineage-folder-reconcile'
import { folderCommandsBlocked } from './folder-command-state'
import { currentNavigationId, requestActiveFolderRecheck, waitForFolderSelection } from './folder-navigation'

/** [UI01 / E4] 打开目录时发现缺夹，只核实这次打开时的来源。没有收到结构通知，
 * 不能从目录推断其他会话已删除，也不能把用户主动选主图当成结构回退。 */
export function useDirectoryFolderRecheck(): (missingId: string) => void {
  const opening = useRef(useLibraryStore.getState().ctx)
  const detach = useRef<(() => void) | null>(null)
  useEffect(() => () => { detach.current?.() }, [])

  return useCallback((missingId) => {
    const source = opening.current
    const state = useLibraryStore.getState()
    if (!source || source !== state.ctx || source.folderId !== missingId ||
        folderCommandsBlocked(state) || waitForFolderSelection()) return

    // 重核失败时 App 隐藏但不卸载原页。保留本次来源至手动重试落定，离页即退订。
    const navigation = currentNavigationId()
    const off = useLibraryStore.subscribe(({ ctx, ctxError, pendingFolderId }) => {
      if (pendingFolderId !== null || ctxError !== null) return
      off()
      detach.current = null
      if (currentNavigationId() !== navigation || !ctx || ctx.workspaceId !== source.workspaceId ||
          ctx.generation !== source.generation || ctx.folderId !== MAIN_GRAPH_ID ||
          source.folderId === MAIN_GRAPH_ID || ctx.folderEpoch !== source.folderEpoch + 1) return
      lineageFolderReconcile.onDirectoryFallback(source.folderId)
    })
    detach.current = off
    requestActiveFolderRecheck()
  }, [])
}
