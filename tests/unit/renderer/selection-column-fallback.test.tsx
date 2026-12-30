// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { annotationSchema, type Annotation } from '../../../src/shared/models/annotation'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { locateAnchor } from '../../../src/renderer/features/reader/anchors/anchor-locate'
import { usePageItemsStore } from '../../../src/renderer/features/reader/anchors/page-items.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { adjacentColumnInput, columnInput } from '../../utils/annotation-column'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { blockBox, entryOf, mountPageRoot, multiRow } from './annotation-parts-fixture'

const { scroll } = vi.hoisted(() => ({ scroll: vi.fn() }))
vi.mock('../../../src/renderer/features/reader/state/scroll-converge', () => ({ scrollIntoNearestScroller: scroll }))
makeApiStub({ reader: { saveProgress: vi.fn(async () => ({ ok: true, data: null })) } })

const paperId = 'p-1'
const text = '左甲右甲左乙右乙'
let root: Root | undefined
let unbind: () => void

beforeEach(() => {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.clearAllMocks()
  usePageItemsStore.getState().clear()
  unbind = bindReaderEntryFixture({ activeFolderId: 'f', owns: (id, folder) => id === paperId && folder === 'f' })
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  unbind()
  useReaderStore.getState().close()
  usePageItemsStore.getState().clear()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function show(input = columnInput(), kind: Annotation['kind'] = 'highlight', source = text) {
  const page = mountPageRoot(source)
  const host = document.createElement('div')
  page.append(host)
  root = createRoot(host)
  const row = annotationSchema.parse({ ...multiRow('cross', paperId), ...input, kind })
  useReaderStore.setState({
    activeId: paperId, order: [paperId],
    tabs: { [paperId]: makeTab(paperId, { instanceId: 'instance-p-1', folderId: 'f', annotations: [row], page: 4 }) }
  })
  await act(async () => {
    root!.render(<AnnotationLayer annotations={[row]} page={0} pageRoot={page} onChanged={() => undefined} />)
  })
  const blocks = Array.from(page.querySelectorAll<HTMLElement>('[data-annotation-id="cross"]'))
  expect(page.querySelector('.textLayer')?.textContent).toBe(source)
  expect(blocks[0]?.getAttribute('aria-label')).toBe(`标注：${input.quoteText}`)
  return { row, blocks }
}

it('缺页项时紧邻的两栏存量高亮不并成一块，按矩形自身边界显示', async () => {
  const input = columnInput()
  input.rects = [0.38, 0.482].map(x => ({ page: 0, x, y: 0.25, w: 0.1, h: 0.02 }))
  const { blocks } = await show(input)
  expect(blocks.length).toBe(2)
  for (const [i, block] of blocks.entries()) {
    expect(block.dataset.source).not.toBe('item')
    const box = blockBox(block)
    expect(box.left).toBeCloseTo(i === 0 ? 38 : 48.2, 4)
    expect(box.width).toBeCloseTo(10, 4)
    expect(box.top).toBeCloseTo(25, 4)
    expect(box.height).toBeCloseTo(2, 4)
  }
})

it('缺页项时存量下划线按阅读序贴各自下沿，不按高度重排或分数收边', async () => {
  const { blocks } = await show(columnInput(), 'underline')
  expect(blocks.map(block => [block.style.left, block.style.top, block.style.height])).toEqual([
    ['10%', 'calc(82% - 2px)', '2px'], ['60%', 'calc(12% - 2px)', '2px']
  ])
})

it.each(['缺页项', '页项和文字层不符', '右栏无有效盒'])('%s：原文和 ID 相符仍只到页，不居中也不闪烁', async reason => {
  const adjacent = reason === '右栏无有效盒'
  const source = adjacent ? '左甲左乙右甲右乙' : text
  if (adjacent) {
    // 右甲从偏移 4 开始。左栏有盒，旧的首尾一次求解仍能返回部分矩形。
    const entry = entryOf(source)
    for (const item of entry.text.items.slice(4)) item.width = 0
    usePageItemsStore.getState().setEntry(entry)
  } else if (reason === '页项和文字层不符') {
    usePageItemsStore.getState().setEntry(entryOf('左甲右甲错乙右乙'))
  }
  const { row, blocks } = await show(adjacent ? adjacentColumnInput() : columnInput(), 'highlight', source)
  expect.soft(blocks.map(block => block.style.left)).toEqual(['10%', '60%'])
  expect.soft(blocks.some(block => block.dataset.source === 'item')).toBe(false)
  const adds = blocks.map(block => vi.spyOn(block.classList, 'add'))
  const pending = locateAnchor({ paperId, annotationId: row.id, anchor: { ...row, anchorPage: row.page } })
  await act(async () => { await vi.advanceTimersByTimeAsync(3200) })
  const result = await pending
  expect(useReaderStore.getState().tabs[paperId]?.page).toBe(row.page)
  expect.soft(result).toBe('page')
  expect.soft(scroll.mock.calls.length).toBe(0)
  for (const add of adds) expect.soft(add).not.toHaveBeenCalledWith('locate-flash')
})
