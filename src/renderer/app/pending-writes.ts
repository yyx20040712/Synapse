/**
 * 退出和切课题共用写入等待与末查，不在这里决定是否关闭或切库（INV-22、163）。
 *
 * 同步生成器每次只启动下一步。调用处逐项 await 原 Promise，最后一次恢复后
 * 立即查态。laneDrain 只等已取得的链尾；若用异步函数包住整个序列，末查前会
 * 多排一次微任务。不能提前展开步骤，也不能省略空集合的等待。等待失败按原
 * 入口传播。
 *
 * [回炉 W-B2b / F-VISFB-63] 没有挂载句柄才按原图、原代和原稿交接残稿。编辑
 * 器仍在但写入繁忙时不替它重试（T10），残稿由末查识别。
 * [B4 L2 §2.5 #37/#38、§9.3] 拖拽先请求有界落定或等待已有 settleFlight，再
 * 按最新会话集合排队保存，不绕过在途历史写与和解读。已派发的课题写与普通队
 * 列分别等待，失败和结果未知不自动重发。
 * [B4-A R2 / B5 §7 C2=B] 同时等待每个打开篇的普通写和历史写，回显仍归原篇。
 * 末查总评还包括已关闭篇，批注还包括卸载残稿；不能以 Promise 兑现或展示聚合
 * 代替（INV-141）。仅有未定稿标记、已知拒绝或既往告警不单独算作待写，
 * 进入限制另判。
 */
import { useNotesStore } from '../features/notes/notes.store'
import { hasNoteDraftWork } from '../features/notes/notes-work'
import { useReaderStore } from '../features/reader/state/reader.store'
import { lineageRegistry } from '../features/lineage/lineage-session-registry'
import { ioUnsettled } from '../features/lineage/lineage-io-phase'
import { hasPendingAnnotationDrafts } from '../features/reader/interact/annotation-draft-registry'
import { hasNoteDraftFlushHandle, noteDraftPending } from '../features/lineage/lineage-note-draft'
import { settleNoteDraftResidual } from '../features/lineage/lineage-note-draft-settle'
import { laneDrain } from '../shared/tab-write-lane'
import { awaitLineageForwardWrites, lineageCommandOutstanding } from '../features/lineage/lineage-forward-exit'

/**
 * 挂起写等待段（quit-flush ②.5–③.5、workspace-switch 残留 settle–drain 同段
 * 单源）：逐步 yield 原 Promise，调用侧逐步 await——等待名单与顺序一处维护。
 */
export function* pendingWriteSteps(): Iterable<Promise<unknown>> {
  // [回炉 W-B2b] 编辑器已卸载的草稿残留（无收口句柄——fire no-op）：经内部
  // settle 写路径落库后再查态
  if (!hasNoteDraftFlushHandle()) yield settleNoteDraftResidual()
  // ③ [B4 L2] lineage 全 registry 收口：两态有界先行→取消 idle timer→各会话正道 flush
  yield Promise.all(lineageRegistry.sessions().map((entry) => lineageRegistry.awaitDragSettle(entry.key)))
  lineageRegistry.cancelAllIdle()
  // 等待名单=实际待写的会话（Q∨F——[B5 C2=B] 相位不入）——[回炉 W-B2·R-B3] 含 history-unit/和解读在途（F）
  yield Promise.all(
    lineageRegistry
      .sessions()
      .filter((entry) => ioUnsettled(entry.data))
      .map((entry) => entry.lane.save())
  )
  // 已接纳的课题正向写不等同 Q/F：只等已派发写/重读，失败留稿不自动重发。
  yield awaitLineageForwardWrites()
  // ③.5 [B4-A R2 §2.5 #37/#38] reader 各打开 tab 的写链 drain——在途 history/
  // 普通写属 IO：最终查态前落定（各 tab 链互不阻塞，并行等待）
  yield Promise.all(useReaderStore.getState().order.map((id) => laneDrain(id)))
}

/**
 * 收口后最新查态（同步只读）：notes 未落库残留、打开篇脏、注册表未落盘残留、
 * 全图待写、未决正向/结果未知逆向、未收口草稿任一在场即待写；U 与裸 error 不
 * 单独判脏。
 */
export function hasPendingWrites(): boolean {
  const notes = useNotesStore.getState().noteByPaper
  const notesDirty = Object.values(notes).some(hasNoteDraftWork)
  if (notesDirty) return true
  const reader = useReaderStore.getState()
  if (reader.order.some((id) => reader.tabs[id]?.dirty === true)) return true
  if (hasPendingAnnotationDrafts()) return true
  if (lineageRegistry.ioDirty()) return true // 全 registry Q/F（U 与裸 error 不入——#37）
  if (lineageCommandOutstanding()) return true
  if (noteDraftPending()) return true
  return false
}
