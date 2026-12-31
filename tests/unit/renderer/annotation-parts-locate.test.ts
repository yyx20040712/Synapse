// @vitest-environment jsdom
/**
 * 多段标注回跳（INV-20 单入口 locateAnchor 的多段分支）与总线消费透传。
 *
 * 锁点（页面文字见 annotation-parts-fixture.ts）：
 * - 各段在原偏移处核对通过才可能精确回跳：同页没有拼接后的连续引文「甲乙丙」时，
 *   仍 exact 并滚动、闪烁本标注色块；
 * - 任一段失配而同页恰有连续同文：只到页，不闪不滚，提示锚定失效——拼接引文
 *   不得造成假命中；
 * - 带 ID 还须与当前标注的分段一致、目标页内有本标注色块，否则只到页不闪；
 * - 不带 ID（已删历史的锚）：各段原位通过也只到页，不闪，不提示锚定失效。
 * 返回值只用于区分是否精确（生产无消费方）；到位、闪烁与提示看页码、替身调用和 toast。
 * 闪烁经 scroll-converge 替身观察（anchor-locate.test 同口径）。验证失败的实现会
 * 轮询到 3 秒超时，runLocate 统一把计时推进过超时点再取结果。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastStoreSpy as toastSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { openFromBus } from '../../../src/renderer/features/reader/anchors/open-paper-anchor'
import { locateAnchor, type LocateResult } from '../../../src/renderer/features/reader/anchors/anchor-locate'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  MISMATCH_PAGES, MULTI_ANCHOR, SOURCE_TEXT, WITH_TAIL,
  mountBlock, mountPageRoot, multiRow, rowWithLastPartOnTail, singleRowOnTail
} from './annotation-parts-fixture'

makeApiStub({ reader: {
  open: vi.fn(), listAnnotations: vi.fn(async () => ({ ok: true, data: [] })),
  saveProgress: vi.fn(async () => ({ ok: true, data: null }))
} })
const { scrollerMock } = vi.hoisted(() => ({ scrollerMock: vi.fn() }))
vi.mock('../../../src/renderer/features/reader/state/scroll-converge', () => ({
  scrollIntoNearestScroller: scrollerMock
}))

const PAPER = 'p-1'
let unbind: () => void

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null, noteHighlight: null })
  unbind = bindReaderEntryFixture({
    activeFolderId: 'f',
    owns: (id, folder) => id === PAPER && folder === 'f'
  })
})

afterEach(() => {
  unbind()
  useReaderStore.getState().close()
  document.body.replaceChildren()
  vi.useRealTimers()
})

function openPaper(annotations = [multiRow('m1', PAPER)], page = 0): void {
  useReaderStore.setState({
    tabs: { [PAPER]: makeTab(PAPER, { instanceId: 'instance-p-1', folderId: 'f', annotations, page }) },
    order: [PAPER],
    activeId: PAPER
  })
}

async function runLocate(pending: Promise<LocateResult>): Promise<LocateResult> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3200)
  })
  return pending
}

describe('多段标注回跳（locateAnchor）', () => {
  it('各段原位核对通过（同页没有拼接后的连续引文）：exact，滚动并闪烁本标注色块', async () => {
    openPaper()
    const pageRoot = mountPageRoot(SOURCE_TEXT)
    const block = mountBlock(pageRoot, 'm1')
    const result = await runLocate(locateAnchor({ paperId: PAPER, annotationId: 'm1', anchor: MULTI_ANCHOR }))
    expect(result).toBe('exact')
    expect(scrollerMock).toHaveBeenCalledWith(block, 'center')
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it.each(MISMATCH_PAGES)('某段失配（%s）而同页恰有连续同文：只到页，不闪不滚，提示锚定失效', async (_label, text) => {
    openPaper([multiRow('m1', PAPER)], 4)
    const pageRoot = mountPageRoot(text)
    mountBlock(pageRoot, 'm1')
    const result = await runLocate(locateAnchor({ paperId: PAPER, annotationId: 'm1', anchor: MULTI_ANCHOR }))
    expect(result).not.toBe('exact')
    expect(useReaderStore.getState().tabs[PAPER]?.page).toBe(0)
    expect(scrollerMock).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('锚定失效，已定位到所在页', 'info')
  })

  it('RW3 只有中段引文失配，首尾和上下文仍吻合：只到页，不滚动或闪烁', async () => {
    // 隔开完整的 32 字上下文窗口，避免首尾段也能察觉中段的变化。
    const gap = '隔'.repeat(32)
    const step = gap.length + 1
    const row = multiRow('m1', PAPER)
    row.suffixText = gap
    row.multiAnchor = {
      version: 1,
      parts: [
        { startOffset: 0, endOffset: 1, quoteText: '甲', prefixText: '', suffixText: gap },
        { startOffset: step, endOffset: step + 1, quoteText: '乙', prefixText: gap, suffixText: gap },
        { startOffset: 2 * step, endOffset: 2 * step + 1, quoteText: '丙', prefixText: gap, suffixText: '甲乙丙' }
      ]
    }
    openPaper([row], 4)
    const anchor = { ...MULTI_ANCHOR, suffixText: gap, multiAnchor: row.multiAnchor }
    const root = mountPageRoot(`甲${gap}Z${gap}丙甲乙丙`)
    const block = mountBlock(root, row.id)
    // runLocate 会推进到闪烁结束之后，直接观察有没有添加过该类。
    const add = vi.spyOn(block.classList, 'add')
    const result = await runLocate(locateAnchor({ paperId: PAPER, annotationId: row.id, anchor }))
    expect(result).toBe('page')
    expect(useReaderStore.getState().tabs[PAPER]?.page).toBe(0)
    expect(scrollerMock).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalledWith('locate-flash')
    expect(toastSpy).toHaveBeenCalledWith('锚定失效，已定位到所在页', 'info')
  })

  it('已删历史的锚不带 ID：各段原位通过也只到页，不闪，不提示锚定失效', async () => {
    openPaper([])
    mountPageRoot(SOURCE_TEXT, 2)
    const result = await runLocate(locateAnchor({ paperId: PAPER, anchor: { ...MULTI_ANCHOR, anchorPage: 1 } }))
    expect(result).not.toBe('exact')
    expect(useReaderStore.getState().tabs[PAPER]?.page).toBe(1)
    expect(scrollerMock).not.toHaveBeenCalled()
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it.each([
    { label: '当前行已换成单段连续引文', row: singleRowOnTail('m1', PAPER) },
    { label: '当前行只有末段不同（首段与顶层引文相同）', row: rowWithLastPartOnTail() }
  ])('有 ID 但锚与当前标注分段不一致（$label）：只到页，不闪', async ({ row }) => {
    openPaper([row], 4)
    const pageRoot = mountPageRoot(WITH_TAIL)
    mountBlock(pageRoot, 'm1')
    const result = await runLocate(locateAnchor({ paperId: PAPER, annotationId: 'm1', anchor: MULTI_ANCHOR }))
    expect(result).not.toBe('exact')
    expect(useReaderStore.getState().tabs[PAPER]?.page).toBe(0)
    expect(scrollerMock).not.toHaveBeenCalled()
  })

  it('有 ID、分段一致，但目标页内没有本标注的色块（只有别的标注色块）：只到页，不闪', async () => {
    openPaper([multiRow('m1', PAPER)], 4)
    const pageRoot = mountPageRoot(WITH_TAIL)
    mountBlock(pageRoot, 'other')
    const result = await runLocate(locateAnchor({ paperId: PAPER, annotationId: 'm1', anchor: MULTI_ANCHOR }))
    expect(result).not.toBe('exact')
    expect(useReaderStore.getState().tabs[PAPER]?.page).toBe(0)
    expect(scrollerMock).not.toHaveBeenCalled()
  })

  it('总线消费（openFromBus）透传各段：同页没有拼接后的连续引文也精确回跳', async () => {
    openPaper()
    const pageRoot = mountPageRoot(SOURCE_TEXT)
    const block = mountBlock(pageRoot, 'm1')
    const pending = openFromBus({ paperId: PAPER, anchor: { ...MULTI_ANCHOR, annotationId: 'm1' } })
    if (pending === undefined) throw new Error('带锚请求未进入定位')
    expect(await runLocate(pending)).toBe('exact')
    expect(scrollerMock).toHaveBeenCalledWith(block, 'center')
  })
})
