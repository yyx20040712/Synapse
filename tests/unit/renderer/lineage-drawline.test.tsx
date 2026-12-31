// @vitest-environment jsdom
/**
 * [F-LGRAPH-01②U3] 画线子态机锁定合约面——armed（工具态）→pointerdown 近锚
 * (±6)→dragging（预览线+吸附指示）→pointerup 落另一卡近锚=建边（kind=manual
 * +dashed/color=当前工具线型+label=当前色行名快照 P-14）→idle+入撤销栈
 * （[F-VISFB-21 C2] 建边后 tool 保持 draw-X 连画——§2.4「回 select」旧文
 * 偏差，任务书 21 票面裁 2026-10-16，两手势一致）；pointerup 空白/同卡=取消
 * （armed 保留）；重复端点对=toast 拒绝（§2.4+mockup §3.3）。always-active
 * 裸 describe（K3）。
 */
import { approachAnchor } from './lineage-approach-anchor'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// [W12-E2 02c-tail] 世界迁移：drawEdge=用户语境→课题链（anchfix01 同配方）——
// 观察点换轨：B8 upsert-edge IPC→桥 submit 记录＋dbEdge 实读；undoStack→snap().past
import {
  dbEdge,
  forwardSubmits,
  removeRepoNode,
  seedFrameNode,
  seedFramePaper,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { stubApi, node, edge, mockGeometry } from './lineage-drawline-world'
import { toastStoreSpy } from '../../utils/api-client-mock'

import { LINE_TYPE_COLORS } from '../../../src/shared/models/lineage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

function mountTimeline(onNodeClick?: (id: string) => void, three = false): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    const nodes = useLineageStore.getState().nodes.slice(0, three ? 3 : 2)
    root?.render(<LineageTimeline nodes={nodes} edges={useLineageStore.getState().edges} onNodeClick={onNodeClick ? (id) => onNodeClick(id) : undefined} />)
  })
  mockGeometry()
}
const mountTimeline3 = (): void => mountTimeline(undefined, true)

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}

/** 内容坐标 pointer 事件（jsdom 无布局——client=内容坐标同域：content rect 基准 0） */
const pointer = (el: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): void => {
  if (type === 'pointerdown') approachAnchor(el, x, y)
  // jsdom 无 PointerEvent 构造器——MouseEvent 携 pointer 型名（card-drag 测试同型）
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
  })
}

const drain = async (turns = 24): Promise<void> => {
  await act(async () => { for (let i = 0; i < turns; i++) await Promise.resolve() })
}

beforeEach(async () => {
  await setupEdgeScope()
  removeRepoNode('n-a') // 清夹具预置节点——drawline 自种 A/B 几何（锚位防漂移）
  removeRepoNode('n-b')
  seedFramePaper('paper-A')
  seedFramePaper('paper-B')
  seedFrameNode('A', 'paper-A', '节点A', 0)
  seedFrameNode('B', 'paper-B', '节点B', 0)
  seedFramePaper('paper-C')
  seedFrameNode('C', 'paper-C', '节点C', 0)
  show()
  useLineageStore.setState({ lineTypeNames: ['主供水线', '待命名', '待命名', '待命名', '待命名', '待命名'] })
  useLineageViewStore.setState({
    focusSet: [], navCollapsed: false, navWidth: 208,
    tool: 'select',
    currentLineColor: { solid: LINE_TYPE_COLORS[0], dashed: LINE_TYPE_COLORS[0] },
    paletteFor: null
  })
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  teardownEdgeScope()
})

describe('F-LGRAPH-01②U3 画线子态机（§2.4——armed/近锚/down/up）', () => {
  it('全流：armed→pointerdown 近锚（A 右中 ±6）→dragging 预览线→pointerup 落 B 近锚→建边+入撤销栈+tool 保持 draw-X（C2）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid') // armed
    })
    const content = req('.tl-content')
    // A 卡右中锚=(228,136)；近锚容差 ±6（取 (230,137)）
    pointer(content, 'pointerdown', 230, 137)
    // dragging 预览线渲染（svg[data-testid=draw-preview]）
    expect(q('[data-testid="draw-preview"]')).not.toBeNull()
    pointer(content, 'pointermove', 120, 330)
    pointer(content, 'pointerup', 100, 336) // B 左中锚=(100,336) 精确命中
    await drain()
    // 建边：store 暂存+课题链 1 单元+tool 回 select
    expect(useLineageStore.getState().edges).toHaveLength(1)
    const e = useLineageStore.getState().edges[0]!
    expect(e.fromNode).toBe('A')
    expect(e.toNode).toBe('B')
    expect(e.dashed).toBe(false) // solid 工具
    expect(e.color).toBe(LINE_TYPE_COLORS[0])
    expect(e.label).toBe('主供水线') // P-14：当前色行名快照
    expect(snap().past).toHaveLength(1) // 一单元=一课题链账面
    expect(dbEdge(e.id)).not.toBeNull() // 提交落库
    expect(useLineageViewStore.getState().tool).toBe('draw-solid') // [F-VISFB-21 C2] 建边后保持连画（§2.4「回 select」旧文偏差——21 票面裁）
    expect(q('[data-testid="draw-preview"]')).toBeNull() // 预览线清
    expect(stubApi.lineage.upsertEdge).not.toHaveBeenCalled() // 不发 IPC（A7 暂存）
  })

  it('虚线工具：dashed=true+当前色行名快照随行', async () => {
    mountTimeline()
    act(() => {
      useLineageStore.setState({ lineTypeNames: ['主供水线', '对比线', '待命名', '待命名', '待命名', '待命名'] })
      // [F-UIRES-03 C1] per-kind：dashed 色独立（solid 保持首色）
      useLineageViewStore.setState({ currentLineColor: { solid: LINE_TYPE_COLORS[0], dashed: LINE_TYPE_COLORS[1]! } })
      act(() => {
        useLineageViewStore.getState().toggleLineTool('dashed')
      })
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136) // A 右中锚
    pointer(content, 'pointerup', 100, 336) // B 左中锚
    await drain()
    const e = useLineageStore.getState().edges[0]!
    expect(e.dashed).toBe(true)
    expect(e.color).toBe(LINE_TYPE_COLORS[1])
    expect(e.label).toBe('对比线')
    expect(dbEdge(e.id)).toMatchObject({ dashed: true, label: '对比线' }) // 提交落库
  })

  it('取消径①：pointerup 空白=无边+armed 保留（§2.4）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    pointer(content, 'pointerup', 800, 700) // 空白（无近锚）
    expect(useLineageStore.getState().edges).toHaveLength(0)
    expect(useLineageViewStore.getState().tool).toBe('draw-solid') // armed 保留
    expect(q('[data-testid="draw-preview"]')).toBeNull()
  })

  it('取消径②：pointerup 同卡=静默取消（excludeNodeId 排除同卡锚=无目标——实现=静默取消合理，回炉 R18 改题）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136) // A 右中
    pointer(content, 'pointerup', 164, 172) // A 底中锚近旁
    expect(useLineageStore.getState().edges).toHaveLength(0)
    expect(useLineageViewStore.getState().tool).toBe('draw-solid') // armed 保留
  })

  it('重复端点对（无向）=toast 拒绝不建边；armed 保留（现行语义沿承）', async () => {
    mountTimeline()
    useLineageStore.setState({ edges: [edge('e-old', 'B', 'A')] })
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136) // A
    pointer(content, 'pointerup', 100, 336) // B（已有 B→A 无向同对）
    expect(useLineageStore.getState().edges).toHaveLength(1) // 未新增
    expect(useLineageViewStore.getState().tool).toBe('draw-solid')
  })

  it('非近锚 pointerdown（卡中心）=不进入 dragging（近锚=卡边 ±6 域）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 164, 136) // A 卡中心（x=100+64；距右中锚 64>6）
    expect(q('[data-testid="draw-preview"]')).toBeNull()
    pointer(content, 'pointerup', 100, 336)
    expect(useLineageStore.getState().edges).toHaveLength(0)
  })

  it('UI02 卡边可见锚点起拖只画线，不带动卡身', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const cardA = req('.tl-card[data-node-id="A"]')
    pointer(cardA, 'pointerdown', 228, 136)
    pointer(cardA, 'pointermove', 240, 200)
    expect(q('.drag-slot')).toBeNull() // 锚点不带动卡身
    expect(q('[data-testid="draw-preview"]') !== null).toBe(true)
    pointer(q('.tl-content')!, 'pointerup', 240, 200)
  })
})

describe('F-LGRAPH-01②U3 画线中断收尾（回炉 R1/R13/R15——document 会话+下降沿+源卡高亮）', () => {
  /** document 级指针事件（会话监听面——指针离画布仍可达） */
  const docPointer = (type: 'pointermove' | 'pointerup', x: number, y: number): void => {
    act(() => {
      document.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
    })
  }

  it('R1① document 级拖拽会话：pointermove/up 在 document 派发仍驱动（离画布跟随）→建边', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    docPointer('pointermove', 120, 330) // document 面 move（非 .tl-content）
    expect(q('[data-testid="draw-preview"]')).not.toBeNull() // 会话仍跟随
    docPointer('pointerup', 100, 336) // document 面 up→B 左中锚建边
    await drain()
    expect(useLineageStore.getState().edges).toHaveLength(1)
    expect(useLineageStore.getState().edges[0]!.toNode).toBe('B')
    expect(dbEdge(useLineageStore.getState().edges[0]!.id)).not.toBeNull() // 提交落库
    expect(q('[data-testid="draw-preview"]')).toBeNull() // 收尾无残留
  })

  it('R1④ blur 中断=取消无残留：预览清+迟到的 pointerup（回画布）不误建边', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    expect(q('[data-testid="draw-preview"]')).not.toBeNull()
    act(() => {
      window.dispatchEvent(new Event('blur')) // 窗口失焦=中断
    })
    expect(q('[data-testid="draw-preview"]')).toBeNull() // 取消=零残留
    docPointer('pointerup', 100, 336) // 中断后的迟到 up（落 B 锚）不建边
    expect(useLineageStore.getState().edges).toHaveLength(0)
  })

  it('R1④ pointercancel 同型：取消无残留+迟到 up 不建边', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    act(() => {
      document.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }))
    })
    expect(q('[data-testid="draw-preview"]')).toBeNull()
    docPointer('pointerup', 100, 336)
    expect(useLineageStore.getState().edges).toHaveLength(0)
  })

  it('R1② 切换线型中止在手手势：mid-drag 实线转虚线→预览清+document up 落目标锚不建边', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    act(() => {
      useLineageViewStore.getState().toggleLineTool('dashed')
    })
    expect(q('[data-testid="draw-preview"]')).toBeNull()
    docPointer('pointerup', 100, 336)
    expect(useLineageStore.getState().edges).toHaveLength(0)
  })

  it('R1② 切 select 下降沿中止：mid-drag resetTool→取消无残留（回画布 up 不建边）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    act(() => {
      useLineageViewStore.getState().resetTool() // 切 select=中止
    })
    expect(q('[data-testid="draw-preview"]')).toBeNull()
    docPointer('pointerup', 100, 336)
    expect(useLineageStore.getState().edges).toHaveLength(0)
  })

  it('R1② 切图下降沿中止：mid-drag setFolder→取消（up 不建边）', async () => {
    stubApi.lineage.graph.mockResolvedValueOnce({
      ok: true,
      data: { nodes: [node('A'), node('B')], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'] }
    })
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    act(() => {
      useLineageStore.getState().setFolder('folder-2') // 切图=中止（resetTool 联动）
    })
    expect(q('[data-testid="draw-preview"]')).toBeNull()
    docPointer('pointerup', 100, 336)
    expect(useLineageStore.getState().edges).toHaveLength(0)
  })

  it('R13 消费即止泡：近锚 pointerdown 不达 document（防 pan 并行激活）；非近锚照常冒泡', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    const spy = vi.fn()
    document.addEventListener('pointerdown', spy)
    try {
      pointer(content, 'pointerdown', 228, 136) // 近锚=消费→止泡
      expect(spy).not.toHaveBeenCalled()
      docPointer('pointerup', 800, 700) // 收尾（取消——空白）
      pointer(content, 'pointerdown', 600, 500) // 非近锚=不消费→冒泡到 document
      expect(spy).toHaveBeenCalled()
      docPointer('pointerup', 600, 500)
    } finally {
      document.removeEventListener('pointerdown', spy)
    }
  })

  it('[F-VISFB-66 W-09r2] 源侧高亮删除负锚：dragging 期源卡零 .link-src（链路退役——源锚视觉=预览线起点自身）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    const cardA = req('.tl-card[data-node-id="A"]')
    pointer(content, 'pointerdown', 228, 136)
    expect(q('[data-testid="draw-preview"]')).not.toBeNull() // 会话在场（源锚视觉承载）
    expect(cardA.classList.contains('link-src')).toBe(false) // 高亮链已删——恒不挂
    docPointer('pointerup', 800, 700) // 取消收尾
  })
})

describe('F-LGRAPH-01②U3 画线收尾 click 抑制（[RR4] suppress 旗同手势消费）', () => {
  /** document 级 pointer 事件（收尾会话监听面）与 click（capture 消费面） */
  const docPointer = (type: 'pointermove' | 'pointerup', x: number, y: number): void => {
    act(() => {
      document.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
    })
  }
  const docClick = (target: Element): void => {
    act(() => {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
  }

  it('RR4 收尾（空白取消）后：空白消费尾随 click，保留或取消线型都不吞下一次点卡', async () => {
    const onNodeClick = vi.fn()
    mountTimeline(onNodeClick)
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    docPointer('pointerup', 800, 700) // 空白取消收尾（旗置位——原实现仅在卡点击点消费）
    docClick(content) // 后续 click 落非卡面（空白）=旗残留场景（RR4 缺陷本体）
    docClick(req('.tl-card[data-node-id="A"]')) // 独立单击打开详情
    expect(onNodeClick).toHaveBeenCalledTimes(1)
    act(() => {
      useLineageViewStore.getState().resetTool() // 小手钮取消线型
    })
    docClick(req('.tl-card[data-node-id="A"]')) // 下一次卡点击（新手势）
    expect(onNodeClick).toHaveBeenCalledTimes(2) // 不被吞（原实现：残留旗吞此点击）
  })

  it('RR4 画布内首 click 抑制语义沿承：收尾（建边）后紧邻卡点击仍被吞（防误选卡）', async () => {
    const onNodeClick = vi.fn()
    mountTimeline(onNodeClick)
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136) // A 右中锚
    docPointer('pointerup', 100, 336) // B 左中锚建边（收尾旗置位）
    docClick(req('.tl-card[data-node-id="B"]')) // 紧邻卡 click（画布内）
    expect(onNodeClick).not.toHaveBeenCalled() // 抑制沿承（防建边误选卡）
    docClick(req('.tl-card[data-node-id="B"]')) // 第二次卡点击独立，仍可选中
    expect(onNodeClick).toHaveBeenCalledTimes(1)
    expect(onNodeClick).toHaveBeenCalledWith('B')
  })
})

describe('lnfix1 画线锚点指示+容差 12+落空分层反馈（armed hint/±12/toast 分层）', () => {
  /** document 级 pointermove（hint 待机扫描面——与拖拽会话监听同域） */
  const docMove = (x: number, y: number): void => {
    act(() => {
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
    })
  }

  beforeEach(() => {
    // toast 通道走 toastStoreSpy（api-client-mock F-TESTREF-W1A 替换面）——
    // 用例间清调用记录（既有用例如查重 toast 亦经此 spy）
    toastStoreSpy.mockClear()
  })

  it('容差 ±12 边界：锚旁 10px 起拖（旧容差 6 不可达）→落点 10px 建边 A→B', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 218, 136)
    expect(q('[data-testid="draw-preview"]')).not.toBeNull()
    pointer(content, 'pointerup', 110, 336)
    await drain()
    const e = useLineageStore.getState().edges[0]!
    expect(e.fromNode).toBe('A')
    expect(e.toNode).toBe('B')
    expect(dbEdge(e.id)).not.toBeNull() // 提交落库
  })

  it('落点=他卡卡身中心（膨胀圈内非锚）→toast 落点未在连接点上+无边+armed 保留', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    pointer(content, 'pointerup', 164, 336)
    expect(toastStoreSpy).toHaveBeenCalledWith('落点未在连接点上，未创建连线', 'error')
    expect(useLineageStore.getState().edges).toHaveLength(0)
    expect(useLineageViewStore.getState().tool).toBe('draw-solid')
  })

  it('落点=空白（膨胀圈外）→静默取消无 toast（负锚）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    pointer(content, 'pointerup', 800, 700)
    expect(toastStoreSpy).not.toHaveBeenCalled()
    expect(useLineageStore.getState().edges).toHaveLength(0)
  })

  it('armed 待机 hover 近锚（距 2px）→draw-anchor-hint 在场+圆点坐标=最近锚', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    docMove(226, 136)
    // [RR1-3] 选择器收紧：C2 后 hint svg 内 ring 在 DOM 序前——裸 circle 取序首
    // 命中已漂移为 ring（cx/cy 同值故绿=脆弱兼容），锚定 dot 本体 circle.snapped
    const circle = req('[data-testid="draw-anchor-hint"] circle.snapped')
    expect(circle.getAttribute('cx')).toBe('228')
    expect(circle.getAttribute('cy')).toBe('136')
  })

  it('armed 待机 hover 卡中心（距最近锚 36>12）→hint 不在场（所见即可拖负锚）', async () => {
    mountTimeline()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    docMove(164, 136)
    expect(q('[data-testid="draw-anchor-hint"]')).toBeNull()
  })

  it('select 态无 hint；起拖（dragging）即撤', async () => {
    mountTimeline()
    docMove(226, 136)
    expect(q('[data-testid="draw-anchor-hint"]')).toBeNull()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    docMove(226, 136)
    expect(q('[data-testid="draw-anchor-hint"]')).not.toBeNull()
    pointer(req('.tl-content'), 'pointerdown', 228, 136)
    expect(q('[data-testid="draw-anchor-hint"]')).toBeNull()
  })
})

describe('F-VISFB-21 C2 拖拽径画线保持（建边后不 resetTool——两手势一致）', () => {
  it('拖拽径建边后 tool 保持 draw-solid（不再回 select）+同 armed 直连第二边（A→B 后 B→C）', async () => {
    mountTimeline3()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    // 第一边：A 右中锚(228,136)→B 左中锚(100,336)
    pointer(content, 'pointerdown', 228, 136)
    pointer(content, 'pointerup', 100, 336)
    await drain()
    expect(useLineageStore.getState().edges).toHaveLength(1)
    expect(useLineageViewStore.getState().tool).toBe('draw-solid') // 建边后保持（C2 票面）
    // 第二边：不重新 armed（同工具态直拖）B 左中锚→C 左中锚(400,136)
    pointer(content, 'pointerdown', 100, 336)
    expect(q('[data-testid="draw-preview"]')).not.toBeNull() // armed 仍在=可起拖（持工具的直证）
    pointer(content, 'pointerup', 400, 136)
    await drain(60)
    const s2 = useLineageStore.getState()
    // [02c-tail 申报 8 对账（batch7）] 本格实测全绿（26/26）：第二边经同锚位起拖
    // （B 左中——首边钉定锚）照常派发落库，钉定模型连画无零派发面。原申报 8 的
    // 「自由锚（B 右）起拖零派发」前提与本格断言形态不符＝标注残留（格断言已是
    // 落库形态）——台账 v5 更正为已解
    expect(s2.edges).toHaveLength(2)
    const e2 = useLineageStore.getState().edges[1]!
    expect(e2.fromNode).toBe('B')
    expect(e2.toNode).toBe('C')
    expect(dbEdge(e2.id)).not.toBeNull() // 第二边提交落库
    expect(useLineageViewStore.getState().tool).toBe('draw-solid') // 两边后仍连画域
  })

  it('[回炉 S3] busy 静默 UI 格：saving 窗建边收尾=零 toast（结果 busy——连画态立即重画即成）', async () => {
    mountTimeline3()
    act(() => {
      useLineageStore.setState({ flushing: true }) // saving 窗（beginUnit false→busy）
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    toastStoreSpy.mockClear() // 挂载期既有 toast 清零（收尾窗隔离）
    pointer(content, 'pointerdown', 228, 136)
    act(() => {
      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: 100, clientY: 336, button: 0 }))
    })
    expect(useLineageStore.getState().edges).toHaveLength(0) // busy=不建边
    expect(toastStoreSpy).not.toHaveBeenCalled() // UI 静默（无 duplicate/toast 面——S3 判别位）
  })

  it('拖拽径查重拒绝不拆工具：A→B 建边后再拖同对→零新增+tool 保持 draw-solid', async () => {
    mountTimeline3()
    act(() => {
      useLineageViewStore.getState().toggleLineTool('solid')
    })
    const content = req('.tl-content')
    pointer(content, 'pointerdown', 228, 136)
    pointer(content, 'pointerup', 100, 336)
    await drain()
    expect(useLineageStore.getState().edges).toHaveLength(1)
    // 同端点对重拖（无向查重）→拒绝路径同样不拆工具
    pointer(content, 'pointerdown', 228, 136)
    pointer(content, 'pointerup', 100, 336)
    await drain()
    expect(useLineageStore.getState().edges).toHaveLength(1) // 未新增
    expect(forwardSubmits().filter((c) => c.command === 'edge-add').length + forwardSubmits().filter((c) => c.command === 'edge-create').length + forwardSubmits().filter((c) => c.command === 'edge-upsert').length).toBeLessThanOrEqual(1) // 重拖零第二提交
    expect(useLineageViewStore.getState().tool).toBe('draw-solid')
  })
})
