// @vitest-environment jsdom
/**
 * [RW2 栏间边界] selection-column-endpoints —— 同栏拖选的真实端点落在行边界时的
 * 过滤契约：端点不贡献字符（焦点在下行行首 offset 0、起点在前行行尾 offset=行长）
 * 时，最后相交项可以只是对栏文字或对栏行尾独立空格；判栏以两端所在块为准，与
 * 最后相交项无关。夹在中间的对栏文字与独立空格滤除：
 * - 只剩一段：连续锚——真实起止、原始前后文、无 multiAnchor；复制、灰块、
 *   停顿落定与松手一致，可保存。
 * - 两端真实落在对栏文字上（如对栏行尾）不滤除，保持明确跨栏的连续语义。
 * - 滤空：复制空串、无灰块、无待保存锚、无错误提示。
 * - 滤出单段遇坏几何或无页项：仍可复制，不给保存入口，松手提示一次。
 *
 * 期望值按 selection-interleaved-fixture 版式手算：标准交错页全文 39 字
 * 「LEFT ARIGHT ALEFT BRIGHT BLEFT CRIGHT C」（LA[0,6) RA[6,13) LB[13,19)
 * RB[19,26) LC[26,32) RC[32,39)），上下文窗口 32 字；独立空格变体全文 40 字
 * （LB 后夹宽度 5 的空白项 [19,20)）。灰块断言只取数量与归一化栏别，不锁逐像素。
 * 顺序契约：先 import api-client-mock、后 import 本目录 fixture（被测模块经其加载）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toastSpy } from '../../utils/api-client-mock'
import { mkItem } from '../../utils/factories'
import { stubRangeGBCR } from '../../utils/geometry'
import { selectionText } from '../../../src/renderer/features/reader/interact/selection-effective-range'
import {
  clearInterleavedPages,
  makePage,
  standardSlots,
  type InterleavedPage,
  type PageSlot,
  type Side
} from './selection-interleaved-fixture'

/** jsdom 的 Range 无布局：选区盒给非零值（零宽盒守卫） */
const SELECTION_RANGE_RECT = { x: 40, y: 84, width: 380, height: 38 }

/** 手算单段锚期望：本栏首行去首字到行末的两种栏别（等价于分段锚首段升为顶层） */
const HEAD_ANCHOR: Record<Side, { start: number; end: number; quote: string; prefix: string; suffix: string }> = {
  LEFT: { start: 1, end: 6, quote: 'EFT A', prefix: 'L', suffix: 'RIGHT ALEFT BRIGHT BLEFT CRIGHT ' },
  RIGHT: { start: 7, end: 13, quote: 'IGHT A', prefix: 'LEFT AR', suffix: 'LEFT BRIGHT BLEFT CRIGHT C' }
}

/** 手算对照：明确跨栏连续锚 [7,19)（端点在对栏行尾，不过滤） */
const CROSS_TAIL = { start: 7, end: 19, quote: 'IGHT ALEFT B', prefix: 'LEFT AR', suffix: 'RIGHT BLEFT CRIGHT C' }

/** 手算两段锚期望：RIGHT A@1 → RIGHT C@0 滤出 [7,13) 与 [19,26)，顶层取首段 */
const RIGHT_TWO_PARTS = {
  start: 7,
  end: 13,
  quote: 'IGHT ARIGHT B',
  prefix: 'LEFT AR',
  suffix: 'LEFT BRIGHT BLEFT CRIGHT C',
  multiAnchor: {
    version: 1,
    parts: [
      { startOffset: 7, endOffset: 13, quoteText: 'IGHT A', prefixText: 'LEFT AR', suffixText: 'LEFT BRIGHT BLEFT CRIGHT C' },
      { startOffset: 19, endOffset: 26, quoteText: 'RIGHT B', prefixText: 'LEFT ARIGHT ALEFT B', suffixText: 'LEFT CRIGHT C' }
    ]
  }
}

/** 「对栏行尾独立空格」形态：左栏第二行行尾、栏缝左缘的空白项（真实宽度 5），
 *  DOM 序夹在 LB 与 RB 之间——本栏拖选终点在下行行首时它是最后相交项 */
function blankTailSlots(): PageSlot[] {
  const slots = standardSlots(true)
  const blank: PageSlot = {
    key: 'blank-tail',
    text: ' ',
    box: { left: 140, right: 145, top: 98, bottom: 108 },
    item: { ...mkItem(' ', 140, 686), width: 5 }
  }
  return [...slots.slice(0, 3), blank, ...slots.slice(3)]
}

/** 越界变体：左栏第二行「LEFT B」声明宽 1000——选中其前 4/6 字时项盒右缘
 *  40+1000×4/6≈706.7 越出 612 页盒（G2 检测按选中部分计），其余槽位不变 */
function overflowLeftSlots(): PageSlot[] {
  return standardSlots(true).map((slot) =>
    slot.text === 'LEFT B' ? { ...slot, item: { ...slot.item, width: 1000 } } : slot
  )
}

const lastPending = (page: InterleavedPage) => page.pending.mock.calls.at(-1)?.[0]

/** 全部灰帧：数量=段数、每块归一化后整体落在本栏（左栏右缘<0.5、右栏 x>0.5） */
function expectOwnColumnFrames(page: InterleavedPage, side: Side, count: number): void {
  expect(page.paint.mock.calls.length).toBeGreaterThan(0)
  for (const [frame] of page.paint.mock.calls) {
    expect(frame?.rects.length).toBe(count)
    expect(frame?.rects.every((rect) => (side === 'LEFT' ? rect.x + rect.w < 0.5 : rect.x > 0.5))).toBe(true)
  }
}

/** 无灰块：至少一次 paint 写口，且每帧为 null 或空矩形（防空遍历假绿） */
function expectNoPaint(page: InterleavedPage): void {
  expect(page.paint.mock.calls.length).toBeGreaterThan(0)
  for (const [frame] of page.paint.mock.calls) {
    expect(frame === null || frame.rects.length === 0).toBe(true)
  }
}

/** 待确认锚=单段连续锚：字段逐项吻合、无 multiAnchor、矩形数=段数 */
function expectSingleAnchor(page: InterleavedPage, want: { start: number; end: number; quote: string; prefix: string; suffix: string }, rects = 1): void {
  const anchor = lastPending(page)?.anchor
  expect(anchor).toMatchObject(want)
  expect(anchor?.multiAnchor).toBeUndefined()
  expect(anchor?.rects.length).toBe(rects)
}

let rangeStub: { restore(): void }

beforeEach(() => {
  rangeStub = stubRangeGBCR(() => SELECTION_RANGE_RECT)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  rangeStub.restore()
  clearInterleavedPages()
  vi.restoreAllMocks()
})

it.each(['LEFT', 'RIGHT'] as const)('%s 栏同栏正反拖、终点在下行行首：只留本栏前一段的连续锚，复制、灰块与落定一致', (side) => {
  const page = makePage(true)
  const sel = window.getSelection()!
  const first = page.spans.get(`${side} A`)!
  const next = page.spans.get(`${side} B`)!
  const head = HEAD_ANCHOR[side]
  // 正拖完整链路：锚在本栏首行去首字、焦点在下行行首（不贡献字符），区间 [1,13)/[7,19)
  sel.setBaseAndExtent(first, 1, next, 0)
  expect(selectionText(sel)).toBe(head.quote)
  page.evaluate.visual()
  expectOwnColumnFrames(page, side, 1)
  expect(page.pending.mock.calls.every(([selection]) => selection === null)).toBe(true)
  expect(toastSpy).not.toHaveBeenCalled()
  page.evaluate.full(false)
  expectSingleAnchor(page, head)
  expect(toastSpy).not.toHaveBeenCalled()
  page.evaluate.full(true)
  expectSingleAnchor(page, head)
  expect(selectionText(sel)).toBe(head.quote)
  expect(toastSpy).not.toHaveBeenCalled()
  // 反拖：同一段原文，方向不影响过滤与落定
  sel.setBaseAndExtent(next, 0, first, 1)
  expect(selectionText(sel)).toBe(head.quote)
  page.evaluate.full(true)
  expect(lastPending(page)?.anchor).toMatchObject(head)
  expect(lastPending(page)?.anchor?.multiAnchor).toBeUndefined()
  expect(toastSpy).not.toHaveBeenCalled()
})

it('数值相同端点不同：真实端点在对栏行尾不过滤（RIGHT A@1→LEFT B@6 连续照旧），在下行行首才过滤（RIGHT A@1→RIGHT B@0）', () => {
  const page = makePage(true)
  const sel = window.getSelection()!
  const rightA = page.spans.get('RIGHT A')!
  // 同一数值区间 [7,19)：端点真实落在对栏「LEFT B」行尾——明确跨栏语义保持
  sel.setBaseAndExtent(rightA, 1, page.spans.get('LEFT B')!, 6)
  expect(selectionText(sel)).toBe(CROSS_TAIL.quote)
  page.evaluate.full(true)
  expect(lastPending(page)?.anchor).toMatchObject(CROSS_TAIL)
  expect(lastPending(page)?.anchor?.multiAnchor).toBeUndefined()
  expect(toastSpy).not.toHaveBeenCalled()
  // 同一数值区间 [7,19)：端点真实落在下行「RIGHT B」行首——滤出本栏前段
  sel.setBaseAndExtent(rightA, 1, page.spans.get('RIGHT B')!, 0)
  expect(selectionText(sel)).toBe(HEAD_ANCHOR.RIGHT.quote)
  page.evaluate.full(true)
  expectSingleAnchor(page, HEAD_ANCHOR.RIGHT)
  expect(toastSpy).not.toHaveBeenCalled()
})

it.each([
  { side: 'LEFT' as Side, want: { start: 13, end: 17, quote: 'LEFT', prefix: 'LEFT ARIGHT A', suffix: ' BRIGHT BLEFT CRIGHT C' } },
  { side: 'RIGHT' as Side, want: { start: 19, end: 23, quote: 'RIGH', prefix: 'LEFT ARIGHT ALEFT B', suffix: 'T BLEFT CRIGHT C' } }
])('起点为前行行尾只留下一段：$side 栏滤出的后段按真实起止与前后文落定', ({ side, want }) => {
  const page = makePage(true)
  const sel = window.getSelection()!
  const prev = page.spans.get(`${side} A`)!
  const next = page.spans.get(`${side} B`)!
  // 锚在前行行尾（不贡献字符）、焦点在本行第 4 字前：区间 [6,17)/[13,23)
  sel.setBaseAndExtent(prev, prev.length, next, 4)
  expect(selectionText(sel)).toBe(want.quote)
  page.evaluate.full(true)
  expectSingleAnchor(page, want)
  expect(toastSpy).not.toHaveBeenCalled()
})

it('两端正好夹住对栏（前行行尾→下行行首）：滤空——复制空串、无灰块、无待保存锚、无错误提示', () => {
  const page = makePage(true)
  const sel = window.getSelection()!
  const rightA = page.spans.get('RIGHT A')!
  // 区间 [13,19) 恰好是对栏整行：两端都在本栏块上且都不贡献字符
  sel.setBaseAndExtent(rightA, rightA.length, page.spans.get('RIGHT B')!, 0)
  expect(selectionText(sel)).toBe('')
  page.evaluate.visual()
  expectNoPaint(page)
  page.evaluate.full(false)
  expect(lastPending(page)).toBeNull()
  expect(toastSpy).not.toHaveBeenCalled()
  page.evaluate.full(true)
  expect(lastPending(page)).toBeNull()
  expect(toastSpy).not.toHaveBeenCalled()
})

it('第三行行首收尾仍是前两段：分段锚顶层取首段，灰块只画本栏两行', () => {
  const page = makePage(true)
  const sel = window.getSelection()!
  // 区间 [7,32)：LC 整行被夹入但端点不贡献 RC 字符——仍滤出两段
  sel.setBaseAndExtent(page.spans.get('RIGHT A')!, 1, page.spans.get('RIGHT C')!, 0)
  expect(selectionText(sel)).toBe(RIGHT_TWO_PARTS.quote)
  page.evaluate.visual()
  expectOwnColumnFrames(page, 'RIGHT', 2)
  expect(page.pending.mock.calls.every(([selection]) => selection === null)).toBe(true)
  expect(toastSpy).not.toHaveBeenCalled()
  page.evaluate.full(true)
  const anchor = lastPending(page)?.anchor
  expect(anchor).toMatchObject({
    start: RIGHT_TWO_PARTS.start,
    end: RIGHT_TWO_PARTS.end,
    quote: RIGHT_TWO_PARTS.quote,
    prefix: RIGHT_TWO_PARTS.prefix,
    suffix: RIGHT_TWO_PARTS.suffix
  })
  expect(anchor?.multiAnchor).toStrictEqual(RIGHT_TWO_PARTS.multiAnchor)
  expect(anchor?.rects.length).toBe(2)
  expect(toastSpy).not.toHaveBeenCalled()
})

it('独立空格变体：夹在选区内的对栏行尾空格随对栏滤除，本栏前段照常落定', () => {
  const page = makePage(true, { slots: blankTailSlots() })
  const sel = window.getSelection()!
  // 区间 [7,20)：对栏「LEFT B」与其行尾空格都在最后相交项之列，RB@0 不贡献字符
  sel.setBaseAndExtent(page.spans.get('RIGHT A')!, 1, page.spans.get('RIGHT B')!, 0)
  expect(selectionText(sel)).toBe(HEAD_ANCHOR.RIGHT.quote)
  page.evaluate.visual()
  expectOwnColumnFrames(page, 'RIGHT', 1)
  page.evaluate.full(true)
  expectSingleAnchor(page, { start: 7, end: 13, quote: 'IGHT A', prefix: 'LEFT AR', suffix: 'LEFT B RIGHT BLEFT CRIGHT C' })
  expect(toastSpy).not.toHaveBeenCalled()
})

it('过滤剩单段无页项：仍可复制，不落保存入口，松手提示一次', () => {
  // 对照：有页项时同一拖选给出保存入口
  const control = makePage(true)
  const sel = window.getSelection()!
  const drag = (page: InterleavedPage): void => {
    sel.setBaseAndExtent(page.spans.get('RIGHT A')!, 1, page.spans.get('RIGHT B')!, 0)
  }
  drag(control)
  control.evaluate.full(true)
  expect(lastPending(control)).not.toBeNull()
  expect(lastPending(control)?.anchor.multiAnchor).toBeUndefined()
  expect(toastSpy).not.toHaveBeenCalled()
  expect(selectionText(sel)).toBe(HEAD_ANCHOR.RIGHT.quote)
  // 变体：无页项——复制不依赖页项，保存入口不给，松手可见提示
  const bare = makePage(true, { pageNo: 2, registry: null })
  drag(bare)
  expect(selectionText(sel)).toBe(HEAD_ANCHOR.RIGHT.quote)
  bare.evaluate.visual()
  expectNoPaint(bare)
  bare.evaluate.full(false)
  expect(toastSpy).not.toHaveBeenCalled()
  expect(lastPending(bare)).toBeNull()
  bare.evaluate.full(true)
  expect(toastSpy).toHaveBeenCalledTimes(1)
  expect(lastPending(bare)).toBeNull()
})

it('过滤剩单段遇越界项：本栏拒存仍可复制，同页另一栏对照可保存', () => {
  const page = makePage(true, { slots: overflowLeftSlots() })
  const sel = window.getSelection()!
  // 对照：右栏三段选文不含越界项，照常落定保存入口
  sel.setBaseAndExtent(page.spans.get('RIGHT A')!, 1, page.spans.get('RIGHT C')!, 5)
  page.evaluate.full(true)
  expect(lastPending(page)).not.toBeNull()
  expect(toastSpy).not.toHaveBeenCalled()
  page.pending.mockClear()
  page.paint.mockClear()
  // 本栏变体：起点为前行行尾，滤出的单段落在越界项「LEFT B」内——不可保存仍可复制
  sel.setBaseAndExtent(page.spans.get('LEFT A')!, page.spans.get('LEFT A')!.length, page.spans.get('LEFT B')!, 4)
  expect(selectionText(sel)).toBe('LEFT')
  page.evaluate.visual()
  expectNoPaint(page)
  page.evaluate.full(false)
  expect(toastSpy).not.toHaveBeenCalled()
  expect(lastPending(page)).toBeNull()
  page.evaluate.full(true)
  expect(toastSpy).toHaveBeenCalledTimes(1)
  expect(lastPending(page)).toBeNull()
  // 同页对照翻转：本栏正拖终点在下行行首——滤出的单段不牵连对栏越界项，可保存
  sel.setBaseAndExtent(page.spans.get('RIGHT A')!, 1, page.spans.get('RIGHT B')!, 0)
  expect(selectionText(sel)).toBe(HEAD_ANCHOR.RIGHT.quote)
  page.evaluate.full(true)
  expect(lastPending(page)?.anchor).toMatchObject(HEAD_ANCHOR.RIGHT)
  expect(lastPending(page)?.anchor?.multiAnchor).toBeUndefined()
})
