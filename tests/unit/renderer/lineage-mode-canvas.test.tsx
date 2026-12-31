// @vitest-environment jsdom
/**
 * [F-LGRAPH-01①U5→UI02 第 8 项] 画布直接操作行为闸。原「三模式画布行为闸」（browse/focus 禁卡
 * 拖拽、edit 开闸；browse/focus 拖空白平移、edit 不平移；focus 点卡=toggle 聚焦）随「编辑/浏览/
 * 聚焦」三模式退役，逐项改为工具与聚焦状态观察：
 * - 拖卡与拖空白平移不需要先切换入口（缺省工具 select 即可）；
 * - 点卡=只选中并联动详情面板（P-13，选中并行不冲突）。聚焦只经工具栏专用钮 lineage-focus-toggle
 *   切换，卡身与星标都不增减聚焦集；专用钮与整页链的用例在 lineage-ui02-selection；
 * - P-8 聚焦描边只按当前图的聚焦集派生（多卡独立），不随线型隐藏；无 dim。
 * [B5 设计稿 §4.1/§3.1/§3.5/§2.2 #16/§11.2——wave C 2026-11-25 断言翻转] 原「drag-hint 文案随三模式」
 *   「切图 focusSet 清空（全局）」两表述已退役：drag-hint 删除（零残留负锚）；切图=按图挂起恢复
 *   （A 的集合驻 A 会话、返回 A 恢复）并复位线型工具；工具栏控件常驻、线型工具可用。
 * always-active（不经 guardedDescribe）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { LineageFocusToggleButton } from '../../../src/renderer/features/lineage/LineageFocusToggleButton'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import type { LineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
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
    updatedAt: 't',
    ...patch
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null
const onNodeClick = vi.fn()

/**
 * 挂画布；传入 focusNodeId 时把工具栏的专用聚焦钮（聚焦唯一切换入口）与画布同挂——
 * 所选卡由页面组合层传入，本件以固定 nodeId 代位，按钮面断言不在此重复。
 */
function mount(nodes: LineageNode[], focusNodeId: string | null = null): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <>
        {focusNodeId !== null && <LineageFocusToggleButton nodeId={focusNodeId} />}
        <LineageTimeline nodes={nodes} edges={[]} onNodeClick={onNodeClick} />
      </>
    )
  })
}

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}
const cardOf = (id: string): HTMLElement => req(`.tl-card[data-node-id="${id}"]`) as HTMLElement
const view = () => useLineageViewStore.getState()
/** 点专用聚焦钮（lineage-focus-toggle）：图 ready 且有传入的卡才可用 */
const clickFocus = (): void => {
  const el = req('[data-testid="lineage-focus-toggle"]') as HTMLButtonElement
  expect(el.disabled, '专用聚焦钮可用').toBe(false)
  act(() => {
    el.click()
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
const pUp = (x: number, y: number): void => {
  act(() => {
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: x, clientY: y }))
  })
}
const click = (el: Element): void => {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }))
  })
}

beforeEach(() => {
  onNodeClick.mockClear()
  useLineageStore.setState({ status: 'ready' }) // 专用聚焦钮与线型工具按图就绪判可用
  useLineageViewStore.setState({
    focusSet: [],
    tool: 'select',
    paletteFor: null,
    navCollapsed: false,
    navWidth: 208,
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
})

describe('UI02 直接操作 —— 拖卡无需切换入口', () => {
  it('缺省（工具 select）即可选中与拖卡：click 选中照常（P-13）；过阈值移动激活占位槽（拖拽专属域）', () => {
    // [B3 §9 新增行] rAF 捕获队列（本例局部 stub——b3 守卫同族）：pMove 后即时断言先 flushRaf（两态兼容冲洗）
    const rafs: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => { rafs.push(cb); return rafs.length })
    vi.stubGlobal('cancelAnimationFrame', () => undefined)
    try {
      mount([node('A'), node('B')])
      expect(view().tool).toBe('select') // 缺省选择工具，无需进入编辑
      click(cardOf('A'))
      expect(onNodeClick).toHaveBeenCalledWith('A', expect.anything()) // P-13 面板联动链保活
      pDown(cardOf('A'), 150, 200)
      pMove(158, 204)
      act(() => {
        rafs.splice(0).forEach((cb) => {
          cb(performance.now())
        })
      })
      expect(q('.drag-slot')).not.toBeNull()
      pUp(158, 204)
      // [B3 §9 断言迁移] propertyName 'left'→'translate'（飞行承载键 translate 化）
      act(() => {
        cardOf('A').dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'translate' }))
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('F-LGRAPH-01①U5 平移小手（拖空白=滚动跟随；无需切换入口）', () => {
  it('拖画布空白：scrollLeft/scrollTop 跟随指针位移（反向——拖内容）', () => {
    mount([node('A')])
    const scroller = req('.timeline') as HTMLElement
    scroller.scrollLeft = 100
    scroller.scrollTop = 50
    pDown(req('.tl-content'), 200, 300) // 空白（非卡/非月标/非工具条）
    // [②U7/挂账⑦] 激活帧 re-base：过阈值（58px）激活但零位移（阈值累积不瞬跳）
    pMove(150, 270)
    expect(scroller.scrollLeft).toBe(100) // 激活帧不跳
    pMove(140, 260) // dx=-10 dy=-10 → 滚动+10/+10（内容随手指）
    pUp(140, 260)
    expect(scroller.scrollLeft).toBe(110)
    expect(scroller.scrollTop).toBe(60)
    expect(scroller.classList.contains('panning')).toBe(false) // 松手摘 grabbing
  })

  it('[R12] 平移激活阈值 5px：阈值内微移不滚不进 grabbing（对照 DRAG_THRESHOLD 先例）；过阈值滚动', () => {
    mount([node('A')])
    const scroller = req('.timeline') as HTMLElement
    scroller.scrollLeft = 100
    pDown(req('.tl-content'), 200, 300)
    pMove(197, 302) // 3.6px < 5——阈值内
    expect(scroller.scrollLeft).toBe(100) // 不滚
    expect(scroller.classList.contains('panning')).toBe(false) // 不进 grabbing
    pMove(194, 300) // 6px ≥ 5——激活（[挂账⑦] re-base：激活帧零位移不瞬跳）
    expect(scroller.scrollLeft).toBe(100)
    pMove(190, 300) // 再移 4px → +4
    expect(scroller.scrollLeft).toBe(104) // 反向随指
    expect(scroller.classList.contains('panning')).toBe(true)
    pUp(194, 300)
  })

  it('拖空白平移，首次越阈值不瞬跳（原编辑入口例——现任何工具态同一入口）', () => {
    mount([node('A')])
    const scroller = req('.timeline') as HTMLElement
    scroller.scrollLeft = 100
    pDown(req('.tl-content'), 200, 300)
    pMove(150, 300)
    expect(scroller.scrollLeft).toBe(100) // 首次过阈只更新原点
    pMove(120, 300)
    expect(scroller.scrollLeft).toBe(130)
    pUp(120, 300)
    expect(scroller.classList.contains('panning')).toBe(false)
  })

  it('点卡身不平移（卡=点选/拖卡面，非空白）', () => {
    mount([node('A')])
    const scroller = req('.timeline') as HTMLElement
    scroller.scrollLeft = 100
    pDown(cardOf('A'), 150, 200)
    pMove(100, 200)
    pUp(100, 200)
    expect(scroller.scrollLeft).toBe(100)
  })
})

describe('UI02 聚焦集 —— 专用钮切换/描边/图域隔离/文案', () => {
  it('卡身只选中：点卡不增减聚焦集、选中照常转发（P-13）；专用聚焦钮标记后仅该卡 accent 边框（P-8）', () => {
    mount([node('A'), node('B'), node('C')], 'A')
    click(cardOf('A'))
    expect(view().focusSet).toEqual([]) // 卡身=只选中，不切换聚焦
    expect(onNodeClick).toHaveBeenCalledWith('A', expect.anything()) // 选中照常转发（P-13）
    expect(cardOf('A').classList.contains('focused')).toBe(false)
    clickFocus() // 专用聚焦钮（lineage-focus-toggle）对所选卡 A 添加标记
    expect(view().focusSet).toEqual(['A'])
    expect(cardOf('A').classList.contains('focused')).toBe(true) // P-8 accent 边框
    expect(cardOf('B').classList.contains('focused')).toBe(false)
    click(cardOf('B')) // 选另一张卡
    expect(view().focusSet, '选中不转移聚焦').toEqual(['A'])
    expect(onNodeClick).toHaveBeenLastCalledWith('B', expect.anything())
    expect(cardOf('B').classList.contains('focused')).toBe(false)
    clickFocus() // 再点同钮取消 A
    expect(view().focusSet).toEqual([])
    expect(cardOf('A').classList.contains('focused')).toBe(false)
  })

  it('点空白=no-op（不取消聚焦——显式清空唯一入口=清空聚焦钮，见 lineage-mode-bar；切换线型与同图重挂不清集合）', () => {
    mount([node('A')], 'A')
    clickFocus()
    expect(view().focusSet).toEqual(['A'])
    click(req('.tl-content')) // 画布空白
    expect(view().focusSet).toEqual(['A'])
    act(() => {
      useLineageViewStore.getState().toggleLineTool('dashed')
      useLineageViewStore.getState().resetForMount()
    })
    expect(view().focusSet, '切换线型与同图重挂保集合').toEqual(['A'])
    expect(cardOf('A').classList.contains('focused')).toBe(true)
  })

  it('[B5 §2.2 #16/#18 断言翻转] 切图=按图挂起恢复：A 的集合驻留 A 会话、目标图空集（图域隔离）、切图复位线型工具；返回 A 恢复原集', () => {
    // 成员有效性以会话 nodes 为准（[B5 §5] 写点剪枝）——离开图前把卡 A 写进活动会话，集合才合法可恢复
    useLineageStore.setState({ nodes: [node('A')], status: 'ready' })
    mount([node('A')], 'A')
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    clickFocus()
    expect([view().focusSet, view().tool]).toEqual([['A'], 'draw-solid'])
    act(() => {
      useLineageStore.getState().setFolder('f-other')
    })
    expect(view().focusSet).toEqual([]) // 目标图空集（新图不继承 A 的 id）
    expect(view().tool, '切图复位线型工具（空集态合法）').toBe('select')
    act(() => {
      useLineageStore.getState().setFolder('__main__')
    })
    expect(view().focusSet, '返回 A 恢复原集（不清 A、不重建第二份）').toEqual(['A'])
  })

  it('[B5 §3.5/§4.1 断言翻转] drag-hint 文案删除（零残留负锚）；画布全亮：无 .dim，聚焦集的卡显示描边，不随线型隐藏', () => {
    mount([node('A'), node('B')], 'A')
    expect(q('[data-testid="drag-hint"]'), 'drag-hint 退役').toBeNull()
    expect(host?.querySelector('.drag-hint')).toBeNull()
    expect(host?.textContent).not.toContain('平移画布')
    expect(host?.textContent).not.toContain('编辑中：拖动')
    expect(cardOf('A').classList.contains('dim')).toBe(false) // 未聚焦也全亮
    clickFocus()
    expect(cardOf('A').classList.contains('focused')).toBe(true) // 聚焦集的卡 accent 描边
    expect(cardOf('B').classList.contains('dim'), '非聚焦卡不 dim（全亮）').toBe(false)
    expect(cardOf('B').classList.contains('focused')).toBe(false)
    act(() => {
      useLineageViewStore.getState().toggleLineTool('dashed')
    })
    expect([view().focusSet, cardOf('A').classList.contains('focused')], '切换线型保集合与描边').toEqual([['A'], true])
    act(() => {
      useLineageViewStore.getState().resetTool()
    })
    expect(
      [view().focusSet, cardOf('A').classList.contains('focused'), cardOf('A').classList.contains('dim')],
      '回到选择仍显示描边、全亮'
    ).toEqual([['A'], true, false])
  })

  it('.timeline 不挂模式类与 .editing（三模式与编辑态类退役——零残留负锚）；平移类仍由 panning 承载', () => {
    mount([node('A')])
    const timeline = req('.timeline')
    const retired = ['mode-browse', 'mode-focus', 'mode-edit', 'editing']
    const retiredOn = (): string[] => retired.filter((c) => timeline.classList.contains(c))
    expect(retiredOn(), '退役类零残留').toEqual([])
    expect(timeline.classList.contains('timeline')).toBe(true)
    pDown(req('.tl-content'), 200, 300)
    pMove(194, 300) // 6px ≥ 5——激活（同 [R12] 阈值例）
    pMove(190, 300)
    expect(timeline.classList.contains('panning')).toBe(true)
    pUp(194, 300)
    expect(timeline.classList.contains('panning')).toBe(false)
    expect(retiredOn(), '平移前后都不挂退役类').toEqual([])
  })
})

// ── [B5 设计稿 §2.3/§3.1/§11.2——wave C 2026-11-25；UI02 第 8 项去三模式] 单排工具栏控件（与画布同挂）──────

const PANES: LineagePaneControls = {
  navCollapsed: false,
  toggleNav: () => undefined,
  sidebar: {
    width: 252,
    collapsed: false,
    onResizeStart: () => undefined,
    onResizeKey: () => undefined,
    collapse: () => undefined,
    expand: () => undefined
  }
}
const toolbarBtn = (testid: string): HTMLButtonElement | null =>
  host?.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`) ?? null

describe('[B5 §2.3/§3.1、UI02] 单排工具栏控件常驻（工具栏与画布同挂）', () => {
  it('保存/撤销重做/缩放/专用聚焦/清空聚焦/图名/左右栏开关在场；线型工具可用（点击生效）；无三模式入口', () => {
    useLineageViewStore.setState({ focusSet: [], tool: 'select', paletteFor: null, zoom: 1 })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root?.render(
        <>
          <LineageToolbar graphName="主图" panes={PANES} />
          <LineageTimeline nodes={[node('A'), node('B')]} edges={[]} onNodeClick={onNodeClick} />
        </>
      )
    })
    for (const id of [
      'lineage-save-btn', 'lineage-undo', 'lineage-redo',
      'lineage-tool-select', 'lineage-tool-solid', 'lineage-tool-dashed',
      'lineage-zoom-out', 'zoom-badge', 'lineage-zoom-in',
      'lineage-focus-toggle', 'lineage-focus-clear', 'lineage-graph-title',
      'lineage-nav-collapse', 'lineage-sidebar-collapse'
    ]) {
      expect(toolbarBtn(id), `${id} 常驻在场`).not.toBeNull()
    }
    expect(toolbarBtn('lineage-graph-title')?.textContent).toBe('主图')
    const editTools = ['lineage-tool-select', 'lineage-tool-solid', 'lineage-tool-dashed', 'lineage-tool-solid-expand', 'lineage-tool-dashed-expand']
    for (const id of editTools) {
      expect(toolbarBtn(id)?.disabled, `${id} 可用（不消失）`).toBe(false)
    }
    // 点击生效：选实线→draw-solid；回选择→select
    act(() => {
      toolbarBtn('lineage-tool-solid')?.click()
    })
    expect(useLineageViewStore.getState().tool, '点实线钮后的工具态').toBe('draw-solid')
    act(() => {
      toolbarBtn('lineage-tool-select')?.click()
    })
    expect(useLineageViewStore.getState().tool, '点选择钮后的工具态').toBe('select')
    // 不可用反例（原「browse/focus 禁用」随模式退役，改按图状态）：图非 ready 时线型工具禁用且点击无效
    act(() => {
      useLineageStore.setState({ status: 'loading' })
    })
    for (const id of editTools) {
      expect(toolbarBtn(id)?.disabled, `${id} 图 loading：禁用（不消失）`).toBe(true)
    }
    act(() => {
      toolbarBtn('lineage-tool-solid')?.click()
    })
    expect(useLineageViewStore.getState().tool, '图 loading：点实线钮无效').toBe('select')
    act(() => {
      useLineageStore.setState({ status: 'ready' })
    })
    expect(toolbarBtn('lineage-tool-solid')?.disabled, 'ready：恢复可用').toBe(false)
    expect(host?.querySelector('[data-testid="drag-hint"]'), 'drag-hint 退役').toBeNull()
    // 三模式入口退役：分段控件与其容器零残留（页面级同题见 lineage-timeline-page）
    expect(host?.querySelectorAll('[aria-label="脉络模式"], [data-testid^="lineage-mode-"]').length).toBe(0)
  })
})
