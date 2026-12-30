// @vitest-environment jsdom
/**
 * [B3 / UI02] 候选可见性：所有未占实格均可选；目标唯一，已占格不画 faded。
 * M5 在下拉前保留原行满负锚；下拉后按一整行新格和实际落点查验。
 * 旧布局依据 docs/design/2026-11-22_b3-drag-frame-g-g2-design.md §6。
 *
 * 几何定值：injectW 752→归一化 W=728→N=4/M=3（capacity 四锚同系）。
 * cell k 坐标=candidateSlotAt(k,728)（FRAME_PAD_LEFT 12/FRAME_PAD_TOP 38/
 * PITCH_X 200/奇行相位 100）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { candidateSlotAt } from '../../../src/renderer/features/lineage/card-drag-grid'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function node(id: string): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2022,
    x: null,
    y: null,
    month: 9,
    slot: null,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't'
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null
const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}
const cardOf = (id: string): HTMLElement => req(`.tl-card[data-node-id="${id}"]`) as HTMLElement

const reorder = vi.fn()
const onNodeClick = vi.fn()

function mount(nodes: LineageNode[]): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <LineageTimeline nodes={nodes} edges={[]} onNodeClick={onNodeClick} onReorderMonthSlots={reorder} />
    )
  })
}

/** W 注入（lineage-drag-session-grid 同法：frame inline width→挂载帧同步首读；
 *  752−pad24=归一化 728→N=4/M=3） */
const injectW = async (nodes: LineageNode[], w: number): Promise<void> => {
  req('.month-frame').setAttribute('style', `width: ${w}px; padding-left: 12px; padding-right: 12px; border-left-width: 0px; border-right-width: 0px`)
  await act(async () => {
    root?.render(
      <LineageTimeline nodes={nodes.map((n) => ({ ...n }))} edges={[]} onNodeClick={onNodeClick} onReorderMonthSlots={reorder} />
    )
  })
}

const pDown = (el: Element, x: number, y: number): void => {
  act(() => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }))
  })
}
const pMove = (x: number, y: number): void => {
  act(() => {
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }))
  })
}

function stubFrame(x: number, y: number, w = 600, h = 200): void {
  vi.spyOn(req('.month-frame'), 'getBoundingClientRect').mockReturnValue({
    left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y,
    toJSON: () => ({})
  } as unknown as DOMRect)
}

// ── rAF 捕获队列（lineage-b3-frame 同族）：flushRaf=冲洗一帧（实现批后
//    move 批次化——现行同步路径下 flush 为无害冲洗，两态共用） ──
let rafs: FrameRequestCallback[] = []
beforeEach(() => {
  rafs = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    rafs.push(cb)
    return rafs.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  reorder.mockClear()
  onNodeClick.mockClear()
  useLineageViewStore.setState({ focusSet: [], navCollapsed: false, navWidth: 208 })
})
afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const flushRaf = (): void => {
  act(() => {
    rafs.splice(0).forEach((cb) => {
      cb(performance.now())
    })
  })
}

describe('[B3 / UI02] G 空槽 occupancy mask', () => {
  it('M1 被占格零 faded+末行未占全画：3 卡 W=728（cap4/3）插位 1——候选恰=cell3（612,38）；红因=现行占用格 {0,2} 在画', async () => {
    const nodes = [node('A'), node('B'), node('C')]
    mount(nodes)
    await injectW(nodes, 752)
    stubFrame(0, 0)
    pDown(cardOf('A'), 60, 40)
    pMove(66, 44)
    flushRaf() // 激活
    pMove(277, 40) // B（cell1）中心 276 右 1px → insertIdx=1
    flushRaf()
    // 预览布局：kids=[B, 占位@1, C]→cells {0,1,2} 全占；末行（row0 cap4）未占=cell3
    const cands = [...host!.querySelectorAll('.drag-slot.cand')] as HTMLElement[]
    // 红：现行全 cell 画（k∈{0,2}——两格均被 B/C 占用）
    expect(cands.length).toBe(1)
    const want = candidateSlotAt(3, 728)
    expect(cands[0]?.style.left).toBe(`${want.x}px`)
    expect(cands[0]?.style.top).toBe(`${want.y}px`)
  })

  it('M2 唯一加深槽：当前插入占位槽挂 target 类且唯一、候选零 target（红因=现行无加深类——文案「置 入」锚沿承）', async () => {
    const nodes = [node('A'), node('B'), node('C')]
    mount(nodes)
    await injectW(nodes, 752)
    stubFrame(0, 0)
    pDown(cardOf('A'), 60, 40)
    pMove(66, 44)
    flushRaf()
    pMove(277, 40)
    flushRaf()
    const ph = req('.drag-slot:not(.cand)')
    // 红：现行占位槽类面={drag-slot}（无加深）
    expect(ph.classList.contains('target')).toBe(true)
    expect(host!.querySelectorAll('.drag-slot.target').length).toBe(1)
    const cands = [...host!.querySelectorAll('.drag-slot.cand')]
    expect(cands.some((c) => c.classList.contains('target'))).toBe(false)
    expect(ph.textContent).toBe('置 入')
  })

  it('M5 四卡满行无候选，下拉到奇行左格；空位不压实卡，落位明确写格 4', async () => {
    const nodes = [node('A'), node('B'), node('C'), node('D')]
    mount(nodes)
    await injectW(nodes, 752)
    stubFrame(0, 0, 600, 400)
    pDown(cardOf('A'), 60, 40)
    pMove(66, 44)
    flushRaf()
    expect(host!.querySelectorAll('.drag-slot.cand').length).toBe(0)
    pMove(240, 440)
    flushRaf()
    expect(req('.month-frame').classList.contains('stretch')).toBe(true)
    const rows = host!.querySelectorAll('.month-frame .tl-row')
    const ph = req('.drag-slot:not(.cand)')
    expect(rows.length).toBe(2)
    expect(rows[1]?.firstElementChild === ph).toBe(true)
    expect(ph.textContent).toBe('置 入')
    expect(ph.classList.contains('target')).toBe(true)
    // 源格 0 和第 5、6 格空出；B/C/D 仍占 1、2、3，不再紧缩到 0、1、2。
    const cands = [...host!.querySelectorAll<HTMLElement>('.drag-slot.cand')]
    expect(cands.map((c) => [c.style.left, c.style.top])).toEqual([
      ['12px', '38px'], ['312px', '182px'], ['512px', '182px']
    ])
    act(() => { document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 240, clientY: 440 })) })
    act(() => { cardOf('A').dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'translate' })) })
    expect(reorder).toHaveBeenCalledTimes(1)
    expect(reorder).toHaveBeenCalledWith(['B', 'C', 'D', 'A'], 'A', expect.objectContaining({
      landing: expect.objectContaining({ width: 728, slot: 4 })
    }))
  })
})
