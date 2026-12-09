/**
 * [W10-N] 已挂载全文笔记（总评侧板）本窗失效口——窄键=课题+篇。
 *
 * ── 行为层 ──
 * - 发布：物理写已确认回显单点调用，按当前课题+篇通知监听者。无监听=零开销
 *   零派发读（取数由接收侧组件自行发起，本件不做任何读、不产生任何业务记录）。
 * - 订阅：键在订阅时刻按当前课题冻结——课题切换后旧订阅不再命中新课题发布；
 *   命中本篇才回调，他篇/他课题零触达。退订成对（组件 cleanup 调用）。
 *
 * ── 接口层 ──
 * - publishPaperNoteInvalidation(paperId)：发布（notes-authority 写回显单点）
 * - subscribePaperNoteInvalidation(paperId, listener)：订阅（LineageSideManualNote）
 * - resetPaperNoteInvalidationForTests：测试隔离锚（生产代码不调用）
 *
 * ── 架构层 ──
 * - renderer shared 窄本窗口件：发布方=features/notes 写回显，接收方=features/
 *   lineage 侧板分节；两侧各自 import 本件、互不反向 import（跨域经本件解耦，
 *   不新增 src/shared IPC 契约、不建跨业务全局状态仓）。
 */
import { currentReaderHistoryWorkspaceId } from './history/reader-history-backend'

type NoteInvalidationListener = () => void

const listenersByKey = new Map<string, Set<NoteInvalidationListener>>()

function keyOf(paperId: string): string {
  return `${currentReaderHistoryWorkspaceId()}:${paperId}`
}

/** 已确认物理写回显后发布按课题/篇轻量失效；无监听=零派发读。 */
export function publishPaperNoteInvalidation(paperId: string): void {
  const listeners = listenersByKey.get(keyOf(paperId))
  if (listeners === undefined) return
  for (const listener of [...listeners]) listener()
}

/** 订阅本课题+本篇失效通知；返回退订函数（重复退订安全）。 */
export function subscribePaperNoteInvalidation(
  paperId: string,
  listener: NoteInvalidationListener
): () => void {
  const key = keyOf(paperId)
  const listeners = listenersByKey.get(key) ?? new Set<NoteInvalidationListener>()
  listeners.add(listener)
  listenersByKey.set(key, listeners)
  return () => {
    const current = listenersByKey.get(key)
    if (current === undefined) return
    current.delete(listener)
    if (current.size === 0) listenersByKey.delete(key)
  }
}

/** 测试隔离锚（生产代码不调用）：清空全部订阅。 */
export function resetPaperNoteInvalidationForTests(): void {
  listenersByKey.clear()
}
