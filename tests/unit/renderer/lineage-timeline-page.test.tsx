// @vitest-environment jsdom
/**
 * [T3-P6] LineageTimeline / LineagePage —— 时间线宿主+脉络视图组件测试
 * （[LG-02] lineage-canvas.test 改写件——Canvas 断言面[pan/zoom/INV-14/
 * auto-fit/边标签/统一卡尺寸/题名滚轮]随 SVG 画布方案退役删除，主控裁决：
 * 断言意图迁移=Timeline 宿主真实文本+Page 三态/store 缓存面保活迁移。
 * [F-CONSOL-04] 文件名对齐=canvas 改写后残留名退役，改名
 * lineage-canvas.test.tsx→本件——内容零改动，旧键走 FILE 级豁免通道。
 *
 * 覆盖：时间线真实文本渲染（年份头纯数字/月标签/卡题名——「渲染出真实
 * 文本」红线）/data-node-id 结构锚（e2e/Board 测试同名接缝）/空图画布（[B5] 原「空图空态
 * 文案」翻转——不渲染空态文案）/Page 三态（loading/ready/error+重试）/store 数据缓存（卸载后驻留）。
 * [B5 设计稿 §3.3/§3.5/§11.2「lineage-timeline-page：loading 改 aria-busy+工具栏；空图改画布存在；
 * 子图空态无文字；load error 仍断言真实原因和 lineage-load-retry；重挂记忆 mode；删三类可见
 * 空/loading 文案与 P-1 二次进页 browse 锁」——wave C 2026-11-25 断言翻转] Page=稳定外壳：
 * loading/error/ready 三态共用同一工具栏；loading=画布占位 aria-busy+sr-only；graph load error=
 * role=alert＋独立 lineage-load-retry（只调 load()，不复用保存/history 重试）；空图=画布在场。
 * [UI02 第 8 项 等强迁移] 编辑/浏览/聚焦三模式入口撤下：工具同排平铺，缺省线型=选择；页面重挂保留
 * 所选线型与聚焦、只收色板（原「重挂记忆 mode」）；模式栏与三模式钮退役负锚。
 * 工具栏形态/缩放/告警分流=lineage-toolbar-session、lineage-toolbar-save-error-class。
 * always-active（ADR-0017 裁决 3——不经 guardedDescribe）。
 * 分组/砖砌/CSS 逐值锁=tests/unit/renderer/lineage-timeline.test.tsx（单源）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
// [T6.1 局部夹具] 已核夹造数单点（folder-scope-fixture——不另设默认值）
import { makeFolderContext } from './folder-scope-fixture'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn() },
  // [F-FOLDER-02·B→F-LGRAPH-01①U4] useLineageGraphName 文件夹域面
  folders: { list: vi.fn() }
})
stubApiEvents({
  // folders.changed 订阅面（mock 代理未覆盖键透传 undefined，订阅直调即抛）
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { publishGraphWork } from './folder-finalize-work-fixture'

function node(
  id: string,
  patch: Partial<Pick<LineageNode, 'year' | 'month' | 'x' | 'y' | 'paperId' | 'title'>> = {}
): LineageNode {
  return {
    id,
    // 显式 null（主题节点）不可被默认值吞掉——?? 对 null 同样走右侧
    paperId: patch.paperId !== undefined ? patch.paperId : `paper-${id}`,
    title: patch.title ?? `节点${id}`,
    year: patch.year ?? null,
    x: patch.x ?? null,
    y: patch.y ?? null,
    month: patch.month ?? null,
    slot: null,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't'
  }
}

function edge(from: string, to: string): LineageEdge {
  return { id: `e-${from}-${to}`, fromNode: from, toNode: to, label: '', dashed: false, color: '#1e3a8a', createdAt: 't', updatedAt: 't' }
}

/** 三节点链：A(2020)→B(2021)→C(2022)，B 为主题节点（paperId null） */
function chain(): { nodes: LineageNode[]; edges: LineageEdge[] } {
  return {
    nodes: [
      node('A', { year: 2020, title: '扩散模型起点' }),
      node('B', { year: 2021, paperId: null, title: '主题分组' }),
      node('C', { year: 2022, title: '最新进展' })
    ],
    edges: [edge('A', 'B'), edge('B', 'C')]
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(node: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(node)
  })
}

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve()
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [
      { id: '__main__', name: '主图', position: 0, paperCount: 0 },
      { id: 'f-x', name: '测试图乙', position: 1, paperCount: 0 }
    ]
  })
  useLineageStore.setState({
    nodes: [],
    edges: [],
    status: 'loading',
    error: null,
    folderId: '__main__'
  })
  useLineageViewStore.setState({
    focusSet: [],
    navCollapsed: false,
    navWidth: 208,
    navScrollTarget: null,
    activeFrameKey: null,
    // [UI02] 线型与色板归属每例复位（原 mode 复位随三模式入口撤下）
    tool: 'select',
    paletteFor: null
  })
  // [R2/R6] 库页上下文复位（缺省图同步消费面——跨用例污染防御）
  useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50 } })
  // [T6.1 局部夹具] 已核主图夹安装（生产换装单点；显式 makeFolderContext，
  // C.folderId='__main__' 与 beforeEach 植入投影/取数载荷实际归属完全一致，
  // 「未选=主图」缺省语义=本安装的 C 本身）——LineagePage 首帧渲染门按已核 C
  // 判读；取数三态/重挂/错误重试等原有观察点照旧断言；[R2] 独立单测切夹时
  // 在该例内同步换装 f-x（见该例夹具注释）
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'ws-tl', generation: 'gen-tl', folderId: '__main__', folderEpoch: 0 })
  )
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('LineageTimeline —— 时间线宿主渲染', () => {
  it('节点文本真实渲染（年份头纯数字/月标签/卡题名——「渲染出真实文本」红线）', () => {
    const g = chain()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    // 年份头=纯数字无「年」字（mockup 形态；null 年文案在 timeline.test 单源锚）
    expect([...(host?.querySelectorAll('.tl-year-num') ?? [])].map((e) => e.textContent)).toEqual([
      '2020',
      '2021',
      '2022'
    ])
    // 卡题名真文本（未定月月标签「未定月 · N 篇」——month null 全体）
    expect(host?.textContent).toContain('扩散模型起点')
    expect(host?.textContent).toContain('主题分组')
    expect(host?.textContent).toContain('最新进展')
    expect(host?.textContent).toContain('未定月 · 1 篇')
  })

  it('data-node-id 结构锚：各卡挂 id（e2e/Board 测试同名接缝沿承）', () => {
    const g = chain()
    mount(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    expect(host?.querySelectorAll('[data-node-id]').length).toBe(3)
    expect(host?.querySelector('[data-node-id="B"]')).not.toBeNull()
  })

  it('[B5 §3.5 断言翻转] 空图：不渲染「暂无脉络图」，画布 .tl-content 在场；添加节点/导入/线型弹层入口零残留负锚', () => {
    mount(<LineageTimeline nodes={[]} edges={[]} />)
    expect(host?.textContent).not.toContain('暂无脉络图')
    expect(host?.querySelector('.tl-content'), '空图画布在场').not.toBeNull()
    expect(host?.querySelector('.tl-empty')).toBeNull()
    // [F-ALIGN-01] 添加节点钮随手动添加路径退役——零残留负锚（在场即红）；[F-BAKRET-01] 导入按钮随
    // 草稿导入链退役——零残留负锚（在场即红）
    expect(host?.querySelector('.timeline .lg-toolbar'), '工具栏不在 Timeline 渲染树').toBeNull()
    expect(host?.querySelector('[data-testid="lineage-add-node"]')).toBeNull()
    expect(host?.querySelector('[data-testid="lineage-import"]')).toBeNull()
    expect(host?.querySelector('[data-testid="edge-pop"]')).toBeNull()
  })

  it('[B5 §11.2] 空→非空转场：真实卡标题从 0 到有（时间线容器常驻无监听重绑面）；空图无空态文案', () => {
    mount(<LineageTimeline nodes={[]} edges={[]} />)
    expect(host?.querySelectorAll('.c-title'), '空图：零卡标题').toHaveLength(0)
    expect(host?.textContent).not.toContain('暂无脉络图')
    expect(host?.querySelector('.tl-content')).not.toBeNull()
    const g = chain()
    act(() => {
      root?.render(<LineageTimeline nodes={g.nodes} edges={g.edges} />)
    })
    expect(host?.textContent).toContain('扩散模型起点') // 真实卡标题从 0 到有
    expect(host?.querySelectorAll('.c-title')).toHaveLength(3)
    expect(host?.querySelectorAll('[data-node-id]').length).toBe(3)
  })
})

describe('LineagePage —— 取数三态（lineage.store 数据单源）', () => {
  it('UI02 图页只有一排直接工具，不再提供编辑、浏览或聚焦模式切换', async () => {
    useLineageViewStore.setState(useLineageViewStore.getInitialState())
    mount(<LineagePage />)
    await flush()
    const bar = host?.querySelector('[role="toolbar"][aria-label="脉络工具栏"]')
    const tools = ['tool-select', 'tool-solid', 'tool-dashed', 'focus-toggle', 'focus-clear']
    expect(tools.filter((id) => bar?.querySelector(`[data-testid="lineage-${id}"]`))).toEqual(tools)
    expect(host?.querySelectorAll('[aria-label="脉络模式"], [data-testid^="lineage-mode-"]').length).toBe(0)
    expect(host?.querySelectorAll('.mode-browse, .mode-focus, .timeline.editing').length).toBe(0)
    expect(bar?.querySelector('[data-testid="lineage-tool-select"]')?.getAttribute('aria-pressed')).toBe('true')
  })

  it('[B5 §3.3 断言翻转] loading 共壳：工具栏在场（工具钮与左右栏开关可达）、画布占位 aria-busy=true＋sr-only「正在加载脉络图」、数据控件禁用、无可见 loading 文案；graph 取数一次', async () => {
    stubApi.lineage.graph.mockReturnValue(new Promise(() => undefined))
    mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().status).toBe('loading')
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.graph).toHaveBeenCalledWith({ folderId: '__main__' })
    // 稳定外壳：同一工具栏在 loading 态在场（[UI02] 模式栏退役——在场即红）；左右栏开关不随图状态禁用
    expect(host?.querySelector('[data-testid="lineage-toolbar"]')).not.toBeNull()
    expect(host?.querySelector('[data-testid="lineage-mode-bar"]')).toBeNull()
    for (const sel of ['[data-testid="lineage-nav-collapse"]', '[data-testid="lineage-sidebar-collapse"], [data-testid="lineage-sidebar-expand"]']) {
      const b = host?.querySelector<HTMLButtonElement>(sel)
      expect(b, `${sel} 在 loading 态可达`).not.toBeNull()
      expect(b?.disabled).toBe(false)
    }
    // 画布占位宿主：lineage-timeline 在场、aria-busy=true、sr-only 文案
    const timeline = host?.querySelector('[data-testid="lineage-timeline"]')
    expect(timeline).not.toBeNull()
    expect(timeline?.getAttribute('aria-busy')).toBe('true')
    expect(timeline?.textContent).toBe('正在加载脉络图')
    expect(timeline?.querySelector('.sr-only')?.textContent).toBe('正在加载脉络图')
    // 删除可见教学式 loading 文案（占位宿主内只有 sr-only 文本节点）
    expect(host?.querySelector('.tl-content'), 'loading 态不渲染画布内容层').toBeNull()
    // 数据控件按 §2.3 禁用：撤销/重做/编辑工具五钮/缩放/清空聚焦
    // [02d/RW4] 主保存钮=定稿入口：loading 只在空时禁用——有图修改工作时图非 ready
    // 不禁用（本例先按原会话发布图修改工作；空加载的原生禁用=v08h 件）
    publishGraphWork('__main__')
    expect(host?.querySelector<HTMLButtonElement>('[data-testid="lineage-save-btn"]')?.disabled, 'loading：主钮仍可点（定稿不依赖图 ready）').toBe(false)
    for (const id of ['lineage-undo', 'lineage-redo', 'lineage-tool-select', 'lineage-tool-solid', 'lineage-tool-solid-expand', 'lineage-tool-dashed', 'lineage-tool-dashed-expand', 'lineage-zoom-out', 'zoom-badge', 'lineage-zoom-in', 'lineage-focus-clear']) {
      expect(host?.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)?.disabled, `loading：${id} 禁用`).toBe(true)
    }
  })

  it.each(['loading', 'error'] as const)('[B5 §2.2 #23/§3.3] graph %s 挂载：只收 palette、不覆写 focusSet（状态切换不清内存会话）', async (status) => {
    useLineageViewStore.setState({ paletteFor: 'dashed', focusSet: ['A'] })
    if (status === 'error') stubApi.lineage.graph.mockRejectedValue(new Error('db locked'))
    else stubApi.lineage.graph.mockReturnValue(new Promise(() => undefined))
    mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().status).toBe(status)
    expect([useLineageViewStore.getState().paletteFor, useLineageViewStore.getState().focusSet], `${status}：只收色板、聚焦集保留`).toEqual([null, ['A']])
    expect(host?.querySelector('[data-testid="lineage-focus-count"]')?.textContent ?? null, `${status}：聚焦计数如实呈现`).toBe('聚焦 1')
  })

  it('[B5 §3.3] 图名在工具栏槽位（folders 单源——主图兜底「主图」）；模式栏退役后仍由父工具栏承载', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    mount(<LineagePage />)
    await flush()
    const title = host?.querySelector('[data-testid="lineage-graph-title"]')
    expect(title?.textContent).toBe('主图')
    expect(title?.classList.contains('lg-graph-name')).toBe(true)
    expect(host?.querySelector('[data-testid="lineage-mode-bar"]'), '[UI02] 模式栏退役（在场即红）').toBeNull()
    expect(title?.closest('.lg-toolbar')).not.toBeNull() // 父工具栏槽位
  })

  it('[UI02 等强迁移] 页面卸载再挂载：所选线型与聚焦保持，只收色板（原「重挂记忆 mode」——三模式入口已撤）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    mount(<LineagePage />)
    await flush()
    // 图就绪后置态（选虚线、展开色板、聚焦甲）；观察点=store 态与工具栏如实呈现：虚线钮按下、选择钮未按下、聚焦计数在场
    act(() => {
      useLineageViewStore.setState({ tool: 'draw-dashed', paletteFor: 'dashed', focusSet: ['A'] })
    })
    const observed = (): unknown[] => [
      useLineageViewStore.getState().tool,
      useLineageViewStore.getState().focusSet,
      useLineageViewStore.getState().paletteFor,
      host?.querySelector('[data-testid="lineage-tool-dashed"]')?.getAttribute('aria-pressed'),
      host?.querySelector('[data-testid="lineage-tool-select"]')?.getAttribute('aria-pressed'),
      host?.querySelector('[data-testid="lineage-focus-count"]')?.textContent ?? null
    ]
    expect(observed(), '前提：线型、色板与聚焦已置').toEqual(['draw-dashed', ['A'], 'dashed', 'true', 'false', '聚焦 1'])
    act(() => {
      root?.unmount()
    })
    root = null
    host?.remove()
    // 离页期间色板仍为展开态：重挂只收色板，不动线型与聚焦
    useLineageViewStore.setState({ paletteFor: 'solid' })
    mount(<LineagePage />)
    await flush()
    expect(observed(), '重挂后线型与聚焦保持、只收色板').toEqual(['draw-dashed', ['A'], null, 'true', 'false', '聚焦 1'])
  })

  it('[F-LGRAPH-01①U4] 编排重构：顶部=单排工具栏（[UI02] 缺省线型=选择，无模式栏）+左侧年月导航在场且不能选夹；顶栏并集切换器退役负锚（在场即红）；缺省图=库页上下文同步（未选=主图）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    mount(<LineagePage />)
    await flush()
    expect(host?.querySelector('[data-testid="lineage-toolbar"]')).not.toBeNull()
    expect(host?.querySelector('[data-testid="lineage-tool-select"]')?.getAttribute('aria-pressed'), '缺省线型=选择').toBe('true')
    // [UI02] 三模式入口退役负锚（在场即红）：模式栏与编辑/浏览/聚焦钮
    for (const id of ['lineage-mode-bar', 'lineage-mode-edit', 'lineage-mode-browse', 'lineage-mode-focus']) {
      expect(host?.querySelector(`[data-testid="${id}"]`), `${id} 已退役`).toBeNull()
    }
    expect(host?.querySelector('[data-testid="lineage-nav-pane"]')).not.toBeNull()
    expect(host?.querySelector('[data-testid="lineage-nav-graph"]') === null).toBe(true)
    expect(host?.querySelector('[data-testid="lineage-nav-index"]') !== null).toBe(true)
    // 退役行 1：顶部并集切换器（LineageGraphSwitcher）删除——负锚
    expect(host?.querySelector('[data-testid="lineage-graph-switcher"]')).toBeNull()
    expect(host?.querySelector('select[aria-label="脉络图切换"]')).toBeNull()
    // 图名=工具栏槽位（folders 单源——主图兜底「主图」）
    expect(host?.querySelector('[data-testid="lineage-graph-title"]')?.textContent).toBe('主图')
    expect(useLineageStore.getState().folderId).toBe('__main__') // 库页未选文件夹=主图
  })

  it('[R2] 缺省图正路径：library folderScope={kind:"folder"}→挂载即开该图（载荷+图名）；未选=主图（负对照）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    useLibraryStore.setState({
      query: { sort: 'added_desc', offset: 0, limit: 50, folderScope: { kind: 'folder', folderId: 'f-x' } }
    })
    // [T6.1 局部夹具] 独立单测切夹同步：本例图归属=f-x——已核 C 同批换装
    // （图挂载依据=ctx.folderId 单点，挂载即开该图的载荷/图名断言与 C 一致）
    useLibraryStore.getState().installActiveContext(
      makeFolderContext({ workspaceId: 'ws-tl', generation: 'gen-tl', folderId: 'f-x', folderEpoch: 0 })
    )
    mount(<LineagePage />)
    await flush()
    expect(stubApi.lineage.graph).toHaveBeenLastCalledWith({ folderId: 'f-x' }) // 库页上下文同步
    expect(useLineageStore.getState().folderId).toBe('f-x')
    expect(host?.querySelector('[data-testid="lineage-graph-title"]')?.textContent).toBe('测试图乙') // 图名=folders 单源
    // 负对照：未选态→主图（mount 前 state 复位由 beforeEach 承载——此处仅锁正路径分支；[F-ALIGN-01 D5] unfiled 筛选态已退役）
  })

  it('[B5 §3.3/§3.5 断言翻转] 空图两分支：主图空/子图空均不渲染「暂无脉络图」「该文件夹无脉络图」——画布在场（列表型空非错误）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
    mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(host?.textContent).not.toContain('该文件夹无脉络图')
    expect(host?.textContent).not.toContain('暂无脉络图')
    expect(host?.querySelector('.tl-content'), '主图空：画布在场').not.toBeNull()
    // 子图空：挂载后经已核范围换装切图（[T6.1 局部夹具] 切图判据=已核 C 单点——
    // 原直调 setFolder 造投影≠C 的等待面已随首帧渲染门退役；经 installActiveContext
    // 换装走生产投影同步沿，等价「用户切图后图随已核范围」）
    act(() => {
      useLibraryStore.getState().installActiveContext(
        makeFolderContext({ workspaceId: 'ws-tl', generation: 'gen-tl', folderId: 'f-x', folderEpoch: 0 })
      )
    })
    await flush()
    expect(useLineageStore.getState().folderId).toBe('f-x')
    expect(host?.textContent).not.toContain('该文件夹无脉络图') // 子图空=无文字
    expect(host?.textContent).not.toContain('暂无脉络图')
    expect(host?.querySelector('.tl-content'), '子图空：画布在场').not.toBeNull()
  })

  it('ready：取数成功渲染节点真实文本（经 store 分发，时间线消费）', async () => {
    const g = chain()
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: g })
    mount(<LineagePage />)
    await flush()
    expect(host?.textContent).toContain('扩散模型起点')
    expect(useLineageStore.getState().status).toBe('ready')
  })

  it('[B5 §3.3 断言翻转] ready 空图：画布在场、无空态文案（列表型空非错误）', async () => {
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
    mount(<LineagePage />)
    await flush()
    expect(host?.textContent).not.toContain('暂无脉络图')
    expect(host?.querySelector('.tl-content')).not.toBeNull()
    expect(host?.querySelector('[data-testid="lineage-timeline"]')).not.toBeNull()
  })

  it('[B5 §3.3] graph load error：同一工具栏仍在；role=alert 含真实原因＋独立 lineage-load-retry（只调 load()，不复用保存/history 重试）；重试再取数成功恢复', async () => {
    stubApi.lineage.graph.mockRejectedValueOnce(new Error('db locked'))
    mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().status).toBe('error')
    // 稳定外壳：同一工具栏在 error 态在场（侧栏开关可用；[UI02] 模式栏退役——在场即红）
    expect(host?.querySelector('[data-testid="lineage-toolbar"]')).not.toBeNull()
    expect(host?.querySelector('[data-testid="lineage-mode-bar"]')).toBeNull()
    expect(host?.querySelector('[data-testid="lineage-nav-collapse"]')).not.toBeNull()
    const alert = host?.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('脉络图加载失败')
    expect(alert?.textContent).toContain('db locked') // 真实原因
    // 独立重试入口：lineage-load-retry；不是保存重试/history 重试
    const retry = host?.querySelector<HTMLButtonElement>('[data-testid="lineage-load-retry"]')
    expect(retry).not.toBeNull()
    expect(retry?.textContent).toBe('重试')
    expect(alert?.contains(retry as Node)).toBe(true)
    expect(host?.querySelector('[data-testid="lineage-save-retry"]'), '不复用保存重试').toBeNull()
    expect(host?.querySelector('[data-testid="lineage-save-error"]'), 'graph load error 不与 write error 告警合并').toBeNull()
    expect(host?.querySelector('.tl-content'), 'error 态不渲染画布内容层').toBeNull()
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: chain() })
    await act(async () => {
      retry?.click()
    })
    await flush()
    expect(host?.textContent).toContain('扩散模型起点')
    expect(host?.querySelector('[role="alert"]'), '恢复后告警消失').toBeNull()
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(2)
  })

  it('store 数据缓存：Page 卸载后 nodes/edges 驻留（03/04 消费面免二次取数）', async () => {
    const g = chain()
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: g })
    mount(<LineagePage />)
    await flush()
    act(() => {
      root?.unmount()
    })
    root = null
    expect(useLineageStore.getState().nodes.length).toBe(3)
    expect(useLineageStore.getState().status).toBe('ready')
  })
})
