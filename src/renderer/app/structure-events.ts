/**
 * App 组合根唯一结构事件桥（F-UNDOHIST-02 第二批）。
 * 复用 lineage 双事件订阅口一次；同一回调先推进 reader 权威和解，再执行
 * lineage registry 失效，退订成对。
 * [W10-MI] F-only 只读消费口：folders.changed 到达时对 paperInfoStore 已缓存
 * 键做投影失效（图页侧板论文信息区重读——真元数据提交后不再显示旧值）；独立
 * 于 reader/lineage 消费、零业务写、不订第二个 L（updateMeta 双播同逻辑事件）。
 * [T6.1-B] F-only 沿接活动夹重核：folders.changed（新建/改名/移动/删除广播）
 * 只触发 resolve 重核（app/folder-navigation 单飞+就绪门），不按通知擅自切夹
 * ——删当前夹的结构回退由主端裁决、重核按实夹安装；库页未挂载同样覆盖
 * （接线在组合根，不依赖 FolderNav 的 seenInv 判别）。
 */
import { useLibraryStore } from '../features/library/library.store'
import { subscribeGhostFolderSettled } from '../features/lineage/conflictResolution'
import { bindLineageFolderEvents, lineageFolderReconcile } from '../features/lineage/lineage-folder-reconcile'
import { reconcileReaderStructure } from '../features/reader/state/reader-structure-reconcile'
import { invalidateCachedPaperInfos } from '../shared/paperInfoStore'
import { requestActiveFolderRecheck } from './folder-navigation'

export function bindStructureEvents(): () => void {
  const offFolders = bindLineageFolderEvents(() => {
    // W12-E2 02b：唯一路由——off 档门删除，两类事件均驱动 reader 权威重读
    void reconcileReaderStructure()
    lineageFolderReconcile.onStructureChanged()
  }, () => {
    invalidateCachedPaperInfos()
    // [T6.1-B] 同域失效沿=重核信号（目录旧快照/单事件不是删除证明；重复通知
    // 由编排单飞合并；改夹不改变已核 C 时同值重核零重读零丢输入）
    requestActiveFolderRecheck()
  })
  const offConflict = subscribeGhostFolderSettled((source) => {
    if (useLibraryStore.getState().ctx?.folderId === source) requestActiveFolderRecheck()
  })
  return () => {
    offConflict()
    offFolders()
  }
}
