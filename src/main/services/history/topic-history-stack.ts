/**
 * W1 topic history stack. The coordinator is the sole owner; adapters and
 * projections receive immutable snapshots only.
 */
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { capacityOverflowUnits } from './topic-history-capacity'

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

  /**
   * W11 片 K：有效历史容量裁决（上限单源=topic-history-capacity）。增长点
   * （正向提交、和解重挂插回）在同一同步段调用；按原提交时序保最近
   * TOPIC_HISTORY_CAPACITY 项，返回被截的最老业务身份供内部清理。undo/redo
   * 只搬一次、总数恒定，不经过本方法。
   */
  enforceCapacity(): TopicHistoryUnit[] {
    const overflow = capacityOverflowUnits(this.pastUnits, this.futureUnits)
    if (overflow.length === 0) return []
    const fromPast = Math.min(overflow.length, this.pastUnits.length)
    const dropped = overflow as TopicHistoryUnit[]
    this.pastUnits = this.pastUnits.slice(fromPast)
    const fromFuture = overflow.length - fromPast
    if (fromFuture > 0) this.futureUnits = this.futureUnits.slice(fromFuture)
    return dropped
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

  /** W4 和解定位：单元当前所在侧（不在栈内=null）。 */
  findUnit(unitId: string): { side: 'past' | 'future'; unit: TopicHistoryUnit } | null {
    const past = this.pastUnits.find((unit) => unit.unitId === unitId)
    if (past !== undefined) return { side: 'past', unit: past }
    const future = this.futureUnits.find((unit) => unit.unitId === unitId)
    if (future !== undefined) return { side: 'future', unit: future }
    return null
  }

  /** W4 完全抵消：从 past 移除单元并返回重挂锚（邻接前驱；栈首=null）。 */
  removePastUnit(unitId: string): { unit: TopicHistoryUnit; predecessorUnitId: string | null } | null {
    const index = this.pastUnits.findIndex((unit) => unit.unitId === unitId)
    if (index === -1) return null
    const removed = this.pastUnits.splice(index, 1)
    const unit = removed[0]
    if (unit === undefined) return null
    return {
      unit,
      predecessorUnitId: index === 0 ? null : this.pastUnits[index - 1]?.unitId ?? null
    }
  }

  /** W4 重挂（裁决 5）：按邻接锚插回 past 原位；不清 future、不搬移其他单元；
   *  单元已在栈内或锚前驱缺失返回 false（调用方转 no_change/rejected）。 */
  insertPastAfter(predecessorUnitId: string | null, unit: TopicHistoryUnit): boolean {
    if (this.findUnit(unit.unitId) !== null) return false
    if (predecessorUnitId === null) {
      this.pastUnits.unshift(unit)
      return true
    }
    const index = this.pastUnits.findIndex((candidate) => candidate.unitId === predecessorUnitId)
    if (index === -1) return false
    this.pastUnits.splice(index + 1, 0, unit)
    return true
  }

  clear(): void {
    this.pastUnits = []
    this.futureUnits = []
  }

  /**
   * G 按键清除：双侧稳定过滤（保序、不逐顶 pop、不清无关 future）。谓词
   * 必须是纯函数（对同一单元结果恒定）；返回被移除的单元。
   */
  removeUnitsWhere(predicate: (unit: TopicHistoryUnit) => boolean): {
    past: TopicHistoryUnit[]
    future: TopicHistoryUnit[]
  } {
    const removedPast: TopicHistoryUnit[] = []
    const removedFuture: TopicHistoryUnit[] = []
    this.pastUnits = this.pastUnits.filter((unit) => {
      if (predicate(unit)) {
        removedPast.push(unit)
        return false
      }
      return true
    })
    this.futureUnits = this.futureUnits.filter((unit) => {
      if (predicate(unit)) {
        removedFuture.push(unit)
        return false
      }
      return true
    })
    return { past: removedPast, future: removedFuture }
  }

  snapshot(): {
    past: readonly TopicHistoryUnit[]
    future: readonly TopicHistoryUnit[]
  } {
    return { past: [...this.pastUnits], future: [...this.futureUnits] }
  }
}
