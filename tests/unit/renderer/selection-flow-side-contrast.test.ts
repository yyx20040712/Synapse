import { expect, it } from 'vitest'
import { makeRangeReading } from '../../utils/flow-range-fixture'
import { isInlineBlank, pageFlowOf } from '../../../src/renderer/features/reader/interact/selection-flow'
import { flowRangeOf } from '../../../src/renderer/features/reader/interact/selection-flow-range'

it('同一个分侧来源块：左侧行尾两空格隔栏，右侧 Fields 后一空格是原文', () => {
  const pair = (where: string, y: number) => [
    { text: `L ${where}.`, x: 10, y, w: 80, h: 10 },
    { text: `R ${where}.`, x: 210, y, w: 80, h: 10 }
  ]
  const { reading, boxOf, raw } = makeRangeReading([
    ...pair('one', 10), ...pair('two', 24), ...pair('three', 38),
    { text: 'L mid.', x: 10, y: 62, w: 80, h: 10 },
    { text: '  ', x: 90, y: 62, w: 120, h: 10, blank: true },
    { text: 'Fields', x: 210, y: 62, w: 35, h: 10 },
    { text: ' ', x: 245, y: 62, w: 5, h: 10, blank: true },
    { text: 'absorb rain.', x: 250, y: 62, w: 40, h: 10 },
    ...pair('four', 86), ...pair('five', 100)
  ])
  const flow = pageFlowOf(reading)
  const left = flow.memberOfBox.get(boxOf('L mid.'))!
  const right = flow.memberOfBox.get(boxOf('Fields'))!
  expect(left.block === right.block && left !== right).toBe(true)
  const gap = boxOf('  ')
  expect(flow.memberOfBox.get(gap) === left).toBe(true)
  expect(isInlineBlank(gap, left.block.rows!.find(r => r.members.includes(gap))!)).toBe(true)
  const texts = ['L', 'R'].map(side => {
    const r = flowRangeOf(reading, { box: boxOf(`${side} three.`), offset: 0 }, { box: boxOf(`${side} four.`), offset: 7 })
    return r.kind === 'slice' ? r.slice.parts.map(p => [p.start, p.end, raw.slice(p.start, p.end)]) : r.kind
  })
  expect(texts).toEqual([
    [[24, 32, 'L three.'], [40, 46, 'L mid.'], [67, 74, 'L four.']],
    [[32, 40, 'R three.'], [48, 67, 'Fields absorb rain.'], [74, 81, 'R four.']]
  ])
})
