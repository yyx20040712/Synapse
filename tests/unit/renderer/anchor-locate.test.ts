// @vitest-environment jsdom
/**
 * [SR2-C-05] anchor-locate —— N1 锚点定位服务锁定测试（INV-20 三层防线单入口）。
 * 覆盖：S1 已开同页 exact 快路径/S2 已开跨页（setPage→文本层就绪→验证）/
 * S3 verifyQuote 失败→page 降级+提示/S4 篇级 paper/S5 未开 opening 全链/
 * S6 opening 超时降级/S7 打开失败（error）作废无提示/S8 并发后到胜（序号守卫）/
 * S9 opening 中被关（seen→absent）作废无提示（票面 S6 行两形态）。
 * F-05 增补：exact 层滚动副作用改走 scrollIntoNearestScroller(el,'center')
 * （单容器收敛，INV-34）——桩=模块 mock，断言调用形（目标元素, 'center'）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastStoreSpy as toastSpy } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab as seedTab } from '../../utils/factories'
import { deferred } from '../../utils/reader-note-raw-gates'
import { bindReaderEntryFixture } from './reader-entry-fixture'
import { openFromBus } from '../../../src/renderer/features/reader/anchors/open-paper-anchor'
import { locateAnchor, LOCATE_OPEN_TIMEOUT_MS } from '../../../src/renderer/features/reader/anchors/anchor-locate'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { OPEN_PAPER_EVENT, requestOpenPaperAnchored, takePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'
import { guardedDescribe } from '../../utils/guard'

const api = makeApiStub({ reader: {
  open: vi.fn(), listAnnotations: vi.fn(async () => ({ ok: true, data: [] })),
  saveProgress: vi.fn(async () => ({ ok: true, data: null }))
} })
const makeTab = (id: string, patch: Parameters<typeof seedTab>[1] = {}) =>
  seedTab(id, { instanceId: `instance-${id}`, folderId: 'f', ...patch })
let unbind: () => void
const { scrollerMock } = vi.hoisted(() => ({ scrollerMock: vi.fn() }))
// F-05：flashElement 滚动副作用替身（数学在 scroll-converge.test 锚定）
vi.mock('../../../src/renderer/features/reader/state/scroll-converge', () => ({
  scrollIntoNearestScroller: scrollerMock
}))

/** 构造页根+文本层（单页视图：document 内唯一 .textLayer——与 ReaderPage 结构同型） */
function mountTextLayer(text: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = `<div class="textLayer"><span>${text}</span></div>`
  document.body.appendChild(root)
  return root
}

/** 目标锚元素（AnnotationLayer rect 的替身——data-annotation-id 锚定） */
function mountAnchorEl(id: string): HTMLElement {
  const el = document.createElement('div')
  el.setAttribute('data-annotation-id', id)
  document.body.appendChild(el)
  return el
}

const anchorOf = (quote: string, page: number) => ({
  quoteText: quote,
  prefixText: '',
  suffixText: '',
  anchorPage: page
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null, noteHighlight: null })
  unbind = bindReaderEntryFixture({
    activeFolderId: 'f',
    owns: (id, folder) => folder === 'f' && ['p-1', 'p-7', 'p-x', 'p-9'].includes(id)
  })
})

afterEach(() => {
  unbind()
  useReaderStore.getState().close()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

guardedDescribe('SR2-C-05', 'anchor-locate —— INV-20 三层防线', () => {
  it('S1 已开同页：verifyQuote 成功→exact（滚动+闪烁类）', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    mountTextLayer('Hello locate world')
    const el = mountAnchorEl('a-1')
    const r = await locateAnchor({ paperId: 'p-1', annotationId: 'a-1', anchor: anchorOf('locate', 0) })
    expect(r).toBe('exact')
    expect(scrollerMock).toHaveBeenCalledWith(el, 'center')
    expect(el.classList.contains('locate-flash')).toBe(true)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('UI04 单字符按本篇本页的标注和原偏移回查，不跳到别处的相同变量', async () => {
    const note = {
      ...makeAnnotation(), id: 'q2', paperId: 'p-1', page: 1, quoteText: 'Q',
      prefixText: 'Q/A=', suffixText: '/B', startOffset: 4, endOffset: 5
    }
    const tab = makeTab('p-1', { annotations: [note] })
    useReaderStore.setState({ tabs: { 'p-1': tab }, order: ['p-1'], activeId: 'p-1' })
    const page = mountTextLayer('Q/A=Q/B')
    page.dataset.pageRoot = '2'
    const target = mountAnchorEl(note.id)
    page.append(target)
    const anchor = { ...anchorOf('Q', 1), startOffset: 4, prefixText: 'Q/A=', suffixText: '/B' }
    const locate = (id: string, startOffset = 4) =>
      locateAnchor({ paperId: 'p-1', annotationId: id, anchor: { ...anchor, startOffset } })
    expect(await locate('q2')).toBe('exact')
    expect(scrollerMock.mock.calls[0]?.[0] === target).toBe(true)
    expect(target.classList.contains('locate-flash')).toBe(true)
    expect(await locate('other')).not.toBe('exact')
    expect(await locate('q2', 0)).not.toBe('exact')
    const otherPage = mountTextLayer('Q/A=Q/B')
    otherPage.dataset.pageRoot = '1'
    otherPage.append(target)
    const pending = locate('q2')
    await vi.advanceTimersByTimeAsync(3200)
    expect(await pending).not.toBe('exact')
    page.append(target)
    page.querySelector('span')!.textContent = 'Q/A=X/B'
    const moved = locate('q2')
    await vi.advanceTimersByTimeAsync(3200)
    expect(await moved).not.toBe('exact')
    expect(scrollerMock).toHaveBeenCalledTimes(1)
  })

  it('S2 已开跨页：setPage(annotation.page)→文本层就绪→exact', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    mountTextLayer('target quote here')
    mountAnchorEl('a-2')
    const r = await locateAnchor({ paperId: 'p-1', annotationId: 'a-2', anchor: anchorOf('target quote', 3) })
    expect(r).toBe('exact')
    expect(useReaderStore.getState().tabs['p-1']?.page).toBe(3)
  })

  it('S3 verifyQuote 失败：page 降级（停留该页+toast 锚定失效提示）', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    mountTextLayer('completely different text')
    const p = locateAnchor({ paperId: 'p-1', anchor: anchorOf('gone quote', 5) })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200)
    })
    const r = await p
    expect(r).toBe('page')
    expect(useReaderStore.getState().tabs['p-1']?.page).toBe(5)
    expect(toastSpy).toHaveBeenCalledWith('锚定失效，已定位到所在页', 'info')
    expect(scrollerMock).not.toHaveBeenCalled()
  })

  it('S4 篇级（anchor=null）：paper（回开篇）', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1', { page: 4 }) }, order: ['p-1'], activeId: 'p-1' })
    const r = await locateAnchor({ paperId: 'p-1', anchor: null })
    expect(r).toBe('paper')
    expect(useReaderStore.getState().tabs['p-1']?.page).toBe(0)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('S5 未开：requestOpenPaper（总线事件）→等 ready→activating→exact 全链', async () => {
    mountTextLayer('cross view quote')
    const el5 = mountAnchorEl('a-5')
    const events: string[] = []
    const gate = deferred()
    api.reader.open.mockImplementationOnce(async () => {
      await gate.promise
      return { ok: true, data: { fileUrl: 'app-file://p-9', fileName: '9.pdf', title: '九', lastReadPage: 4 } }
    })
    const collect = (e: Event) => { events.push((e as CustomEvent).detail.paperId) }
    window.addEventListener(OPEN_PAPER_EVENT, collect)
    requestOpenPaperAnchored({ paperId: 'p-9', anchor: { ...anchorOf('cross view', 0), annotationId: 'a-5' } }, 'f')
    const req = takePendingOpenPaper()
    if (!req) throw new Error('未收到已核准的跨页请求')
    const p = openFromBus(req)
    await vi.advanceTimersByTimeAsync(60)
    expect(useReaderStore.getState().tabs['p-9']?.status).toBe('loading')
    expect(scrollerMock).not.toHaveBeenCalled()
    gate.release()
    await vi.advanceTimersByTimeAsync(200)
    const r = await p
    window.removeEventListener(OPEN_PAPER_EVENT, collect)
    expect(api.reader.open.mock.calls).toEqual([[{ paperId: 'p-9' }]])
    expect(useReaderStore.getState().activeId).toBe('p-9')
    expect(useReaderStore.getState().tabs['p-9']?.page).toBe(0)
    expect(events).toEqual(['p-9'])
    expect(r).toBe('exact')
    expect(scrollerMock).toHaveBeenCalledWith(el5, 'center')
  })

  async function pendingLocate(id: string, quote: string, page: number) {
    const loading = makeTab(id, { status: 'loading' })
    useReaderStore.setState({ activeId: id, order: [id], tabs: { [id]: loading } })
    let done = false
    const pending = locateAnchor({ paperId: id, anchor: anchorOf(quote, page) }).finally(() => { done = true })
    await vi.advanceTimersByTimeAsync(60)
    expect(done, '必须真正进入等待，而非缺少归属提前结束').toBe(false)
    return { pending, loading }
  }

  it('S6 opening 超时：降级 paper+超时提示（不抛错）', async () => {
    const { pending: p } = await pendingLocate('p-x', 'anything', 2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCATE_OPEN_TIMEOUT_MS + 200)
    })
    const r = await p
    expect(r).toBe('paper')
    expect(toastSpy).toHaveBeenCalledWith('打开文献超时，已停在当前视图', 'info')
  })

  it('S7 目标 tab 打开失败（status=error）：作废=paper 无提示（失败已由 ReaderPage toast）', async () => {
    const { pending: p, loading } = await pendingLocate('p-7', 'zzz', 1)
    useReaderStore.setState({ tabs: { 'p-7': { ...loading, status: 'error' } } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    const r = await p
    expect(r).toBe('paper')
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('S9 opening 中被关（seen→absent）：作废=paper 无提示（区别于超时——票面 S6 行）', async () => {
    const { pending: p } = await pendingLocate('p-7', 'zzz', 1)
    useReaderStore.getState().closeTab('p-7')
    expect(useReaderStore.getState().tabs['p-7']).toBeUndefined()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    const r = await p
    expect(r).toBe('paper')
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('S8 并发后到胜：旧请求副作用被序号守卫截断（不滚动不闪烁），视觉收敛后到者', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    mountTextLayer('alpha beta gamma')
    const elA = mountAnchorEl('a-a')
    const elB = mountAnchorEl('a-b')
    // A 引文缺席：首轮同步验证失败→进入轮询睡眠窗（50ms）——B 在此窗内顶替序号
    const pA = locateAnchor({ paperId: 'p-1', anchor: anchorOf('missing-quote', 0) })
    const pB = locateAnchor({ paperId: 'p-1', annotationId: 'a-b', anchor: anchorOf('beta', 0) })
    // 100ms：A 的 50ms 轮询醒来即作废 resolve；B 已同步 exact+闪烁（1200ms 摘除定时器未到）
    const [rA, rB] = await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
      return await Promise.all([pA, pB])
    })
    expect(rA).toBe('paper') // A 醒来时序号已过期：副作用截断，按已到达层作废 resolve
    expect(rB).toBe('exact')
    expect(elA.classList.contains('locate-flash')).toBe(false)
    expect(elB.classList.contains('locate-flash')).toBe(true)
  })
})

/**
 * [SR2-F-02] 页限定回归（受锁扩批 2；always-active——ADR-0017 裁决 3 新测试
 * 不经 guardedDescribe）。F-01 页列后渲染窗（可见±1）内 document 存在多个
 * .textLayer——verifyWhenReady 的全局第一命中=邻页文本层（错误页验证）。
 * 页限定=目标页盒（data-page-root，PageColumn 1 基）内查询。
 */
describe('anchor-locate F-02 页限定（多页列）', () => {
  /** F-01 后阅读器结构：每页盒 data-page-root=N（1 基）内一个 .textLayer */
  function mountPageColumn(pages: ReadonlyArray<[no: number, text: string]>): void {
    for (const [no, text] of pages) {
      const box = document.createElement('div')
      box.setAttribute('data-page-root', String(no))
      box.innerHTML = `<div class="textLayer"><span>${text}</span></div>`
      document.body.appendChild(box)
    }
  }

  it('S10 目标页盒内验证：邻页 textLayer 干扰被页限定挡住（全局第一实现在此红）', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    // 页盒 1（邻页）=诱饵文本；页盒 2（目标，anchorPage=1 0 基）=真实引文
    mountPageColumn([[1, 'decoy neighbor text only'], [2, 'target quote here']])
    const el10 = mountAnchorEl('a-10')
    const r = await locateAnchor({ paperId: 'p-1', annotationId: 'a-10', anchor: anchorOf('target quote', 1) })
    // 全局第一实现拿到页盒 1 的诱饵层→verifyQuote 失败→3s 超时降级 page；
    // 页限定实现首轮同步命中页盒 2→exact
    expect(r).toBe('exact')
    expect(scrollerMock).toHaveBeenCalledWith(el10, 'center')
  })

  it('S11 邻页恰含引文也不误 exact：目标页盒内验证失败→page 降级+提示（半页错锚防护）', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    // 邻页（页盒 1）恰含引文——全局第一实现会误命中错页 exact；页限定只在页盒 2 验证
    mountPageColumn([[1, 'target quote here'], [2, 'unrelated body text']])
    const p = locateAnchor({ paperId: 'p-1', anchor: anchorOf('target quote', 1) })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200)
    })
    const r = await p
    expect(r).toBe('page')
    expect(useReaderStore.getState().tabs['p-1']?.page).toBe(1)
    expect(toastSpy).toHaveBeenCalledWith('锚定失效，已定位到所在页', 'info')
  })
})

// ── F-03 W3 并入裁决（F-02 门一）：回退分支「全局第一」收紧「全局唯一」──
// always-active（ADR-0017 裁决 3）。页盒缺席（anchorPage 超界/数据损坏）时，
// >1 个 textLayer 无法确定目标页——不取第一（防邻页误 exact），按 page 层降级。
describe('anchor-locate F-03 回退全局唯一（W3）', () => {
  /** 无页盒的两层文本层（anchorPage+1 页盒不存在——超界形态） */
  function mountBareLayers(texts: ReadonlyArray<string>): void {
    for (const t of texts) {
      const root = document.createElement('div')
      root.innerHTML = `<div class="textLayer"><span>${t}</span></div>`
      document.body.appendChild(root)
    }
  }

  it('S12a 页盒缺席+恰好一个 textLayer：回退可用（单页宿主兼容保持）', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    mountBareLayers(['unique quote target'])
    const el12 = mountAnchorEl('a-12')
    const r = await locateAnchor({ paperId: 'p-1', annotationId: 'a-12', anchor: anchorOf('unique quote', 99) })
    expect(r).toBe('exact')
    expect(scrollerMock).toHaveBeenCalledWith(el12, 'center')
  })

  it('S12b 页盒缺席+两个 textLayer：不取第一（全局唯一收紧）——首个含引文也按 page 降级+提示', async () => {
    useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1') }, order: ['p-1'], activeId: 'p-1' })
    mountBareLayers(['target quote here', 'other page body'])
    const p = locateAnchor({ paperId: 'p-1', anchor: anchorOf('target quote', 99) })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200)
    })
    const r = await p
    // 全局第一实现会命中第一层误 exact；全局唯一收紧后 3s 轮询超时→page 降级
    expect(r).toBe('page')
    expect(toastSpy).toHaveBeenCalledWith('锚定失效，已定位到所在页', 'info')
    expect(scrollerMock).not.toHaveBeenCalled()
  })
})
