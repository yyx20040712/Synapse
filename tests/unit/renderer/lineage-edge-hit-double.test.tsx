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
 * - D3 已存在的柄/端柄/跨边/拖动中断不借用首拍凭据（忽略 edgeId
 *   变异=跨边格红）。原 3e「只读态零分派零写」随三模式入口退役（[UI02] 调线
 *   入口不随模式启停），改锚为：已选线型下双击线身=普通加点恰一次且不改线型。
 * - D4 无效格点不写、不冒记物化成功（绕过门后 store 闸变异=第二击被吞红）。
 * always-active 裸 describe。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// [W12-E2 02c-tail] 世界迁移：dblclick 物化=用户语境→课题链——迁桥世界
// （edge-edit-ui 同配方：几何入库+show 投影；观察点=B8 队列→dbEdge/snap().past）
import {
  FOLDER,
  dbEdge,
  forwardSubmits,
  seedEdgeExact,
  removeRepoNode,
  seedFrameNode,
  seedFramePaper,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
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
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: null, y: null, month: 9, slot: null, folderId: FOLDER, createdAt: 't', updatedAt: 't' }
}
function edge(id: string, from: string, to: string, via: Array<{ x: number; y: number }>): LineageEdge {
  return { id, fromNode: from, toNode: to, label: `线${id}`, dashed: false, color: '#1e3a8a', via, createdAt: 't', updatedAt: 't' }
}

/** store 投影渲染（[02c-tail] 物化回执→新柄重渲染面） */
function StoreProjectedTimeline(): JSX.Element {
  const nodes = useLineageStore((s2) => s2.nodes)
  const edges = useLineageStore((s2) => s2.edges)
  return <LineageTimeline nodes={nodes} edges={edges} />
}

let root: Root | null = null
let host: HTMLDivElement | null = null
const rafs: FrameRequestCallback[] = []
const drain = async (turns = 24): Promise<void> => {
  await act(async () => { for (let i = 0; i < turns; i++) await Promise.resolve() })
}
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
  removeRepoNode('n-a') // 清夹具预置节点——锚位防漂移（同 edge-edit-ui）
  removeRepoNode('n-b')
  for (const n of nodes) {
    seedFramePaper(`paper-${n.id}`)
    seedFrameNode(n.id, `paper-${n.id}`, `节点${n.id}`, 0)
  }
  for (const e of edges) seedEdgeExact(e.id, e.fromNode, e.toNode, e.label, e.via, { dashed: e.dashed, color: e.color })
  show()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(<StoreProjectedTimeline />) })
  stubRect(host.querySelector('.month-frame') as HTMLElement, 0, 0, 800, 200)
  stubRect(host.querySelector('.tl-content') as HTMLElement, 0, 0, 800, 400)
  // [E2 回炉 r1-F3] C 卡移出 e1 的 A→B 走廊（y=30→150）：3c 跨边格曾把 e2 的
  // 目标卡摆进 e1 首拍物化点正下——带 via 的物化提交被穿障门终局拒绝，凭据
  // 面根本没建立（该几何为本次迁移新引入，从未绿过——审核 r1 edge 红之一）
  for (const n of nodes) {
    stubRect(host.querySelector(`.tl-card[data-node-id="${n.id}"]`) as HTMLElement, n.id === 'B' ? 412 : n.id === 'C' ? 206 : 12, n.id === 'C' ? 150 : 30)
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
beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  dblConsumed.length = 0
})
afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  vi.restoreAllMocks()
  useLineageViewStore.setState({ focusSet: [], tool: 'select', zoom: 1 })
  teardownEdgeScope()
})

describe('线身双击事件归属（F-EDGEDBL-01）', () => {
  it('D1 首拍由线身物化后第二拍落新增柄，双击被消费且只产生原单元', async () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = snap().past.length
    beat(hitOf('e1'), 276, 66) // 第一拍零位移物化（既有合同——一单元）
    await drain()
    const s1 = useLineageStore.getState()
    expect(s1.edges[0]?.via).toEqual([{ x: 278, y: 66 }])
    expect(snap().past.length).toBe(before + 1)
    expect(forwardSubmits().filter((c) => c.command === 'edge-via'), '课题 submit 恰一').toHaveLength(1)
    const unitId = snap().past[snap().past.length - 1]!.unitId
    // 第二拍真实 target=第一拍刚物化的顶点柄（rect.edge-handle.vertex）
    const handle = vertexHandle()
    beat(handle, 278, 66)
    dbl(handle, 278, 66) // 原生 dblclick target=柄——svg 层唯一分派消费
    await drain()
    const s2 = useLineageStore.getState()
    expect(dblConsumed).toEqual([true]) // 移除 svg 分派即红（漏消费）
    expect(snap().past.length).toBe(before + 1) // 只产生原单元（不再写）
    expect(snap().past[snap().past.length - 1]!.unitId).toBe(unitId) // 原单元 id
    expect(s2.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // via 内容=原单元
    expect(forwardSubmits(), '采纳=零写零派发（课题 submit 仍恰一）').toHaveLength(1) // [E2 回炉 r1-F3] 联合锁
    expect(dbEdge('e1')?.via).toEqual([{ x: 278, y: 66 }]) // DB 真值=原单元
  })

  it('D1b 自动线首拍零位移物化→第二拍仍落线身（同串 detail=2）→dblclick 被消费且恰一点', async () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = snap().past.length
    beatChord(hitOf('e1'), 276, 66, 1) // 第一拍（新串 detail=1）零位移物化（既有合同——一单元）
    await drain()
    const s1 = useLineageStore.getState()
    expect(s1.edges[0]?.via).toEqual([{ x: 278, y: 66 }])
    expect(snap().past.length).toBe(before + 1)
    expect(forwardSubmits().filter((c) => c.command === 'edge-via')).toHaveLength(1)
    const unitId = snap().past[snap().past.length - 1]!.unitId
    // 第二拍仍落线身（真实线身 target——非换靶柄格；串证人 mousedown detail=2）
    beatChord(hitOf('e1'), 276, 66, 2)
    dbl(hitOf('e1'), 276, 66)
    await drain()
    const s2 = useLineageStore.getState()
    expect(dblConsumed).toEqual([true]) // 被消费（回执未确认的凭据→add→恰二点即红）
    expect(s2.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // 恰首拍物化的那一点（无第二点写入）
    expect(snap().past.length).toBe(before + 1) // 恰一撤销单元（采纳=零新单元）
    expect(snap().past[snap().past.length - 1]!.unitId).toBe(unitId) // 原单元 id
    // [E2 回炉 r1-F3] 联合锁：submit 精确一笔（第二拍零位移在回显落定后已是手动
    // 线——viaEquals 短路零提交，RR13 同式）+采纳零写+via+DB
    expect(forwardSubmits().filter((c) => c.command === 'edge-via')).toHaveLength(1)
    expect(dbEdge('e1')?.via).toEqual([{ x: 278, y: 66 }])
  })

  // [batch6] 双击加点=普通 line-body add（无凭据参与——观察点=课题链提交+落库）。
  // [E2 回炉 r1-F3] D1/D1b 的 adopt/跨边拒借面已随两态凭据（已接纳待回执→消费时
  // 权威 store 回执确认）收口：课题边写无同步乐观前进，门后同步 store 读数恒为
  // 起始经（旧 committed 记账恒败）——记账改为提交门接受时记目标经，回执确认
  // 在 resolveDbl 消费时判定。
  it('D2 已有 via 的可加点段只由 dblclick 增一点（单拍后数/历史不变）', async () => {
    layout([{ x: 198, y: 66 }])
    click(hitOf('e1'))
    const before = snap().past.length
    beat(hitOf('e1'), 280, 66) // 手动线单拍零位移=零提交（既有合同）
    const s1 = useLineageStore.getState()
    expect(snap().past.length).toBe(before)
    expect(s1.edges[0]?.via).toEqual([{ x: 198, y: 66 }])
    expect(s1.saveStatus).toBe('clean')
    dbl(hitOf('e1'), 300, 66) // 无凭据提交的线身双击=普通加点一次
    await drain()
    const s2 = useLineageStore.getState()
    expect(s2.edges[0]?.via).toEqual([{ x: 198, y: 66 }, { x: 302, y: 66 }]) // n→n+1 保旧点
    expect(snap().past.length).toBe(before + 1) // 入口恰一次（重复分派=+2 即红）
    expect(dblConsumed).toEqual([true])
  })

  it('D3 已存在的柄、端柄、跨边及拖动中断不借用首拍凭据；已选线型下双击线身照常加点且不改线型', async () => {
    // 3a 已存在的顶点柄（无物化凭据）——不接管不消费
    layout([{ x: 198, y: 66 }])
    click(hitOf('e1'))
    const before = snap().past.length
    dbl(vertexHandle(), 198, 66)
    let s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 198, y: 66 }])
    expect(snap().past.length).toBe(before)
    expect(dblConsumed).toEqual([false])
    // 3b 端柄——非本手势来源=不接管
    const end = host!.querySelector('[data-testid="edge-handle-end"]') as Element
    dbl(end, 140, 66)
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 198, y: 66 }])
    expect(dblConsumed).toEqual([false, false])
    // 3c 跨边串：e1 已物化凭据不被 e2 线身双击借用（忽略 edgeId 变异=此格红）
    // [02c-tail] e2 改 A→C（真库 UNIQUE(from,to) 禁同对双行——跨边凭据面=跨 EDGE，
    // 同对双行前提在真库不可达）；via 种子保持（e2 via 不变断言面）
    layoutEx([node('A'), node('B'), node('C')], [
      { ...edge('e1', 'A', 'B', []), via: undefined },
      edge('e2', 'A', 'C', [{ x: 260, y: 40 }])
    ])
    click(hitOf('e1'))
    beat(hitOf('e1'), 276, 66) // e1 物化（凭据已接纳待回执）
    await drain() // [E2 回炉 r1-F3] 课题边写无同步乐观前进——回显落定后再数账
    const before3c = snap().past.length
    dbl(hitOf('e2'), 300, 66)
    s = useLineageStore.getState()
    expect(s.edges.find((x) => x.id === 'e1')?.via).toEqual([{ x: 278, y: 66 }]) // 不冒充
    expect(s.edges.find((x) => x.id === 'e2')?.via).toEqual([{ x: 260, y: 40 }]) // 不接管（e2 自身 via 原样）
    expect(snap().past.length).toBe(before3c) // 零新单元
    expect(dblConsumed).toEqual([false, false, false])
    // 3d 拖动中断（真实 move+pointercancel=abort）——凭据作废不冒充已提交
    layout(undefined)
    click(hitOf('e1'))
    const before3d = snap().past.length
    segDown(hitOf('e1'), 276, 66)
    docMove(276, 90)
    act(() => { document.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true })) })
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toBeUndefined() // 中断不写（既有 RR2 合同）
    expect(snap().past.length).toBe(before3d)
    dbl(hitOf('e1'), 300, 66) // 无已提交凭据=普通线身加点一次（非采纳）
    await drain() // [E2 回炉 r1-F3] 加点提交经课题链——回显落定后再断言
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // 恰一点（冒记变异=0 即红）
    expect(snap().past.length).toBe(before3d + 1)
    // 3e [UI02 改锚] 原「只读态零分派零写」随三模式入口退役：调线入口不随模式启停，
    // 已选线型下双击线身=普通加点恰一次，线型与色板不被双击改动（双击不充当工具切换）。
    // 「双击必须零分派零写」的面由上方 3a–3d 与 D4b 承担。
    layout(undefined)
    act(() => { useLineageViewStore.getState().toggleLineTool('solid') })
    const before3e = snap().past.length
    dbl(hitOf('e1'), 276, 66)
    await drain()
    s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // 恰一点（与未选线型时的物化点相同）
    expect(snap().past.length).toBe(before3e + 1) // 入口恰一次
    const v3e = useLineageViewStore.getState()
    expect([v3e.tool, v3e.paletteFor, dblConsumed[dblConsumed.length - 1]]).toEqual(['draw-solid', null, true])
  })

  it('D4a 无效格点（legacy 自由 via）门拒不写、不冒记凭据（两击皆走门）', () => {
    layout([{ x: 200.3, y: 66.7 }])
    click(hitOf('e1'))
    beat(hitOf('e1'), 300, 66) // 手动线单拍=零提交（已接纳未记账）
    const before = snap().past.length
    const toastBefore = toastStoreSpy.mock.calls.length // [E2 回炉 r1-F3] 用例内差值计数——异步迟到 toast 跨用例泄漏不污染本格
    dbl(hitOf('e1'), 300, 66)
    dbl(hitOf('e1'), 300, 66)
    const s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 200.3, y: 66.7 }]) // 零写
    expect(snap().past.length).toBe(before) // 零单元
    expect(s.saveStatus).toBe('clean')
    expect(toastStoreSpy).toHaveBeenCalledWith('落点未在车道格点上，已回弹', 'error')
    expect(toastStoreSpy.mock.calls.length - toastBefore).toBe(2) // 冒记变异=第二击被吞即 1 红
    expect(dblConsumed).toEqual([true, true])
  })

  it('D4b SVG 空白双击（blocked 线的撤销命中面）不接管零写：已提交凭据不外借', async () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = snap().past.length
    beat(hitOf('e1'), 276, 66) // 首拍零位移物化（凭据 committed 在手）
    await drain()
    expect(useLineageStore.getState().edges[0]?.via).toEqual([{ x: 278, y: 66 }])
    // 双击落命中层 svg 空白（blocked 线无命中 path=INV-79 撤销面——目标非线身/柄）
    const hitSvg = host!.querySelector('[data-testid="tl-edge-hits"]') as Element
    dbl(hitSvg, 276, 200)
    const s = useLineageStore.getState()
    expect(s.edges[0]?.via).toEqual([{ x: 278, y: 66 }]) // 零写（svg 空白=other 源不接管——other 判别不依赖凭据，桥世界同样成立）
    expect(snap().past.length).toBe(before + 1) // 恰原单元
    expect(dblConsumed).toEqual([false]) // 不接管
  })
})
