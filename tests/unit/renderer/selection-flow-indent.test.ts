import { expect, it } from 'vitest'
import { makeRangeReading, type RangeBox } from '../../utils/flow-range-fixture'
import { pageFlowOf } from '../../../src/renderer/features/reader/interact/selection-flow'
import { flowRangeOf } from '../../../src/renderer/features/reader/interact/selection-flow-range'
import { copyTextOf } from '../../../src/renderer/features/reader/interact/selection-copy-text'

// RW0：同栏段首内缩 1.5 个字高，下一行回到左边缘。公式本身不受缩进判据影响。
function fixture(indent = 15, inset = 0, consecutive = false) {
  const row = (text: string, y: number, x = 12, w = 112, h = 10): RangeBox => ({ text, x, y, w, h })
  const first = (text: string, y: number) => row(text, y, 12 + indent, 112 - indent - inset)
  return makeRangeReading([
    row('Upper line', 10), first('First paragraph', 24), row('returns to the edge.', 38),
    first('Second paragraph', 52), consecutive ? first('still offset', 66) : row('continues here.', 66),
    row('Use the relation', 80), row('Q = A', 104, 46, 26), row('i', 101, 74, 3, 7),
    row('v', 104, 80, 6), row('2', 107, 86, 4, 7), row('(5)', 104, 107, 17),
    row('where velocity', 130), row('is measured.', 144), row('Last line', 158)
  ])
}

it('同栏段首不是第二列，正反选取公式两侧部分文字都保留上下标、编号与原偏移', () => {
  const { reading, raw, boxOf } = fixture()
  const a = { box: boxOf('Use the relation'), offset: 4 }
  const b = { box: boxOf('where velocity'), offset: 5 }
  const flow = pageFlowOf(reading)
  expect(flow.memberOfBox.get(a.box)?.role.role).toBe('body')
  expect(flow.memberOfBox.get(boxOf('i'))?.role.role).toBe('formula')
  for (const [start, end] of [[a, b], [b, a]] as const) {
    const result = flowRangeOf(reading, start, end)
    if (result.kind !== 'slice') throw new Error(`未接续：${result.kind}`)
    const { parts, columnBreak } = result.slice
    expect(columnBreak).toBeUndefined()
    expect(parts).toEqual([{ start: raw.indexOf('the relation'), end: raw.indexOf('where') + 5 }])
    const quote = raw.slice(parts[0]!.start, parts[0]!.end)
    expect(quote).toBe('the relationQ = Aiv2(5)where')
    expect(copyTextOf(quote, parts, columnBreak, reading)).toBe('the relation\nQ = Aiv2(5)\nwhere')
  }
  // 真实异起边、未对齐的短行和连续内缩都不能借普通段首的证据取得接续资格。
  for (const other of [fixture(36), fixture(15, 22), fixture(15, 0, true)]) {
    const block = other.reading.member.get(other.boxOf('Use the relation'))!
    expect(pageFlowOf(other.reading).roles.get(block)).toEqual({ role: 'unclear', cause: 'competition' })
  }
})
