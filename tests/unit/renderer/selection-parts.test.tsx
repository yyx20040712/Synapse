// @vitest-environment jsdom
/**
 * [RW2 同栏交错流] selection-parts —— 同一正文栏的两端之间夹着对栏文字时，拖选快帧
 * 只预览，停顿与松手把各段原文落定为一条可保存的标注；分段或几何不可靠时不给
 * 保存入口，也不画对栏（UI04、INV-37、INV-58）。
 *
 * 分段数据形状取共享模型 Annotation/AnnotationInput 的 multiAnchor：每段保存页内
 * UTF-16 半开区间、同栏原文和原始上下文；顶层起止与上下文取首段，顶层引文=各段
 * 直接拼接。期望值按 selection-interleaved-fixture 的版式手算：文字层全文
 * 「LEFT ARIGHT ALEFT BRIGHT BLEFT CRIGHT C」，上下文窗口 32 字符；项盒是 612×792
 * 页、scale 1 的像素盒，部分选中按字素比例（jsdom 无字符宽度量测）。
 * 拒存各例先在同一入口下做可落定对照：拒存出于该例的病因，不是一律拒存。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { makeApiStub, stubUnwrap, toastSpy } from '../../utils/api-client-mock'
import { stubRangeGBCR } from '../../utils/geometry'
import { setupSelectionTopicWorld, teardownSelectionTopicWorld, type SelectionTopicWorld } from '../../utils/selection-topic-world'
import type { Annotation, AnnotationInput, AnnotationRect, MultiAnchor } from '@shared/models/annotation'
import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { clearAffinityShortcut, type PaintSelection } from '../../../src/renderer/features/reader/interact/selection-evaluate'
import { createReaderStoreInitialState, useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  blankLeadSlots,
  clearInterleavedPages,
  makePage,
  mismatchRegistry,
  overflowSlots,
  type InterleavedPage,
  type Side
} from './selection-interleaved-fixture'

const saveMock = vi.fn()
makeApiStub({ reader: { saveAnnotation: saveMock } })
// unwrap 透传 Result.data（成功路径——与 selection 族各件同款）
stubUnwrap(async (p: Promise<{ ok: boolean; data: unknown }>): Promise<unknown> => {
  const r = await p
  return r.data
})

interface AnchorExpectation {
  start: number
  end: number
  quote: string
  prefix: string
  suffix: string
  multiAnchor: MultiAnchor
  /** 612×792 页像素盒 [x, y, w, h]（页顶起三行） */
  rects: number[][]
}

/** 左栏从「EFT A」到「LEFT」：三段 [1,6)、[13,19)、[26,30)。首段去「LEFT A」首字→
 *  左缘 40+100/6；末段取「LEFT C」前 4 字→宽 100×4/6 */
const LEFT_PARTS: AnchorExpectation = {
  start: 1,
  end: 6,
  quote: 'EFT ALEFT BLEFT',
  prefix: 'L',
  suffix: 'RIGHT ALEFT BRIGHT BLEFT CRIGHT ',
  multiAnchor: {
    version: 1,
    parts: [
      { startOffset: 1, endOffset: 6, quoteText: 'EFT A', prefixText: 'L', suffixText: 'RIGHT ALEFT BRIGHT BLEFT CRIGHT ' },
      { startOffset: 13, endOffset: 19, quoteText: 'LEFT B', prefixText: 'LEFT ARIGHT A', suffixText: 'RIGHT BLEFT CRIGHT C' },
      { startOffset: 26, endOffset: 30, quoteText: 'LEFT', prefixText: 'LEFT ARIGHT ALEFT BRIGHT B', suffixText: ' CRIGHT C' }
    ]
  },
  rects: [[56.6667, 84, 83.3333, 10], [40, 98, 100, 10], [40, 112, 66.6667, 10]]
}

/** 右栏从「IGHT A」到「RIGHT」：三段 [7,13)、[19,26)、[32,37)。首段去「RIGHT A」
 *  首字→左缘 320+100/7；末段取「RIGHT C」前 5 字→宽 100×5/7 */
const RIGHT_PARTS: AnchorExpectation = {
  start: 7,
  end: 13,
  quote: 'IGHT ARIGHT BRIGHT',
  prefix: 'LEFT AR',
  suffix: 'LEFT BRIGHT BLEFT CRIGHT C',
  multiAnchor: {
    version: 1,
    parts: [
      { startOffset: 7, endOffset: 13, quoteText: 'IGHT A', prefixText: 'LEFT AR', suffixText: 'LEFT BRIGHT BLEFT CRIGHT C' },
      { startOffset: 19, endOffset: 26, quoteText: 'RIGHT B', prefixText: 'LEFT ARIGHT ALEFT B', suffixText: 'LEFT CRIGHT C' },
      { startOffset: 32, endOffset: 37, quoteText: 'RIGHT', prefixText: 'LEFT ARIGHT ALEFT BRIGHT BLEFT C', suffixText: ' C' }
    ]
  },
  rects: [[334.2857, 84, 85.7143, 10], [320, 98, 100, 10], [320, 112, 71.4286, 10]]
}

const DIRECTIONS: Array<{ side: Side; direction: string; backwards: boolean; want: AnchorExpectation }> = [
  { side: 'LEFT', direction: '正拖', backwards: false, want: LEFT_PARTS },
  { side: 'LEFT', direction: '反拖', backwards: true, want: LEFT_PARTS },
  { side: 'RIGHT', direction: '正拖', backwards: false, want: RIGHT_PARTS },
  { side: 'RIGHT', direction: '反拖', backwards: true, want: RIGHT_PARTS }
]

/** jsdom 的 Range 无布局：选区盒给非零值（零宽盒守卫） */
const SELECTION_RANGE_RECT = { x: 40, y: 84, width: 380, height: 38 }

/** 同栏端点：A 行去首字起、C 行到栏名长度止；backwards=锚在 C、焦点在 A */
function selectColumn(spans: Map<string, Text>, side: Side, backwards = false): void {
  const sel = window.getSelection()!
  const first = spans.get(`${side} A`)!
  const last = spans.get(`${side} C`)!
  if (backwards) sel.setBaseAndExtent(last, side.length, first, 1)
  else sel.setBaseAndExtent(first, 1, last, side.length)
}

/** 归一化矩形换回 612×792 页的像素盒，与手算的项盒逐项比对 */
function expectPxRects(rects: AnnotationRect[], want: number[][]): void {
  expect(rects).toHaveLength(want.length)
  rects.forEach((rect, i) => {
    const box = [rect.x * 612, rect.y * 792, rect.w * 612, rect.h * 792]
    box.forEach((value, j) => expect(value).toBeCloseTo(want[i]![j]!, 3))
  })
}

const lastPending = (page: InterleavedPage) => page.pending.mock.calls.at(-1)?.[0]

/** 对照：健康交错页的同栏选文经真实 createEvaluate 落定为带分段的待确认锚 */
function expectSavableParts(page: InterleavedPage, side: Side): void {
  const quotes = side === 'LEFT' ? ['EFT A', 'LEFT B', 'LEFT'] : ['IGHT A', 'RIGHT B', 'RIGHT']
  selectColumn(page.spans, side)
  page.evaluate.full(true)
  expect(lastPending(page)?.anchor.multiAnchor?.parts.map((part) => part.quoteText)).toEqual(quotes)
  expect(toastSpy).not.toHaveBeenCalled()
}

/** 拖选快帧→停顿→松手：全程不给保存入口，拖选与停顿静默，松手恰提示一次；返回各帧绘制 */
function dragSettleRelease(page: InterleavedPage): Array<PaintSelection | null> {
  page.evaluate.visual()
  page.evaluate.full(false)
  expect(toastSpy).not.toHaveBeenCalled()
  page.evaluate.full(true)
  expect(toastSpy).toHaveBeenCalledTimes(1)
  const frames = page.paint.mock.calls.map(([frame]) => frame)
  expect(frames.length).toBeGreaterThan(0)
  expect(page.pending.mock.calls.length).toBeGreaterThan(0)
  expect(page.pending.mock.calls.every(([selection]) => selection === null)).toBe(true)
  return frames
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let rangeStub: { restore(): void } | null = null
let topic: SelectionTopicWorld | null = null
let onSaved: Mock<(annotation: Annotation) => void>

async function mountLayer(pageRoot: HTMLElement): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<SelectionLayer pageRoot={pageRoot} paperId="p-1" page={2} onSaved={onSaved} />)
  })
}

const toolbar = (): HTMLElement | null => host?.querySelector<HTMLElement>('[data-testid="selection-toolbar"]') ?? null
const paintBlocks = (pageRoot: HTMLElement): HTMLElement[] =>
  Array.from(pageRoot.querySelectorAll<HTMLElement>('[data-testid="selection-rect"]'))

/** 工具条动作按钮（图标+sr-only 文案）→ 保存链推进到提交 */
async function clickKind(label: string): Promise<void> {
  await act(async () => {
    const button = Array.from(toolbar()!.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === label)!
    button.click()
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  // S5 短路窗是模块级时刻戳：跨用例清理，防吞快帧
  clearAffinityShortcut()
  useReaderStore.setState(createReaderStoreInitialState())
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  rangeStub = stubRangeGBCR(() => SELECTION_RANGE_RECT)
  onSaved = vi.fn<(annotation: Annotation) => void>()
  window.getSelection()?.removeAllRanges()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  rangeStub?.restore()
  clearInterleavedPages()
  vi.restoreAllMocks()
  vi.useRealTimers()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (topic !== null) {
    topic = null
    teardownSelectionTopicWorld()
  }
})

describe('交错流分段落定（真实 createEvaluate）', () => {
  it.each(DIRECTIONS)('$side 栏$direction：拖选快帧只预览，停顿与松手落定为同栏分段锚', ({ side, backwards, want }) => {
    const page = makePage(true, { pageNo: 3 })
    selectColumn(page.spans, side, backwards)
    page.evaluate.visual()
    // 快帧：只画本栏三行的项几何，不出保存入口、不提示
    expect(page.paint.mock.calls.length).toBeGreaterThan(0)
    for (const [frame] of page.paint.mock.calls) expectPxRects(frame?.rects ?? [], want.rects)
    expect(page.pending.mock.calls.every(([selection]) => selection === null)).toBe(true)
    expect(toastSpy).not.toHaveBeenCalled()

    page.evaluate.full(false)
    const settled = lastPending(page)
    expect(settled, '停顿落定：待确认锚').toMatchObject({
      pageNo: 2,
      anchor: { start: want.start, end: want.end, quote: want.quote, prefix: want.prefix, suffix: want.suffix }
    })
    expect(settled?.anchor.multiAnchor, '逐段真实偏移、同栏原文与原始上下文').toStrictEqual(want.multiAnchor)
    expectPxRects(settled?.anchor.rects ?? [], want.rects)

    const settledCalls = page.pending.mock.calls.length
    page.evaluate.full(true)
    expect(page.pending.mock.calls.length, '松手重新落定工具条').toBeGreaterThan(settledCalls)
    expect(lastPending(page)?.anchor.multiAnchor, '松手落定').toStrictEqual(want.multiAnchor)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('同签名落定：快帧已画后停顿与松手不重复绘制，待确认锚仍带分段（工具条不丢锚）', () => {
    const page = makePage(true)
    selectColumn(page.spans, 'LEFT')
    page.evaluate.visual()
    const painted = page.paint.mock.calls.length
    expect(painted).toBeGreaterThan(0)
    const previewed = page.pending.mock.calls.length
    page.evaluate.full(false)
    expect(page.pending.mock.calls.length, '停顿更新工具条').toBeGreaterThan(previewed)
    expect(lastPending(page)?.anchor.multiAnchor).toStrictEqual(LEFT_PARTS.multiAnchor)
    const settled = page.pending.mock.calls.length
    page.evaluate.full(true)
    expect(page.pending.mock.calls.length, '松手更新工具条').toBeGreaterThan(settled)
    expect(lastPending(page)?.anchor.multiAnchor).toStrictEqual(LEFT_PARTS.multiAnchor)
    expect(page.paint.mock.calls.length, '同签名落定不重复绘制').toBe(painted)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('停顿出条后换选区再松手：按当前选区重算——连续选文不带上一笔的分段，再跨对栏又分段', () => {
    const page = makePage(true)
    const sel = window.getSelection()!
    selectColumn(page.spans, 'LEFT')
    page.evaluate.full(false)
    expect(lastPending(page)?.anchor.multiAnchor).toStrictEqual(LEFT_PARTS.multiAnchor)
    // 继续拖选：只选中「LEFT B」整行，两端之间没有对栏
    sel.setBaseAndExtent(page.spans.get('LEFT B')!, 0, page.spans.get('LEFT B')!, 6)
    page.evaluate.visual()
    page.evaluate.full(true)
    expect(lastPending(page)?.anchor).toMatchObject({
      start: 13, end: 19, quote: 'LEFT B', prefix: 'LEFT ARIGHT A', suffix: 'RIGHT BLEFT CRIGHT C'
    })
    expect(lastPending(page)?.anchor.multiAnchor).toBeUndefined()
    // 再拖到「LEFT C」：两端之间又夹入对栏「RIGHT B」
    sel.setBaseAndExtent(page.spans.get('LEFT B')!, 0, page.spans.get('LEFT C')!, 4)
    page.evaluate.full(true)
    expect(lastPending(page)?.anchor.multiAnchor).toStrictEqual({
      version: 1,
      parts: [
        { startOffset: 13, endOffset: 19, quoteText: 'LEFT B', prefixText: 'LEFT ARIGHT A', suffixText: 'RIGHT BLEFT CRIGHT C' },
        { startOffset: 26, endOffset: 30, quoteText: 'LEFT', prefixText: 'LEFT ARIGHT ALEFT BRIGHT B', suffixText: ' CRIGHT C' }
      ]
    })
  })

  it('无对栏不拆段：同一选文在按栏文字层是单段锚、在交错文字层是分段锚，都不拿首尾包围区间当引文', () => {
    const ordered = makePage(false)
    selectColumn(ordered.spans, 'LEFT')
    ordered.evaluate.full(true)
    const single = lastPending(ordered)?.anchor
    expect(single).toMatchObject({ start: 1, end: 16, quote: 'EFT ALEFT BLEFT', prefix: 'L', suffix: ' CRIGHT ARIGHT BRIGHT C' })
    expect(single?.multiAnchor).toBeUndefined()
    ordered.root.remove()

    const mixed = makePage(true, { pageNo: 2 })
    selectColumn(mixed.spans, 'LEFT')
    mixed.evaluate.full(true)
    const multi = lastPending(mixed)?.anchor
    expect(multi?.multiAnchor).toStrictEqual(LEFT_PARTS.multiAnchor)
    // 顶层引文=各段拼接，与按栏层的同一段原文逐字相同；起止取首段 [1,6)，不是含对栏的包围区间 [1,30)
    expect(multi?.quote).toBe(single?.quote)
    expect(multi?.end).toBe(6)
  })
})

describe('交错流分段保存（真实 SelectionLayer）', () => {
  it.each([
    ['highlight', '高亮'],
    ['underline', '下划线'],
    ['note', '备注']
  ])('%s：停顿出条、松手后保存，只提交一条带分段的标注', async (kind, label) => {
    const submitted = setupSelectionTopicWorld()
    topic = submitted
    const page = makePage(true, { pageNo: 3 })
    await mountLayer(page.root)
    selectColumn(page.spans, 'LEFT')
    document.dispatchEvent(new Event('selectionchange'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16)
    })
    const blocks = paintBlocks(page.root)
    expect(blocks).toHaveLength(3)
    for (const block of blocks) expect(parseFloat(block.style.left) + parseFloat(block.style.width)).toBeLessThan(50)
    expect(toolbar(), '快帧只预览不出条').toBeNull()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(toolbar(), '停顿出条').not.toBeNull()
    act(() => {
      document.dispatchEvent(new MouseEvent('mouseup'))
    })
    expect(toolbar(), '松手后工具条仍在').not.toBeNull()

    await clickKind(label)
    await vi.waitFor(() => expect(submitted.createInputs).toHaveLength(1))
    const input = submitted.createInputs[0] as AnnotationInput
    expect(input).toMatchObject({
      page: 2,
      kind,
      color: 'yellow',
      comment: '',
      startOffset: 1,
      endOffset: 6,
      quoteText: 'EFT ALEFT BLEFT',
      prefixText: 'L',
      suffixText: 'RIGHT ALEFT BRIGHT BLEFT CRIGHT '
    })
    expect(input.multiAnchor).toStrictEqual(LEFT_PARTS.multiAnchor)
    expect(input.rects.map((rect) => rect.page)).toEqual([2, 2, 2])
    expectPxRects(input.rects, LEFT_PARTS.rects)

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(onSaved.mock.calls[0]![0].kind).toBe(kind)
    expect(saveMock).not.toHaveBeenCalled()
    expect(toolbar(), '保存成功即清选区').toBeNull()
  })
})

describe('分段或几何不可靠时不给保存入口，也不画对栏', () => {
  // 对照页用页号 1；变体页用别的页号——页项注册表按页号登记，不给变体页沿用对照页的页项
  it('页项缺席、只剩 DOM 回退：拒存并提示', () => {
    expectSavableParts(makePage(true), 'LEFT')
    const page = makePage(true, { pageNo: 2, registry: null })
    selectColumn(page.spans, 'LEFT')
    expect(dragSettleRelease(page).every((frame) => frame === null)).toBe(true)
  })

  it('页项与文字层对账失败、只剩 DOM 回退：拒存并提示', () => {
    expectSavableParts(makePage(true), 'LEFT')
    const page = makePage(true, { pageNo: 2, registry: mismatchRegistry() })
    selectColumn(page.spans, 'LEFT')
    expect(dragSettleRelease(page).every((frame) => frame === null)).toBe(true)
  })

  it('选中段含越出页盒的项（几何异常）：同页另一栏可保存，本栏拒存并提示', () => {
    const page = makePage(true, { slots: overflowSlots() })
    expectSavableParts(page, 'RIGHT')
    // 同页对照已出条，仅统计接下来左栏这一笔的绘制和工具条。
    page.pending.mockClear()
    page.paint.mockClear()
    selectColumn(page.spans, 'LEFT')
    expect(dragSettleRelease(page).every((frame) => frame === null)).toBe(true)
  })

  it('某段只有空白标记、没有带字形的项：不给保存入口，已画的预览不落对栏', () => {
    expectSavableParts(makePage(true), 'LEFT')
    const page = makePage(true, { pageNo: 2, slots: blankLeadSlots() })
    window.getSelection()!.setBaseAndExtent(page.spans.get('blank-0')!, 0, page.spans.get('LEFT C')!, 4)
    for (const frame of dragSettleRelease(page)) {
      expect(frame === null || frame.rects.every((rect) => rect.x + rect.w < 0.5)).toBe(true)
    }
  })

  it.each(['LEFT C', 'RIGHT C'])('跨页：终点在下一页的 %s——不保存、全程不绘制，松手提示跨页', (end) => {
    expectSavableParts(makePage(true), 'LEFT')
    const first = makePage(true, { pageNo: 2 })
    const next = makePage(true, { pageNo: 3 })
    window.getSelection()!.setBaseAndExtent(first.spans.get('LEFT A')!, 1, next.spans.get(end)!, 1)
    expect(dragSettleRelease(first).every((frame) => frame === null)).toBe(true)
    expect(toastSpy).toHaveBeenCalledWith('选区跨页，不支持创建标注', 'info')
  })
})
