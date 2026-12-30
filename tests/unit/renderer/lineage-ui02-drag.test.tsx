// @vitest-environment jsdom
/**
 * [UI02 第 4 项「区分线型选择和手势」] 卡身拖拽的取消、防误触、指针归属，以及空白平移的
 * 编辑域排除面。依据：需求「UI02 脉络图直接操作」的操作起点表与「连续画线」
 * （docs/design/2026-12-14_folder-workflow-requirements.md）、实施计划第 4 项
 * （docs/superpowers/plans/2026-12-14-folder-workflow.md）。always-active 裸 describe。
 *
 * 夹具沿 lineage-card-drag：LineageTimeline 直挂＋getBoundingClientRect 定值。
 * 几何=单行三卡（unmeasured 网格算术，格心 76/276/476）：A(12,18)、B(212,18)、
 * C(412,18)，各 128×72；月框 (0,0,600,200)，底缘下拉带 y>200。A 中心 (76,54) 是卡身。
 *
 * 分工：起点仲裁（锚点、星标、卡身）、线型选中后的点击与拖动、画线取消、平移跟随与
 * 第二指由 lineage-ui02-gestures.test.tsx 覆盖；拖拽态空间本体由 lineage-card-drag、
 * lineage-b3-guard 锁定。本件只锁 card-drag-session 与 timeline-pan 新增的面：
 * - 松手前 Esc（已激活调序、停在扩框区）：回原位、零写、无残留；迟到的 pointerup 不重排；
 *   下一笔可操作；Esc 在手势内消费，全局单口不叠退；组词、输入焦点、对话框的 Esc 不取消。
 * - 防误触：拖后本手势 click/dblclick 不选卡、不开篇，下一次独立点击、双击不丢。
 * - 指针归属：他指 move/up/cancel 不替本指收尾；本指系统 cancel 沿 lastClient 落位；
 *   注册表有界 settle（quit／切图出口，经 lineageRegistry.awaitDragSettle 的真实入口）仍受理。
 * - 空白平移：edit 态从线身、悬浮笔记起拖不平移。
 *
 * 工具态：防误触与手势内消费例选线型（UI02 场景）；其余走小手 select 的既有编辑路径。
 * Esc 全局单口由 Probe 直挂 useLineageEscapeKey（LineagePageBody 同装配）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

void makeApiStub({ lineage: { graph: vi.fn(), upsertEdge: vi.fn() } })

import { LINE_TYPE_COLORS, type LineageEdge, type LineageNode } from '../../../src/shared/models/lineage'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { useLineageEscapeKey } from '../../../src/renderer/features/lineage/use-lineage-esc'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function node(id: string): LineageNode {
  return {
    id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022,
    x: null, y: null, month: 9, slot: null, folderId: '__main__', createdAt: 't', updatedAt: 't'
  }
}

/** 手调线（A→C，折点在卡行下方、距 B 下缘超过避障 PAD）——edit 态线身命中层的真实渲染源 */
const EDGE: LineageEdge = {
  id: 'ac', fromNode: 'A', toNode: 'C', label: '线', dashed: false, color: LINE_TYPE_COLORS[0],
  createdAt: 't', updatedAt: 't', via: [{ x: 276, y: 160 }]
}

/** Esc 全局单口探针（LineagePageBody 同装配；INPUT=输入焦点让路例的事件目标） */
function Probe(props: { onClear: () => void }): JSX.Element {
  useLineageEscapeKey(props.onClear)
  return <input data-testid="esc-input" />
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let rafs: FrameRequestCallback[] = []
const reorder = vi.fn()
const onNodeClick = vi.fn()
const openPaper = vi.fn()
const clearSelection = vi.fn()

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}
const cardOf = (id: string): HTMLElement => req(`.tl-card[data-node-id="${id}"]`) as HTMLElement
const frame = (): HTMLElement => req('.month-frame') as HTMLElement

/** 指针事件（jsdom 无 PointerEvent 构造器——MouseEvent 携 pointer 型名；pid 缺省=鼠标型 1） */
const pointer = (type: string, x: number, y: number, pid = 1, target: Element | Document = document): void => {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
  Object.defineProperty(ev, 'pointerId', { value: pid })
  act(() => {
    target.dispatchEvent(ev)
  })
}
const pDown = (el: Element, x: number, y: number, pid = 1): void => pointer('pointerdown', x, y, pid, el)
const pMove = (x: number, y: number, pid = 1): void => pointer('pointermove', x, y, pid)
const pUp = (x: number, y: number, pid = 1): void => pointer('pointerup', x, y, pid)
const pCancel = (x: number, y: number, pid = 1): void => pointer('pointercancel', x, y, pid)
const mouse = (el: Element, type: 'click' | 'dblclick'): void => {
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  })
}
const esc = (target: EventTarget = document): void => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
}
const flushRaf = (): void => {
  act(() => {
    rafs.splice(0).forEach((cb) => cb(performance.now()))
  })
}
const fireEnd = (el: Element): void => {
  act(() => {
    el.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'translate' }))
  })
}
/** 月框 padding-bottom 过渡终局（下拉回落的布局屏障窗口——lineage-b3-guard G11 同款） */
const paddingEnd = (): void => {
  act(() => {
    frame().dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'padding-bottom' }))
  })
}

function stubRect(el: Element, x: number, y: number, w = 128, h = 72): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON: () => ({})
  } as unknown as DOMRect)
}

function unmount(): void {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
}

/** 整图夹具：Esc 单口＋时间线（三卡）＋几何定值；line 缺省选中实线线型（UI02 场景） */
function mount(opts: { line?: boolean; edges?: LineageEdge[] } = {}): void {
  unmount()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <>
        <Probe onClear={clearSelection} />
        <LineageTimeline
          nodes={[node('A'), node('B'), node('C')]}
          edges={opts.edges ?? []}
          onNodeClick={onNodeClick}
          onOpenPaper={openPaper}
          onReorderMonthSlots={reorder}
        />
      </>
    )
  })
  stubRect(req('.tl-content'), 0, 0, 1000, 800)
  stubRect(frame(), 0, 0, 600, 200)
  stubRect(cardOf('A'), 12, 18)
  stubRect(cardOf('B'), 212, 18)
  stubRect(cardOf('C'), 412, 18)
  if (opts.line !== false) {
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
  }
}

/** 按下 A 卡身中心并过阈激活（拖卡离流、占位槽在场；拖影位移 6px 4px） */
function activate(pid = 1): void {
  pDown(cardOf('A'), 76, 54, pid)
  pMove(82, 58, pid)
  flushRaf()
  expect(cardOf('A').classList.contains('dragging'), '布防卫：拖拽已激活').toBe(true)
  expect(q('.drag-slot'), '布防卫：占位槽在场').not.toBeNull()
}

beforeEach(() => {
  rafs = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => { rafs.push(cb); return rafs.length })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  reorder.mockClear()
  onNodeClick.mockClear()
  openPaper.mockClear()
  clearSelection.mockClear()
  useLineageViewStore.setState({
    focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null,
    tool: 'select', paletteFor: null, zoom: 1
  })
})
afterEach(() => {
  unmount()
  document.querySelectorAll('[role="dialog"], [role="menu"]').forEach((el) => el.remove())
  vi.unstubAllGlobals()
})

describe('UI02 拖后防误触（线型选中）', () => {
  it('拖后本手势 click/dblclick 不选卡、不开篇；下一次独立点击、双击不丢', () => {
    mount()
    activate()
    pMove(500, 54) // 组末
    pUp(500, 54)
    mouse(cardOf('A'), 'click')
    mouse(cardOf('A'), 'dblclick')
    expect(onNodeClick, '手势 click 不选中').not.toHaveBeenCalled()
    expect(openPaper, '手势 dblclick 不开篇').not.toHaveBeenCalled()
    fireEnd(cardOf('A'))
    expect(reorder).toHaveBeenCalledTimes(1)
    pDown(cardOf('B'), 276, 54)
    pUp(276, 54)
    mouse(cardOf('B'), 'click')
    mouse(cardOf('B'), 'dblclick')
    expect(onNodeClick).toHaveBeenCalledWith('B', expect.anything())
    expect(openPaper).toHaveBeenCalledWith('paper-B')
  })
})

describe('UI02 松手前 Esc=取消本次拖拽（回原位、零写、无残留）', () => {
  function expectRestored(): void {
    expect(q('.drag-slot')).toBeNull()
    expect(Array.from(frame().querySelectorAll('.tl-card')).map((c) => (c as HTMLElement).dataset.nodeId)).toEqual(['A', 'B', 'C'])
    expect(cardOf('A').classList.contains('dragging')).toBe(false)
    expect(cardOf('A').getAttribute('style') ?? '', '拖卡 inline 全清').toBe('')
    expect(frame().classList.contains('stretch')).toBe(false)
    expect(frame().style.getPropertyValue('--lg-pull')).toBe('')
    expect(req('.tl-edges').classList.contains('dimmed')).toBe(false)
    expect(reorder).not.toHaveBeenCalled()
    expect(onNodeClick).not.toHaveBeenCalled()
  }

  it.each([{ stage: 'active', name: '已激活调序' }, { stage: 'extend', name: '停在扩框区' }] as const)(
    '松手前 Esc（$name）：回原位零写无残留；迟到 pointerup 不重排；下一笔可操作',
    ({ stage }) => {
      mount({ line: false })
      activate()
      if (stage === 'extend') {
        pMove(300, 250) // 框底缘下拉带：月框扩展在场
        flushRaf()
        expect(frame().classList.contains('stretch'), '布防卫：扩框在场').toBe(true)
      } else {
        pMove(277, 54) // 已调序：占位槽移到 B 后
        flushRaf()
      }
      esc()
      expectRestored()
      pUp(480, 250) // 迟到的松手
      mouse(cardOf('A'), 'click') // 取消后的本手势 click 不选中
      fireEnd(cardOf('A'))
      expectRestored()
      if (stage === 'extend') paddingEnd() // .stretch 回落的布局屏障窗口（G11 同款）
      pDown(cardOf('B'), 276, 54)
      pMove(282, 58)
      flushRaf()
      expect(cardOf('B').classList.contains('dragging'), '下一笔可激活').toBe(true)
      pMove(482, 58)
      pUp(482, 58)
      fireEnd(cardOf('B'))
      expect(reorder).toHaveBeenCalledTimes(1)
      expect(reorder).toHaveBeenCalledWith(['A', 'C', 'B'], 'B', expect.anything())
    }
  )

  it('Esc 在手势内消费：全局单口不清选择，线型保持', () => {
    mount()
    activate()
    esc()
    expect(q('.drag-slot')).toBeNull()
    expect(clearSelection, '一次 Esc 只处理最上一层').not.toHaveBeenCalled()
    expect(useLineageViewStore.getState().tool).toBe('draw-solid')
    pUp(300, 54)
    fireEnd(cardOf('A'))
    expect(reorder).not.toHaveBeenCalled()
    esc() // 手势已结束：同一 Esc 到达全局单口
    expect(clearSelection).toHaveBeenCalledTimes(1)
  })

  const notCanvasEsc: Array<[string, () => void]> = [
    ['IME 组词期', () => {
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }))
      })
    }],
    ['输入焦点内', () => esc(req('[data-testid="esc-input"]'))],
    ['对话框在场', () => {
      const dialog = document.createElement('div')
      dialog.setAttribute('role', 'dialog')
      document.body.appendChild(dialog)
      esc()
    }]
  ]
  it.each(notCanvasEsc)('非画布 Esc 不取消拖卡：%s', (_name, fire) => {
    mount({ line: false })
    activate()
    pMove(277, 54)
    flushRaf()
    fire()
    expect(q('.drag-slot'), '手势存活').not.toBeNull()
    expect(cardOf('A').classList.contains('dragging')).toBe(true)
    pUp(277, 54)
    fireEnd(cardOf('A'))
    expect(reorder).toHaveBeenCalledWith(['B', 'A', 'C'], 'A', expect.anything())
  })
})

describe('UI02 拖拽指针归属与系统取消', () => {
  it('他指 move/up/cancel 不驱动、不收尾、不取消本指会话；本指系统 cancel 沿 lastClient 落位', () => {
    mount({ line: false })
    activate(1)
    pMove(480, 54, 2) // 他指（pid=2）
    flushRaf()
    expect(cardOf('A').style.translate, '他指 move 不驱动拖影').toBe('6px 4px')
    pUp(480, 54, 2)
    pCancel(9999, 9999, 2)
    expect(q('.drag-slot'), '他指 up/cancel 后本指会话存活').not.toBeNull()
    expect(cardOf('A').classList.contains('dragging')).toBe(true)
    expect(reorder).not.toHaveBeenCalled()
    pMove(300, 54, 1)
    flushRaf()
    pCancel(200, 400, 1) // 本指系统取消：事件坐标在框外，落位沿 lastClient (300,54)
    fireEnd(cardOf('A'))
    expect(reorder).toHaveBeenCalledTimes(1)
    expect(reorder).toHaveBeenCalledWith(['B', 'A', 'C'], 'A', expect.anything())
  })

  it('注册表有界 settle（quit／切图出口）在指针绑定下仍受理：无 pointerId 的合成 cancel 按 lastClient 落位', async () => {
    mount({ line: false })
    activate(7) // 触控／笔型主指（pointerId≠鼠标型 1）
    pMove(277, 54, 7)
    flushRaf()
    let settled: Promise<void> = Promise.resolve()
    await act(async () => {
      settled = lineageRegistry.awaitDragSettle(useLineageStore.getState().folderId)
      await Promise.resolve()
    })
    expect(q('.drag-slot'), '有界 settle 请求被会话受理').toBeNull()
    fireEnd(cardOf('A'))
    await act(async () => {
      await settled
    })
    expect(reorder).toHaveBeenCalledWith(['B', 'A', 'C'], 'A', expect.anything())
  })
})

describe('UI02 空白平移的编辑域排除面', () => {
  it('edit 态从线身、悬浮笔记起拖不平移', () => {
    mount({ edges: [EDGE] }) // 线身与笔记均在场，按下不能同时启动平移
    act(() => {
      useLineageStore.setState({
        floatingNotes: [{ id: 'n1', folderId: '__main__', x: 250, y: 120, content: '笔记', createdAt: 't', updatedAt: 't' }]
      })
    })
    flushRaf() // 走线经 rAF 合并后采集快照——线身命中层在此帧渲染
    const pane = req('.timeline') as HTMLElement
    pane.scrollLeft = 100
    for (const surface of ['.tl-edge-hit[data-edge-id="ac"]', '.tl-note']) {
      pDown(req(surface), 276, 140) // 布防卫：编辑域对象在场
      pMove(236, 100) // 首次过阈只更新平移原点；第二次移动才可能产生实际滚动
      pMove(206, 90)
      expect(pane.classList.contains('panning'), surface).toBe(false)
      pUp(206, 90)
    }
    expect(pane.scrollLeft).toBe(100)
    expect(pane.classList.contains('panning')).toBe(false)
  })
})

describe('V08d 布局变化后指针没有继续移动', () => {
  it('一次越过原框底缘 100px，新行撑高后补亮目标；再移到实际框外不写入', () => {
    mount()
    const box = frame()
    vi.mocked(box.getBoundingClientRect).mockImplementation(() =>
      new DOMRect(0, 0, 600, box.classList.contains('stretch') ? 426 : 200))
    pDown(cardOf('A'), 76, 54)
    pMove(376, 300)
    flushRaf()
    expect(box.classList.contains('stretch')).toBe(true)
    flushRaf()
    expect(box.querySelectorAll('.drag-slot.target').length).toBe(1)
    pMove(376, 520)
    flushRaf()
    flushRaf()
    expect(box.querySelectorAll('.drag-slot.target').length).toBe(0)
    pUp(376, 520)
    fireEnd(cardOf('A'))
    expect(reorder).not.toHaveBeenCalled()
  })

  it('拖动中缩放，拖影保持抓点；冻结底边同比例换算，不在原底边误拉新行', () => {
    mount()
    // 已横滚 40、纵滚 120，围绕内容原点放大后，未撑高的底边在 -120 + 320 × 1.1 = 232。
    const pane = req('.timeline')
    pane.scrollLeft = 40
    pane.scrollTop = 120
    stubRect(req('.tl-content'), -40, -120, 1000, 800)
    pDown(cardOf('A'), 76, 54)
    pMove(300, 190)
    flushRaf()
    const card = cardOf('A')
    expect(card.style.translate).toBe('224px 136px')
    stubRect(frame(), 4, 12, 660, 220)
    act(() => { useLineageViewStore.getState().zoomStep(1) })
    flushRaf()
    const offsets = card.style.translate.split(' ').map(parseFloat)
    expect(4 + (76 + offsets[0]!) * 1.1).toBeCloseTo(300)
    expect(12 + (54 + offsets[1]!) * 1.1).toBeCloseTo(190)
    pMove(300, 225)
    flushRaf()
    expect(frame().classList.contains('stretch')).toBe(false)
    pMove(300, 243)
    flushRaf()
    expect(frame().classList.contains('stretch')).toBe(true)
    expect(parseFloat(frame().style.getPropertyValue('--lg-pull'))).toBeCloseTo(10)
    esc()
    expect(reorder).not.toHaveBeenCalled()
  })
})
