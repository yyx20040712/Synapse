/**
 * 全局出口的图命令未决聚合。Q/F 仍是 INV-91 的 IO 判据；另查未结清的正向写
 * 和尚未取得结果的逆向命令。不把 U、已知历史拒绝或裸 error 算作待写。
 * 等待只调用 lane 已派发写/重读的等待口，不发新写；最终由调用方重新查全 registry。
 */
import { hasOutstandingForward } from './lineage-forward-state'
import { lineageRegistry } from './lineage-session-registry'

/** 未达与已执行但丢回执不可区分；收口只报告未知，不自动重交。 */
export function lineageCommandOutstanding(): boolean {
  return lineageRegistry.sessions().some(({ data }) => data.reverseUnknown || hasOutstandingForward(data))
}

/** 等待调用时已经登记的正向写/重读；失败态只结算等待，不自动重试或换号。 */
export async function awaitLineageForwardWrites(): Promise<void> {
  await Promise.all(
    lineageRegistry
      .sessions()
      .filter((entry) => hasOutstandingForward(entry.data))
      .map((entry) => entry.lane.awaitForwardWrite())
  )
}
