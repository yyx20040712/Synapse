/**
 * W11 片 E：权威快照显式拉取点（bind/syncSnapshot）后的本地清理订阅单点（共
 * 享域件）。判读/关联域件经本口注册纯本地清理函数（零 IPC、零写栈、零共享契
 * 约变更）；topic-history-client 在显式权威拉取成功后同同步段派发——快照此刻
 * =main 权威状态，单元缺席判死无迟到窗（刷新失败不派发，不做缺席误判）。
 * observe 背景拉取（observeAndRefresh 的跟进刷新）不派发：同一响应的和解移除
 * 镜像在响应返回后才登记，先清会误删刚移除单元的合法镜像。清理异常只吞掉当
 * 前函数，不影响业务流（下次显式拉取重试）。常规 off 档不刷新隔离投影=零派发。
 */
import type { TopicHistorySnapshot } from '../../../shared/history/topic-contract'

type TopicProjectionSweep = (snapshot: TopicHistorySnapshot) => void
const sweeps = new Set<TopicProjectionSweep>()

/** 注册刷新清理；返回退订（幂等——同一函数重复注册只生效一次）。 */
export function registerTopicProjectionSweep(sweep: TopicProjectionSweep): () => void {
  sweeps.add(sweep)
  return () => {
    sweeps.delete(sweep)
  }
}

/** 客户端在成功刷新权威快照的同同步段调用（bind/sync/observe 刷新点）。 */
export function runTopicProjectionSweeps(snapshot: TopicHistorySnapshot): void {
  for (const sweep of sweeps) {
    try {
      sweep(snapshot)
    } catch {
      // 清理失败不反改业务流（下次刷新重试）
    }
  }
}

/** 测试隔离锚（生产不调用）。 */
export function resetTopicProjectionSweepsForTests(): void {
  sweeps.clear()
}
