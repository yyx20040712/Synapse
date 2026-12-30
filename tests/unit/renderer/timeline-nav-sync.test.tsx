// @vitest-environment jsdom
/**
 * [F-LGRAPH-01①回炉 R5/R11] timeline-nav-sync 直测——定位分支（navScrollTarget
 * →画布内月签完整可见，末端保留上文+**消费后清空**——重挂载不重播上次定位）/上报分支（scroll
 * →activeFrameKey；[R5] 参考系=rect 差分——offsetTop 前提不成立：.tl-content
 * position:relative 使月框 offsetParent≠scroller）。always-active。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTimelineNavSync } from '../../../src/renderer/features/lineage/timeline-nav-sync'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

function Probe(props: { recomputeKey: unknown }): null {
  useTimelineNavSync(scrollerRef, props.recomputeKey) // 位置参数（签名同 LineageTimeline 挂载）——行为经 view.store 断言
  return null
}

let scroller: HTMLDivElement | null = null
const scrollerRef: { current: HTMLDivElement | null } = { current: null }

function mount(recomputeKey: unknown = 0): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  scroller = document.createElement('div')
  const content = document.createElement('div')
  content.className = 'tl-content'
  scroller.appendChild(content)
  vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 1800))
  // 月框两枚（rect 差分驱动——jsdom 零布局经 gBCR stub 定值）
  for (const [key, top] of [
    ['2022|9', 100],
    ['2022|10', 400]
  ] as Array<[string, number]>) {
    const f = document.createElement('div')
    f.dataset.frameKey = key
    vi.spyOn(f, 'getBoundingClientRect').mockReturnValue({
      top, bottom: top + 200, left: 0, right: 600, width: 600, height: 200, x: 0, y: top,
      toJSON: () => ({})
    } as unknown as DOMRect)
    const month = document.createElement('div')
    month.className = 'tl-month'
    const tag = document.createElement('span')
    tag.className = 'month-tag'
    vi.spyOn(tag, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, top - 10, 80, 20))
    month.append(tag, f)
    content.appendChild(month)
  }
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({
    top: 0, bottom: 800, left: 0, right: 600, width: 600, height: 800, x: 0, y: 0,
    toJSON: () => ({})
  } as unknown as DOMRect)
  host.appendChild(scroller)
  scrollerRef.current = scroller
  act(() => {
    root?.render(<Probe recomputeKey={recomputeKey} />)
  })
}

beforeEach(() => {
  // jsdom 未实现 scrollIntoView；记录是否错误地调用了可滚动外层的原生方法。
  Element.prototype.scrollIntoView = vi.fn()
  useLineageViewStore.setState({
    focusSet: [],
    navCollapsed: false,
    navWidth: 208,
    zoom: 1,
    navScrollTarget: null,
    activeFrameKey: null
  })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  scroller = null
  scrollerRef.current = null
  document.documentElement.style.removeProperty('--ui-scale')
  vi.restoreAllMocks()
})

// INV-34：两层都有滚动余量和非零初值。月签、月框和内容矩形已含画布变换，不能再除一次 zoom。
function scrollScene(): HTMLDivElement {
  document.documentElement.style.setProperty('--ui-scale', '1.25')
  useLineageViewStore.setState({ zoom: 1.5 })
  mount()
  const sc = scroller!
  for (const el of [host!, sc]) {
    el.style.overflow = 'auto'
    Object.defineProperties(el, {
      clientHeight: { value: 300 }, scrollHeight: { value: 1240 }, clientTop: { value: 4 },
      clientWidth: { value: 480 }, scrollWidth: { value: 900 }
    })
    el.scrollLeft = 38
    el.scrollTop = 172
  }
  vi.spyOn(sc, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 80, 600, 375))
  return sc
}

function locate(key: string): void {
  act(() => useLineageViewStore.getState().requestFrameScroll(key))
}

describe('UX1 年月定位只滚动时间线', () => {
  it('保留横滚、外层和两种缩放；同月重发重新对齐，消费后重挂不重播', () => {
    const sc = scrollScene()
    const frame = sc.querySelector('[data-frame-key="2022|10"]')!
    const rect = vi.spyOn(frame, 'getBoundingClientRect')
    const tag = vi.spyOn(frame.previousElementSibling!, 'getBoundingClientRect')
    rect.mockReturnValue(new DOMRect(0, 635, 600, 200))
    tag.mockReturnValue(new DOMRect(12, 615, 80, 40))
    locate('2022|10')
    // 月签距滚动面外缘 535 个屏幕像素，折回 428，减边框 4，距原位 424。
    expect(sc.scrollTop).toBe(596)
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull()
    sc.scrollTop = 201
    rect.mockReturnValue(new DOMRect(0, 598.75, 600, 200))
    tag.mockReturnValue(new DOMRect(12, 578.75, 80, 40))
    locate('2022|10')
    expect(sc.scrollTop).toBe(596)
    expect(sc.scrollLeft).toBe(38)
    expect([host!.scrollTop, host!.scrollLeft]).toEqual([172, 38])
    expect(useLineageViewStore.getState().zoom).toBe(1.5)
    expect(document.documentElement.style.getPropertyValue('--ui-scale')).toBe('1.25')
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull()
    act(() => root!.render(null))
    sc.scrollTop = 35
    act(() => root!.render(<Probe recomputeKey={1} />))
    expect(sc.scrollTop).toBe(35)
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
  })

  it('画布缩小时按变换后的内容底限位，不按布局盒滚过末月', () => {
    const sc = scrollScene()
    act(() => useLineageViewStore.setState({ zoom: 0.8 }))
    const frame = sc.querySelector('[data-frame-key="2022|10"]')!
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 890, 600, 150))
    vi.spyOn(frame.previousElementSibling!, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 880, 80, 20))
    vi.spyOn(sc.querySelector('.tl-content')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -130, 600, 1215))
    locate('2022|10')
    // 内容底 1085，滚动面内顶 85，实际可向下滚 1000 / 1.25 - 300；布局上限仍为 940。
    expect(sc.scrollTop).toBe(672)
    expect([sc.scrollLeft, host!.scrollTop, host!.scrollLeft]).toEqual([38, 172, 38])
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull()
  })

  it('变换后的内容不足一屏时回到开头，不写负位置', () => {
    const sc = scrollScene()
    act(() => useLineageViewStore.setState({ zoom: 0.8 }))
    const frame = sc.querySelector('[data-frame-key="2022|10"]')!
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 110, 600, 55))
    vi.spyOn(frame.previousElementSibling!, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 100, 80, 20))
    vi.spyOn(sc.querySelector('.tl-content')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -130, 600, 300))
    locate('2022|10')
    expect(sc.scrollTop).toBe(0)
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull()
  })

  it('没有滚动面则保留请求；挂上后夹到末端，缺月消费但不再移动', () => {
    const sc = scrollScene()
    const frame = sc.querySelector('[data-frame-key="2022|10"]')!
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 1200, 600, 200))
    vi.spyOn(frame.previousElementSibling!, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 1180, 80, 40))
    scrollerRef.current = null
    locate('2022|10')
    expect(useLineageViewStore.getState().navScrollTarget?.key).toBe('2022|10')
    expect(sc.scrollTop).toBe(172)
    act(() => root!.render(null))
    scrollerRef.current = sc
    act(() => root!.render(<Probe recomputeKey={1} />))
    expect(sc.scrollTop).toBe(940)
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull()
    locate('9999|1')
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull()
    expect([sc.scrollTop, sc.scrollLeft, host!.scrollTop, host!.scrollLeft]).toEqual([940, 38, 172, 38])
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
  })
})

describe('F-LGRAPH-01①回炉 timeline-nav-sync —— 定位分支', () => {
  it('[R11] 消费后清空：指定月签顶对齐，外层不动，target 归 null', () => {
    mount()
    Object.defineProperties(scroller!, {
      clientHeight: { value: 800 }, scrollHeight: { value: 1600 }
    })
    host!.scrollTop = 60
    locate('2022|10')
    expect(scroller!.scrollTop).toBe(390)
    expect(host!.scrollTop).toBe(60)
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull() // [R11] 消费即清
  })

  it('target=null 或月框缺席：零动作不抛（防御面）', () => {
    mount()
    act(() => {
      useLineageViewStore.getState().requestFrameScroll('9999|1') // 缺席键
    })
    expect(useLineageViewStore.getState().navScrollTarget).toBeNull() // 清空路径同走（防御收口）
  })
})

describe('F-LGRAPH-01①回炉 timeline-nav-sync —— 上报分支（[R5] rect 差分参考系）', () => {
  it('挂载即上报首月（视口上段含首框）；scroll 事件实时换月', () => {
    mount()
    expect(useLineageViewStore.getState().activeFrameKey).toBe('2022|9') // 首框底缘 300>60=当前
    // 滚动：首框滚出视口（top 100→-400 视口系）→次框当前
    const first = scroller!.querySelector('[data-frame-key="2022|9"]')!
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue({
      top: -400, bottom: -200, left: 0, right: 600, width: 600, height: 200, x: 0, y: -400,
      toJSON: () => ({})
    } as unknown as DOMRect)
    act(() => {
      scroller!.dispatchEvent(new Event('scroll'))
    })
    expect(useLineageViewStore.getState().activeFrameKey).toBe('2022|10')
  })

  it('[ln-W3b-3] zoom 步进（无 scroll 事件）→ accent 立即按同一判定式重算；监听重挂后 scroll 仍实时', () => {
    // beforeEach 将 zoom 归 1，避免沿用定位用例的缩放档。
    mount()
    expect(useLineageViewStore.getState().activeFrameKey).toBe('2022|9') // z=1：首框底缘 300>60=当前
    // zoom out 一档（transform 缩放改帧 gBCR——mock 首框滚出判定带）；不发 scroll
    const first = scroller!.querySelector('[data-frame-key="2022|9"]')!
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue({
      top: -100, bottom: -40, left: 0, right: 600, width: 600, height: 200, x: 0, y: -100,
      toJSON: () => ({})
    } as unknown as DOMRect)
    act(() => {
      useLineageViewStore.getState().zoomStep(-1)
    })
    // z=0.9：判定线 60×0.9=54——首框底缘 -40 已出带，次框（底缘 300>54）=当前
    expect(useLineageViewStore.getState().activeFrameKey).toBe('2022|10')
    // cleanup 成对（effect 随 zoom 重挂=监听器重挂）：scroll 事件仍实时换月
    const second = scroller!.querySelector('[data-frame-key="2022|10"]')!
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue({
      top: -60, bottom: -20, left: 0, right: 600, width: 600, height: 200, x: 0, y: -60,
      toJSON: () => ({})
    } as unknown as DOMRect)
    act(() => {
      scroller!.dispatchEvent(new Event('scroll'))
    })
    expect(useLineageViewStore.getState().activeFrameKey).toBeNull() // 两框均出带→无当前月
  })

  it('全空画布（零月框）：activeFrameKey=null 防御', () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    scroller = document.createElement('div')
    host.appendChild(scroller)
    scrollerRef.current = scroller
    act(() => {
      root?.render(<Probe recomputeKey={0} />)
    })
    expect(useLineageViewStore.getState().activeFrameKey).toBeNull()
  })
})
