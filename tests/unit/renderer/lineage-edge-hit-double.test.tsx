// @vitest-environment jsdom
/**
 * [F-EDGEDBL-01] 线身双击事件归属 —— D1-D4（缺陷与修法真相源=
 * use-edge-hit-gestures.ts 头注；仓外 20261207-p2/edge-dbl/ 两拍真窗探针：
 * 第一拍零位移物化后第二拍换靶落新增顶点柄，path 旧分派不在冒泡路径=漏消费）。
 *
 * - D1 双击被消费且只产生原单元（消费信号=svg 层分派 preventDefault，
 *   document 层读 defaultPrevented——不依赖「有一个点」；移除 svg 分派即红）。
 * - D2 已有 via 的可加点段只由 dblclick 增一点（入口恰一次=恰一撤销单元；
 *   重复 path+svg 分派变异=+2 即红）。
 * - D3 已存在的柄/端柄/跨边/拖动中断/只读态不借用首拍凭据（忽略 edgeId
 *   变异=跨边格红）。
 * - D4 无效格点不写、不冒记物化成功（绕过门后 store 闸变异=第二击被吞红）。
 * always-active 裸 describe。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn() }
})
void stubApi

import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function node(id: string): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: null, y: null, month: 9, slot: null, folderId: '__main__', createdAt: 't', updatedAt: 't' }
}
function edge(id: string, from: string, to: string, via: Array<{ x: number; y: number }>): LineageEdge {
  return { id, fromNode: from, toNode: to, label: `线${id}`, dashed: false, color: '#1e3a8a', via, createdAt: 't', updatedAt: 't' }
}

let root: Root | null = null
let host: HTMLDivElement | null = null
const rafs: FrameRequestCallback[] = []
const stubRaf = (): void => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    rafs.push(cb)
    return rafs.length
  })
}
const flushRafs = (): void => {
  act(() => { rafs.splice(0).forEach((cb) => cb(0)) })
}
function stubRect(el: Element, x: number, y: number, w = 128, h = 72): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON: () => ({})
  } as unknown as DOMRect)
}
/** 布局（A(12,30)/B(412,30) 同行；C 可选同行居中压走廊）+store 直置图态 */
function layoutEx(nodes: LineageNode[], edges: LineageEdge[]): void {
  stubRaf()
  useLineageStore.setState({ nodes, edges, saveStatus: 'clean', queue: [], undoStack: [], redoStack: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(<LineageTimeline nodes={nodes} edges={edges} />) })
  act(() => { useLineageViewStore.setState({ mode: 'edit' }) })
  stubRect(host.querySelector('.month-frame') as HTMLElement, 0, 0, 800, 200)
  stubRect(host.querySelector('.tl-content') as HTMLElement, 0, 0, 800, 400)
  for (const n of nodes) {
    stubRect(host.querySelector(`.tl-card[data-node-id="${n.id}"]`) as HTMLElement, n.id === 'B' ? 412 : n.id === 'C' ? 206 : 12, 30)
  }
  flushRafs()
}
const layout = (via?: Array<{ x: number; y: number }>): void => {
  layoutEx([node('A'), node('B')], [via === undefined ? { ...edge('e1', 'A', 'B', []), via: undefined } : edge('e1', 'A', 'B', via)])
}
const hitOf = (edgeId: string): SVGElement => {
  const el = host!.querySelector(`.tl-edge-hit[data-edge-id="${edgeId}"]`)
  if (!(el instanceof SVGElement)) throw new Error('命中层未渲染')
  return el
}
const click = (el: Element): void => {
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
const segDown = (el: Element, x: number, y: number): void => {
  act(() => { el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y })) })
}
const docMove = (x: number, y: number): void => {
  act(() => { document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y })) })
}
const docUp = (x: number, y: number): void => {
  act(() => { document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: x, clientY: y })) })
}
/** 一拍=el 上 pointerdown+document up（真实两拍的拍内形态——零位移） */
const beat = (el: Element, x: number, y: number): void => {
  segDown(el, x, y)
  docUp(x, y)
}
/** [P2 返工 B3] 串拍=pointerdown+mousedown(detail)+document up（svg 层 mousedown
 *  串证人在场的完整拍形——P2-0 实测 pointerdown detail 恒 0，串判别源=mousedown detail） */
const beatChord = (el: Element, x: number, y: number, detail: number): void => {
  act(() => { el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y })) })
  act(() => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, detail, clientX: x, clientY: y })) })
  docUp(x, y)
}
const dbl = (el: Element, x: number, y: number): void => {
  act(() => { el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: x, clientY: y })) })
}
/** 消费记录（document 冒泡层在 React root 容器之后——defaultPrevented=svg
 *  层分派后的消费信号；不经「有一个点」间接推断） */
const dblConsumed: boolean[] = []
document.addEventListener('dblclick', (e) => { dblConsumed.push(e.defaultPrevented) })
const vertexHandle = (): Element => {
  const el = host!.querySelector('[data-testid="edge-handle-vertex"]')
  if (el === null) throw new Error('顶点柄未渲染')
  return el
}
beforeEach(() => {
  dblConsumed.length = 0
  useLineageStore.setState({ saveStatus: 'clean', queue: [], undoStack: [], redoStack: [] })
})
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  vi.restoreAllMocks()
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], tool: 'select', zoom: 1 })
  useLineageStore.setState({ edges: [], nodes: [], queue: [], undoStack: [], redoStack: [], saveStatus: 'clean' })
})

describe('线身双击事件归属（F-EDGEDBL-01）', () => {
  it('D1 首拍由线身物化后第二拍落新增柄，双击被消费且只产生原单元', () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    beat(hitOf('e1'), 276, 66) // 第一拍零位移物化（既有合同——一单元）
    const s1 = useLineageStore.getState()
    expect(s1.edges[0]?.via).toEqual([{ x: 278, y: 66 }])
    expect(s1.undoStack.length).toBe(before + 1)
    const unitId = s1.undoStack[s1.undoStack.length - 1]!.id
    // 第二拍真实 target=第一拍刚物化的顶点柄（rect.edge-handle.vertex）
    const handle = vertexHandle()
    beat(handle, 278, 66)
    dbl(handle, 278, 66) // 原生 dblclick target=柄——svg 层唯一分派消费
    const s2 = useLineageStore.getState()
    expect(dblConsumed).toEqual([true]) // 移除 svg 分派即红（漏消费）
    expect(s2.undoStack.length).toBe(before + 1) // 只产生原单元（不再写）
    expect(s2.undoStack[s2.undoStack.length - 1]!.id).toBe(unitId) // 原单元 id
    expect(s2.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // via 内容=原单元
    expect(s2.queue.filter((a) => a.kind === 'upsert-edge').length).toBe(1) // 修订不变
  })

  it('D1b 自动线首拍零位移物化→第二拍仍落线身（同串 detail=2）→dblclick 被消费且恰一点', () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    beatChord(hitOf('e1'), 276, 66, 1) // 第一拍（新串 detail=1）零位移物化（既有合同——一单元）
    const s1 = useLineageStore.getState()
    expect(s1.edges[0]?.via).toEqual([{ x: 278, y: 66 }])
    expect(s1.undoStack.length).toBe(before + 1)
    const unitId = s1.undoStack[s1.undoStack.length - 1]!.id
    // 第二拍仍落线身（真实线身 target——非换靶柄格；串证人 mousedown detail=2）
    beatChord(hitOf('e1'), 276, 66, 2)
    dbl(hitOf('e1'), 276, 66)
    const s2 = useLineageStore.getState()
    expect(dblConsumed).toEqual([true]) // 被消费（现实现第二拍清凭据→add→即红）
    expect(s2.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // 恰首拍物化的那一点（无第二点写入）
    expect(s2.undoStack.length).toBe(before + 1) // 撤销单元恰一个（采纳已提交结果）
    expect(s2.undoStack[s2.undoStack.length - 1]!.id).toBe(unitId) // 原单元 id
    expect(s2.queue.filter((a) => a.kind === 'upsert-edge').length).toBe(1) // 修订不变
  })

  it('D2 已有 via 的可加点段只由 dblclick 增一点（单拍后数/历史不变）', () => {
    layout([{ x: 198, y: 66 }])
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    beat(hitOf('e1'), 280, 66) // 手动线单拍零位移=零提交（既有合同）
    const s1 = useLineageStore.getState()
    expect(s1.undoStack.length).toBe(before)
    expect(s1.edges[0]?.via).toEqual([{ x: 198, y: 66 }])
    expect(s1.saveStatus).toBe('clean')
    dbl(hitOf('e1'), 300, 66) // 无凭据提交的线身双击=普通加点一次
    const s2 = useLineageStore.getState()
    expect(s2.edges[0]?.via).toEqual([{ x: 198, y: 66 }, { x: 302, y: 66 }]) // n→n+1 保旧点
    expect(s2.undoStack.length).toBe(before + 1) // 入口恰一次（重复分派=+2 即红）
    expect(dblConsumed).toEqual([true])
  })

  it('D3 已存在的柄、端柄、跨边、拖动中断及只读态不借用首拍凭据', () => {
    // 3a 已存在的顶点柄（无物化凭据）——不接管不消费
    layout([{ x: 198, y: 66 }])
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    dbl(vertexHandle(), 198, 66)
    let s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 198, y: 66 }])
    expect(s.undoStack.length).toBe(before)
    expect(dblConsumed).toEqual([false])
    // 3b 端柄——非本手势来源=不接管
    const end = host!.querySelector('[data-testid="edge-handle-end"]') as Element
    dbl(end, 140, 66)
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 198, y: 66 }])
    expect(dblConsumed).toEqual([false, false])
    // 3c 跨边串：e1 已物化凭据不被 e2 线身双击借用（忽略 edgeId 变异=此格红）
    layoutEx([node('A'), node('B')], [
      { ...edge('e1', 'A', 'B', []), via: undefined },
      edge('e2', 'A', 'B', [{ x: 260, y: 40 }])
    ])
    click(hitOf('e1'))
    beat(hitOf('e1'), 276, 66) // e1 物化（凭据 committed）
    const before3c = useLineageStore.getState().undoStack.length
    dbl(hitOf('e2'), 300, 66)
    s = useLineageStore.getState()
    expect(s.edges.find((x) => x.id === 'e1')?.via).toEqual([{ x: 278, y: 66 }]) // 不冒充
    expect(s.edges.find((x) => x.id === 'e2')?.via).toEqual([{ x: 260, y: 40 }]) // 不接管
    expect(s.undoStack.length).toBe(before3c) // 零新单元
    expect(dblConsumed).toEqual([false, false, false])
    // 3d 拖动中断（真实 move+pointercancel=abort）——凭据作废不冒充已提交
    layout(undefined)
    click(hitOf('e1'))
    const before3d = useLineageStore.getState().undoStack.length
    segDown(hitOf('e1'), 276, 66)
    docMove(276, 90)
    act(() => { document.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true })) })
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toBeUndefined() // 中断不写（既有 RR2 合同）
    expect(s.undoStack.length).toBe(before3d)
    dbl(hitOf('e1'), 300, 66) // 无已提交凭据=普通线身加点一次（非采纳）
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // 恰一点（冒记变异=0 即红）
    expect(s.undoStack.length).toBe(before3d + 1)
    // 3e 只读态零分派零写
    layout(undefined)
    act(() => { useLineageViewStore.setState({ mode: 'browse' }) })
    const before3e = useLineageStore.getState().undoStack.length
    dbl(hitOf('e1'), 276, 66)
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toBeUndefined()
    expect(s.undoStack.length).toBe(before3e)
    expect(dblConsumed[dblConsumed.length - 1]).toBe(false)
  })

  it('D4a 无效格点（legacy 自由 via）门拒不写、不冒记凭据（两击皆走门）', () => {
    layout([{ x: 200.3, y: 66.7 }])
    click(hitOf('e1'))
    beat(hitOf('e1'), 300, 66) // 手动线单拍=零提交（committed 未置）
    const before = useLineageStore.getState().undoStack.length
    dbl(hitOf('e1'), 300, 66)
    dbl(hitOf('e1'), 300, 66)
    const s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 200.3, y: 66.7 }]) // 零写
    expect(s.undoStack.length).toBe(before) // 零单元
    expect(s.saveStatus).toBe('clean')
    expect(toastStoreSpy).toHaveBeenCalledWith('落点未在车道格点上，已回弹', 'error')
    expect(toastStoreSpy).toHaveBeenCalledTimes(2) // 冒记变异=第二击被吞即 1 红
    expect(dblConsumed).toEqual([true, true])
  })

  it('D4b SVG 空白双击（blocked 线的撤销命中面）不接管零写：已提交凭据不外借', () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    beat(hitOf('e1'), 276, 66) // 首拍零位移物化（凭据 committed 在手）
    expect(useLineageStore.getState().edges[0]?.via).toEqual([{ x: 278, y: 66 }])
    // 双击落命中层 svg 空白（blocked 线无命中 path=INV-79 撤销面——目标非线身/柄）
    const hitSvg = host!.querySelector('[data-testid="tl-edge-hits"]') as Element
    dbl(hitSvg, 276, 200)
    const s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // 零写（凭据不外借）
    expect(s.undoStack.length).toBe(before + 1) // 恰原单元
    expect(dblConsumed).toEqual([false]) // 不接管
  })
})
