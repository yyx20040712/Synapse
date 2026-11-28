/**
 * 文本普通写回执结算的纯函数件。账面推进、dirty/saved/failed 分派和空闲重排
 * 在同一函数内完成；控制器只迁移返回的私有账面，不复制第二份状态机。
 */
import type { TextSaveState } from './reader-text-controller-model'
import type { TextUnitMachine } from './reader-text-unit'

export interface TextWriteSettleHost {
  /** 回执到达时的当前显示值；writtenValue 是本次物理写快照 */
  currentValue: string
  lastSaved: string | null
  disposed: boolean
  machine: TextUnitMachine
}

export function settleTextWrite(
  host: TextWriteSettleHost,
  writtenValue: string,
  ok: boolean
): { lastSaved: string | null; state: TextSaveState } {
  const lastSaved = ok ? writtenValue : host.lastSaved
  let state: TextSaveState
  if (host.currentValue === writtenValue) {
    state = ok ? 'saved' : 'failed'
  } else if (host.currentValue === lastSaved) {
    state = 'clean'
  } else {
    state = 'dirty'
    if (!host.disposed && !host.machine.armed()) host.machine.schedule()
  }
  return { lastSaved, state }
}
