// @vitest-environment jsdom
/**
 * [LG-03] LineageBoard —— 交互编辑面组件测试（锁定合约，always-active——
 * 不经 guardedDescribe）。
 *
 * 覆盖：单击选中 onSelectNode 上抛（04 侧板消费面预留；[T3-P6] 拖拽 x/y
 * 写面随拖拽退役）/[F-VISFB-66 裁定 2/3] 加边全流程/树拒绝/改父/互斥面随
 * 右键链路+改父退役删除（唯一建边径=拖拽——drawline/edge-edit 族承载）/
 * 删节点/删除父连线/保存失败指示+重试
 * （[T3-P6] 写触发器原=编辑 core_idea；[A3 F-CONTRACTA-01 2026-10-04]
 * core_idea 编辑对话框随全退役删除——触发器换 store.moveNode（x/y 数据面
 * 未退役），保存态/聚合脏态断言语义保活）/组合根退出聚合（lineage
 * dirty→system/set-quit-dirty，INV-22 扩面）。
 * [F-ALIGN-01] 加节点对话框两型 describe（library.list 搜索选取 vs 主题
 * title）随手动添加节点路径退役删除（2026-10-04——节点唯一来源=入库/移动）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { seedLineage } from '../../utils/factories'
// [W12-E2 02c-tail batch6] 菜单删边/删节点=课题链正向（isolatedEdge/isolatedRemoveNode
// 唯一路由，无桥=拒绝零写）——载荷格迁 w9-edge-scope-fixture 桥世界（观察点换轨：
// B8 IPC 桩调用→dbEdge/dbNode 实读=按 id 的载荷身份面）
import { dbEdge, dbNode, seedEdgeExact, seedShownNodes, setupEdgeScope, show, teardownEdgeScope } from './w9-edge-scope-fixture'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
// [T6.1 局部夹具] 已核夹造数/桥桩单点（folder-scope-fixture——不另设默认值）
import { makeFolderBridge, makeFolderContext } from './folder-scope-fixture'

const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn()
  },
  // [F-FOLDER-02·B] 图切换器静态参考数据面（App 级挂载经 LineagePage 消费）
  folders: { list: vi.fn() },
  // [F-FOLDERFLOW-01] 组合根清单桩（缺省值见 beforeEach——清单未就绪不挂业务面）。
  // [T6.1 局部夹具] 具名 folderContext 桥桩：App 换视图沿 cancelFolderNavigation 的
  // 重核与首核走真实 resolve 链（seed workspaceId=清单桩 currentId 'default'）——
  // 无桥时重核失败会置 ctxError 隐藏业务页，INV-22 用例的脉络导航即被遮
  workspaces: {
    list: vi.fn(),
    folderContext: vi.fn(
      makeFolderBridge({ workspaceId: 'default', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })
    )
  },
  library: { list: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  // [F-FOLDER-02·B] folders.changed 订阅面（S3/S4——mock 代理未覆盖键透传
  // undefined，切换器订阅直调即抛；生产面 preload 恒在场）
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { LineageBoard } from '../../../src/renderer/features/lineage/LineageBoard'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { App } from '../../../src/renderer/app/App'

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2020,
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

/** 覆盖位置节点（拖拽断言的确定性锚——布局坐标=精确覆盖值，不依赖自动布局） */
const OVL = { x: 500, y: 400 }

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

const flush = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null

const nodeEl = (id: string): Element => {
  const el = q(`[data-node-id="${id}"]`)
  if (el === null) throw new Error(`节点未渲染：${id}`)
  return el
}

/** [T3-P6] 拖拽会话已随 x/y 自由拖拽退役删除（Timeline 卡 onClick 语义）。
 *  单击=派发 click 事件（主控裁决 a：触发手段适配新 DOM，断言意图保活） */
function clickNode(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

/** 右键节点开菜单 */
function openMenu(id: string): void {
  act(() => {
    nodeEl(id).dispatchEvent(
      new MouseEvent('contextmenu', { clientX: 200, clientY: 150, bubbles: true, cancelable: true })
    )
  })
}

/** [A3 F-CONTRACTA-01 2026-10-04] 写触发器=store.moveNode（patch-node 写通道；
 *  原编辑 core_idea 对话框路径随 core_idea 全退役删除——drag〔T3-P6〕→
 *  EditIdea〔A3〕两代触发器退役后，保存态/聚合脏态断言语义经 store 动作直驱
 *  保活〔x/y 数据面未退役〕） */
async function writeViaNodePatch(id: string): Promise<void> {
  act(() => {
    useLineageStore.getState().moveNode(id, 101, 102)
  })
  useLineageStore.getState().save() // [②U1] 点保存批量落库
  await flush()
}

/** 点菜单项（按可见文本） */
function clickMenu(label: string): void {
  const menu = q('[data-testid="lineage-node-menu"]')
  if (menu === null) throw new Error('节点菜单未渲染')
  const btn = [...menu.querySelectorAll('button')].find((b) => b.textContent === label)
  if (btn === undefined) throw new Error(`菜单项不存在：${label}`)
  act(() => {
    btn.click()
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  // once 队列跨用例残留防御（clearAllMocks 不清 once）：逐 fn reset 后重设默认
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.library.list.mockReset()
  stubApi.workspaces.list.mockReset()
  stubApi.system.setQuitDirty.mockReset()
  stubApi.system.windowControl.mockReset()
  // App.tsx 组合根直用 window.api.system（非 client 门面）——jsdom 下 stub
  // （R2-SH3：+windowControl/onWindowState——TitleBarControls 直用 window 桥）
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      system: { setQuitDirty: stubApi.system.setQuitDirty, windowControl: stubApi.system.windowControl }
    }
  })
  Object.defineProperty(window, 'apiEvents', {
    configurable: true,
    value: { onWindowState: vi.fn(() => () => undefined) }
  })
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'] } })
  stubApi.lineage.patchNode.mockResolvedValue({ ok: true, data: node('X') })
  stubApi.lineage.removeNode.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.upsertEdge.mockResolvedValue({ ok: true, data: edge('ex', 'a', 'b') })
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  // [F-FOLDERFLOW-01] 合法非引导态 default 清单（schema 字段+正篇数）——清单
  // 未就绪期间组合根不挂业务面，App 例需就绪后才能点真实脉络进图
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: {
      items: [{ id: 'default', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 1 }],
      currentId: 'default'
    }
  })
  stubApi.system.setQuitDirty.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.system.windowControl.mockResolvedValue({ ok: true, data: { ok: true, maximized: false } })
  // [T6.1 局部夹具] 已核主图夹安装（生产换装单点；显式 makeFolderContext，
  // C.folderId='__main__' 与 seedLineage 植入会话/节点 folderId 一致）——
  // LineagePage 挂载（保存态告警宿主例）与 App 组合根就绪门（INV-22 例）按
  // 已核 C 判读；App 换视图沿的重核经上方具名桥桩真实 resolve
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'default', generation: 'gen-board', folderId: '__main__', folderEpoch: 0 })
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

describe('LineageBoard —— 选中上抛（T3-P6 拖拽退役后）', () => {
  // [T3-P6 主控裁决 a] 原「拖拽落点→upsert-node x/y 载荷」it 随 x/y 自由
  // 拖拽退役删除（拖拽面退役同族）；载荷面 x/y 保留断言见 core_idea 编辑 it
  it('单击=选中上抛（纯选中零写）；onSelectNode 形态照票面（04 侧板消费面）', async () => {
    const onSelect = vi.fn()
    seedLineage([node('A', OVL)])
    mount(<LineageBoard onSelectNode={onSelect} />)
    clickNode(nodeEl('A'))
    await flush()
    expect(onSelect).toHaveBeenCalledWith('A')
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled()
  })
})

describe('LineageBoard —— 节点菜单（加边/改父/删边/删节点）', () => {
  it('删除父连线/删除节点：菜单动作→课题链删除落库（remove-edge/remove-node 载荷）', async () => {
    // [batch6] 桥世界格：菜单动作经 isolatedEdge/isolatedRemoveNode 入链——观察点
    // 换轨（语义不变）：B8 IPC 桩调用→dbEdge/dbNode 实读（按 id 的载荷身份面）
    await setupEdgeScope()
    try {
      seedShownNodes(['A', 'B'])
      seedEdgeExact('e-1', 'A', 'B', '边e-1', undefined)
      show() // 边种子随投影再水化（seedShownNodes 已 show 过一次——补边后重投影）
      mount(<LineageBoard onSelectNode={() => undefined} />)
      openMenu('B')
      clickMenu('删除父连线')
      await flush(24)
      expect(dbEdge('e-1')).toBeNull() // 删边落库（载荷身份=e-1）
      expect(useLineageStore.getState().edges.some((x) => x.id === 'e-1')).toBe(false)

      openMenu('A')
      clickMenu('删除节点')
      await flush(24)
      expect(dbNode('A')).toBeNull() // 删节点落库（级联删除真写）
      expect(useLineageStore.getState().nodes.some((x) => x.id === 'A')).toBe(false)
    } finally {
      teardownEdgeScope()
      // 桥世界活动键还原（resetLineageSessionsForTests 保留 activeFolder——夹具图键
      // 残留会污染同文件后续 raw 世界格的会话装配）
      lineageRegistry.activate('__main__')
    }
  })
})

describe('LineageBoard —— 保存态指示（[②U2] 工具组保存钮行内错误——退役行 4 chip；[B5 wave C] 告警宿主迁稳定 Page 外壳）', () => {
  it('失败指示+重试：行内错误可见，重试点击重发；成功后指示消退（[B5 设计稿 §3.2/§6.2——wave C 2026-11-25 断言翻转，§11 清单漏列件] 告警自 Board 渲染树内的工具组迁驻页面稳定外壳 LineagePageBody→LineageToolbar→LineageWriteErrorAlert；写路径仍经 Board→Timeline，挂载宿主改 LineagePage，断言意图不变）', async () => {
    stubApi.lineage.patchNode
      .mockResolvedValueOnce({ ok: false, error: { code: 'DB_ERROR', message: '写入失败' } })
      .mockResolvedValueOnce({ ok: true, data: node('A', OVL) })
    seedLineage([node('A', OVL)])
    useLineageViewStore.getState().setMode('edit') // [②U2/A11] 历史：工具组曾仅 edit 可见；[B5 §2.3] 三模式常驻后模式不再是告警出现的前提
    mount(<LineagePage />) // [B5 §6.2/§3.2] 告警宿主=稳定 Page 外壳（写 Board 不再承载告警）
    await writeViaNodePatch('A')
    const bar = q('[data-testid="lineage-save-error"]')
    expect(bar?.textContent).toContain('写入失败')
    const retry = q('[data-testid="lineage-save-retry"]') as HTMLButtonElement | null
    if (retry === null) throw new Error('重试按钮未渲染')
    act(() => {
      retry.click()
    })
    await flush()
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(2)
    expect(q('[data-testid="lineage-save-error"]')).toBeNull() // clean 不占指示
  })
})


describe('组合根 —— 退出拦截聚合扩面（INV-22：tab dirty ∪ lineage dirty）', () => {
  it('lineage 保存失败→dirty=true 沿 system/set-quit-dirty 上报（App 组合根单点）', async () => {
    // [回炉 W-B2b·夹具迁移（主控裁定，零断言改动）] 原夹具=seedLineage([])＋本用例的 graph 桩，依赖
    // 「ready 空图挂载重取」把节点 A 取回；R-W2 退役该例外（ready 会话返回不双取）后直接植入含节点 A
    // 的图。用例意图不变：App 组合根沿 system/set-quit-dirty 上报 quit dirty
    seedLineage([node('A', OVL)])
    stubApi.lineage.patchNode.mockResolvedValue({
      ok: false,
      error: { code: 'DB_ERROR', message: '写入失败' }
    })
    // [F-FOLDERFLOW-01] 课题清单就绪前组合根不挂业务面：挂载/进图准备段开启
    // React act 环境（异步清单更新入 act——不新增 act 环境噪声），finally 原样还原
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    try {
      mount(<App />)
      await flush()
      const nav = [...(host?.querySelectorAll('nav button') ?? [])].find(
        (b) => b.textContent === '脉络'
      ) as HTMLButtonElement | undefined
      if (nav === undefined) throw new Error('脉络导航未渲染')
      if (nav.disabled) throw new Error('脉络导航未就绪（课题清单未完成）')
      act(() => {
        nav.click()
      })
      await flush()
      expect(nodeEl('A').textContent).toContain('节点A')
    } finally {
      vi.unstubAllGlobals()
    }
    // [T3-P6 主控裁决 a] drag 触发器→编辑 core_idea 写通道（断言意图不变）
    await writeViaNodePatch('A')
    await flush()
    const calls = stubApi.system.setQuitDirty.mock.calls
    expect(calls.length).toBeGreaterThanOrEqual(2) // false（初始）→true（失败）
    // [F-FOLDER-01] INV-91 S1 队列闸：lineage 保存失败=队列 pending → lineagePending=true
    expect(calls[calls.length - 1]?.[0]).toEqual({ dirty: true, lineagePending: true })
  })
})
