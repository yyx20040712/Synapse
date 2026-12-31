// @vitest-environment jsdom
/** P1：实际页列、画布、文字层和选区读取口。只在 PDF.js 边界控制画布取文、
 *  文字层完成的先后；文字 span 由 PDF.js 本身写入，不伪造组件回报或回收。 */
import { TextLayer as PdfJsTextLayer } from 'pdfjs-dist'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeAnnotation, makeTab, mkItem, mkText } from '../../utils/factories'
import { domRect, stubRangeGBCR } from '../../utils/geometry'
import { usePageItemsStore } from '../../../src/renderer/features/reader/anchors/page-items.store'
import { createEvaluate } from '../../../src/renderer/features/reader/interact/selection-evaluate'
import { readPageLayout } from '../../../src/renderer/features/reader/interact/selection-page-layout'
import type { PDFDocumentProxy } from '../../../src/renderer/features/reader/state/PdfDocProvider'
import { createReaderStoreInitialState, useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { PagesOverlay } from '../../../src/renderer/features/reader/view/PagesOverlay'

function gate() {
  let finish!: () => void
  const promise = new Promise<void>(resolve => { finish = resolve })
  return { promise, finish }
}

const textRenders: ReturnType<typeof gate>[] = []
let nextCanvas: ReturnType<typeof gate> | undefined
let showOnly: (no: number) => void
let root: Root
let host: HTMLDivElement
let range: ReturnType<typeof stubRangeGBCR>
let top: number
const note = makeAnnotation('原批注')

function makeDocument(text: string, numPages = 1): PDFDocumentProxy {
  return {
    numPages,
    getPage: async (no: number) => ({
      rotate: 0, view: [0, 0, 612, 792],
      getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
      getTextContent: async () => {
        if (no !== 1) return mkText([])
        const barrier = nextCanvas
        nextCanvas = undefined
        await barrier?.promise
        return mkText([mkItem(text, 72, 700)])
      }
    })
  } as unknown as PDFDocumentProxy
}

// ReaderPageView 以阅读实例为 PdfDocProvider 的 key；这里直接在它的子树上复现相同的挂载边界。
async function show(doc: PDFDocumentProxy, zoom = 1, instanceId = 'tab-a', fileUrl = 'app-file://a'): Promise<void> {
  await act(async () => {
    const tab = makeTab(note.paperId, { instanceId, fileUrl, zoom, annotations: [note] })
    useReaderStore.setState({ tabs: { [tab.paperId]: tab }, activeId: tab.paperId })
    root.render(<PagesOverlay key={instanceId} doc={doc} fileUrl={fileUrl} totalPages={doc.numPages}
      zoom={zoom} annotations={tab.annotations} scrollContainerRef={{ current: host }} scrollRequest={null}
      onReady={() => undefined} onError={msg => { throw new Error(msg) }} />)
  })
}

function layer(): HTMLElement {
  const current = host.querySelector<HTMLElement>('[data-page-root="1"] .textLayer')
  if (!current) throw new Error('第 1 页尚未挂载文字层')
  return current
}

async function finish(barrier: ReturnType<typeof gate>): Promise<void> {
  await act(async () => { barrier.finish() })
}

/** 用实际的快帧和落定入口区分“已经有可量测的 span”和“可以选字并保存”。 */
function selectText() {
  const text = layer().querySelector('span')!.firstChild as Text
  window.getSelection()!.setBaseAndExtent(text, 0, text, text.length)
  let painted = false
  let quote: string | null = null
  const handle = createEvaluate({
    pageRoot: host, paperId: note.paperId,
    setPaint: value => { painted = value !== null },
    setPending: value => { quote = value?.anchor.quote ?? null }
  })
  return (fromMouseUp: boolean) => {
    handle.visual()
    const preview = painted
    handle.full(fromMouseUp)
    return { preview, painted, quote }
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: IntersectionObserverCallback) {
      showOnly = no => {
        const entries = [...host.querySelectorAll<HTMLElement>('[data-page-box]')].map(target => ({
          target, isIntersecting: Number(target.dataset.pageBox) === no
        }))
        cb(entries as unknown as IntersectionObserverEntry[], this as unknown as IntersectionObserver)
      }
    }
    observe(): void {}
    disconnect(): void {}
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    canvas: {}, font: '', measureText: () => ({ width: 10, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: -2 })
  } as unknown as CanvasRenderingContext2D)
  top = 30
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.isConnected) return domRect(0, 0, 0, 0)
    if (this.matches('.textLayer span')) return domRect(72, top + 84, 100, 10)
    return domRect(0, top, parseFloat(this.style.width) || 612, parseFloat(this.style.height) || 792)
  })
  range = stubRangeGBCR(() => domRect(72, top + 84, 100, 10))
  const render = PdfJsTextLayer.prototype.render
  vi.spyOn(PdfJsTextLayer.prototype, 'render').mockImplementation(async function (this: PdfJsTextLayer) {
    const barrier = gate()
    textRenders.push(barrier)
    await render.call(this)
    await barrier.promise
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  window.getSelection()?.removeAllRanges()
  for (const barrier of textRenders.splice(0)) barrier.finish()
  nextCanvas = undefined
  range.restore()
  useReaderStore.setState(createReaderStoreInitialState())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('P1 选区页身份与文字层就绪', () => {
  it('画布已回报且 span 已写入，须等本次文字层完成才读版面；纯滚动复用同一版面', async () => {
    await show(makeDocument('当前原文'))
    expect(usePageItemsStore.getState().pages[1]?.text.items[0]?.str).toBe('当前原文')
    expect(layer().textContent).toBe('当前原文')
    expect(readPageLayout(layer()) === null).toBe(true)
    await finish(textRenders[0]!)
    const reading = readPageLayout(layer())
    expect(reading?.items[0]?.text.data).toBe('当前原文')
    top -= 50
    expect(readPageLayout(layer()) === reading).toBe(true)
  })

  it('文字层完成前快帧和松手均不取项几何；完成后才可绘制并给出同页原文', async () => {
    await show(makeDocument('选区原文'))
    const evaluate = selectText()
    expect(evaluate(true)).toEqual({ preview: false, painted: false, quote: null })
    await finish(textRenders[0]!)
    // 不改选区、不换评估器：上一轮未就绪不能吸收就绪后的快帧与停顿。
    expect(evaluate(false)).toEqual({ preview: true, painted: true, quote: '选区原文' })
    expect(evaluate(true)).toEqual({ preview: true, painted: true, quote: '选区原文' })
  })

  it('快速缩放后不把旧项和旧盒交给新比例；画布晚回不替换新条目，原批注编辑器仍在', async () => {
    const doc = makeDocument('缩放原文')
    await show(doc)
    await finish(textRenders[0]!)
    const old = readPageLayout(layer())
    expect(old?.items[0]?.text.data).toBe('缩放原文')
    act(() => host.querySelector<HTMLElement>('[data-testid="annotation-rect"]')!.click())
    act(() => [...host.querySelectorAll('button')].find(el => el.textContent === '添加笔记')!.click())
    const editor = host.querySelector('textarea')
    expect(editor?.value).toBe('原批注')
    const late = gate()
    nextCanvas = late
    await show(doc, 2)
    expect(host.querySelector('.textLayer')?.textContent ?? '').toBe('')
    expect(usePageItemsStore.getState().pages[1] === undefined).toBe(true)
    expect(textRenders.length).toBe(1)
    expect(host.querySelector('textarea') === editor).toBe(true)
    await show(doc, 1.5)
    const current = usePageItemsStore.getState().pages[1]
    expect(current?.box.w).toBe(918)
    expect(layer().style.width).toBe('918px')
    await finish(textRenders.at(-1)!)
    const fresh = readPageLayout(layer())
    expect(fresh?.items[0]?.text.data).toBe('缩放原文')
    expect(fresh !== old).toBe(true)
    await finish(late)
    expect(usePageItemsStore.getState().pages[1] === current).toBe(true)
    expect(readPageLayout(layer()) === fresh).toBe(true)
    expect(host.querySelector('textarea') === editor).toBe(true)
  })

  it.each(['换篇', '同篇重开', '页回收重挂', '缩放重建'])('%s后同页号的旧文字层完成不能放行本次候选', async change => {
    const first = makeDocument('同页文字', change === '页回收重挂' ? 5 : 1)
    await show(first)
    const oldEntry = usePageItemsStore.getState().pages[1]
    const previous = textRenders[0]!
    if (change === '页回收重挂') {
      await act(async () => showOnly(5))
      expect(usePageItemsStore.getState().pages[1] === undefined).toBe(true)
      await act(async () => showOnly(1))
    } else if (change === '缩放重建') {
      await show(first, 1.5)
    } else if (change === '换篇') {
      await show(makeDocument('另篇文字'), 1, 'tab-b', 'app-file://b')
    } else {
      await show(first, 1, 'tab-b')
    }
    const current = textRenders.at(-1)!
    expect(current !== previous).toBe(true)
    expect(usePageItemsStore.getState().pages[1] !== oldEntry).toBe(true)
    await finish(previous)
    expect(readPageLayout(layer()) === null).toBe(true)
    await finish(current)
    expect(readPageLayout(layer())?.items[0]?.text.data).toBe(change === '换篇' ? '另篇文字' : '同页文字')
  })
})
