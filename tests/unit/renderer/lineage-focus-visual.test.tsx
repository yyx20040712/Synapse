// @vitest-environment jsdom
/**
 * [B5 设计稿 §4 无 dim 的聚焦视觉规格/§4.2 第 6 条/§4.3/§11.2/§13.1 INV-145——wave C 2026-11-25]
 * 本件自 lineage-zoom-dim.test.tsx 更名并重写（旧文件名与全部 dim 合同退役——不是只删红例）：
 * - 翻案：原「聚焦 dim（非聚焦卡/全部线 opacity 0.3；bright=focus∪双向一度邻接常亮）」退役。
 *   所有工具态、空/非空聚焦集，卡与边一律全亮（不挂 .dim、根不挂 .dimmed-focus、边无 inline
 *   opacity、无 bright 邻接计算）；聚焦集本集卡挂 .focused（accent 描边）。
 * - [UI02 第 8 项] 三模式入口退役：描边不再按模式门控——原「仅 focus 显示、browse 保留集合但
 *   隐藏描边、模式切换保集合」逐项改锚为「各工具态显示同一集合、切线型保集合」；边 hover
 *   扫描合并为单一扫描恒在场（空集也可 hover），合并扫描经单帧 rAF 落地后断言。
 * - 「缩放后不变」：zoom 改变不引入任何 dim/聚焦视觉变化。
 * - 无 dim CSS：皮肤件零 .dim/.dimmed-focus 规则；accent 描边在场；拖拽 .tl-edges.dimmed 保留
 *   （拖拽 dimmed 是独立视觉态，不属于被删的 focus dim——不得误删）。
 * - 原「A1 挂载 reset」「U7 画布缩放」非 dim 用例沿承（[UI02] 同图重挂保线型、保聚焦、收色板；
 *   缩放角标用例随 ZoomBadge 退役，百分比复位钮断言迁 lineage-toolbar-session 缩放控件）。
 * always-active 裸 describe。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const LINEAGE_DIR = join(process.cwd(), 'src/renderer/features/lineage')
const lineageCss = readFileSync(join(process.cwd(), 'src/renderer/shared/theme-lineage.css'), 'utf8')
const navCss = readFileSync(join(process.cwd(), 'src/renderer/shared/theme-lineage-nav.css'), 'utf8')
const dragCss = readFileSync(join(process.cwd(), 'src/renderer/shared/theme-lineage-drag.css'), 'utf8')

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2022,
    x: null,
    y: null,
    month: null,
    slot: null,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't',
    ...patch
  }
}

function edge(id: string, from: string, to: string): LineageEdge {
  return { id, fromNode: from, toNode: to, label: '', dashed: false, color: '#1e3a8a', createdAt: 't', updatedAt: 't' }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  vi.unstubAllGlobals()
  useLineageStore.setState({ nodes: [], edges: [], queue: [], undoStack: [], redoStack: [], saveStatus: 'clean' })
  useLineageViewStore.setState({ focusSet: [], tool: 'select', zoom: 1 })
})

function cardOf(id: string): HTMLElement {
  const el = host?.querySelector(`.tl-card[data-node-id="${id}"]`)
  if (!(el instanceof HTMLElement)) throw new Error(`小卡未渲染：${id}`)
  return el
}
const setView = (patch: Partial<ReturnType<typeof useLineageViewStore.getState>>): void => {
  act(() => {
    useLineageViewStore.setState(patch)
  })
}
const CHAIN = (): { nodes: LineageNode[]; edges: LineageEdge[] } => ({
  nodes: [node('A', { month: 9 }), node('B', { month: 9 }), node('C', { month: 10 })],
  edges: [edge('e-ab', 'A', 'B')]
})

describe('[B5 §4.1] 无 dim 聚焦视觉——全亮', () => {
  it('聚焦集非空：所有卡不挂 .dim（含非邻接卡）；连线层根不挂 .dimmed-focus、逐径无 .dim、无 inline opacity（原 bright∪邻接判定退役）', () => {
    setView({ focusSet: ['A'] })
    const g = CHAIN()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    // 原 C4 判定：B（A 的一度邻接）常亮、C（非邻接）dim——现一律全亮
    expect(cardOf('A').classList.contains('dim')).toBe(false)
    expect(cardOf('B').classList.contains('dim')).toBe(false)
    expect(cardOf('C').classList.contains('dim')).toBe(false)
    expect(host?.querySelector('.tl-card.dim')).toBeNull()
    const svg = host?.querySelector('svg.tl-edges')
    expect(svg?.classList.contains('dimmed-focus')).toBe(false)
    expect(host?.querySelector('path.tl-edge.dim')).toBeNull()
    for (const path of host?.querySelectorAll('path.tl-edge') ?? []) {
      expect((path as SVGPathElement).style.opacity, '基态=零 inline opacity（无 dim）').toBe('')
    }
  })

  it('聚焦集空：无 .dim、无 .dimmed-focus、无 .focused（空集合法——与集非空同为全亮）', () => {
    setView({ focusSet: [] })
    const g = CHAIN()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    for (const id of ['A', 'B', 'C']) {
      expect(cardOf(id).classList.contains('dim'), `${id} 全亮`).toBe(false)
      expect(cardOf(id).classList.contains('focused'), `${id} 空集无描边`).toBe(false)
    }
    expect(host?.querySelector('svg.tl-edges')?.classList.contains('dimmed-focus')).toBe(false)
  })

  // [UI02] 原「browse/edit 集非空同样全亮」的模式循环随三模式退役：无 dim 合同改在三种工具态下核对。
  it('各工具态（select/draw-solid/draw-dashed）集非空同样全亮（focusSet 数据跨工具保留但零 dim）', () => {
    setView({ focusSet: ['A'] })
    const g = CHAIN()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    for (const tool of ['select', 'draw-solid', 'draw-dashed'] as const) {
      setView({ tool })
      for (const id of ['A', 'B', 'C']) expect(cardOf(id).classList.contains('dim'), `${tool}：${id}`).toBe(false)
      expect(host?.querySelector('svg.tl-edges')?.classList.contains('dimmed-focus')).toBe(false)
    }
  })
})

describe('[B5 §4.1、UI02] accent 描边——聚焦集内卡片显示 .focused（不随工具或线型变化）', () => {
  it('聚焦集非空：本集卡挂 .focused，非本集卡不挂', () => {
    setView({ focusSet: ['A', 'C'] })
    const g = CHAIN()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    expect(cardOf('A').classList.contains('focused')).toBe(true)
    expect(cardOf('C').classList.contains('focused')).toBe(true)
    expect(cardOf('B').classList.contains('focused'), '邻接卡不入集（无邻接加亮）').toBe(false)
    expect(host?.querySelectorAll('.tl-card.focused')).toHaveLength(2)
  })

  // [UI02] 原「浏览保留集合但隐藏描边；编辑与聚焦均显示同一集合（模式切换不清集合）」随三模式
  // 入口退役改锚：不再有隐藏描边的入口——各工具态均显示同一集合，切换线型不清集合。
  it('切换线型保留集合并持续显示同一集合的描边（各工具态均不隐藏描边）', () => {
    setView({ focusSet: ['A'] })
    const g = CHAIN()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    expect(cardOf('A').classList.contains('focused')).toBe(true)
    for (const tool of ['draw-solid', 'select', 'draw-dashed'] as const) {
      setView({ tool, paletteFor: null })
      expect(useLineageViewStore.getState().focusSet, `${tool}：集合保留`).toEqual(['A'])
      expect(host?.querySelectorAll('.tl-card.focused'), `${tool}：描边不隐藏`).toHaveLength(1)
      expect(cardOf('A').classList.contains('focused')).toBe(true)
    }
  })

  it('选中 .sel 与聚焦描边可组合（不能用 dim 代替选中环）', () => {
    setView({ focusSet: ['A'] })
    const g = CHAIN()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} selectedNodeId="A" />)
    expect(cardOf('A').classList.contains('sel')).toBe(true)
    expect(cardOf('A').classList.contains('focused')).toBe(true)
    expect(cardOf('A').classList.contains('dim')).toBe(false)
  })
})

describe('[B5 §4.1/§4.2 第 3 条、UI02] 边 hover——单一扫描（与聚焦集是否为空无关）', () => {
  const rafs: FrameRequestCallback[] = []
  const stubRaf = (): void => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
      rafs.push(cb)
      return rafs.length
    })
    vi.stubGlobal('cancelAnimationFrame', () => undefined)
  }
  const flushRafs = (): void => {
    act(() => {
      rafs.splice(0).forEach((cb) => cb(0))
    })
  }
  const stubRect = (el: Element, x: number, y: number, w = 128, h = 72): void => {
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y,
      toJSON: () => ({})
    } as unknown as DOMRect)
  }
  /** d 属性最长段中点（jsdom 零布局——几何由 d 值单源推导） */
  const longestSegMid = (d: string): { x: number; y: number } => {
    const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
    const pts: Array<{ x: number; y: number }> = []
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i]!, y: nums[i + 1]! })
    let best = { x: 0, y: 0 }
    let bestLen = -1
    for (let i = 0; i + 1 < pts.length; i++) {
      const len = Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y)
      if (len > bestLen) {
        bestLen = len
        best = { x: (pts[i]!.x + pts[i + 1]!.x) / 2, y: (pts[i]!.y + pts[i + 1]!.y) / 2 }
      }
    }
    return best
  }
  const docMove = (x: number, y: number): void => {
    act(() => { document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y })) })
  }
  const visEdge = (id: string): SVGPathElement => host!.querySelector(`path.tl-edge[data-edge-id="${id}"]`) as SVGPathElement
  const hitEdge = (id: string): SVGElement => {
    const el = host!.querySelector(`.tl-edge-hit[data-edge-id="${id}"]`)
    if (!(el instanceof SVGElement)) throw new Error('命中层未渲染')
    return el
  }
  /** 布局：A(12,30) B(412,30) 同月框；边 e1（A→B） */
  const layout = (): void => {
    stubRaf()
    const nodes = [node('A'), node('B')]
    const edges = [edge('e1', 'A', 'B')]
    useLineageStore.setState({ nodes, edges, saveStatus: 'clean', queue: [], undoStack: [], redoStack: [] })
    mount(<LineageTimeline nodes={nodes} edges={edges} />)
    stubRect(host!.querySelector('.month-frame') as HTMLElement, 0, 0, 800, 200)
    stubRect(host!.querySelector('.tl-content') as HTMLElement, 0, 0, 800, 400)
    stubRect(host!.querySelector('.tl-card[data-node-id="A"]') as HTMLElement, 12, 30)
    stubRect(host!.querySelector('.tl-card[data-node-id="B"]') as HTMLElement, 412, 30)
    flushRafs()
  }

  it('聚焦集空：hover 扫描激活——指针落线身挂 .hovered、移开即撤；线不挂 .dim（原「空集=零 hover 面」翻转）', () => {
    setView({ focusSet: [] })
    layout()
    const before = visEdge('e1')
    expect(before.classList.contains('dim')).toBe(false)
    const mid = longestSegMid(hitEdge('e1').getAttribute('d') ?? '')
    docMove(mid.x, mid.y)
    flushRafs() // [UI02] 合并扫描经单帧 rAF 落地——真实单帧后断言
    expect(visEdge('e1').classList.contains('hovered'), '空集也可 hover（单一扫描恒在场）').toBe(true)
    expect(visEdge('e1').classList.contains('dim')).toBe(false)
    docMove(700, 500)
    flushRafs()
    expect(visEdge('e1').classList.contains('hovered')).toBe(false)
  })

  it('聚焦集非空：hover 命中线挂 .hovered 且不挂 .dim（原「dim+hovered 并挂」翻转）', () => {
    setView({ focusSet: ['C'] })
    layout()
    const mid = longestSegMid(hitEdge('e1').getAttribute('d') ?? '')
    docMove(mid.x, mid.y)
    flushRafs()
    expect(visEdge('e1').classList.contains('hovered')).toBe(true)
    expect(visEdge('e1').classList.contains('dim')).toBe(false)
    expect(host!.querySelector('svg.tl-edges')?.classList.contains('dimmed-focus')).toBe(false)
  })

  // [UI02] 原「browse 不走 focus hover 扫描（对照：不挂 .hovered）」随三模式入口退役——扫描不再
  // 按模式启停。对照改锚为不变负例：悬停高亮不盖过选中态（扫描与命中层 pointerover 两源同判）。
  it('对照：已选中的线悬停只呈现 .selected、不挂 .hovered（原「browse 不走 hover 扫描」改锚）', () => {
    setView({ focusSet: [] })
    layout()
    const mid = longestSegMid(hitEdge('e1').getAttribute('d') ?? '')
    act(() => { hitEdge('e1').dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    docMove(mid.x, mid.y)
    flushRafs()
    act(() => { hitEdge('e1').dispatchEvent(new MouseEvent('pointerover', { bubbles: true })) })
    expect([visEdge('e1').classList.contains('selected'), visEdge('e1').classList.contains('hovered')]).toEqual([true, false])
  })
})

describe('[B5 §4.1] 缩放后不变', () => {
  it('zoom 1→1.5→0.6：无 dim、本集卡 .focused 不变、边无 inline opacity', () => {
    setView({ focusSet: ['A'] })
    const g = CHAIN()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    for (const zoom of [1.5, 0.6, 1]) {
      setView({ zoom })
      for (const id of ['A', 'B', 'C']) expect(cardOf(id).classList.contains('dim'), `zoom=${zoom}：${id}`).toBe(false)
      expect(cardOf('A').classList.contains('focused'), `zoom=${zoom}：本集卡描边不变`).toBe(true)
      expect(host?.querySelector('svg.tl-edges')?.classList.contains('dimmed-focus')).toBe(false)
      for (const path of host?.querySelectorAll('path.tl-edge') ?? []) {
        expect((path as SVGPathElement).style.opacity).toBe('')
      }
    }
  })
})

describe('[B5 §4.2 第 1/4/5 条] 无 dim CSS 与旧链零残留', () => {
  it('皮肤件零 .tl-card.dim/.tl-edge.dim/.dimmed-focus 规则；accent 描边=2px accent outline、offset 1px', () => {
    const skins = lineageCss + navCss
    expect(skins).not.toMatch(/\.tl-card\.dim\b/)
    expect(skins).not.toMatch(/\.tl-edge\.dim\b/)
    expect(skins).not.toContain('dimmed-focus')
    // [UI02] 描边由 .timeline .tl-card.focused 与 .tl-card.focused 双选择器承载（原 .timeline.editing 前缀退役）
    expect(navCss).toMatch(/\.timeline \.tl-card\.focused,\s*\.tl-card\.focused\s*\{[^}]*outline:\s*2px solid var\(--accent\);[^}]*outline-offset:\s*1px/)
  })

  it('拖拽 dimmed（独立视觉态）保留——不得随 focus dim 误删；普通 hover 回升规则保留', () => {
    expect(dragCss).toMatch(/\.tl-edges\.dimmed\s*\{\s*opacity:\s*\.18;/)
    expect(lineageCss).toMatch(/\.tl-edge\.hovered\s*\{\s*stroke-width:\s*2\.6;/)
    expect(lineageCss).not.toMatch(/\.tl-edge\.hovered[^{]*\{[^}]*opacity/) // 回升值=inline 单源（RR10）
  })

  it('源码级零残留：focus-bright.ts/ZoomBadge.tsx 已删；timeline-interactions 不再 import 判定集、不产出 bright/dim', () => {
    expect(existsSync(join(LINEAGE_DIR, 'focus-bright.ts')), 'focus-bright.ts 不得回填').toBe(false)
    expect(existsSync(join(LINEAGE_DIR, 'ZoomBadge.tsx')), 'ZoomBadge.tsx 不得回填').toBe(false)
    const interactions = readFileSync(join(LINEAGE_DIR, 'timeline-interactions.ts'), 'utf8')
    expect(interactions).not.toContain('focus-bright')
    expect(interactions).not.toContain('brightIds')
    expect(interactions).not.toContain('dimActive')
    const geom = readFileSync(join(LINEAGE_DIR, 'edge-overlay-geom.ts'), 'utf8')
    expect(geom).not.toMatch(/export function edgeVisualOpacity\(args:\s*\{[^}]*focusDim/)
  })
})

describe('A1 挂载 reset（与数据暂存 P-2 正交）', () => {
  // [UI02] 原「工具态归位、mode 保持原值」随三模式入口退役：同图重挂只收色板——保线型、保聚焦。
  it('resetForMount：保留所选线型与聚焦集，只收起色板；navWidth 记忆不重置（P-17）', () => {
    useLineageViewStore.setState({ focusSet: ['A', 'B'], tool: 'draw-solid', paletteFor: 'solid', navWidth: 260 })
    useLineageViewStore.getState().resetForMount()
    const v = useLineageViewStore.getState()
    expect(v.focusSet).toEqual(['A', 'B']) // 活动图聚焦集驻留（清空的显式入口是 clearFocus）
    expect(v.tool).toBe('draw-solid') // 线型是样式，不随页面重挂复位
    expect(v.paletteFor).toBeNull()
    expect(v.navWidth).toBe(260) // P-17 记忆不随挂载重置
  })
})

describe('U7 画布缩放（P-4/T9）', () => {
  it('zoom 态：步进 10%+钳 50%–200%；resetZoom 复位 1', () => {
    const v = useLineageViewStore.getState()
    v.zoomStep(1) // 1.0→1.1
    expect(useLineageViewStore.getState().zoom).toBeCloseTo(1.1)
    for (let i = 0; i < 20; i++) v.zoomStep(1)
    expect(useLineageViewStore.getState().zoom).toBe(2) // 钳上限 200%
    for (let i = 0; i < 60; i++) v.zoomStep(-1)
    expect(useLineageViewStore.getState().zoom).toBe(0.5) // 钳下限 50%
    useLineageViewStore.getState().resetZoom()
    expect(useLineageViewStore.getState().zoom).toBe(1)
  })

  it('ctrl+滚轮=缩放；非 ctrl 滚轮不缩放', () => {
    mount(
      <LineageTimeline nodes={[node('A', { year: 2022, month: 9 })]} edges={[]} />
    )
    const tl = host?.querySelector('.timeline') as HTMLElement
    act(() => {
      tl.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, bubbles: true, cancelable: true }))
    })
    expect(useLineageViewStore.getState().zoom).toBeCloseTo(1.1)
    act(() => {
      tl.dispatchEvent(new WheelEvent('wheel', { ctrlKey: false, deltaY: -100, bubbles: true, cancelable: true }))
    })
    expect(useLineageViewStore.getState().zoom).toBeCloseTo(1.1) // 非 ctrl 不缩放
  })

  it('内容层 transform scale 随 zoom（100%=无变换；缩放控件在工具栏——lineage-toolbar-session）', () => {
    mount(
      <LineageTimeline nodes={[node('A', { year: 2022, month: 9 })]} edges={[]} />
    )
    const content = host?.querySelector('.tl-content') as HTMLElement
    expect(content.style.transform).toBe('') // 100%=无变换（内容坐标域基线）
    act(() => {
      useLineageViewStore.setState({ zoom: 1.1 })
    })
    expect((host?.querySelector('.tl-content') as HTMLElement).style.transform).toBe('scale(1.1)')
    // [B5 §4.2] 右下角 ZoomBadge 退役——时间线渲染树内零角标节点
    expect(host?.querySelector('[data-testid="zoom-badge"]')).toBeNull()
    expect(host?.querySelector('.zoom-badge')).toBeNull()
  })

  it('[RR8] 量测 effect deps 收敛：zoom-only 再渲染零重测（offsetWidth 零读——原无 deps 逐渲染量测+RO 重建）', () => {
    mount(
      <LineageTimeline nodes={[node('A', { year: 2022, month: 9 })]} edges={[]} />
    )
    const content = host?.querySelector('.tl-content') as HTMLElement
    let reads = 0
    Object.defineProperty(content, 'offsetWidth', {
      configurable: true,
      get: () => {
        reads += 1
        return 500
      }
    })
    act(() => {
      useLineageViewStore.setState({ zoom: 1.2 })
    })
    expect(reads).toBe(0) // 非布局键渲染不重量测（自然尺寸缩放不变——RO/重算键承载）
  })
})
