/**
 * 全局写冻结事件的最小共享接缝。
 *
 * 置位模块不持有任何 feature 订阅者；消费面各自登记失效回调。事件只表示
 * “冻结真值已变化”，不携带投影结果。
 *
 * [F-NOTEFOCUS-01] 可覆盖单 listener 改为可退订多订阅：原 reader 消费面只改登记
 * 方式（通知语义不动），笔记创建复焦许可按同生灭订阅（冻结上升沿即取消）。本件
 * 是 renderer 内共享件，非跨进程 src/shared。
 */

type FreezeChangedListener = (value: boolean) => void

const listeners = new Set<FreezeChangedListener>()

/** 登记一个订阅；返回按条目身份退订的函数——旧退订函数不得注销后到订阅 */
export function subscribeQuitFreezeChanged(next: FreezeChangedListener): () => void {
  listeners.add(next)
  return () => {
    listeners.delete(next)
  }
}

/** 冻结真值写点调用；无订阅者时为零开销 no-op。逐条目分发（快照迭代），真值随分发 */
export function notifyQuitFreezeChanged(value: boolean): void {
  for (const cb of [...listeners]) cb(value)
}
