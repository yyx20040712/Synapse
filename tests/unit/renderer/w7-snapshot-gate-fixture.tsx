// @vitest-environment jsdom
/**
 * W7 返工 F8：快照导入前置门两档测试的共享夹具单源（真实 App 组合根挂载链
 * 桩：api stub/事件桩/window.api defineProperty/store 复位/点击导航——注释随
 * 迁）。档位差异由各测试文件自持（vi.mock isolation-build 一文件一档位；
 * HISTORY_ISOLATION_BUILD 断言在常规档）。锁面与断言面在两测试件内不变。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastSpy, toastStoreSpy } from '../../utils/api-client-mock'
import { makeFolderBridge } from './folder-scope-fixture'

/** 文案 spy 转出口（两档测试断言面与夹具内清零引用同一 spy 实例）。 */
export { toastSpy, toastStoreSpy }

export const stubApi = makeApiStub({
  settings: { get: vi.fn(), set: vi.fn() },
  workspaces: {
    list: vi.fn(),
    // [T6.1 局部夹具] 具名 folderContext 桥桩（makeFolderBridge 单点）：组合根
    // ready 只能由真实核实链到达——设置页（Rail→设置→数据与网络）照旧可挂载。
    // [T6.3-B] 夹代由各档 setup 经 resetGateCommonEnv 显式固定（缺省 host-gen），
    // 不读 renderer 现值、不设回退成功。
    folderContext: vi.fn(
      makeFolderBridge({ workspaceId: 'default', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })
    )
  },
  library: { list: vi.fn() },
  tags: { list: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  snapshot: {
    getSyncKey: vi.fn(), importPeerKey: vi.fn(), listPeerKeys: vi.fn(),
    removePeerKey: vi.fn(), exportToFile: vi.fn(), importFromFile: vi.fn()
  }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

export const NOOP_OK = {
  ok: true as const,
  data: {
    outcome: 'applied' as const, ownerId: 'peer', snapshotSeq: 1, noop: true,
    stats: { inserted: 0, updated: 0, skippedStale: 0, skippedRevive: 0, deleted: 0, a7Conflicts: 0 }
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

export async function settle(ticks = 6): Promise<void> {
  await act(async () => {
    for (let i = 0; i < ticks; i += 1) await Promise.resolve()
  })
}

function clickByText(text: string): void {
  const el = Array.from(host?.querySelectorAll('button') ?? []).find((b) => b.textContent?.includes(text))
  if (!(el instanceof HTMLButtonElement)) throw new Error(`按钮缺失：${text}`)
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

/** 真实 App 组合根 → Rail 设置 → 数据与网络 → 点「从文件导入快照」。 */
export async function clickImport(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root?.render(<App />) })
  await settle()
  clickByText('设置')
  await settle()
  clickByText('数据与网络')
  await settle()
  clickByText('从文件导入快照')
  await settle()
}

/** 两档共用的挂载环境复位（stub 默认值/window 面/store 复位/文案 spy 清零）；
 *  宿主夹代由调用档显式传入固定（隔离档=其已知会话代，regular 缺省原值）。 */
export function resetGateCommonEnv(hostGeneration = 'host-gen'): void {
  vi.clearAllMocks()
  stubApi.workspaces.folderContext.mockImplementation(
    makeFolderBridge({ workspaceId: 'default', generation: hostGeneration, folderId: '__main__', folderEpoch: 0 })
  )
  stubApi.snapshot.importFromFile.mockResolvedValue(NOOP_OK)
  stubApi.snapshot.getSyncKey.mockResolvedValue({ ok: true, data: { bundle: 'owner:k'.repeat(4), fingerprint: 'f'.repeat(64) } })
  stubApi.snapshot.listPeerKeys.mockResolvedValue({ ok: true, data: { peers: [] } })
  stubApi.settings.get.mockResolvedValue({ ok: true, data: { contactEmail: '', theme: 'light', uiScale: 'small' } })
  // [F-FOLDERFLOW-01] 组合根在课题清单就绪前不挂业务面：空清单桩会让壳层停在
  // 等待面、设置页无法挂载（clickImport 走 Rail→设置）——给足合法非引导态
  // default 清单（schema 字段+正篇数，paperCount>0 即非引导）。
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: {
      items: [{ id: 'default', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 1 }],
      currentId: 'default'
    }
  })
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.system.setQuitDirty.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.system.windowControl.mockResolvedValue({ ok: true, data: { ok: true, maximized: false } })
  // App 组合根直用 window.api.system（TitleBarControls/quit 上报——非 client
  // 门面）；jsdom 下 defineProperty 桩（app-quit-dirty 同型）
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { system: { setQuitDirty: stubApi.system.setQuitDirty, windowControl: stubApi.system.windowControl } }
  })
  Object.defineProperty(window, 'apiEvents', {
    configurable: true,
    value: { onWindowState: vi.fn(() => () => undefined) }
  })
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  toastSpy.mockClear()
  toastStoreSpy.mockClear()
}

/** 挂载链卸载（afterEach 共用段）。 */
export async function teardownGateHost(): Promise<void> {
  await act(async () => { root?.unmount() })
  host?.remove()
  root = null
  host = null
}

import { App } from '../../../src/renderer/app/App'
