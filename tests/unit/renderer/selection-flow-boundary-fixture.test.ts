// @vitest-environment jsdom
/** P0 / S6 程序化端点对照。只读 DOM 原范围，不调用拖选、保存或定位。 */
import { afterEach, expect, it } from 'vitest'
import '../../utils/api-client-mock'
import { boundaryText } from '../../utils/pdf-flow'
import { equalOffsetCases } from '../../utils/pdf-flow-reference'
import { clearInterleavedPages, makePage, standardSlots } from './selection-interleaved-fixture'

afterEach(clearInterleavedPages)

it('S6 等数字非空与真正空选：相同四个槽位，正反向核原生文字、端点和手标原段', () => {
  const slots = standardSlots(true).slice(0, 4).map((slot, i) => {
    const text = boundaryText[i]!
    return { ...slot, text, item: { ...slot.item, str: text } }
  })
  const { layer, spans } = makePage(true, { slots })
  const raw = layer.textContent!
  expect(raw).toBe('左甲右甲左乙右乙')
  const left = spans.get('左乙')!
  const right = spans.get('右甲')!
  const selection = window.getSelection()!
  function offset(node: Node, at: number) {
    const prefix = document.createRange()
    prefix.selectNodeContents(layer)
    prefix.setEnd(node, at)
    return prefix.toString().length
  }
  for (const ref of equalOffsetCases) {
    for (const reverse of [false, true]) {
      if (reverse) selection.setBaseAndExtent(right, ref.rightEnd, left, ref.leftEnd)
      else selection.setBaseAndExtent(left, ref.leftEnd, right, ref.rightEnd)
      expect(selection.toString()).toBe(ref.native)
      const actual = [offset(selection.anchorNode!, selection.anchorOffset), offset(selection.focusNode!, selection.focusOffset)]
      expect(actual).toEqual(reverse ? [...ref.raw].reverse() : ref.raw)
      expect(ref.parts.map(([a, b]) => raw.slice(a, b)).join('')).toBe(ref.quote)
    }
  }
})
