import { useEffect } from 'react'
import { api, apiEvents, unwrap } from '../../api/client'
import { useActiveFolderId } from '../../app/folder-command-state'
import { requestActiveFolderRecheck } from '../../app/folder-navigation'
import { useAsync } from '../../shared/hooks/useAsync'
import { lineageFolderReconcile } from './lineage-folder-reconcile'
import { useLineageStore } from './lineage.store'

/** [F-LGRAPH-01①U4 S3/S4] 图名跟随夹名。回图重新读取清单，不以库页缓存代替首拉。 */
export function useLineageGraphName(): string {
  const folderId = useLineageStore((s) => s.folderId)
  const activeFolderId = useActiveFolderId()
  const { data: folders, run: loadFolders } = useAsync(() => unwrap(api.folders.list({})), [])

  useEffect(() => {
    void loadFolders()
    return apiEvents.onFoldersChanged(() => { void loadFolders() })
  }, [loadFolders])

  // [T6.1-B] 清单缺当前夹时只请主进程重核。核实后再按 #42/#40 清理，未决稿留在原会话。
  // 结构事件触发的图数据失效与单飞和解仍由 App 的 bindLineageFolderEvents 负责（#41）。
  useEffect(() => {
    if (folders === null || activeFolderId === null) return
    const alive = folders.map((f) => f.id)
    if (!alive.includes(activeFolderId)) {
      requestActiveFolderRecheck()
      return
    }
    lineageFolderReconcile.onFoldersRefreshed(alive)
  }, [folders, activeFolderId])

  return folders?.find((f) => f.id === folderId)?.name ?? '主图'
}
