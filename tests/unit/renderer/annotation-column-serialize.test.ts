// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { partsToAnchor } from '../../../src/renderer/features/reader/anchors/anchor-serialize'
import { adjacentColumnInput, columnInput } from '../../utils/annotation-column'
import { multiInput } from '../../utils/annotation-parts'

it.each([
  ['交错流按阅读首段取顶层定位，不按偏移排回去', '左甲右甲左乙右乙', columnInput()],
  ['按栏流保留合并后的换栏位置，相邻两组不合并', '左甲左乙右甲右乙', adjacentColumnInput()]
] as const)('%s', (_, text, input) => {
  const root = document.createElement('div')
  const { multiAnchor, rects } = input
  const parts = multiAnchor.parts.map(part => ({ start: part.startOffset, end: part.endOffset }))
  // 统一求解已持有页内原文，空挂载盒不能替代它。也不能由相邻或倒置猜测换栏。
  expect(partsToAnchor(root, parts, rects, text)).toBeNull()
  expect(partsToAnchor(root, parts, rects, text, multiAnchor.columnBreak)).toStrictEqual({
    start: input.startOffset, end: input.endOffset, quote: input.quoteText,
    prefix: input.prefixText, suffix: input.suffixText, rects, multiAnchor
  })
})

it('同样的有间隔原段只按显式组界分栏，未换栏仍按连续或版本 1 保存', () => {
  const root = document.createElement('div')
  const text = '甲X乙Y丙'
  const { rects, multiAnchor } = multiInput()
  const parts = [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }]
  expect(partsToAnchor(root, parts, rects, text)?.multiAnchor).toStrictEqual(multiAnchor)
  expect(partsToAnchor(root, [{ start: 0, end: 5 }], rects, text)).toStrictEqual({
    start: 0, end: 5, quote: text, prefix: '', suffix: '', rects
  })
  for (const columnBreak of [1, 2]) {
    expect(partsToAnchor(root, parts, rects, text, columnBreak)?.multiAnchor).toStrictEqual({
      ...multiAnchor, version: 2, columnBreak
    })
  }
})

it('组界错误、空组、组内错序或跨组重叠不能截短、降级或重排后保存', () => {
  const root = document.createElement('div')
  const { rects } = columnInput()
  const text = '甲乙丙丁戊己庚辛'
  const left = { start: 0, end: 2 }
  const right = { start: 4, end: 6 }
  for (const columnBreak of [-1, 0, 0.5, 2, 3]) {
    expect(partsToAnchor(root, [left, right], rects, text, columnBreak)).toBeNull()
  }
  expect(partsToAnchor(root, [left], rects, text, 1)).toBeNull()
  expect(partsToAnchor(root, [right, left, { start: 6, end: 8 }], rects, text, 2)).toBeNull()
  expect(partsToAnchor(root, [left, right, { start: 1, end: 3 }], rects, text, 2)).toBeNull()
  expect(partsToAnchor(root, [left, right], rects, '甲乙丙丁  庚辛', 1)).toBeNull()
})
