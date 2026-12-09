/**
 * App 组合根唯一结构事件桥（F-UNDOHIST-02 第二批）。
 * 复用 lineage 双事件订阅口一次；同一回调先推进 reader 权威和解，再执行
 * lineage registry 失效，退订成对。
 * [W10-MI] F-only 只读消费口：folders.changed 到达时对 paperInfoStore 已缓存
 * 键做投影失效（图页侧板论文信息区重读——真元数据提交后不再显示旧值）；独立
 * 于 reader/lineage 消费、零业务写、不订第二个 L（updateMeta 双播同逻辑事件）。
 */
import { bindLineageFolderEvents, lineageFolderReconcile } from '../features/lineage/lineage-folder-reconcile'
import { reconcileReaderStructure } from '../features/reader/state/reader-structure-reconcile'
import { currentReaderHistoryBackend } from '../shared/history/reader-history-backend'
import { invalidateCachedPaperInfos } from '../shared/paperInfoStore'

export function bindStructureEvents(): () => void {
  return bindLineageFolderEvents(() => {
    if (currentReaderHistoryBackend() !== 'off') void reconcileReaderStructure()
    lineageFolderReconcile.onStructureChanged()
  }, () => {
    invalidateCachedPaperInfos()
  })
}
