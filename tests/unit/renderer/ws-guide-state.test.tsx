// @vitest-environment jsdom
/**
 * [F-WS-02] 默认课题引导态（INV-87）App 级锁定测试（always-active，不经
 * guardedDescribe）——App 全挂载（Rail 禁用/导入升格桥都在组合根，须挂真
 * App 非目录单件）。
 *
 * 拆件先例=app-shell-t3u1.test.tsx（App 级同域拆件——app-shell.test.tsx
 * max-lines 防线）；mock 配方沿 app-shell.test.tsx（makeApiStub+mount/flush/
 * railButton 同型）。
 *
 * 锁行为面（D2 批语「默认课题显示为待选择，其余听你的」）：
 * - 三条件（id=default ∧ paperCount=0 ∧ name=默认名[DEFAULT_WS_NAME 单源]）
 *   成立：课题名显示位=待选择、下方五钮全 disabled
 *   [B5 wave C 2026-11-25——用户裁决：App 底部状态条整删（设计稿外）] 原「状态条
 *   课题名=待选择（课题 待选择 · 0 篇）」断言随状态条删除式处置：「待选择」显示位
 *   语义由目录引导说明断言（WS_GUIDE_LABEL 单源）承载，课题名推导（selectCurrentName
 *   ——引导态同显实名）由 workspace.store.test 用例锁定；「· 0 篇」
 *   计数呈现仅状态条持有，无承接面。
 * - 升格三路：改名/导入计数/切非 default——任一打破即解禁+实名显示
 * - 导入升格桥（App 组合根）：引导态∧library total>0 → 重拉 workspaces
 *   list（paperCount 刷新→解禁）；跨格导入中（total 仍 0）不重拉禁用保持；
 *   象限③升格态计数变化不重拉（桥仅引导态窗口内触发——R1 补）
 *
 * [UI01] Rail 课题钮与独立管理页退役、不设兼容，引导出路=文献库内目录
 * （WorkspaceDirectory）。观察点（五钮禁用、升格三路、导入升格桥及其负例不减）：
 * - 「待选择」显示位=目录引导说明 .ws-tree-guide（strong=待选择）；默认课题行
 *   .ws-tree-name 仍显实名，无夹行/新建夹入口/工作区公共条（INV-87）；
 * - 引导出路=目录「新建课题」钮可用（openTopicCreate 真实点击展开名称输入）；
 * - 升格后实名显示=.ws-tree-name 实字与 .workspace-path 首 span（工作区公共条
 *   课题名位，全名不截断）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { makeFolderBridge } from './folder-scope-fixture'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn() },
  library: { list: vi.fn() },
  settings: { get: vi.fn(), set: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  workspaces: {
    list: vi.fn(),
    switch: vi.fn(),
    // [T6.1 局部夹具] 具名 folderContext 桥桩（makeFolderBridge 单点）：ready
    // 只能由组合根真实核实链到达——INV-87 引导态三条件与升格三路仍独立于本桩
    folderContext: vi.fn(
      makeFolderBridge({ workspaceId: 'w1', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })
    )
  }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

import { App } from '../../../src/renderer/app/App'
import { openTopicCreate } from './workspace-directory-commands'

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

/** rail 内按 aria-label 取按钮（app-shell.test 同型——e2e 断言面同源） */
function railButton(label: string): HTMLButtonElement | null {
  const rail = document.querySelector('nav.rail')
  return Array.from(rail?.querySelectorAll('button') ?? []).find(
    (b) => b.getAttribute('aria-label') === label
  ) ?? null
}

/** [UI01] 目录课题行实名（.ws-tree-name 实字——承接原 rail 课题钮短名 label 的实名显示义务） */
const treeName = (id: string): string | null =>
  document.querySelector(`li[data-workspace-id="${id}"] .ws-tree-name`)?.textContent ?? null
/** [UI01] 引导说明首行（.ws-tree-guide strong——引导态「待选择」显示位；升格后撤下） */
const guideLabel = (): string | null => document.querySelector('.ws-tree-guide strong')?.textContent ?? null
/** [UI01] 工作区公共条课题名位（.workspace-path 首 span——升格后实名显示位） */
const pathName = (): string | null =>
  document.querySelector('.workspace-path > span:first-child')?.textContent ?? null

/** 常态清单形状（升格态复位用——与 stub 默认回填同形） */
const NORMAL_ITEMS = [
  { id: 'w1', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 3 },
  { id: 'w2', name: '智慧水务水质模型课题', createdAt: '2026-08-29T00:00:00Z', paperCount: 7 }
]

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.lineage.graph.mockReset()
  stubApi.library.list.mockReset()
  stubApi.settings.get.mockReset()
  stubApi.settings.set.mockReset()
  stubApi.system.setQuitDirty.mockReset()
  stubApi.system.windowControl.mockReset()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.switch.mockReset()
  // App 组合根与 TitleBarControls 直用 window.api/window.apiEvents——jsdom stub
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
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  stubApi.settings.get.mockResolvedValue({
    ok: true,
    data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'small' }
  })
  stubApi.system.setQuitDirty.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.system.windowControl.mockResolvedValue({ ok: true, data: { ok: true, maximized: false } })
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: { items: NORMAL_ITEMS, currentId: 'w1' }
  })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('F-WS-02 引导态（INV-87）——rail 五钮禁用浅色+目录「待选择」/实名显示+升格三路', () => {
  /** 引导态形状：default+0 篇+默认名（三条件全成立） */
  const GUIDE_DEFAULT = { id: 'default', name: '默认课题', createdAt: '2026-01-01T00:00:00Z', paperCount: 0 }

  /** 引导态注入+复位助手（store 模块级跨 mount 存留——每用例显式复位） */
  async function setWsItems(items: typeof NORMAL_ITEMS, currentId: string): Promise<void> {
    const { useWorkspaceStore } = await import(
      '../../../src/renderer/features/workspaces/workspace.store'
    )
    act(() => {
      useWorkspaceStore.setState({ items, currentId })
    })
  }

  it('三条件成立：目录引导显示「待选择」、默认课题行显实名且无夹行/新建夹/公共条；下方五钮全 disabled；「新建课题」入口可用=引导出路', async () => {
    mount(<App />)
    await flush()
    await setWsItems([GUIDE_DEFAULT], 'default')
    expect(guideLabel(), '课题名显示位=待选择（不显示默认课题字样——D2 批语）').toBe('待选择')
    expect(treeName('default'), '默认课题行仍显实名（整名、不截不夹）').toBe('默认课题')
    expect(
      document.querySelector('.lib-fn-row, [aria-label="新建文件夹"]') === null,
      '引导态不显示夹行与新建夹入口'
    ).toBe(true)
    expect(document.querySelector('.workspace-path') === null, '引导态不显示工作区公共条').toBe(true)
    for (const label of ['下载', '文献库', '阅读器', '脉络', '设置']) {
      expect(railButton(label)!.disabled, `引导态 rail「${label}」全禁用（D2 下方按钮全禁用）`).toBe(true)
    }
    // 引导出路：目录「新建课题」钮可用，真实点击展开名称输入
    openTopicCreate(host!)
    expect(
      document.querySelectorAll('input[aria-label="新课题名称"]').length,
      '引导态可从目录新建课题（出路恒可用）'
    ).toBe(1)
    await setWsItems(NORMAL_ITEMS, 'w1')
  })

  it('升格三路：改名（名≠默认名）/导入计数（paperCount>0）/切非 default——任一打破即解禁+实名显示', async () => {
    mount(<App />)
    await flush()
    // 路 1：改名打破（名≠默认名单源常量）
    await setWsItems([{ ...GUIDE_DEFAULT, name: '我的课题' }], 'default')
    expect(railButton('文献库')!.disabled, '改名后解禁（升格）').toBe(false)
    expect(treeName('default'), '升格后实名显示').toBe('我的课题')
    expect(pathName(), '升格后公共条显示实名').toBe('我的课题')
    expect(guideLabel(), '升格后引导说明撤下').toBeNull()
    // 路 2：导入计数打破（paperCount>0，名未改）
    await setWsItems([{ ...GUIDE_DEFAULT, paperCount: 3 }], 'default')
    expect(railButton('设置')!.disabled, 'paperCount>0 后解禁（升格）').toBe(false)
    expect(treeName('default'), '升格后实名显示（默认课题=实名）').toBe('默认课题')
    // 路 3：切非 default 课题打破（currentId≠default）
    await setWsItems([GUIDE_DEFAULT, NORMAL_ITEMS[1]!], 'w2')
    expect(railButton('阅读器')!.disabled, '切非 default 后解禁').toBe(false)
    expect(pathName(), '当前课题全名（不截为前 4 字符）').toBe('智慧水务水质模型课题')
    expect(treeName('w2'), '目录课题行=当前课题全名').toBe('智慧水务水质模型课题')
    await setWsItems(NORMAL_ITEMS, 'w1')
  })

  it('导入升格桥：引导态+library total>0 → App 组合根重拉 workspaces list（计数刷新→解禁——D2 导入过文献即升格）', async () => {
    const { useLibraryStore } = await import('../../../src/renderer/features/library/library.store')
    mount(<App />)
    await flush()
    await setWsItems([GUIDE_DEFAULT], 'default')
    expect(railButton('文献库')!.disabled, '桥前引导态禁用在场').toBe(true)
    // 导入落地：library total 0→2（LibraryPage onImported→library.load 链的终态信号）
    stubApi.workspaces.list.mockClear()
    stubApi.workspaces.list.mockResolvedValue({
      ok: true,
      data: { items: [{ ...GUIDE_DEFAULT, paperCount: 2 }], currentId: 'default' }
    })
    act(() => {
      useLibraryStore.setState({ total: 2 })
    })
    await flush()
    expect(stubApi.workspaces.list, '导入后组合根重拉课题清单（paperCount 刷新）').toHaveBeenCalledTimes(1)
    expect(railButton('文献库')!.disabled, '计数刷新>0→解禁（升格三路之导入路）').toBe(false)
    expect(treeName('default'), '升格后实名显示').toBe('默认课题')
    expect(pathName(), '升格后公共条显示实名').toBe('默认课题')
    expect(guideLabel(), '升格后引导说明撤下').toBeNull()
    // 复位防跨测污染（ws+library 两 store）
    act(() => {
      useLibraryStore.setState({ total: 0 })
    })
    await setWsItems(NORMAL_ITEMS, 'w1')
  })

  it('跨格：导入中（library total 仍 0）不重拉清单、禁用保持——升格只认导入落地', async () => {
    const { useLibraryStore } = await import('../../../src/renderer/features/library/library.store')
    act(() => {
      useLibraryStore.setState({ total: 0 })
    })
    mount(<App />)
    await flush()
    // mockClear 前移（R1——d1-W1/k1-W2：清于引导态注入之前，使 setWsItems 触发
    // 的 effect 运行落入断言窗口——「删 total 条件」变异（if(wsGuide)）在此翻红）
    stubApi.workspaces.list.mockClear()
    await setWsItems([GUIDE_DEFAULT], 'default')
    await flush()
    expect(stubApi.workspaces.list, '导入中（total 仍 0）不重拉清单').not.toHaveBeenCalled()
    expect(railButton('文献库')!.disabled, '导入中禁用保持（跨格：在途×禁用态）').toBe(true)
    expect(guideLabel(), '导入中仍待选择').toBe('待选择')
    expect(treeName('default'), '导入中默认课题仍显实名').toBe('默认课题')
    await setWsItems(NORMAL_ITEMS, 'w1')
  })

  it('象限③：升格态（非引导）∧ library total 0→N → 不重拉清单——桥仅在引导态窗口内触发（R1 补，k1-W2：删 wsGuide 条件变异在此翻红）', async () => {
    const { useLibraryStore } = await import('../../../src/renderer/features/library/library.store')
    mount(<App />)
    await flush()
    // 升格态复位（guide=false）——窗口外计数变化不触发桥（频率最小化语义）
    await setWsItems(NORMAL_ITEMS, 'w1')
    stubApi.workspaces.list.mockClear()
    act(() => {
      useLibraryStore.setState({ total: 5 })
    })
    await flush()
    expect(stubApi.workspaces.list, '非引导态计数变化不重拉清单').not.toHaveBeenCalled()
    expect(railButton('文献库')!.disabled, '升格态本就解禁').toBe(false)
    act(() => {
      useLibraryStore.setState({ total: 0 })
    })
    await setWsItems(NORMAL_ITEMS, 'w1')
  })
})
