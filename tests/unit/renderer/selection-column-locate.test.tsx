// @vitest-environment jsdom
/** P4b③：页项到达前后可能复用同一批色块。核的是当前几何的阅读首块，
 *  不是任一同 ID 元素，也不是位置较高的右栏。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { annotationSchema, type Annotation } from '@shared/models/annotation'
import { locateAnchor, type LocateResult } from '../../../src/renderer/features/reader/anchors/anchor-locate'
import { usePageItemsStore } from '../../../src/renderer/features/reader/anchors/page-items.store'
import { beginPageText } from '../../../src/renderer/features/reader/interact/selection-page-context'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab, mkText, seedRegistry } from '../../utils/factories'
import { stubRangeGBCR } from '../../utils/geometry'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { blockBox } from './annotation-parts-fixture'
import { clearInterleavedPages, makePage } from './selection-interleaved-fixture'
import { columnSlots, crossRow, PAGE_H, PAGE_W } from './selection-column-geometry-fixture'

makeApiStub({ reader: { saveProgress: vi.fn(async () => ({ ok: true, data: null })) } })
const { scroll } = vi.hoisted(() => ({ scroll: vi.fn() }))
vi.mock('../../../src/renderer/features/reader/state/scroll-converge', () => ({ scrollIntoNearestScroller: scroll }))

const paperId = 'p-1'
let root: Root | undefined
let unbind: () => void
let range: ReturnType<typeof stubRangeGBCR>

beforeEach(() => {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.clearAllMocks()
  usePageItemsStore.getState().clear()
  range = stubRangeGBCR(() => ({ x: 40, y: 84, width: 380, height: 38 }))
  unbind = bindReaderEntryFixture({ activeFolderId: 'f', owns: (id, folder) => id === paperId && folder === 'f' })
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  unbind()
  useReaderStore.getState().close()
  range.restore()
  clearInterleavedPages()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function mount(state: 'ready' | 'pending' | 'empty' = 'ready') {
  const row = crossRow()
  const page = makePage(true, { slots: columnSlots(), registry: state === 'empty' ? null : undefined })
  const ready = state === 'pending' ? beginPageText(page.layer) : undefined
  const host = document.createElement('div')
  page.root.append(host)
  root = createRoot(host)
  const tab = makeTab(paperId, { instanceId: 'reader-1', folderId: 'f', annotations: [row], page: 4 })
  useReaderStore.setState({ activeId: paperId, order: [paperId], tabs: { [paperId]: tab } })
  const render = (rows: Annotation[]) => root!.render(
    <AnnotationLayer annotations={rows} page={0} pageRoot={page.root} onChanged={() => undefined} />
  )
  await act(async () => render([row]))
  const blocks = () => Array.from(page.root.querySelectorAll<HTMLElement>('[data-testid="annotation-rect"]'))
  const adds = blocks().map(block => vi.spyOn(block.classList, 'add'))
  const flashes = () => adds.map(add => add.mock.calls.some(args => args.includes('locate-flash')))
  const target = { paperId, annotationId: row.id, anchor: { ...row, anchorPage: row.page } }
  expect(page.layer.textContent).toBe('甲 丁乙戊丙')
  expect(blocks().length).toBe(3)
  return { ...page, ready, row, target, render, blocks, flashes }
}

type Scene = Awaited<ReturnType<typeof mount>>

async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

function noEffects(view: Scene) {
  expect(scroll.mock.calls.length).toBe(0)
  expect(view.flashes()).toEqual([false, false, false])
}

async function pageOnly(view: Scene, result: Promise<LocateResult>) {
  await tick(3200)
  expect(await result).toBe('page')
  expect(useReaderStore.getState().tabs[paperId]?.page).toBe(0)
  noEffects(view)
}

async function precise(view: Scene, result: Promise<LocateResult>) {
  await tick(3200)
  expect(await result).toBe('exact')
  const blocks = view.blocks()
  expect(blocks.map(b => b.dataset.source)).toEqual(['item', 'item', 'item'])
  const left = blockBox(blocks[0]!)
  const right = blockBox(blocks[2]!)
  expect(left.left * PAGE_W / 100).toBeCloseTo(40, 3)
  expect(left.top * PAGE_H / 100).toBeCloseTo(110, 3)
  expect(right.left * PAGE_W / 100).toBeCloseTo(320, 3)
  expect(right.top * PAGE_H / 100).toBeCloseTo(82, 3)
  expect(scroll.mock.calls.length).toBe(1)
  expect(scroll.mock.calls[0]?.[0] === blocks[0]).toBe(true)
  expect(scroll.mock.calls[0]?.[1]).toBe('center')
  expect(view.flashes()).toEqual([true, false, false])
  expect(useReaderStore.getState().tabs[paperId]?.page).toBe(0)
}

it('同一页的完整分栏几何：无 ID、同 ID 异段都只到页；原锚只居中闪烁左下阅读首块', async () => {
  const v = await mount()
  expect(v.blocks()[0]?.dataset.source).toBe('item')
  await pageOnly(v, locateAnchor({ paperId, anchor: v.target.anchor }))
  // 中段上下文缩短后仍匹配原页，顶层引文和其他段完全相同，但不是原记录的锚。
  const other = annotationSchema.parse(v.row)
  other.multiAnchor!.parts[1]!.prefixText = '戊'
  await pageOnly(v, locateAnchor({ ...v.target, anchor: { ...other, anchorPage: 0 } }))
  expect(toastStoreSpy.mock.calls.length).toBe(0)
  await precise(v, locateAnchor(v.target))
})

it('等待页项：同 ID 存量色块不能提前命中，条目到达后回到阅读首块', async () => {
  const v = await mount('empty')
  const pending = locateAnchor(v.target)
  await tick(150)
  noEffects(v)
  await act(async () => seedRegistry(1, mkText(columnSlots().map(slot => slot.item))))
  await precise(v, pending)
})

it('文字已填但渲染未完成：不提前定位；完成后不再写 DOM 也能回查', async () => {
  const v = await mount('pending')
  const pending = locateAnchor(v.target)
  await tick(150)
  noEffects(v)
  v.ready!()
  await tick(50)
  await precise(v, pending)
})

it.each(['缺右栏项盒', '页项与文字不符', '删除标注'] as const)('等待时%s：旧层完成回调不再授权居中和闪烁', async change => {
  const v = await mount('pending')
  let finished = false
  const pending = locateAnchor(v.target).then(result => { finished = true; return result })
  await tick(150)
  expect.soft(finished).toBe(false)
  noEffects(v)
  await act(async () => {
    if (change === '删除标注') {
      const tab = useReaderStore.getState().tabs[paperId]!
      useReaderStore.setState({ tabs: { [paperId]: { ...tab, annotations: [] } } })
      v.render([])
    } else {
      const slots = columnSlots(change === '缺右栏项盒' ? { zeroRight: true } : { middleWrong: true })
      seedRegistry(1, mkText(slots.map(slot => slot.item)))
      beginPageText(v.layer)()
    }
    v.ready!()
  })
  expect(v.blocks().some(block => block.dataset.source === 'item')).toBe(false)
  await pageOnly(v, pending)
})

it('核实后、居中前回收页项：复用同一首块的存量回退不能闪烁', async () => {
  const v = await mount()
  const first = v.blocks()[0]!
  expect(first.dataset.source).toBe('item')
  // 已核准的图侧跳转可直接核文。等待核验结果返回时回收页项，目标签和记录仍在。
  const pending = locateAnchor({ ...v.target, current: () => true })
  act(() => usePageItemsStore.getState().drop(1))
  expect(v.blocks()[0] === first).toBe(true)
  expect(first.dataset.source).toBeUndefined()
  await pageOnly(v, pending)
})

it('同页重绘后中段失配：不沿用刚才精确回查过的同 ID 色块', async () => {
  const v = await mount()
  await precise(v, locateAnchor(v.target))
  vi.clearAllMocks()
  await act(async () => {
    v.spans.get('丙')!.data = 'X'
    seedRegistry(1, mkText(columnSlots({ middleWrong: true }).map(slot => slot.item)))
  })
  expect(v.layer.textContent).toBe('甲 丁乙戊X')
  expect(v.blocks().some(block => block.dataset.source === 'item')).toBe(false)
  await pageOnly(v, locateAnchor(v.target))
})
