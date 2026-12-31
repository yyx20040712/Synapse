/**
 * [F-UNDOHIST-02 W6][裁决 13] topic-work-empty —— 空课题豁免的等价只读谓词
 * （门判定第零级的输入；switch-gate verdict 调用）。
 *
 * ── 行为层 ──
 * - hasNoFinalizableWork()：当前课题「W5 定稿参与面五类全空 ∧ W1 会话两侧零
 *   有效单元」=true——switch-gate verdict 在此免凭证（不代表已核实定稿结果）。
 *   [RW4/D8 B1] 结构写门（app/structural-write-gate）把本谓词与历史客户端版本合看：
 *   本页未建历史客户端，或已绑定而确属初始零版，才同步直通；否则仍须本次查询来源
 *   工作——未绑定不是零版证据。五类按 participants.ts
 *   实际捕获面等价只读判定：①reader 打开 tab（order 全集）；②总评写链
 *   （notes pending/saveFailed）；③活动与挂起脉络会话——按**可定稿内容/待写
 *   承载**判（见下注）；④悬浮笔记草稿（noteDraftPending）；⑤在途历史意图
 *   （hasUnsettledTopicFinalizeIntents）。W1 两侧=已绑定会话的投影快照
 *   past/future（未绑定会话=零单元）。
 * - ③的内容承载判据：真机 App 启动沿 reconcile/ensure 物化空 `__main__` 会话
 *   为常态（e2e 实证：全新课题启动即有零内容 `__main__` 会话在场），会话
 *   「存在」不作判据——任一会话有待写（Q∨inflight）、未定稿标记（U）或图
 *   内容（nodes/edges/floatingNotes 非空）=有可定稿对象。
 * - 纯同步只读、零副作用；不得以改名/导入/放宽 INV-87 代替豁免（裁决 13），
 *   不新增定稿捷径。
 *
 * ── 接口层 ──
 * - export function hasNoFinalizableWork(): boolean
 *
 * ── 架构层 ──
 * - app 组合根件（跨 feature 只读聚合——workspace-switch 同层先例）；
 *   领域细节不经收口端口（只读面不触发 flush/settle）。
 * - 测试：switch-gate-isolation.test.ts 裁决 13 describe（五类非空负例＋全空
 *   放行正例）＋ workspaces-page-switch-gate/e2e 空课题新建放行链。
 */
import { useNotesStore } from '../../features/notes/notes.store'
import { hasNoteDraftWork } from '../../features/notes/notes-work'
import { useReaderStore } from '../../features/reader/state/reader.store'
import { lineageRegistry } from '../../features/lineage/lineage-session-registry'
import { noteDraftPending } from '../../features/lineage/lineage-note-draft'
import { hasUnsettledTopicFinalizeIntents } from '../../shared/history/topic-finalize-intent-registry'
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import { hasOutstandingForward } from '../../features/lineage/lineage-forward-state'

export function hasNoFinalizableWork(): boolean {
  // ① reader 打开 tab（捕获面=order 全集——不含空 tab 判别，与冻结面同径）
  const reader = useReaderStore.getState()
  if (reader.order.length > 0) return false
  // ② 总评写链（notes pending/saveFailed=待写）
  const notes = useNotesStore.getState().noteByPaper
  if (Object.values(notes).some(hasNoteDraftWork)) return false
  // ③ 脉络会话按可定稿内容/待写承载判（头注——真机空 __main__ 物化常态不算）
  const contentBearing = lineageRegistry.sessions().some(
    (entry) =>
      entry.data.queue.length > 0 ||
      entry.data.inflight !== null ||
      hasOutstandingForward(entry.data) ||
      entry.data.unfinalized === true ||
      entry.data.nodes.length > 0 ||
      entry.data.edges.length > 0 ||
      (entry.data.floatingNotes?.length ?? 0) > 0
  )
  if (contentBearing) return false
  // ④ 悬浮笔记草稿
  if (noteDraftPending()) return false
  // ⑤ 在途历史意图
  if (hasUnsettledTopicFinalizeIntents()) return false
  // W1 两侧零有效单元（未绑定会话=零单元；已绑定按投影快照）
  const session = peekTopicHistorySession()
  if (session !== null) {
    const snapshot = session.projection.snapshot
    if (snapshot !== null && (snapshot.past.length > 0 || snapshot.future.length > 0)) return false
  }
  return true
}
