/**
 * App 组合根唯一结构事件桥（F-UNDOHIST-02 第二批）。
 * 复用 lineage 双事件订阅口一次；同一回调先推进 reader 权威和解，再执行
 * lineage registry 失效，退订成对。
 */
import { bindLineageFolderEvents, lineageFolderReconcile } from '../features/lineage/lineage-folder-reconcile'
import { reconcileReaderStructure } from '../features/reader/state/reader-structure-reconcile'
import { currentReaderHistoryBackend } from '../shared/history/reader-history-backend'

export function bindStructureEvents(): () => void {
  return bindLineageFolderEvents(() => {
    if (currentReaderHistoryBackend() !== 'off') void reconcileReaderStructure()
    lineageFolderReconcile.onStructureChanged()
  })
}
