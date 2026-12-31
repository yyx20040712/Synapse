// @vitest-environment jsdom
/**
 * [F-LGRAPH-01②U5] 手动调线编辑态交互 —— 首红测试组（TDD）。
 *
 * 设计真相源=mockup §3.6+§2.5+F-LINEAGE-02 design-final §2.3：
 * - 单击线=selected（手柄集显示：via 方柄+端点圆柄）；点空白/Esc=idle。
 *   [UI02] 调线入口不随线型或页面模式启停（原「非 edit 模式零手柄」随三模式
 *   入口退役，收尾转移改由 Esc 观察）。
 * - 拖顶点=一编辑单元（beginUnit——undoStack+1+队列载 via 载荷）；pointerup
 *   落定=selected 保持。
 * - 双击段=段中点加点（via+1）。
 * - 右键线身=菜单（标题「线「名」● 命中」+命名/线形与颜色/重置走线/删除连线）
 *   ；右键顶点=删除顶点菜单；Esc 关闭。
 * - 自动线（无 via）拖段=[ln-C3] up 单写物化（一撤销单元，零位移=段中点）；
 *   中断（pointercancel/Esc）不写不转换；双击加点物化沿承即写。
 * always-active 裸 describe。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// [W12-E2 02c-tail] 世界迁移：via 编辑提交=用户语境→课题链（isolatedEdge 唯一路由，
// 无桥=拒绝零写）——迁 w9-edge-scope-fixture 桥世界。观察点换轨（语义不变）：undoStack
// 计数→snap().past；B8 队列 upsert-edge→桥 submit 记录（载荷=via）＋dbEdge 实读；
// LineageTimeline 改经 store 投影渲染（接纳段乐观 via 随投影回流 props 面）。
import {
  dbEdge,
  seedEdgeExact,
  removeRepoNode,
  seedFramePaper,
  seedFrameNode,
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

import { __testAutoscrollState } from '../../../src/renderer/features/lineage/drag-autoscroll'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null
const rafs: FrameRequestCallback[] = []

function stubRaf(): void {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    rafs.push(cb)
    return rafs.length
  })
}

const flushRafs = (): void => {
  act(() => {
    rafs.splice(0).forEach((cb) => cb(0))
  })
}

function mount(): void {
  stubRaf()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const nodes = useLineageStore.getState().nodes
  const edges = useLineageStore.getState().edges
  act(() => {
    root?.render(<LineageTimeline nodes={nodes} edges={edges} />)
  })
}

/** 卡/锚几何定值（jsdom 零布局——gBCR spy） */
function stubRect(el: Element, x: number, y: number, w = 128, h = 72): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y,
    toJSON: () => ({})
  } as unknown as DOMRect)
}

const click = (el: Element): void => {
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
/** 课题链航段结算排水（提交派发→协调器落库→回执应用——微任务级联） */
const settle = async (turns = 24): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}
const rc = (el: Element, x = 10, y = 10): void => {
  act(() => {
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
  })
}
/** [ln-C3] 段拖手势三拍（命中层 pointerdown→document move/up——own 域直通） */
const segDown = (el: Element, x: number, y: number): void => {
  act(() => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }))
  })
}
const docMove = (x: number, y: number): void => {
  act(() => {
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }))
  })
}
const docUp = (x: number, y: number): void => {
  act(() => {
    document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: x, clientY: y }))
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
})
afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  vi.restoreAllMocks()
  useLineageViewStore.setState({ focusSet: [], tool: 'select', zoom: 1 })
  teardownEdgeScope()
})

/** 布局：A(0,0) B(400,0) 同月框；边 e1 via=[(200,0)]（A 右锚→B 左锚水平线）。
 *  store 态同步（调线域读写经 store 单源——props 仅供渲染面） */
function layout(edgeVia?: Array<{ x: number; y: number }>, third = false, thirdPos: [number, number] = [612, 230]): void {
  removeRepoNode('n-a') // 清夹具预置节点——U5 自种 A/B/C 几何（防锚位漂移）
  removeRepoNode('n-b')
  seedFramePaper('pA')
  seedFramePaper('pB')
  if (third) seedFramePaper('pC')
  seedFrameNode('A', 'pA', '节点A', 0)
  seedFrameNode('B', 'pB', '节点B', 0)
  if (third) seedFrameNode('C', 'pC', '节点C', 0)
  if (edgeVia === undefined) seedEdgeExact('e1', 'A', 'B', '线e1', undefined)
  else seedEdgeExact('e1', 'A', 'B', '线e1', edgeVia)
  show()
  mount()
  const frame = host!.querySelector('.month-frame') as HTMLElement
  stubRect(frame, 0, 0, 800, 200)
  // [F-LANEGRID-01 B2b] content rect 桩（contentH=车道 y 域上界——旧零盒下
  // 横道族退化自动边 blocked）
  stubRect(host!.querySelector('.tl-content') as HTMLElement, 0, 0, 800, 400)
  stubRect(host!.querySelector('.tl-card[data-node-id="A"]') as HTMLElement, 12, 30)
  stubRect(host!.querySelector('.tl-card[data-node-id="B"]') as HTMLElement, 412, 30)
  if (third) stubRect(host!.querySelector('.tl-card[data-node-id="C"]') as HTMLElement, thirdPos[0], thirdPos[1])
  flushRafs()
}

const hitOf = (edgeId: string): SVGElement => {
  const el = host!.querySelector(`.tl-edge-hit[data-edge-id="${edgeId}"]`)
  if (!(el instanceof SVGElement)) throw new Error('命中层未渲染')
  return el
}

describe('U5 手动调线编辑态', () => {
  it('单击线=selected：手柄集显示（via 方柄+端点圆柄 data-testid）；点空白/Esc=idle', () => {
    layout([{ x: 200, y: 66 }])
    click(hitOf('e1'))
    expect(host!.querySelector('[data-testid="edge-handles"]')).not.toBeNull()
    expect(host!.querySelectorAll('[data-testid="edge-handle-vertex"]').length).toBe(1)
    expect(host!.querySelectorAll('[data-testid="edge-handle-end"]').length).toBe(2)
    // Esc=idle
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(host!.querySelector('[data-testid="edge-handles"]')).toBeNull()
  })

  it('拖顶点=一编辑单元：一课题链单元+提交落库载 via 载荷（软断言 data-attr）', async () => {
    layout([{ x: 200, y: 66 }])
    click(hitOf('e1'))
    const handle = host!.querySelector('[data-testid="edge-handle-vertex"]') as HTMLElement
    const before = useLineageStore.getState().undoStack.length
    act(() => {
      handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 66 }))
    })
    act(() => {
      document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 220, clientY: 90 }))
    })
    act(() => {
      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 220, clientY: 90 }))
    })
    await settle()
    const s = useLineageStore.getState()
    expect(snap().past.length).toBe(before + 1) // 一拖放=一编辑单元（课题链账面——用户写零 B8 入栈）
    expect(dbEdge('e1')).not.toBeNull() // 提交落库
    expect(s.saveStatus).toBe('clean')
    // 软断言（INV-79 e2e 口径同源——手动面 data-attr）：拖后手柄仍在场（selected 保持）
    expect(host!.querySelector('[data-testid="edge-handles"]')).not.toBeNull()
  })

  it('双击段=段中点加点（via+1——数据在手柄在场；[B3b] 夹具 via=格点 198，插入点=最近交点 166=150+8·2）', async () => {
    layout([{ x: 198, y: 66 }])
    act(() => {
      hitOf('e1').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 140, clientY: 66 }))
    })
    await settle()
    expect(host!.querySelectorAll('[data-testid="edge-handle-vertex"]').length).toBe(2) // 接纳段乐观 via 随投影回流
    expect(dbEdge('e1')?.via).toHaveLength(2) // 提交落库
  })

  it('右键线身=菜单：标题「线「名」● 命中」+四菜单项；Esc 关闭', () => {
    layout([{ x: 200, y: 66 }])
    rc(hitOf('e1'), 30, 30)
    // [回炉 R14] 菜单 portal 出宿主——经 document 查询
    const menu = document.querySelector('[data-testid="edge-menu"]')
    expect(menu?.textContent).toContain('线「线e1」● 命中')
    for (const item of ['命名', '线形与颜色', '重置走线', '删除连线']) {
      expect(menu?.textContent).toContain(item)
    }
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(document.querySelector('[data-testid="edge-menu"]')).toBeNull()
  })

  it('右键顶点=「顶点 #N（方柄）● 命中」+删除顶点项；执行=via-1 单元', async () => {
    layout([{ x: 200, y: 66 }])
    click(hitOf('e1'))
    const handle = host!.querySelector('[data-testid="edge-handle-vertex"]') as HTMLElement
    rc(handle, 30, 30)
    const menu = document.querySelector('[data-testid="edge-menu"]')
    expect(menu?.textContent).toContain('顶点 #1（方柄）● 命中')
    const before = snap().past.length
    act(() => {
      menu!.querySelector('[role="menuitem"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await settle()
    expect(snap().past.length).toBe(before + 1)
    // via-1 落库面：唯一拐点（共线）直删→via undefined（回自动路由）
    expect(dbEdge('e1')?.via).toBeUndefined()
  })

  it('自动线（无 via）双击段=物化首 via（manual-override 转换）', async () => {
    layout(undefined)
    act(() => {
      hitOf('e1').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200, clientY: 66 }))
    })
    await settle()
    const s = useLineageStore.getState()
    expect(s.edges[0]!.via).toBeDefined() // 接纳段乐观 via 随投影回流
    expect(s.edges[0]!.via!.length).toBeGreaterThan(0)
    expect(dbEdge('e1')?.via).toBeDefined() // 提交落库
  })

  it('[ln-C3] 自动线首按拖段=via 拖后值+恰一课题链单元（末态全等：一次拖段=一步撤销）', async () => {
    // 布局同款：A(12,30)/B(412,30) 同行——自动路由=h-slip 直线 (140,66)→(412,66)
    layout(undefined)
    click(hitOf('e1'))
    const before = snap().past.length
    segDown(hitOf('e1'), 276, 66) // 段中点按下（首按同手势可拖）
    docMove(276, 90) // 法向投影 dy=+24（水平段仅 dy；单行布局无横通道=零磁吸）
    docUp(276, 90)
    await settle()
    const s = useLineageStore.getState()
    expect(snap().past.length).toBe(before + 1) // 恰一单元（一次拖段≠两步——课题链账面）
    // [B3b 裁决甲] 物化点=最近交点：物化 (278,66)（276 最近 v 道 278=150+8·16）
    // +法向投影 dy=24 → (278,90) → 无条件吸附 (278,84)（84=锚 h 道）
    expect(s.edges[0]?.via).toEqual([{ x: 278, y: 84 }])
    expect(dbEdge('e1')?.via).toEqual([{ x: 278, y: 84 }]) // 提交落库
  })

  it('[ln-C3] 自动线按下即松手=零位移物化段中点+恰一课题链单元（现行转换末态保形）', async () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = snap().past.length
    segDown(hitOf('e1'), 276, 66)
    docUp(276, 66) // 零 move 即松手——零位移也物化
    await settle()
    const s = useLineageStore.getState()
    expect(snap().past.length).toBe(before + 1)
    // [B3b] 段中点 (276,66) → 无条件最近交点 (278,66)（转换末态近似保形）
    expect(s.edges[0]?.via).toEqual([{ x: 278, y: 66 }])
    expect(dbEdge('e1')?.via).toEqual([{ x: 278, y: 66 }]) // 提交落库
  })

  it('[ln-C3] 自动线拖段中断（pointercancel）=零写零单元不转换（RR2/W-5 中断不成立）', () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    segDown(hitOf('e1'), 276, 66)
    docMove(276, 90)
    act(() => {
      document.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }))
    })
    const s = useLineageStore.getState()
    expect(s.undoStack.length).toBe(before) // 零单元
    expect(s.edges[0]?.via).toBeUndefined() // 不转换（仍自动线）
    expect(s.saveStatus).toBe('clean')
  })

  it('[ln-C3] 自动线拖段中断①（Esc+尾随 pointerup）=零写零单元+末态 idle（INV-80：非 selected 复活）', () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    segDown(hitOf('e1'), 276, 66)
    docMove(276, 90)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    docUp(276, 90) // Esc 后松手（真实指针序）——中断态不写
    const s = useLineageStore.getState()
    expect(s.undoStack.length).toBe(before) // 零单元
    expect(s.edges[0]?.via).toBeUndefined()
    expect(s.saveStatus).toBe('clean')
    expect(host!.querySelector('[data-testid="edge-handles"]')).toBeNull() // 末态 idle：选中手柄消失（非 selected）
  })

  it('[ln-C3] 自动线拖段中断②（Esc→move→up）=零写零单元+idle（Esc 后 move/up 零反应）', () => {
    layout(undefined)
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    segDown(hitOf('e1'), 276, 66)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    docMove(276, 90) // Esc 后的 move——不得置 dragging 复活会话
    docUp(276, 90)
    const s = useLineageStore.getState()
    expect(s.undoStack.length).toBe(before) // 零单元（旧=move 复活 dragging 后 up 写库）
    expect(s.edges[0]?.via).toBeUndefined()
    expect(s.saveStatus).toBe('clean')
    expect(host!.querySelector('[data-testid="edge-handles"]')).toBeNull() // 末态 idle
  })

  it('[R2-C3] 手动 via 拖段沉入第三方卡=提交门回弹（零写零单元零 dirty+toast+selected 保持）', () => {
    // A(12,30)/B(412,30) 同行，C(206,130) 行下第三方；〔B3 回炉①〕全链正交
    // 构形=锯齿链 via [(198,66),(198,112),(302,112),(302,66)]（全格点：198/
    // 302=行 1 隙 150+8k、66=A/B 锚、112=行隙 h 道；初始链净空——水平段 y=112
    // <C 膨胀带 y[124,208]）。拖中段 (v1,v2) 下沉 dy=60 → 吸附 y=166（C 行锚
    // h 道）→ 中段穿 C 膨胀带 → 三档均碰障回弹（格点+全链正交过、穿障拒）
    layout([
      { x: 198, y: 66 },
      { x: 198, y: 112 },
      { x: 302, y: 112 },
      { x: 302, y: 66 }
    ], true, [206, 130])
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    segDown(hitOf('e1'), 250, 112) // via 内点对段 1（(198,112)→(302,112) 水平）
    docMove(250, 172) // 法向投影 dy=+60（水平段仅 dy）
    docUp(250, 172)
    const s = useLineageStore.getState()
    expect(s.undoStack.length).toBe(before) // 零撤销单元
    expect(s.edges[0]?.via).toEqual([
      { x: 198, y: 66 },
      { x: 198, y: 112 },
      { x: 302, y: 112 },
      { x: 302, y: 66 }
    ]) // 零写（回拖前定态）
    expect(s.saveStatus).toBe('clean') // 零 dirty
    expect(s.queue.length).toBe(0) // 零入队
    expect(toastStoreSpy).toHaveBeenCalledWith('落点无可行走线，已回弹', 'error')
    expect(host!.querySelector('[data-testid="edge-handles"]')).not.toBeNull() // selected 保持
  })

  it('[R2-C3] 删除顶点 L 重连穿第三方卡=提交门回弹（via 原样零单元零 dirty）', async () => {
    // via=[(166,12),(444,20)] 上行绕行链（[B3 回炉①] 格点+初始链净空+删后
    // 全链正交：166=行 1 隙 150+16、12/20=顶带 h 道、444=B 顶锚 v 道——
    // 中段斜线 (166,12)→(444,20) 在 C(212,30) 膨胀带 y[24,108] 上方掠过）；
    // 删 idx0 → L 重连拐 (444,48)（48=A 锚 h 道）产生 (140,48)→(444,48)
    // 横段穿 C 膨胀带 → 回弹（菜单路径经提交门）
    layout([
      { x: 166, y: 12 },
      { x: 444, y: 20 }
    ], true, [212, 30])
    click(hitOf('e1'))
    const handles = host!.querySelectorAll('[data-testid="edge-handle-vertex"]')
    expect(handles.length).toBe(2)
    rc(handles[0] as HTMLElement, 30, 30) // 顶点 #1 菜单
    const menu = document.querySelector('[data-testid="edge-menu"]')
    expect(menu?.textContent).toContain('删除顶点')
    const before = useLineageStore.getState().undoStack.length
    act(() => {
      menu!.querySelector('[role="menuitem"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const s = useLineageStore.getState()
    expect(s.undoStack.length).toBe(before) // 零撤销单元（课题链零单元同样成立）
    expect(s.edges[0]?.via).toEqual([{ x: 166, y: 12 }, { x: 444, y: 20 }]) // via 原样
    expect(s.saveStatus).toBe('clean')
    expect(s.queue.length).toBe(0)
    expect(toastStoreSpy).toHaveBeenCalledWith('落点无可行走线，已回弹', 'error')
  })

  it('[ln-C3] 手动 via 拖段中断（Esc→move→up）=零写零单元+idle（会话层同修——行为向 INV-80/RR2·W-5 对齐）', () => {
    layout([
      { x: 200, y: 66 },
      { x: 360, y: 66 }
    ])
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    segDown(hitOf('e1'), 280, 66) // via 内点对段（(200,66)→(360,66)）
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    docMove(280, 90) // Esc 后 move+up——旧=onMove 无相位守卫复活会话并写库
    docUp(280, 90)
    const s = useLineageStore.getState()
    expect(s.undoStack.length).toBe(before) // 零单元
    expect(s.edges[0]?.via).toEqual([
      { x: 200, y: 66 },
      { x: 360, y: 66 }
    ]) // via 原样
    expect(s.saveStatus).toBe('clean')
    expect(host!.querySelector('[data-testid="edge-handles"]')).toBeNull() // 末态 idle
  })

  it('[P8 返工②] reconnect 会话 Esc=停自动滚动泵+零写+末态 idle（scroll 帧不复活相位）', () => {
    layout([{ x: 200, y: 66 }])
    click(hitOf('e1'))
    const before = useLineageStore.getState().undoStack.length
    act(() => {
      host!.querySelector('[data-testid="edge-handle-end"][data-end="to"]')!.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 412, clientY: 66 })
      )
    })
    docMove(412, 66) // 首采样：phase=reconnect+泵登记（容器=.timeline）
    expect(__testAutoscrollState.activeSessions).toBe(1) // 泵在籍锚
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    docMove(300, 200) // 尾随 move/up——会话已拆零反应
    docUp(300, 200)
    act(() => {
      window.dispatchEvent(new Event('scroll')) // 外部滚动帧——停泵后不得复活 reconnect
    })
    flushRafs()
    const s = useLineageStore.getState()
    expect(__testAutoscrollState.activeSessions).toBe(0) // 泵回落（返工前红：Esc 不停泵=1）
    expect(s.undoStack.length).toBe(before) // 零写
    expect(s.edges[0]?.toNode).toBe('B') // 换端零提交（端点/锚原样）
    expect(host!.querySelector('[data-testid="edge-handles"]')).toBeNull() // 末态 idle（scroll 帧不复活）
  })

  // [UI02] 原「非 edit 模式零手柄（收尾转移：切模式=态清空）」随三模式入口退役。收尾转移
  // 仍在场的入口=Esc：清选中手柄；与旧切模式的差别=不清所选线型（线型是样式，Esc 不复位）。
  it('收尾转移：已选线型下 Esc 清手柄且不清线型（原「非 edit 模式零手柄」改锚）', () => {
    layout([{ x: 200, y: 66 }])
    act(() => { useLineageViewStore.getState().toggleLineTool('dashed') })
    click(hitOf('e1'))
    expect(host!.querySelector('[data-testid="edge-handles"]')).not.toBeNull()
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect([host!.querySelector('[data-testid="edge-handles"]') === null, useLineageViewStore.getState().tool]).toEqual([true, 'draw-dashed'])
  })

  /**
   * [INV-154 帧协议③④] 换端会话期画布整体下移——E-RC-01 真窗红同型（定稿结果行使
   * .tl-content top 110→134、卡随移 24，松手在第三卡左中）。量取关系同真窗：卡 128×72、
   * 第三卡在根卡正下（顶距 176）、松手=第三卡左缘+2 竖中；A/B 卡位沿 layout 夹具。
   * 调线域采集键 recomputeKey 不变=卡 rect 缓存不重采集；换算只按次读当前原点（own 基准
   * =clientToOwnPt 的内容层 rect，随帧重取）：①平移后 move（真窗事件序）；②move 后平移+
   * 仅 scroll（无二次 move=落点只可能经真 scroll 回调更新）。旧实现沿用采集时原点：光标
   * own 域落卡高 60/72 处→left/2。
   */
  /** 画布+卡 client 域桩整体下移 dy（既有 spy 换实现=读数计数延续） */
  const shiftDown = (dy: number): void => {
    for (const el of host!.querySelectorAll<HTMLElement>('.tl-content, .tl-card[data-node-id]')) {
      const r = el.getBoundingClientRect()
      vi.mocked(el.getBoundingClientRect).mockImplementation(
        () => ({ ...r, top: r.top + dy, bottom: r.bottom + dy, y: r.y + dy }) as DOMRect
      )
    }
  }
  it.each([
    ['①平移后 move', true],
    ['②move 后平移+仅 scroll', false]
  ] as const)('[INV-154] %s：换端期画布下移 24——from 端落第三卡左中=left/1+清 via+恰一单元', async (_name, shiftFirst) => {
    layout([{ x: 200, y: 66 }], true, [12, 206]) // C=A 正下（真窗乙卡在根卡下一行，顶距 176）
    click(hitOf('e1'))
    const before = snap().past.length
    const cardC = host!.querySelector('.tl-card[data-node-id="C"]') as HTMLElement
    const cardReads = (): number => vi.mocked(cardC.getBoundingClientRect).mock.calls.length
    expect(cardReads()).toBeGreaterThan(0) // 正基线：采集面读过卡 rect（零重扫断言非恒真）
    segDown(host!.querySelector('[data-testid="edge-handle-end"][data-end="from"]')!, 140, 66) // 按下 from 端
    expect(__testAutoscrollState.activeSessions).toBe(1) // 正基线：换端会话在籍（scroll 回调路可达）
    const drop = { x: 14, y: 266 } // 第三卡左中（平移后 C top 230：x+2,y+36——真窗 (369,455.5) 同型）
    if (!shiftFirst) docMove(drop.x, drop.y)
    act(() => { shiftDown(24) })
    const base = cardReads() // 平移自读一次后取基线
    if (shiftFirst) docMove(drop.x, drop.y)
    else act(() => { window.dispatchEvent(new Event('scroll')) })
    expect(cardReads()).toBe(base) // up 前卡不重扫（own 基准重取不读卡 rect）
    docUp(drop.x, drop.y)
    await settle()
    const e = useLineageStore.getState().edges.find((x) => x.id === 'e1')!
    expect(e.fromAnchor).toEqual({ side: 'left', slot: 1 }) // 旧=left/2（own 基准陈旧 24）
    expect(e.fromNode).toBe('C') // 目标=第三卡
    expect(e.via).toBeUndefined() // 换端清 via
    expect(dbEdge('e1')?.fromAnchor).toEqual({ side: 'left', slot: 1 }) // 落库同值
    expect(snap().past.length).toBe(before + 1) // 恰一历史单元
  })
})
