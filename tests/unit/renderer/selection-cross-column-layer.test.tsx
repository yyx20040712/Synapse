// @vitest-environment jsdom
/** P5③：经 document 接线，分别给出指针轨迹和浏览器原生两端。预期来自 P0 手标，
 * 不从受测选区生成。真实扩选、单条写入与回查另由 selection-flow-journey 验证。 */
import { afterEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { mkItem, mkText, seedRegistry } from '../../utils/factories'
import { flowCases, flowPoints } from '../../utils/pdf-flow-reference'
import * as flow from '../../../src/renderer/features/reader/interact/selection-flow-range'

import { disposeFlowEvents, mountFlowEvents as fixture } from './selection-flow-events-fixture'

makeApiStub({})
afterEach(disposeFlowEvents)
const { a, b, c1, c2, d1, d2, e, caption } = flowPoints
const quote = (name: string) => flowCases.find(c => c.name === name)!.quote

it.each(['S1', 'S5-D-E', 'S2', 'S5-B-E'])('%s 正反实字拖选：按住、停顿、松手复用一次求解；工具条按下不丢当前原段', async name => {
  const p = await fixture()
  const solve = vi.spyOn(flow, 'flowRangeOf')
  const ref = flowCases.find(c => c.name === name)!
  for (const direction of ['forward', 'reverse'] as const) {
    const [from, to] = ref[direction]
    const start = flowPoints[from], end = flowPoints[to]
    const calls = solve.mock.calls.length, paints = p.paint.mock.calls.length
    p.drag(start, end)
    expect(p.text()).toBe(ref.quote)
    vi.advanceTimersByTime(20)
    expect((p.frame()?.rects.length ?? 0) > 0).toBe(true)
    expect(p.candidate() == null).toBe(true)
    vi.advanceTimersByTime(200)
    expect(p.candidate()?.quote).toBe(ref.quote)
    p.up(end)
    expect(p.candidate()?.multiAnchor?.parts.map(v => [v.startOffset, v.endOffset])).toEqual([...ref.interleaved.left, ...ref.interleaved.right])
    expect(p.paint.mock.calls.length - paints).toBe(1)
    p.mouse('mousedown', end, p.toolbar)
    p.mouse('mouseup', end, p.toolbar)
    expect(p.text()).toBe(ref.quote)
    expect(solve.mock.calls.length - calls).toBe(1)
  }
})

it('S3 仅移动不换原生 Range：实字改变逻辑端点，停顿候选撤下；退缝和独立图注均不切段', async () => {
  const p = await fixture()
  p.drag(b, d2)
  vi.advanceTimersByTime(220)
  expect(p.candidate()?.quote).toBe(quote('S3'))
  const native = p.sel.getRangeAt(0)
  p.move({ ...d2, offset: 13 })
  vi.advanceTimersByTime(20)
  expect(p.sel.getRangeAt(0) === native).toBe(true)
  expect(p.candidate() == null).toBe(true)
  expect(p.text()).toBe(quote('S3') + 'n')
  p.move(p.gap)
  p.native(b, a)
  vi.advanceTimersByTime(20)
  expect(p.text()).toBe(quote('S3') + 'n')
  p.move(caption)
  p.native(b, caption)
  p.up(caption)
  expect(p.candidate()?.quote).toBe(quote('S3') + 'n')
})

it('S3 对栏内行隙按活动段校正，退到栏缝保留校正后的字界', async () => {
  const p = await fixture()
  p.drag(b, d2)
  expect(p.text()).toBe(quote('S3'))
  const next = { line: 'Rain ends before dawn.', offset: 6 }
  const gap = { ...p.point(next), clientY: p.gp.edgePointOf(next.line, 'top').clientY - 1 }
  p.move(gap)
  p.sel.setBaseAndExtent(p.node(b), b.offset, p.node(next).parentElement!, 0)
  p.change()
  const expected = quote('S3') + 'ns north.Rain e'
  expect(p.text()).toBe(expected)
  p.up(p.gap)
  expect(p.candidate()?.quote).toBe(expected)
})

it('S6 两端实字已核实、原生折叠仍可取有序原段；真正撤选不能沿用旧端点', async () => {
  const p = await fixture()
  p.press(c1)
  p.move(d2)
  p.native(c1, c1)
  p.up(d2)
  expect(p.candidate()?.quote).toBe(quote('S2'))
  expect(p.text()).toBe(quote('S2'))
  p.sel.removeAllRanges()
  p.change()
  vi.advanceTimersByTime(20)
  expect(p.frame() == null && p.candidate() == null).toBe(true)
})

it('S3 松手早于首帧且位置不同：按实际释放点折回原栏另一段，不画上一位置', async () => {
  const p = await fixture()
  p.drag(b, d2)
  expect(p.text()).toBe(quote('S3'))
  p.up(c2)
  expect(p.candidate()?.quote).toBe(quote('S3-back-left'))
  expect(p.candidate()?.multiAnchor?.version).toBe(1)
  vi.advanceTimersByTime(250)
  expect(p.paint.mock.calls.length).toBe(1)
  expect(p.text()).toBe(quote('S3-back-left'))
})

it('S3 回起始段恢复原块，可单字、再次入栏和不足 3px 折返清空；不升级 Shift 与无手势', async () => {
  const p = await fixture()
  const solve = vi.spyOn(flow, 'flowRangeOf')
  p.native(b, d2)
  expect(p.text()).not.toBe(quote('S3'))
  p.press(b, true)
  p.move(d2)
  p.native(b, d2)
  p.up(d2)
  expect(solve.mock.calls.length).toBe(0)
  p.drag(b, d2)
  expect(p.text()).toBe(quote('S3'))
  const one = { ...b, offset: b.offset + 1 }
  p.move(one)
  p.native(b, one)
  expect(p.text()).toBe('o')
  expect(solve.mock.calls.length).toBe(1)
  p.move(e)
  p.native(b, e)
  vi.advanceTimersByTime(220)
  expect(p.candidate()?.quote).toBe(quote('S5-B-E'))
  p.move(b)
  p.native(b, b)
  p.up(b)
  expect(p.frame() == null && p.candidate() == null).toBe(true)
  expect(p.text()).toBe('')
})

it('S2 拒绝中缝按下保留上一笔；外部清空或换 Range 后不能复活接续', async () => {
  const p = await fixture()
  p.drag(c1, d2)
  p.up(d2)
  const native = p.sel.getRangeAt(0)
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  expect(p.mouse('mousedown', p.gap)).toBe(false)
  p.up(d1)
  expect(p.candidate() == null).toBe(true)
  expect(p.text()).toBe(quote('S2'))
  p.sel.removeAllRanges()
  p.change()
  p.sel.addRange(native)
  expect(p.text()).not.toBe(quote('S2'))
  p.drag(c1, d2)
  p.up(d2)
  p.native(c1, d2)
  expect(p.text()).not.toBe(quote('S2'))
})

it('S4 已分侧起拖：同块另一板块不能带入；回到起始侧只取本侧一个字', async () => {
  const p = await fixture('right')
  const fields = { line: 'Fields absorb the rain.', offset: 3 }
  const other = { line: 'Q = A', offset: 2 }
  const one = { ...fields, offset: 4 }
  p.drag(fields, d2)
  expect(p.text()).toBe('ns north.Rain ends before dawn.Fie')
  p.move(other)
  p.native(fields, other)
  expect(p.text()).toBe('ns north.Rain ends before dawn.Fie')
  p.move(one)
  p.native(fields, other)
  p.up(one)
  expect(p.text()).toBe('l')
  expect(p.candidate()?.quote).toBe('l')
})

it('已入栏再跨页保留跨页两端；换页项终止手势，不用上一代逻辑端点', async () => {
  const p = await fixture()
  p.drag(b, d2)
  expect(p.text()).toBe(quote('S3'))
  const other = document.createElement('div')
  other.dataset.pageRoot = '2'
  other.textContent = 'next page'
  document.body.append(other)
  p.sel.setBaseAndExtent(p.node(b), b.offset, other.firstChild!, 4)
  p.change()
  p.up(d2)
  expect(p.sel.focusNode === other.firstChild).toBe(true)
  expect(p.candidate() == null && p.frame() == null).toBe(true)
  p.drag(b, d2)
  seedRegistry(1, mkText([mkItem('new', 0, 100)]))
  p.move(c2)
  p.change()
  expect(p.root.hasAttribute('data-selection-drag')).toBe(false)
  expect(p.text()).not.toBe(quote('S3-back-left'))
})
