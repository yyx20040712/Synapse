import { describe, expect, it } from 'vitest'
import {
  createHistoryWriteEchoLedger,
  pendingHistoryRow,
  presentHistoryRow
} from '../../../src/renderer/shared/history/history-write-echo-ledger'
import { sameHistoryScope, type HistoryScope, type HistoryUnit } from '../../../src/renderer/shared/history/history-types'

const baseScope: HistoryScope = {
  workspaceId: 'ws',
  domain: 'reader-text',
  scopeId: ['paper', 'paper-note', ''],
  sessionGeneration: 1
}
const anotherScope: HistoryScope = { ...baseScope, sessionGeneration: 2 }
type Row = { id: string }

describe('HistoryWriteEchoLedger', () => {
  it('三态不得混同：missing、pending 与 present 按完整 scope+unitId 隔离', () => {
    const ledger = createHistoryWriteEchoLedger<Row>()
    expect(ledger.get(baseScope, 'u1')).toBeUndefined()
    ledger.initialize(baseScope, 'u1', { kind: 'present', row: { id: 'row-a' } }, { kind: 'pending' })
    expect(ledger.get(baseScope, 'u1')).toEqual({
      beforeRow: { kind: 'present', row: { id: 'row-a' } },
      afterRow: { kind: 'pending' }
    })
    expect(ledger.get(anotherScope, 'u1')).toBeUndefined()
    ledger.initialize(anotherScope, 'u1', { kind: 'missing' }, presentHistoryRow({ id: 'row-x' }))
    expect(ledger.get(anotherScope, 'u1')).toEqual({
      beforeRow: { kind: 'missing' },
      afterRow: { kind: 'present', row: { id: 'row-x' } }
    })
    expect(ledger.get(baseScope, 'u1')).toEqual({
      beforeRow: { kind: 'present', row: { id: 'row-a' } },
      afterRow: { kind: 'pending' }
    })
  })

  it('普通合并写只更新 afterText 等于本次物理写内容的 pending 单元', () => {
    const ledger = createHistoryWriteEchoLedger<Row>()
    const unit = (id: string, after: string): HistoryUnit<{ afterText: string }> => ({
      unitId: id,
      scope: baseScope,
      command: 'text-value',
      changes: { afterText: after }
    })
    const ordered = [unit('u1', 'b'), unit('u2', 'c'), unit('u3', 'd')]
    for (const item of ordered) ledger.initialize(item.scope, item.unitId, { kind: 'missing' }, pendingHistoryRow())
    ledger.echoUnits(baseScope, ordered.map((item) => ({ unitId: item.unitId, afterText: item.changes.afterText })), { id: 'row-d' }, 'd')
    expect(ledger.get(baseScope, 'u1')?.afterRow).toEqual({ kind: 'pending' })
    expect(ledger.get(baseScope, 'u2')?.afterRow).toEqual({ kind: 'pending' })
    expect(ledger.get(baseScope, 'u3')?.afterRow).toEqual({ kind: 'present', row: { id: 'row-d' } })
    expect(ledger.get(anotherScope, 'u1')).toBeUndefined()
  })

  it('反向回显更新选中端态并传播相邻连接端', () => {
    const ledger = createHistoryWriteEchoLedger<Row>()
    for (const id of ['old', 'current', 'new']) {
      ledger.initialize(baseScope, id, { kind: 'missing' }, pendingHistoryRow())
    }
    ledger.setRow(baseScope, 'old', 'after', presentHistoryRow({ id: 'row-a' }))
    ledger.setRow(baseScope, 'current', 'before', presentHistoryRow({ id: 'row-a' }))
    ledger.setRow(baseScope, 'current', 'after', presentHistoryRow({ id: 'row-b' }))
    ledger.setRow(baseScope, 'new', 'before', presentHistoryRow({ id: 'row-b' }))
    ledger.echoReverse(baseScope, 'current', 'undo', { id: 'row-a' }, { older: 'old', newer: 'new' })
    expect(ledger.get(baseScope, 'current')?.beforeRow).toEqual({ kind: 'present', row: { id: 'row-a' } })
    expect(ledger.get(baseScope, 'old')?.afterRow).toEqual({ kind: 'present', row: { id: 'row-a' } })
    ledger.echoReverse(baseScope, 'current', 'redo', { id: 'row-b' }, { older: 'old', newer: 'new' })
    expect(ledger.get(baseScope, 'current')?.afterRow).toEqual({ kind: 'present', row: { id: 'row-b' } })
    expect(ledger.get(baseScope, 'new')?.beforeRow).toEqual({ kind: 'present', row: { id: 'row-b' } })
  })

  it('dispose/remap 清理或换键，不保存顺序', () => {
    const ledger = createHistoryWriteEchoLedger<Row>()
    ledger.initialize(baseScope, 'u1', { kind: 'missing' }, { kind: 'pending' })
    ledger.disposeScope(baseScope)
    expect(ledger.get(baseScope, 'u1')).toBeUndefined()
    ledger.initialize(baseScope, 'old', { kind: 'missing' }, { kind: 'pending' })
    ledger.remapUnit(baseScope, 'old', 'new')
    expect(sameHistoryScope(baseScope, baseScope)).toBe(true)
    expect(ledger.get(baseScope, 'old')).toBeUndefined()
    expect(ledger.get(baseScope, 'new')).toEqual({ beforeRow: { kind: 'missing' }, afterRow: { kind: 'pending' } })
  })
})
