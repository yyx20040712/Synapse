// @vitest-environment jsdom
/**
 * W8/S4/R13 ensureNodeVisible 几何矩阵：每轴完全可见→0（只写越界轴）；前/后越
 * 界→最近边；超大卡覆盖视口不抖（双越界有重叠=0）；整轴在外先露最近边；gBCR
 * 差值只除祖先 UI zoom（--ui-scale，内容 transform z 已计入卡 rect 不再除）；
 * clamp 到 [0, scrollSize-clientSize]；只写传入的 .timeline（INV-34 单容器——
 * 外层元素零位移、不居中不改 zoom）。
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ensureNodeVisible } from '../../../src/renderer/features/lineage/ensure-node-visible'

function scrollBox(rect: { left: number; top: number; width: number; height: number }, scroll: { left: number; top: number }): HTMLElement {
  const el = document.createElement('div')
  el.className = 'timeline'
  stubRect(el, rect)
  for (const [key, value] of [['clientLeft', 0], ['clientTop', 0], ['clientWidth', rect.width], ['clientHeight', rect.height], ['scrollWidth', 2000], ['scrollHeight', 2000]] as const) {
    Object.defineProperty(el, key, { value, configurable: true })
  }
  el.scrollLeft = scroll.left
  el.scrollTop = scroll.top
  return el
}

function card(rect: { left: number; top: number; width: number; height: number }): HTMLElement {
  const el = document.createElement('article')
  el.className = 'tl-card'
  stubRect(el, rect)
  return el
}

function stubRect(el: HTMLElement, rect: { left: number; top: number; width: number; height: number }): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
    configurable: true
  })
}

/** 视口=（0,0）起 500×400 的 .timeline，内容 2000×2000。 */
const VIEW = { left: 0, top: 0, width: 500, height: 400 }

beforeEach(() => {
  document.documentElement.style.removeProperty('--ui-scale')
})

afterEach(() => {
  document.documentElement.style.removeProperty('--ui-scale')
})

it('每轴完全可见：零写入（两个滚动位都不动）', () => {
  const scroller = scrollBox(VIEW, { left: 30, top: 20 })
  ensureNodeVisible(scroller, card({ left: 100, top: 60, width: 200, height: 100 }))
  expect(scroller.scrollLeft).toBe(30)
  expect(scroller.scrollTop).toBe(20)
})

it('前越界（上/左）：移到最近边', () => {
  const scroller = scrollBox(VIEW, { left: 200, top: 300 })
  ensureNodeVisible(scroller, card({ left: -20, top: -50, width: 100, height: 40 }))
  expect(scroller.scrollLeft).toBe(180) // 200-20
  expect(scroller.scrollTop).toBe(250) // 300-50
})

it('后越界（下/右）：移到最近边', () => {
  const scroller = scrollBox(VIEW, { left: 0, top: 0 })
  ensureNodeVisible(scroller, card({ left: 600, top: 500, width: 100, height: 40 }))
  expect(scroller.scrollLeft).toBe(200) // 700-500
  expect(scroller.scrollTop).toBe(140) // 540-400
})

it('超大卡覆盖视口：不抖（双越界有重叠=0）', () => {
  const scroller = scrollBox(VIEW, { left: 100, top: 100 })
  ensureNodeVisible(scroller, card({ left: -100, top: -100, width: 800, height: 700 }))
  expect(scroller.scrollLeft).toBe(100)
  expect(scroller.scrollTop).toBe(100)
})

it('整轴在外：先露最近边', () => {
  const scroller = scrollBox(VIEW, { left: 0, top: 0 })
  ensureNodeVisible(scroller, card({ left: 900, top: 900, width: 80, height: 40 }))
  expect(scroller.scrollLeft).toBe(480) // 980-500
  expect(scroller.scrollTop).toBe(540) // 940-400
})

it('UI zoom 折算：gBCR 差值只除 --ui-scale（z 已计入卡 rect 不再除）', () => {
  document.documentElement.style.setProperty('--ui-scale', '1.25')
  const scroller = scrollBox(VIEW, { left: 0, top: 0 })
  // 卡整段在视口下方：client 域差值 250px（610+40-400）→ 本地位 250/1.25=200
  ensureNodeVisible(scroller, card({ left: 0, top: 610, width: 100, height: 40 }))
  expect(scroller.scrollTop).toBe(200)
  expect(scroller.scrollLeft).toBe(0)
})

it('clamp 到 [0, scrollSize-clientSize]；非法 UI zoom 回退 1', () => {
  document.documentElement.style.setProperty('--ui-scale', 'broken')
  const scroller = scrollBox(VIEW, { left: 0, top: 1500 })
  ensureNodeVisible(scroller, card({ left: 0, top: 2400, width: 100, height: 300 }))
  expect(scroller.scrollTop).toBe(1600) // min(1500+900, 2000-400)
})

it('只写越界轴：可见轴的滚动位原样保留', () => {
  const scroller = scrollBox(VIEW, { left: 123, top: 5 })
  // 横轴完全可见（0..300 ⊆ 0..500）→ scrollLeft 不动；纵轴后越界 → 只写纵轴
  ensureNodeVisible(scroller, card({ left: 0, top: 700, width: 300, height: 100 }))
  expect(scroller.scrollLeft).toBe(123)
  expect(scroller.scrollTop).toBe(405) // 5+(800-400)
})

it('INV-34 单容器：只写传入的 .timeline，外层滚动面零位移', () => {
  const outer = scrollBox(VIEW, { left: 7, top: 9 })
  const scroller = scrollBox(VIEW, { left: 0, top: 0 })
  ensureNodeVisible(scroller, card({ left: 0, top: 700, width: 100, height: 40 }))
  expect(outer.scrollLeft).toBe(7)
  expect(outer.scrollTop).toBe(9)
  expect(scroller.scrollTop).toBe(340) // 740-400
})
