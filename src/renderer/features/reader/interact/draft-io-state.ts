/**
 * draft-io-state —— 文本稿 IO 事实的变更通知面（Task 8 / A；工单 F-FOLDERFLOW-01）。
 *
 * reader-command-state 同型：控制器保存态、离体稿表、重试身份与批注待核实原件
 * 驻模块级表或控制器私有字段，不在 React store。文件夹写投影
 * （state/use-folder-paper-writes）按篇订阅本面，在这些事实变化后重读原模块
 * 真值。本件只持订阅者集合，不持任何状态、不创建第二个状态源，也不参与写入：
 * 通知点全部是既有写路径上同步状态变更之后的一行只读通知。
 *
 * ── 行为层 ──
 * - 订阅建立即失效一次（useSyncExternalStore 的被动订阅晚于布局期的状态变更）。
 * - 末位退订后不驻留条目；监听器异常不吞入其他订阅。
 *
 * ── 接口层 ──
 * - export function subscribeDraftIo(paperId, listener): () => void
 * - export function notifyDraftIo(paperId): void
 *
 * ── 架构层 ──
 * reader/interact 域叶子件（零 import）；被 annotation-draft-registry、
 * annotation-draft-retry、annotation-comment-receipt 与 use-annotation-draft 通知，
 * 无运行期环。真值仍驻各原模块。
 */

type Listener = () => void

const listeners = new Map<string, Set<Listener>>()

/** 订阅一篇的稿 IO 变更；返回退订函数。 */
export function subscribeDraftIo(paperId: string, listener: Listener): () => void {
  let group = listeners.get(paperId)
  if (group === undefined) {
    group = new Set()
    listeners.set(paperId, group)
  }
  group.add(listener)
  listener()
  return () => {
    const current = listeners.get(paperId)
    if (current === undefined) return
    current.delete(listener)
    if (current.size === 0 && listeners.get(paperId) === current) listeners.delete(paperId)
  }
}

/** 发布一篇的稿 IO 变更；只通知订阅过的篇。 */
export function notifyDraftIo(paperId: string): void {
  const group = listeners.get(paperId)
  if (group === undefined) return
  for (const listener of [...group]) listener()
}
