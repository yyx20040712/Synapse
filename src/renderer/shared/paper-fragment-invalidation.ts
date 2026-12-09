/**
 * [W10-F] 已挂载片段（侧板片段分节）本窗失效口——窄键=课题+篇。
 *
 * ── 行为层 ──
 * - 发布：reader 批注已承认变化（store 投影比较命中，或关旧 tab 回显无处落的写
 *   出口补发）单点调用，按当前课题+篇通知监听者。无监听=零开销零派发读（取数由
 *   接收侧组件自行发起，本件不做任何读、不产生任何业务记录）。
 * - 订阅：键在订阅时刻按当前课题冻结——课题切换后旧订阅不再命中新课题发布；
 *   命中本篇才回调，他篇/他课题零触达。退订成对（组件 cleanup 调用）。
 *
 * ── 接口层 ──
 * - publishPaperFragmentInvalidation(paperId)：发布（reader-fragment-projection
 *   比较命中、批注写出口回显无处落补发）
 * - subscribePaperFragmentInvalidation(paperId, listener)：订阅（LineageSideFragments）
 * - hasPaperFragmentListeners(paperId)：监听者在场查询（投影只比较有读者的键）
 * - resetPaperFragmentInvalidationForTests：测试隔离锚（生产代码不调用）
 *
 * ── 架构层 ──
 * - renderer shared 窄本窗口件：发布方=features/reader 投影与写出口，接收方=
 *   features/lineage 侧板分节；两侧各自 import 本件、互不反向 import（与 W10-N
 *   paper-note-invalidation 同型但独立建件，互不 import——notes.service 与
 *   reader.service 是不同事实源，不混实体、不为共用 helper 互绑回退）。
 */
import { currentReaderHistoryWorkspaceId } from './history/reader-history-backend'

type FragmentInvalidationListener = () => void

const listenersByKey = new Map<string, Set<FragmentInvalidationListener>>()

function keyOf(paperId: string): string {
  return `${currentReaderHistoryWorkspaceId()}:${paperId}`
}

/** reader 批注已承认变化后发布按课题/篇轻量失效；无监听=零派发读。 */
export function publishPaperFragmentInvalidation(paperId: string): void {
  const listeners = listenersByKey.get(keyOf(paperId))
  if (listeners === undefined) return
  for (const listener of [...listeners]) listener()
}

/** 订阅本课题+本篇失效通知；返回退订函数（重复退订安全）。 */
export function subscribePaperFragmentInvalidation(
  paperId: string,
  listener: FragmentInvalidationListener
): () => void {
  const key = keyOf(paperId)
  const listeners = listenersByKey.get(key) ?? new Set<FragmentInvalidationListener>()
  listeners.add(listener)
  listenersByKey.set(key, listeners)
  return () => {
    const current = listenersByKey.get(key)
    if (current === undefined) return
    current.delete(listener)
    if (current.size === 0) listenersByKey.delete(key)
  }
}

/** 本篇当前是否有失效监听者（投影据此只比较有读者的键——无读者零比较零发布）。 */
export function hasPaperFragmentListeners(paperId: string): boolean {
  return listenersByKey.has(keyOf(paperId))
}

/** 测试隔离锚（生产代码不调用）：清空全部订阅。 */
export function resetPaperFragmentInvalidationForTests(): void {
  listenersByKey.clear()
}
