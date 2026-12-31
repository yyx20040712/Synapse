/**
 * W5 在途课题历史意图登记表（主控裁决 8 的 owner 件）。请求号分配前 register、
 * 响应终态观察后 settle（回显 bookkeeping 窗由参与者修订复核兜底——见
 * topic-history-client allocateRequestId 处注释）；组合根定稿参与者只读等待。
 * 表不区分请求种类——任何已分配而未观察终态的课题历史请求（正向/逆向/和解/
 * 定稿）都使全局定稿不放行（「有 unknown、缺号或未明确取消不得清」）。
 * 结果未知（丢回执且未核账）的请求号保持 pending，与 main 侧确认前缀缺口一致。
 */
interface IntentEntry {
  requestId: number
  generation: string
}

const intents = new Map<number, IntentEntry>()
const listeners = new Set<() => void>()

/** 工具栏只关心有无在途请求。即使请求被拒、历史版本没变，也要通知末笔已结束。 */
export function subscribeTopicFinalizeIntents(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function notify(): void {
  for (const listener of listeners) listener()
}

export interface TopicFinalizeIntentHandle {
  settle(): void
}

/**
 * 请求号分配点登记（幂等：同号已登记则返回无操作句柄——同号核账重试共享
 * 同一意图，不重复计数）。settle 幂等：重复释放无副作用。
 */
export function registerTopicFinalizeIntent(input: {
  requestId: number
  generation: string
}): TopicFinalizeIntentHandle {
  const existing = intents.get(input.requestId)
  if (existing !== undefined) return { settle: () => undefined }
  intents.set(input.requestId, { requestId: input.requestId, generation: input.generation })
  if (intents.size === 1) notify()
  return { settle: () => settleTopicFinalizeIntent(input.requestId) }
}

/** 观察到实际终态的释放点（响应观察/取消核账后调用；未观察终态不释放）。 */
export function settleTopicFinalizeIntent(requestId: number): void {
  if (intents.delete(requestId) && intents.size === 0) notify()
}

/** 只读判定：任一意图未终态=true（全局定稿参与者等待/拒绝的输入）。 */
export function hasUnsettledTopicFinalizeIntents(): boolean {
  return intents.size > 0
}

/**
 * 换代清理：课题历史会话重绑（renderer reload 或新代绑定）时旧代意图随会话
 * 消亡——main 协调器 newSession 已清请求账本，旧代请求不再可核账。
 */
export function clearTopicFinalizeIntents(generation?: string): void {
  for (const [requestId, entry] of intents) {
    if (generation === undefined || entry.generation === generation) settleTopicFinalizeIntent(requestId)
  }
}

/** 测试隔离锚（生产代码不调用——resetCommentIsolationForTests 同口径）。 */
export function resetTopicFinalizeIntentsForTests(): void {
  intents.clear()
}
