// b3: P7-H
/**
 * [F-NOTEFOCUS-01] note-create-write-receipt —— 悬浮笔记创建写的最小事实总线（P2 提交②）。
 *
 * ── 职责与边界 ── 原写链（lineage-write-queue）在融合覆盖未派发动作、进入包含该动作的
 * drain、该动作成功/失败/CONFLICT 丢弃/ghost 重映射、所属链任务结算处发布最小事实；UI 侧
 * 创建复焦许可（use-note-create-focus）按动作引用身份过滤消费（B6 §5.1：只观察已绑定的
 * 同一动作引用）。本件只持订阅集合与发布机制：不 import React、store 或 DOM；没有回放缓存、
 * 按 id 的意图表、额外队列或待重试任务——通知与物理账本分开，物理写仍按原链结束。
 *
 * ── 订阅合约 ── 一次性订阅/解除：subscribe 返回按条目身份退订的函数——后到旧回调持旧
 * 退订函数重复调用不得注销新订阅（R3）。发布按订阅快照逐一分发并逐个隔离异常：观察者
 * 脱离/异常不得落进业务写 catch、污染 tail 或把真实成功转成停队首重试（R3）。
 *
 * ── 架构层 ── 模块级单例集合（订阅方=活动挂载的复焦许可——退订后闭包即刻释放）；
 * 事实载荷只有动作引用/链实例标识/回显行 id，不携带图态或意图态。
 */
import type { WriteAction } from '@shared/models/lineage-edit'

export type NoteCreateFactType =
  | 'superseded' // 未派发动作被同 id 融合整替——原引用永不派发
  | 'drain-start' // 该动作引用进入实际 drain（Q→W 关联链实例）
  | 'success' // 该动作引用真实落库成功（savedId=executor 笔记分支回报的真实行 id）
  | 'failure' // 系统型失败（队首保留——失效原地发布）
  | 'conflict-discard' // 拒绝型 CONFLICT 丢弃（该引用永不成功）
  | 'ghost-remap' // ghost 降级 remap——该引用被换出队列（永不派发）
  | 'chain-settled' // 所属链任务结算（result.then(settle,settle) 同步段；链级事实无动作）

export interface NoteCreateFact {
  type: NoteCreateFactType
  /** 动作引用（订阅方按同一引用身份过滤；chain-settled 为链级事实=null） */
  action: WriteAction | null
  /** 链实例标识（不入载荷——drain 事实与末端结算的关联键） */
  chainId: number
  /** success 专属：applyAction 笔记分支回报的真实落库行 id */
  savedId?: string
  /** [P2 返工 B1] chain-settled 专属：链终结状态——clean=正常收尾；aborted=系统型
   *  失败停队（写链以 error 相位结算）。订阅方据此落计划 §3 真前驱中止格：Q 态许可
   *  随本链中止清除（创建未派发即中止→失败重试不新增恢复焦点意图） */
  settled?: 'clean' | 'aborted'
}

type FactListener = (fact: NoteCreateFact) => void
interface FactSub {
  listener: FactListener
}

const subs = new Set<FactSub>()

/** 原写链发布点调用；无订阅者时零开销。逐订阅隔离异常（见头注订阅合约） */
export function publishNoteCreateFact(fact: NoteCreateFact): void {
  for (const sub of [...subs]) {
    try {
      sub.listener(fact)
    } catch {
      // 观察者异常与业务写路径隔离——不落 drain catch、不污染 tail
    }
  }
}

/** 订阅事实流；返回按条目身份退订的函数（旧退订函数不影响后到订阅） */
export function subscribeNoteCreateFact(listener: FactListener): () => void {
  const sub: FactSub = { listener }
  subs.add(sub)
  return () => {
    subs.delete(sub)
  }
}
