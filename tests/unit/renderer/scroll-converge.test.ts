// @vitest-environment jsdom
/**
 * [SR2-F-05] scroll-converge —— 程序滚动单容器收敛测试（always-active，
 * ADR-0017 裁决 3——不经 guardedDescribe）。
 *
 * 覆盖：最近滚动祖先选取（含嵌套两滚动容器取最近）/start 数学（盒顶对齐）/
 * center 数学（居中对齐）/顶底夹取/无滚动祖先不动（INV-34 单测锚）/
 * 视觉-本地双空间折算（F-R2：gBCR 视觉差值除 z 后进本地 scrollTop）。
 * jsdom 无布局：getBoundingClientRect/scrollHeight/clientHeight 全部桩值；
 * scrollTop 赋值 jsdom 不做浏览器级夹取——故实现显式夹取（本文件断言锚）。
 * 数学正确性在此锚定；消费方（PageColumn 段⑤/anchor-locate flashElement）
 * 只断言 (元素, 对齐) 调用形（受锁三文件，P6 口径）；行为终审=e2e。
 * [F-R2] 双空间折算用例（受锁改写，[locked-change] 授权面）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubElementRect } from '../../utils/geometry'
import {
  nearestScrollAncestor,
  scrollIntoNearestScroller
} from '../../../src/renderer/features/reader/state/scroll-converge'

/** 桩 CSS zoom（F-R2 回炉 1：effectiveZoom=computed zoom 链直读——jsdom 不
 *  识别 zoom 属性，经 getComputedStyle mock 注入；其余属性/元素透传真实值
 *  （overflowY 祖先判定不受扰）。 */
function stubZoom(el: HTMLElement, zoom: number): void {
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((target, pseudo) => {
    const cs = real.call(window, target as Element, pseudo)
    return target === el ? Object.assign(cs, { zoom: String(zoom) }) : cs
  })
}

/** 桩滚动容器的量纲（scrollHeight/clientHeight jsdom 恒 0——显式覆盖） */
function stubScrollDims(el: HTMLElement, scrollHeight: number, clientHeight: number): void {
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
}

interface Fixture {
  outer: HTMLElement
  mid: HTMLElement
  inner: HTMLElement
  target: HTMLElement
}

/** 嵌套两滚动容器夹具：outer(scroll) > mid > inner(auto) > target */
function buildNested(): Fixture {
  document.body.innerHTML = ''
  const outer = document.createElement('div')
  outer.style.overflowY = 'scroll'
  const mid = document.createElement('div')
  const inner = document.createElement('div')
  inner.style.overflowY = 'auto'
  const target = document.createElement('div')
  inner.appendChild(target)
  mid.appendChild(inner)
  outer.appendChild(mid)
  document.body.appendChild(outer)
  return { outer, mid, inner, target }
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('scroll-converge —— 程序滚动单容器收敛（INV-34）', () => {
  it('最近滚动祖先选取：自 parentElement 向上首个 overflowY∈{auto,scroll}（越过 visible 中间层）', () => {
    const { outer, inner, target } = buildNested()
    expect(nearestScrollAncestor(target)).toBe(inner)
    // target 自身可滚也不算（从父级起寻）
    target.style.overflowY = 'auto'
    expect(nearestScrollAncestor(target)).toBe(inner)
    // 换 hidden 中间层：hidden 不入选（程序滚它=泄漏面，本票不变量）
    inner.style.overflowY = 'hidden'
    expect(nearestScrollAncestor(target)).toBe(outer)
  })

  it('无滚动祖先：不滚不抛（原 scrollIntoView 对无滚动容器元素同为无操作）', () => {
    document.body.innerHTML = ''
    const target = document.createElement('div')
    document.body.appendChild(target)
    expect(() => scrollIntoNearestScroller(target, 'start')).not.toThrow()
    expect(document.body.scrollTop).toBe(0)
    expect(document.documentElement.scrollTop).toBe(0)
  })

  it('start 数学：scrollTop += elRect.top − scrollerRect.top（盒顶对齐视口顶）；嵌套取最近——outer 零位移', () => {
    const { outer, inner, target } = buildNested()
    stubElementRect(inner, 0, 100, 10, 400)
    stubElementRect(target, 0, 550, 10, 10)
    stubScrollDims(inner, 2000, 400)
    stubScrollDims(outer, 3000, 600)
    inner.scrollTop = 30
    outer.scrollTop = 70
    scrollIntoNearestScroller(target, 'start')
    // 550 − 100 = +450 → 30+450 = 480
    expect(inner.scrollTop).toBe(480)
    expect(outer.scrollTop, '最近滚动祖先语义：更外层滚动容器零位移（INV-34）').toBe(70)
  })

  it('center 数学：scrollTop += (elRect.top + h/2) − (scrollerRect.top + clientH/2)（居中）', () => {
    const { inner, target } = buildNested()
    stubElementRect(inner, 0, 100, 10, 400)
    stubElementRect(target, 0, 900, 10, 80)
    stubScrollDims(inner, 2000, 400)
    inner.scrollTop = 0
    scrollIntoNearestScroller(target, 'center')
    // (900+40) − (100+200) = 640
    expect(inner.scrollTop).toBe(640)
  })

  it('顶底夹取：目标在上方越界→夹 0；在下方越界→夹 scrollHeight−clientHeight（显式夹取，jsdom 无浏览器夹取）', () => {
    const f = buildNested()
    stubElementRect(f.inner, 0, 100, 10, 400)
    stubScrollDims(f.inner, 2000, 400)
    f.inner.scrollTop = 50
    // 目标盒顶 60 < 容器顶 100 → raw 50+(60−100)=10？构造真越界：目标 30
    stubElementRect(f.target, 0, 30, 10, 10)
    scrollIntoNearestScroller(f.target, 'start')
    expect(f.inner.scrollTop, 'raw=50+(30−100)=−20 → 夹 0').toBe(0)
    // 底夹取：目标盒顶 1900 → raw=0+(1900−100)=1800 > 2000−400=1600 → 夹 1600
    f.inner.scrollTop = 0
    stubElementRect(f.target, 0, 1900, 10, 10)
    scrollIntoNearestScroller(f.target, 'start')
    expect(f.inner.scrollTop).toBe(1600)
  })

  it('闪烁链消费形：center 对 aside 自身滚动容器同构（el 的最近祖先=aside 列表容器——P3 语义单测锚）', () => {
    document.body.innerHTML = ''
    const aside = document.createElement('aside')
    aside.style.overflowY = 'auto'
    const item = document.createElement('div')
    aside.appendChild(item)
    document.body.appendChild(aside)
    stubElementRect(aside, 0, 40, 10, 300)
    stubElementRect(item, 0, 500, 10, 20)
    stubScrollDims(aside, 900, 300)
    scrollIntoNearestScroller(item, 'center')
    // (500+10) − (40+150) = 320
    expect(aside.scrollTop).toBe(320)
    expect(document.documentElement.scrollTop).toBe(0)
  })

  it('start 双空间折算（z=1.25）：gBCR 视觉差值除 z 后加进本地 scrollTop（dSt=δv/z）', () => {
    const { inner, target } = buildNested()
    stubZoom(inner, 1.25)
    stubElementRect(inner, 0, 100, 10, 500)
    stubElementRect(target, 0, 600, 10, 250)
    stubScrollDims(inner, 2000, 400)
    inner.scrollTop = 30
    scrollIntoNearestScroller(target, 'start')
    // z=1.25；本地修正=(600−100)/1.25=400 → 30+400=430
    expect(inner.scrollTop).toBe(430)
  })

  it('center 双空间折算（z=1.5）：elRect 侧除 z，clientHeight 项保持本地空间', () => {
    const { inner, target } = buildNested()
    stubZoom(inner, 1.5)
    stubElementRect(inner, 0, 110, 10, 600)
    stubElementRect(target, 0, 1460, 10, 300)
    stubScrollDims(inner, 2000, 400)
    inner.scrollTop = 0
    scrollIntoNearestScroller(target, 'center')
    // z=1.5；(1460+150−110)/1.5 − 400/2 = 1000−200 = 800
    expect(inner.scrollTop).toBe(800)
  })

  it('z≠1 底夹取：clamp 上限保持本地口径 scrollHeight−clientHeight（不随 z 缩放）', () => {
    const { inner, target } = buildNested()
    stubZoom(inner, 1.25)
    stubElementRect(inner, 0, 100, 10, 500)
    stubElementRect(target, 0, 2500, 10, 250)
    stubScrollDims(inner, 2000, 400)
    inner.scrollTop = 0
    scrollIntoNearestScroller(target, 'start')
    // z=1.25；raw=(2500−100)/1.25=1920 > 上限 2000−400=1600 → 夹 1600
    expect(inner.scrollTop).toBe(1600)
  })

  // [RW3] nearest：已可见不动；越界只移刚好可见的距离（视觉差值除 z 进本地）；超高且已跨
  // 视口两边不跳。z=1.5：视口 100–700（本地 clientH 400），起滚位 200，上限 2000−400=1600 不夹。
  // 旧实现对未知 align 走 center：四例依次得 0/400/100/260，均异于预期。
  it.each([
    //  例                        目标顶 目标高  预期 scrollTop
    ['上越界：盒顶移到视口顶', 70, 60, 180], // 上溢 100−70=30 → 200 − 30/1.5
    ['下越界：盒底移到视口底', 640, 120, 240], // 下溢 760−700=60 → 200 + 60/1.5
    ['完全可见：不动', 220, 60, 200], // 盒 220–280 在视口内
    ['超高已跨两边：不跳', 40, 900, 200] // 高 900 > 视口 600；顶 40 < 100、底 940 > 700
  ] as const)('nearest %s；外层与横向零位移', (_case, targetTop, targetHeight, expected) => {
    const { outer, inner, target } = buildNested()
    stubZoom(inner, 1.5)
    stubElementRect(inner, 0, 100, 10, 600)
    stubElementRect(target, 0, targetTop, 10, targetHeight)
    stubScrollDims(inner, 2000, 400)
    inner.scrollTop = 200
    inner.scrollLeft = 12
    outer.scrollTop = 70
    outer.scrollLeft = 34
    scrollIntoNearestScroller(target, 'nearest')
    expect(inner.scrollTop, '最小位移').toBe(expected)
    expect(inner.scrollLeft).toBe(12)
    expect(outer.scrollTop).toBe(70)
    expect(outer.scrollLeft).toBe(34)
  })
})
