/**
 * 按完整 scope+unitId 保存物理写期望的三态台账。它不是第二份历史顺序；
 * 连续范围与邻接由调用方从共享栈 orderedUnits 计算。
 */

import { type HistoryScope } from './history-types'

export type HistoryPhysicalRowState<Row> =
  | { kind: 'missing' }
  | { kind: 'pending' }
  | { kind: 'present'; row: Row }

export interface HistoryEchoEndpoints<Row> {
  beforeRow: HistoryPhysicalRowState<Row>
  afterRow: HistoryPhysicalRowState<Row>
}

export function missingHistoryRow<Row>(): HistoryPhysicalRowState<Row> {
  return { kind: 'missing' }
}

export function pendingHistoryRow<Row>(): HistoryPhysicalRowState<Row> {
  return { kind: 'pending' }
}

export function presentHistoryRow<Row>(row: Row): HistoryPhysicalRowState<Row> {
  return { kind: 'present', row }
}

function scopeKey(scope: HistoryScope): string {
  return JSON.stringify([scope.workspaceId, scope.domain, scope.scopeId, scope.sessionGeneration])
}

export function createHistoryWriteEchoLedger<Row>() {
  const entries = new Map<string, Map<string, HistoryEchoEndpoints<Row>>>()
  /** 物理回显早于 settlement 建键时的暂存；initialize 是唯一消费点。 */
  const queuedEchoes = new Map<string, Map<string, HistoryPhysicalRowState<Row>>>()

  const setEndpoint = (
    scope: HistoryScope,
    unitId: string,
    endpoint: 'before' | 'after',
    row: HistoryPhysicalRowState<Row>
  ): void => {
    const current = entries.get(scopeKey(scope))?.get(unitId)
    if (current === undefined) throw new Error(`历史回显 unit 未登记：${unitId}`)
    if (endpoint === 'before') current.beforeRow = row
    else current.afterRow = row
  }

  return {
    initialize(
      scope: HistoryScope,
      unitId: string,
      beforeRow: HistoryPhysicalRowState<Row>,
      afterRow: HistoryPhysicalRowState<Row>
    ): void {
      const key = scopeKey(scope)
      const byUnit = entries.get(key) ?? new Map<string, HistoryEchoEndpoints<Row>>()
      entries.set(key, byUnit)
      const queued = queuedEchoes.get(key)?.get(unitId)
      const initialAfter = queued === undefined ? afterRow : queued
      if (queued !== undefined) {
        const byQueued = queuedEchoes.get(key)!
        byQueued.delete(unitId)
        if (byQueued.size === 0) queuedEchoes.delete(key)
      }
      byUnit.set(unitId, { beforeRow, afterRow: initialAfter })
    },
    get(scope: HistoryScope, unitId: string): HistoryEchoEndpoints<Row> | undefined {
      return entries.get(scopeKey(scope))?.get(unitId)
    },
    setRow(
      scope: HistoryScope,
      unitId: string,
      endpoint: 'before' | 'after',
      row: HistoryPhysicalRowState<Row>
    ): void {
      setEndpoint(scope, unitId, endpoint, row)
    },
    echoUnits(scope: HistoryScope, units: readonly { unitId: string; afterText: string }[], row: Row, writtenText: string): void {
      for (const unit of units) {
        const current = this.get(scope, unit.unitId)
        if (current === undefined) {
          const key = scopeKey(scope)
          const byUnit = queuedEchoes.get(key) ?? new Map<string, HistoryPhysicalRowState<Row>>()
          byUnit.set(unit.unitId, { kind: 'present', row })
          queuedEchoes.set(key, byUnit)
          continue
        }
        if (current.afterRow.kind !== 'pending') continue
        if (unit.afterText !== writtenText) continue
        setEndpoint(scope, unit.unitId, 'after', { kind: 'present', row })
      }
    },
    echoReverse(
      scope: HistoryScope,
      unitId: string,
      direction: 'undo' | 'redo',
      row: Row,
      neighbors?: { older?: string; newer?: string }
    ): void {
      setEndpoint(scope, unitId, direction === 'undo' ? 'before' : 'after', { kind: 'present', row })
      if (neighbors?.older !== undefined) {
        setEndpoint(scope, neighbors.older, 'after', { kind: 'present', row })
      }
      if (neighbors?.newer !== undefined) {
        setEndpoint(scope, neighbors.newer, 'before', { kind: 'present', row })
      }
    },
    disposeScope(scope: HistoryScope): void {
      const key = scopeKey(scope)
      entries.delete(key)
      queuedEchoes.delete(key)
    },
    remapUnit(scope: HistoryScope, oldUnitId: string, newUnitId: string): void {
      const byUnit = entries.get(scopeKey(scope))
      const current = byUnit?.get(oldUnitId)
      if (byUnit === undefined || current === undefined) return
      byUnit.delete(oldUnitId)
      byUnit.set(newUnitId, current)
    }
  }
}

export type HistoryWriteEchoLedger<Row> = ReturnType<typeof createHistoryWriteEchoLedger<Row>>

/** 保留显式导入，供领域适配器核对 scope 身份而不是复用拼接键。 */
