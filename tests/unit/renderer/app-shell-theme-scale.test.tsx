// @vitest-environment jsdom
/**
 * [W12-E3 批01b 中性拆件] app-shell-theme-scale —— 自 app-shell.test.tsx 逐字迁驻
 * 的设置通道两 describe（R2-SET1 界面缩放、T3-P1 主题接线；标题映射不丢、断言
 * 零改动）：宿主件 544 行顶锁内承接 F-WS-02 dirty 取消格的 W6 门族增量（D1=A）。
 * mock 配方与钩子体沿宿主件逐字复制（stub 面同型——App 组合根同口径）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn() },
  library: { list: vi.fn() },
  settings: { get: vi.fn(), set: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  workspaces: { list: vi.fn(), switch: vi.fn() },
  // [F-FOLDER-02·A/B→F-UIRES-01 批 A] FolderNav（文献库页）+图切换器（脉络页）文件夹域面
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  // [F-FOLDER-02·A/B] folders.changed 订阅面（mock 代理未覆盖键透传 undefined，
  // 订阅直调即抛；生产面 preload 恒在场）
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { App } from '../../../src/renderer/app/App'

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
  // App 组合根与 TitleBarControls 直用 window.api/window.apiEvents（非
  // client 门面）——jsdom 下 stub（R2-SH3：windowControl+onWindowState）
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
    data: {
      items: [
        { id: 'w1', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 3 },
        { id: 'w2', name: '智慧水务水质模型课题', createdAt: '2026-08-29T00:00:00Z', paperCount: 7 }
      ],
      currentId: 'w1'
    }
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
  // 模块级 store 跨 mount 存留：显式复位防跨测污染（宿主件同款注释语义）
})

describe('R2-SET1 界面缩放——App 挂载 load+--ui-scale 变量（数据通道单点）', () => {
  it('settings.uiScale=medium：挂载后 documentElement --ui-scale=1.1', async () => {
    stubApi.settings.get.mockResolvedValue({
      ok: true,
      data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'medium' }
    })
    mount(<App />)
    await flush()
    expect(
      document.documentElement.style.getPropertyValue('--ui-scale'),
      'UI_SCALE.medium=1.1 经 App effect 写 documentElement'
    ).toBe('1.1')
  })

  it('默认 small=1；save({uiScale:large}) 落地后变量更新 1.25（变化沿）', async () => {
    mount(<App />)
    await flush()
    expect(
      document.documentElement.style.getPropertyValue('--ui-scale'),
      '默认档 small → 1'
    ).toBe('1')
    stubApi.settings.set.mockResolvedValueOnce({
      ok: true,
      data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'large' }
    })
    const { useSettingsStore } = await import('../../../src/renderer/features/settings/settings.store')
    await act(async () => {
      await useSettingsStore.getState().save({ uiScale: 'large' })
    })
    await flush()
    expect(
      document.documentElement.style.getPropertyValue('--ui-scale'),
      'save 落地→store settings 替换→App 订阅重渲→变量更新 1.25'
    ).toBe('1.25')
  })
})

// T3-P1 主题接线（always-active——B1 后两主题；沿 R2-SET1 先例 mock settings
// store 通道，锁 data-theme 单点=App effect）
describe('T3-P1 主题接线——documentElement.dataset.theme 随 settings.theme（App effect 单点）', () => {
  afterEach(() => {
    // jsdom 全局态防跨测污染（documentElement 跨 mount 存留——显式清）
    delete document.documentElement.dataset.theme
  })

  it('settings.theme=light → data-theme=light', async () => {
    stubApi.settings.get.mockResolvedValue({
      ok: true,
      data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'small' }
    })
    mount(<App />)
    await flush()
    expect(
      document.documentElement.dataset.theme,
      'light 档应写 documentElement data-theme=light（显式档与裸 :root 同观感）'
    ).toBe('light')
  })

  it('settings.theme=sepia → data-theme=sepia', async () => {
    stubApi.settings.get.mockResolvedValue({
      ok: true,
      data: { contactEmail: 'a@b.c', theme: 'sepia', uiScale: 'small' }
    })
    mount(<App />)
    await flush()
    expect(document.documentElement.dataset.theme, 'sepia 档应写 data-theme=sepia').toBe('sepia')
  })

  it('settings 未载入（load 失败容忍）→ data-theme=light（?? 兜底档）', async () => {
    // zustand 模块级 store 跨测存留：显式归零 settings 模拟「未载入」态
    const { useSettingsStore } = await import('../../../src/renderer/features/settings/settings.store')
    act(() => {
      useSettingsStore.setState({ settings: null })
    })
    stubApi.settings.get.mockRejectedValue(new Error('settings unreachable'))
    mount(<App />)
    await flush()
    expect(
      document.documentElement.dataset.theme,
      '未载入应兜底 light（默认档——与 App ?? light 同源）'
    ).toBe('light')
  })

  it('save({theme}) 落地后 attr 跟随（light→sepia 变化沿）', async () => {
    stubApi.settings.get.mockResolvedValue({
      ok: true,
      data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'small' }
    })
    mount(<App />)
    await flush()
    expect(document.documentElement.dataset.theme).toBe('light')
    stubApi.settings.set.mockResolvedValueOnce({
      ok: true,
      data: { contactEmail: 'a@b.c', theme: 'sepia', uiScale: 'small' }
    })
    const { useSettingsStore } = await import('../../../src/renderer/features/settings/settings.store')
    await act(async () => {
      await useSettingsStore.getState().save({ theme: 'sepia' })
    })
    await flush()
    expect(
      document.documentElement.dataset.theme,
      'save 落地→store settings 替换→App 订阅重渲→attr 跟随 sepia'
    ).toBe('sepia')
  })
})
