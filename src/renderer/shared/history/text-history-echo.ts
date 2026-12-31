/**
 * reader 文本物理写期望的单例台账。scope+unitId 是唯一准入键；本件不保存顺序。
 */
import { createHistoryWriteEchoLedger } from './history-write-echo-ledger'
import type { HistoryScope } from './history-types'

export const textHistoryEchoLedger = createHistoryWriteEchoLedger<unknown>()

/** 普通合并写成功后按 prepare 已计算的连续范围写入所有 pending afterRow。 */
export function recordTextOrdinaryEcho(
  scope: HistoryScope,
  units: readonly { unitId: string; afterText: string }[],
  row: unknown,
  writtenText: string
): void {
  textHistoryEchoLedger.echoUnits(scope, units, row, writtenText)
}

/** V02a：仅为本次确认覆盖的空后值登记缺行。已有物理端态不被重读或无变化回执替换。 */
export function recordEmptyNoteConfirmation(
  scope: HistoryScope,
  units: readonly { unitId: string; afterText: string }[]
): void {
  for (const { unitId, afterText } of units) {
    if (afterText === '' && textHistoryEchoLedger.get(scope, unitId)?.afterRow.kind === 'pending') {
      textHistoryEchoLedger.setRow(scope, unitId, 'after', { kind: 'missing' })
    }
  }
}

/** 文本反向写成功后更新选中端态并传播相邻连接端。 */
export function recordTextReverseEcho(
  scope: HistoryScope,
  unitId: string,
  direction: 'undo' | 'redo',
  row: unknown,
  neighbors: { older?: string; newer?: string } = {}
): void {
  textHistoryEchoLedger.echoReverse(scope, unitId, direction, row, neighbors)
}
