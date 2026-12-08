/**
 * [W9 返工 B2] lineageTopicDrainGate —— 图域执行体冲突待重读门（图族单源：
 * ④⑤⑥⑦⑧ 正向执行体与 runReverse 逆向核心共用——Rule of Three 抽取，
 * 参照=write-queue.flush 尾的同型收口）。
 *
 * ── 行为层 ── 合同=计划 §3.1「图 drain() 可能 ok:true, conflictTouched:true；
 * 前序丢弃/needsReload、代际改变均要重新判准入，不以排空放行」（图族统一的
 * 准入门，不只复合项）：drain 排空 ≠ 放行——ok 但本次有拒绝型丢弃（conflictTouched）
 * 或持久 needsReload 位（INV-175——位在=图态与库态偏离未和解）时，先经既有链尾
 * 和解（reconcileAtTail 同型），权威重读 applied 才可继续提交；未 applied=明确
 * 拒绝零提交（不吞不静默重试——错误面+toast 由调用方 onBlocked 呈现）。和解后
 * 的身份/epoch/页面复核由调用方既有拦截承担（门只裁决「待重读是否已和解」）。
 *
 * ── 接口层 ── export const TOPIC_DRAIN_GATE_BLOCKED_MESSAGE；
 * export interface TopicDrainGateDeps；export function lineageTopicDrainGate
 *
 * ── 架构层 ── 纯编排件：和解/drain/存活/位读经 deps 注入（结构子集——各执行体
 * deps 直接传入）；零直写 store、零 IPC。
 */
import { reconcileAtTail } from './lineage-reconcile-tail'
import type { DrainOutcome } from './lineage-write-queue'
import type { ReconcileOutcome } from './lineage-write-conflicts'

/** 门拒绝呈现文案（各执行体 onBlocked 呈现——明确拒绝面，不吞不静默重试） */
export const TOPIC_DRAIN_GATE_BLOCKED_MESSAGE = '图有冲突待重读未和解——本次提交拒绝，待权威重读后重试'

export interface TopicDrainGateDeps {
  /** 会话读面（持 INV-175 needsReload 位——结构子集，LineageSession 直传） */
  get(): { needsReload?: boolean }
  /** 会话仍注册（孤儿停止续拉） */
  alive(): boolean
  /** 被丢后续拉 drain 新 Q（reconcileAtTail 同型） */
  drain(): Promise<DrainOutcome>
  /** 链尾和解端口（宿主=runReconcile 同 flush 尾单源；缺省=无端口位保留即拒绝） */
  reconcile?(): Promise<ReconcileOutcome>
}

/**
 * 门裁决（返回 true=可继续提交；false=零提交直接返回）：drain 已由调用方消费
 * （ok:false 的系统型停队路径仍在调用方）——本门只处理「ok 但有拒绝型丢弃或
 * 持久待重读位」的放行裁决。
 */
export async function lineageTopicDrainGate(deps: TopicDrainGateDeps, drained: DrainOutcome, onBlocked: (message: string) => void): Promise<boolean> {
  if (!drained.conflictTouched && deps.get().needsReload !== true) return true
  const tail = await reconcileAtTail({ reconcile: deps.reconcile, drain: deps.drain, alive: deps.alive })
  if (tail.outcome !== 'applied') {
    onBlocked(TOPIC_DRAIN_GATE_BLOCKED_MESSAGE)
    return false
  }
  return true
}
