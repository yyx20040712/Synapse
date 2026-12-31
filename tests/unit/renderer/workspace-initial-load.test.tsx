// @vitest-environment jsdom
/**
 * [F-FOLDERFLOW-01 首屏清单未就绪门] 启动/正常切课题重载时 ready-to-show 不等
 * 首个异步课题清单：清单未就绪（Boolean(currentId)=false）期间壳层照常，不挂
 * 业务页、零库读取、Rail 五钮原生 disabled（[UI01] 课题钮退役——原六钮）、
 * 课题历史键面不注册；首载失败=带原因的内联错误+共享重试钮，重试在途仍封闭；
 * 成功后业务子装配挂载、第一次库读取已见正确 reader 工作区 ID、真实导航与历史
 * 键恢复。真实 App+真实 store+延迟清单桩；断言只取布尔与文本标量；调用历史自
 * 挂载起计，不以清零掩盖提前挂载。
 *
 * [UI01] 独立管理页退役，清单已有后的课题管理面=文献库内目录（.ws-tree），目录
 * 挂载不重拉清单。就绪后的普通重拉对照：预置已有 error 后点真实 .ws-tree 错误行
 * 重试发起普通刷新（非创建后刷新），扣住回执验在途输入保留、失败留本页且输入节点
 * 同一、值保留，仍可切往设置离开。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { makeFolderBridge } from './folder-scope-fixture'

const api = makeApiStub({
  workspaces: {
    list: vi.fn(),
    // [T6.1 局部夹具] 具名 folderContext 桥桩（makeFolderBridge 单点）：清单就绪
    // 后组合根才走真实核实链，ready 不预先伪造——未就绪/失败格的零业务页/零库
    // 读取断言原样保留
    folderContext: vi.fn(
      makeFolderBridge({ workspaceId: 'default', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })
    )
  },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  settings: { get: vi.fn() },
  library: { list: vi.fn() },
  folders: { list: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined)
})

import { App } from '../../../src/renderer/app/App'
import { openTopicCreate } from './workspace-directory-commands'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { currentReaderHistoryWorkspaceId, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const fail = (message: string) => ({ ok: false as const, error: { code: 'DB_ERROR', message } })
// 合法非引导态 default 清单（schema 字段+正篇数——paperCount>0 打破 INV-87 引导态）
const wsA = { id: 'default', name: '默认课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 1 }
const readyList = ok({ items: [wsA], currentId: wsA.id })

let root: Root
let host: HTMLDivElement
/** library.list 首次调用时刻的 reader 工作区 ID（门次序观察点——先注入后读） */
let firstReadWsId: string | null

/** 只挂起下一次清单请求：先等请求实际到达，再放行指定回包。 */
function holdNextList(result: unknown) {
  const arrived = deferred()
  const pending = deferred()
  api.workspaces.list.mockImplementationOnce(async () => {
    arrived.release()
    await pending.promise
    return result
  })
  return { arrived: arrived.promise, release: async () => { await act(async () => { pending.release() }) } }
}

function element<T extends Element>(selector: string): T {
  const el = host.querySelector<T>(selector)
  if (el === null) throw new Error(`找不到控件：${selector}`)
  return el
}

function railButton(label: string): HTMLButtonElement {
  const el = [...host.querySelectorAll<HTMLButtonElement>('nav.rail button')]
    .find((b) => b.getAttribute('aria-label') === label)
  if (el === undefined) throw new Error(`rail 按钮缺失：${label}`)
  return el
}

/** 五钮 disabled 期望逐项断言（[UI01] 课题钮退役；布尔标量——解禁须逐钮证真，不以聚合取反代替）。 */
function expectRailDisabled(expected: boolean): void {
  for (const label of ['下载', '文献库', '阅读器', '脉络', '设置'] as const) {
    expect(railButton(label).disabled, `rail「${label}」disabled 期望=${expected}`).toBe(expected)
  }
}

const activeView = (): string | null =>
  element('nav.rail [aria-current="page"]').getAttribute('aria-label')

/** 走原生 setter 让 React 的受控输入收到变更（workspace-switch-navigation 同型）。 */
function fill(label: string, text: string): void {
  const input = element<HTMLInputElement>(`input[aria-label="${label}"]`)
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** 真实可取消键（bubbles 到 document——keymap 的真实消费路径）。 */
function pressCtrlZ(): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
  document.dispatchEvent(ev)
  return ev
}

async function mountApp(): Promise<void> {
  await act(async () => { root.render(<App />) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // App 组合根/TitleBarControls 直用 window.api/window.apiEvents（非 client 门面）
  vi.stubGlobal('api', { system: api.system })
  vi.stubGlobal('apiEvents', { onWindowState: () => () => undefined })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  // [T6.1 局部夹具] 核夹态逐用例复位（store 模块级跨用例存留——上题留下的已核
  // ctx 会让首屏核实入口空转，reader 工作区注入退回空 ID）：仍由首屏入口按真实
  // 核实链到达 ready，本件不提前装 ready
  useLibraryStore.setState(createLibraryStoreInitialState())
  resetReaderHistoryBackendForTests()
  firstReadWsId = null
  api.workspaces.list.mockReset()
  api.settings.get.mockResolvedValue(ok({ contactEmail: '', theme: 'light', uiScale: 'small' }))
  api.system.setQuitDirty.mockResolvedValue(ok({ ok: true }))
  api.system.windowControl.mockResolvedValue(ok({ ok: true, maximized: false }))
  api.library.list.mockImplementation(async () => {
    if (firstReadWsId === null) firstReadWsId = currentReaderHistoryWorkspaceId()
    return ok({ items: [], total: 0 })
  })
  api.folders.list.mockResolvedValue(ok([{ id: '__main__', name: '主图', position: 0, paperCount: 0 }]))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
})

it('未就绪在途：首载请求已入、零业务页/库读取、五钮原生禁用不可进业务、Ctrl+Z 不派发、窗控保留', async () => {
  const hold = holdNextList(readyList)
  await mountApp()
  await hold.arrived
  expect(api.workspaces.list).toHaveBeenCalledTimes(1)
  // 未就绪门：主区只有等待面；库读取为零（调用历史自挂载起计，不清零）
  expect(api.library.list).not.toHaveBeenCalled()
  expect(api.folders.list).not.toHaveBeenCalled()
  expect(host.querySelectorAll('.lib-page').length).toBe(0)
  // [UI01] 课题管理面（目录）同属未就绪：清单未到不挂目录
  expect(host.querySelectorAll('.ws-tree').length).toBe(0)
  expect(element('[role="status"]').textContent).toContain('正在加载')
  // 五钮原生 disabled：点真实脉络钮也进不去业务（视图不迁移、等待面保持）
  expectRailDisabled(true)
  await act(async () => { railButton('脉络').click() })
  expect(host.querySelectorAll('[role="status"]').length).toBe(1)
  expect(activeView()).toBe('文献库')
  // 课题历史键面未注册：真实可取消 Ctrl+Z 不被消费（preventDefault 不发生）
  expect(pressCtrlZ().defaultPrevented).toBe(false)
  // 壳层保留：窗控 caption 三键在场
  expect(host.querySelectorAll('button[aria-label="最小化"]').length).toBe(1)
  await hold.release()
})

it('首载失败：内联错误带原因+重试，重试在途仍封闭；成功后业务正常、首读已见课题 ID、导航与历史键恢复', async () => {
  const failing = holdNextList(fail('主库离线'))
  await mountApp()
  await failing.arrived
  await failing.release()
  // 首次失败：带原因的内联错误+共享重试钮；仍无业务页/库读取、五钮仍禁用
  expect(element('[role="alert"]').textContent).toContain('主库离线')
  const retry = element<HTMLButtonElement>('button.syn-retry')
  expect(api.library.list).not.toHaveBeenCalled()
  expectRailDisabled(true)
  // 点重试=重跑 load；在途回加载态仍封闭（错误消退、无业务页、五钮仍禁用）
  const retrying = holdNextList(readyList)
  await act(async () => { retry.click() })
  await retrying.arrived
  expect(api.workspaces.list).toHaveBeenCalledTimes(2)
  expect(host.querySelectorAll('[role="alert"]').length).toBe(0)
  expect(element('[role="status"]').textContent).toContain('正在加载')
  expectRailDisabled(true)
  expect(api.library.list).not.toHaveBeenCalled()
  await retrying.release()
  // 成功：业务子装配挂载、五钮逐钮解禁；第一次库读取已见正确 reader 工作区 ID
  expect(host.querySelectorAll('.lib-page').length).toBe(1)
  expectRailDisabled(false)
  expect(firstReadWsId).toBe('default')
  expect(currentReaderHistoryWorkspaceId()).toBe('default')
  // 历史键恢复：Ctrl+Z 被唯一课题键面消费
  expect(pressCtrlZ().defaultPrevented).toBe(true)
  // [UI01] 真实导航恢复=文献库内课题目录可管理课题；目录挂载不重拉清单（组合根已拉）。
  // 同程承载普通重拉对照：普通刷新由真实 .ws-tree 错误行重试发起——预置已有 error
  // （非创建后刷新），扣住回执期间在途输入可保留；失败留本页、输入节点同一且值保留，
  // 仍可切往设置离开
  expect(host.querySelectorAll('.ws-tree').length).toBe(1)
  expect(api.workspaces.list, '目录挂载不重拉清单').toHaveBeenCalledTimes(2)
  openTopicCreate(host)
  const draftInput = element<HTMLInputElement>('input[aria-label="新课题名称"]')
  act(() => { useWorkspaceStore.setState({ error: '清单暂不可用' }) })
  const repull = holdNextList(fail('主库离线'))
  await act(async () => { element<HTMLButtonElement>('.ws-tree button.ws-retry').click() })
  await repull.arrived
  expect(api.workspaces.list, '错误行重试=重跑 load').toHaveBeenCalledTimes(3)
  fill('新课题名称', '对照输入甲')
  await repull.release()
  expect(element('.ws-tree > [role="alert"]').textContent).toContain('课题列表加载失败：主库离线')
  const draftAfter = element<HTMLInputElement>('input[aria-label="新课题名称"]')
  expect(draftAfter === draftInput, '刷新失败后输入节点同一').toBe(true)
  expect(draftAfter.value).toBe('对照输入甲')
  await act(async () => { railButton('设置').click() })
  expect(activeView()).toBe('设置')
  expect(host.querySelectorAll('.ws-tree').length).toBe(0)
})
