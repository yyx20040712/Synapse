// @vitest-environment jsdom
/**
 * [W2 小挂账→UI01] 课题计数陈旧自愈锁定测试（always-active）——mock 配方=App
 * 组合根同型（workspace-initial-load.test.tsx 同口径）。
 *
 * 原锁行为面（v87 P2-W2，晨间复审 L38）：非引导态导入后卡片/状态条计数会话内
 * 陈旧——专职管理页（WorkspacesPage，已随 UI01 退役）挂载时 load() 重拉一次
 * （成本一次 IPC），陈旧性从「主数据面可见」收敛为挂载沿自愈；重拉失败走既有
 * 错误契约。
 *
 * [UI01] 独立管理页退役、不设兼容，课题面=文献库内目录（WorkspaceDirectory）。
 * 目录每次回到文献库视图都会重新挂载，挂载不重拉清单（App 组合根已拉）。「整课题数
 * 不得陈旧」由实时计数承接：
 * - 当前课题篇数=App 实际多夹 folders.list 载荷合计（RR1-2 单源）；清单里的陈旧
 *   paperCount 不再是当前课题的显示源，folders.changed 失效后随新载荷更新；
 * - 单夹读取（library.list 只查当前夹）与筛选结果都不是整课题数；
 * - 非当前课题没有夹清单，仍取清单值；
 * - 引导态挂载与重挂都不附加 workspaces.list；
 * - 清单刷新失败走既有错误契约：错误行+重试在场（列表型失败不抛不崩），可重试。
 * 真实 App+真实 store+多夹目录桩；断言只取文本/布尔/计数标量。
 *
 * 注：简报③单元 D 落点文作「SettingsPage」——W2 挂账源（v87 §2+晨间复审
 * 报告 L38）真锚=WorkspacesPage（设置页课题管理节已随 F-WS-02 退役、设置页
 * 无计数显示面）；UI01 后该计数面由文献库目录课题行承担。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { makeFolderBridge } from './folder-scope-fixture'

/** folders.changed 订阅回调（真实订阅面：目录 store 与 App 结构事件桥各登记一份） */
const changed = new Set<() => void>()

const api = makeApiStub({
  workspaces: {
    list: vi.fn(),
    // 已核装配桥桩（makeFolderBridge 单点）：ready 只能由组合根真实核实链到达
    folderContext: vi.fn()
  },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  settings: { get: vi.fn() },
  library: { list: vi.fn() },
  folders: { list: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  onFoldersChanged(fn: () => void) {
    changed.add(fn)
    return () => changed.delete(fn)
  }
})

import { App } from '../../../src/renderer/app/App'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const folder = (id: string, name: string, position: number, paperCount: number) => ({ id, name, position, paperCount })
/** 清单形状：当前课题 w1 的 paperCount 是导入前的陈旧值 0；非当前课题 w2 清单值 7 */
const staleItems = [
  { id: 'w1', name: '默认课题', createdAt: '2026-01-01T00:00:00Z', paperCount: 0 },
  { id: 'w2', name: '智慧水务水质模型课题', createdAt: '2026-01-02T00:00:00Z', paperCount: 7 }
]
/** 主侧多夹目录（folders.list 载荷）：主图 2+甲 1+乙 0=合计 3 篇 */
const CATALOG = [folder('__main__', '主图', 0, 2), folder('f-jia', '甲', 1, 1), folder('f-yi', '乙', 2, 0)]
/** 引导态清单（default+0 篇+默认名——INV-87 三条件成立） */
const guideItem = { id: 'default', name: '默认课题', createdAt: '2026-01-01T00:00:00Z', paperCount: 0 }
const bridge = (workspaceId: string) =>
  makeFolderBridge({ workspaceId, generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })

let root: Root
let host: HTMLDivElement
/** library.list 回包总数：缺省=当前夹（主图）单夹读数；筛选/引导用例改为 0 */
let listTotal: number

function element<T extends Element>(selector: string): T {
  const el = host.querySelector<T>(selector)
  if (el === null) throw new Error(`找不到控件：${selector}`)
  return el
}

function railButton(label: string): HTMLButtonElement {
  const el = [...host.querySelectorAll<HTMLButtonElement>('nav.rail button')].find(
    (b) => b.getAttribute('aria-label') === label
  )
  if (el === undefined) throw new Error(`rail 按钮缺失：${label}`)
  return el
}

/** DOM 读数一律先取标量（文本/布尔/计数）再断言——Element 不入 expect */
const has = (selector: string): boolean => host.querySelector(selector) !== null
const text = (selector: string): string | null => host.querySelector(selector)?.textContent ?? null
/** 目录课题行篇数/实名（.ws-tree-count/.ws-tree-name——承接原管理页卡片计数义务） */
const topicCount = (id: string): string | null => text(`li[data-workspace-id="${id}"] .ws-tree-count`)
const topicName = (id: string): string | null => text(`li[data-workspace-id="${id}"] .ws-tree-name`)
const topicRows = (): number => host.querySelectorAll('.ws-tree-topic').length
const activeView = (): string | null =>
  host.querySelector('nav.rail [aria-current="page"]')?.getAttribute('aria-label') ?? null
const navigate = (label: string) => act(async () => { railButton(label).click() })

async function settle(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

async function mountApp(): Promise<void> {
  await act(async () => { root.render(<App />) })
  await settle()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // App 组合根/TitleBarControls 直用 window.api/window.apiEvents（非 client 门面）
  vi.stubGlobal('api', { system: api.system })
  vi.stubGlobal('apiEvents', { onWindowState: () => () => undefined })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  // store 模块级跨用例存留：逐用例复位，ready 仍由首屏入口按真实核实链到达
  useLibraryStore.setState(createLibraryStoreInitialState())
  resetReaderHistoryBackendForTests()
  changed.clear()
  listTotal = 2
  api.workspaces.list.mockReset().mockResolvedValue(ok({ items: staleItems, currentId: 'w1' }))
  api.workspaces.folderContext.mockImplementation(bridge('w1'))
  api.settings.get.mockResolvedValue(ok({ contactEmail: '', theme: 'light', uiScale: 'small' }))
  api.system.setQuitDirty.mockResolvedValue(ok({ ok: true }))
  api.system.windowControl.mockResolvedValue(ok({ ok: true, maximized: false }))
  api.folders.list.mockReset().mockResolvedValue(ok(CATALOG))
  api.library.list.mockReset().mockImplementation(async () => ok({ items: [], total: listTotal }))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
})

describe('W2→UI01 课题计数不陈旧——目录实时合计+清单值分工', () => {
  it('当前课题篇数取 App 实际多夹 folders.list 合计（清单陈旧 0 篇→3 篇）；非当前课题仍取清单值；单夹读取与筛选都不是整课题数', async () => {
    await mountApp()
    expect(topicCount('w1'), '当前课题篇数=多夹合计（主侧新值 3 篇，不用清单陈旧 0）').toBe('3 篇')
    expect(topicName('w1'), '当前课题行实名在场').toBe('默认课题')
    expect(topicCount('w2'), '非当前课题无夹清单=清单值').toBe('7 篇')
    // 单夹读取：library.list 只查当前夹（主图 2 篇）——列表总数不是整课题数
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: '__main__' })
    expect(useLibraryStore.getState().total, '前提：当前夹单夹读数=2').toBe(2)
    expect(topicCount('w1'), '单夹读数不作整课题数').toBe('3 篇')
    // 筛选：检索无命中使列表总数归 0——课题篇数不随筛选变
    listTotal = 0
    await act(async () => { useLibraryStore.getState().setQuery({ search: '无匹配检索词' }) })
    await settle()
    expect(useLibraryStore.getState().total, '前提：筛选后列表总数=0').toBe(0)
    expect(api.library.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: '无匹配检索词' }))
    expect(topicCount('w1'), '筛选结果不作整课题数').toBe('3 篇')
  })

  it('失效后更新：folders.changed 重取 folders.list，当前课题篇数随主侧新值更新（3 篇→4 篇）', async () => {
    await mountApp()
    expect(topicCount('w1'), '前提：失效前合计 3 篇').toBe('3 篇')
    api.folders.list.mockResolvedValue(
      ok([folder('__main__', '主图', 0, 2), folder('f-jia', '甲', 1, 2), folder('f-yi', '乙', 2, 0)])
    )
    api.folders.list.mockClear()
    expect(changed.size > 0, '前提：目录与结构事件桥已订阅 folders.changed').toBe(true)
    await act(async () => { for (const fn of [...changed]) fn() })
    await settle()
    expect(api.folders.list, '失效沿重取一次目录').toHaveBeenCalledTimes(1)
    expect(topicCount('w1'), '失效后篇数更新为主侧新值').toBe('4 篇')
    expect(topicCount('w2'), '非当前课题不随夹清单变').toBe('7 篇')
  })

  it('引导态挂载、升格后切往设置再回库（目录重挂）都不附加 workspaces.list（App 组合根恰一次）', async () => {
    api.workspaces.list.mockResolvedValue(ok({ items: [guideItem], currentId: 'default' }))
    api.workspaces.folderContext.mockImplementation(bridge('default'))
    listTotal = 0 // 引导态无文献：导入升格桥不重拉
    await mountApp()
    expect(text('.ws-tree-guide strong'), '前提：处在引导态').toBe('待选择')
    expect(topicName('default'), '引导态课题行仍显实名').toBe('默认课题')
    expect(api.workspaces.list, '引导态挂载不附加清单请求').toHaveBeenCalledTimes(1)
    // 升格（只改名打破默认名条件）后切往设置再回文献库=目录重挂
    await act(async () => {
      useWorkspaceStore.setState({ items: [{ ...guideItem, name: '我的课题' }] })
    })
    await navigate('设置')
    expect(activeView()).toBe('设置')
    await navigate('文献库')
    await settle()
    expect(activeView()).toBe('文献库')
    expect(topicName('default'), '重挂后目录在场').toBe('我的课题')
    expect(api.workspaces.list, '目录重挂不重拉清单').toHaveBeenCalledTimes(1)
  })

  it('清单刷新失败走既有错误契约：目录错误行+重试在场（列表型失败不抛不崩），已有课题行保留且可重试', async () => {
    await mountApp()
    const rows = topicRows()
    expect(rows, '前提：清单在场').toBe(2)
    // 已有清单+预置 error：错误行与重试在场，课题行不卸载（错误面=.ws-tree 直属行；夹目录错误行属 FolderNav 子层）
    await act(async () => { useWorkspaceStore.setState({ error: '网络中断' }) })
    expect(
      text('.ws-tree > [role="alert"]')?.includes('课题列表加载失败：网络中断'),
      'store error 契约壳层兑现（错误行在场）'
    ).toBe(true)
    expect(has('.ws-tree button.ws-retry'), '重试钮在场').toBe(true)
    expect(topicRows(), '已有清单不卸载').toBe(rows)
    // 重试=重跑 load；主侧拒绝（非 ApiClientError）→兜底文案错误行，目录不崩、仍可重试
    api.workspaces.list.mockRejectedValueOnce(new Error('net-down'))
    api.workspaces.list.mockClear()
    await act(async () => { element<HTMLButtonElement>('.ws-tree button.ws-retry').click() })
    await settle()
    expect(api.workspaces.list, '重试=重跑 load').toHaveBeenCalledTimes(1)
    expect(text('.ws-tree > [role="alert"]')?.includes('课题列表加载失败'), '重拉失败仍显错误行').toBe(true)
    expect(has('.ws-tree'), '目录不崩').toBe(true)
    expect(has('.ws-tree button.ws-retry'), '失败后仍可重试').toBe(true)
    expect(topicRows(), '失败后课题行保留').toBe(rows)
    // 主侧恢复：再点重试成功→错误行撤下、课题行在场
    await act(async () => { element<HTMLButtonElement>('.ws-tree button.ws-retry').click() })
    await settle()
    expect(api.workspaces.list).toHaveBeenCalledTimes(2)
    expect(has('.ws-tree > [role="alert"]'), '重试成功撤下错误行').toBe(false)
    expect(topicRows()).toBe(rows)
  })
})
