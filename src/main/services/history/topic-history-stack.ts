/**
 * W1 topic history stack. The coordinator is the sole owner; adapters and
 * projections receive immutable snapshots only.
 */
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'

export class TopicHistoryStack {
  private pastUnits: TopicHistoryUnit[] = []
  private futureUnits: TopicHistoryUnit[] = []

  top(direction: 'undo' | 'redo'): TopicHistoryUnit | null {
    if (direction === 'undo') return this.pastUnits.at(-1) ?? null
    return this.futureUnits[0] ?? null
  }

  pushForward(unit: TopicHistoryUnit): void {
    this.pastUnits.push(unit)
    this.futureUnits = []
  }

  settleUndo(unit: TopicHistoryUnit): void {
    this.pastUnits.pop()
    this.futureUnits.unshift(unit)
  }

  settleRedo(unit: TopicHistoryUnit): void {
    this.futureUnits.shift()
    this.pastUnits.push(unit)
  }

  /** 安装事务内已验证且按 ID 冻结的唯一替换项；本方法不做第二次失败判定。 */
  replaceUnits(units: ReadonlyMap<string, TopicHistoryUnit>): void {
    if (units.size === 0) return
    this.pastUnits = this.pastUnits.map((unit) => units.get(unit.unitId) ?? unit)
    this.futureUnits = this.futureUnits.map((unit) => units.get(unit.unitId) ?? unit)
  }

  clear(): void {
    this.pastUnits = []
    this.futureUnits = []
  }

  snapshot(): {
    past: readonly TopicHistoryUnit[]
    future: readonly TopicHistoryUnit[]
  } {
    return { past: [...this.pastUnits], future: [...this.futureUnits] }
  }
}
