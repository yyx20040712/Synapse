// @vitest-environment jsdom
/**
 * [F-FOLDERFLOW-01] 从 App 的文献库目录发起切换，在真实调用到达 IPC 后点侧栏。
 * 切换期间不加载旧库，也不在失败后补跳。普通刷新和单独改名不限制导航。
 * 创建并切换跨两次等待；冲突后应能选中已建课题，成功只重载一次（ADR-0018）。
 *
 * [UI01] 发起面=文献库内目录（.ws-tree），成功/失败/重选与 IPC 次序断言不减：
 * - 目录挂载不重拉清单：普通刷新=预置已有 error 后点真实 .ws-tree 错误行重试
 *   发起 load（非创建后刷新），扣住回执期间离页；
 * - 离页与拒绝导航用非自身视图（设置、阅读器）：目录所在文献库视图点自身
 *   「文献库」无动作，不能证真拒绝；
 * - 改名入口=真实右键菜单（openTopicRename）、新建入口=真实「新建」菜单
 *   （openTopicCreate）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastSpy } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { makeFolderBridge, makeFolderContext } from './folder-scope-fixture'
import { flushAct, makeFolderWorkBridge } from './local-entry-fixture'

const api = makeApiStub({
  workspaces: {
    list: vi.fn(),
    create: vi.fn(),
    switch: vi.fn(),
    rename: vi.fn(),
    // [T6.1 局部夹具] 具名 folderContext 桥桩（makeFolderBridge 单点）：ready
    // 只能由组合根真实核实链到达
    folderContext: vi.fn(),
    // [T6.2] 切卡门只读来源工作检查桥（blockWorkspaceEntry→readFolderWork）：
    // 正例干净事实显式装配（makeFolderWorkBridge 单点——来源 C 四键 CAS）；
    // 缺桥/错包负例归 workspace-switch-ack 族，本件不消费
    folderWork: vi.fn()
  },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  settings: { get: vi.fn() },
  library: { list: vi.fn() },
  folders: { list: vi.fn() },
  tags: { list: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { App } from '../../../src/renderer/app/App'
import { openTopicCreate, openTopicRename } from './workspace-directory-commands'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'

const ok = <T,>(data: T) => ({ ok: true as const, data })
const conflict = { ok: false, error: { code: 'CONFLICT', message: '导入进行中，请稍后再试' } }
const busyText = '正在切换课题，请稍后再试'
const a = { id: 'default', name: '样本甲', paperCount: 1, createdAt: '2026-12-01T00:00:00Z' }
const b = { ...a, id: 'ws-00abba01', name: '样本乙' }
const c = { ...a, id: 'ws-00abba02', name: '样本丙', paperCount: 0 }
const list = ok({ items: [a, b], currentId: a.id })
const reload = vi.fn()
let root: Root
let host: HTMLDivElement

/** 只挂起下一次调用，等实际收到请求再继续操作。 */
function holdNext(method: keyof typeof api.workspaces, result: unknown) {
  const arrived = deferred()
  const pending = deferred()
  api.workspaces[method].mockImplementationOnce(async () => {
    arrived.release()
    await pending.promise
    return result
  })
  return { arrived: arrived.promise, release: async () => { await act(async () => { pending.release() }) } }
}

function element<T extends Element>(selector: string): T {
  const el = host.querySelector<T>(selector)
  if (!el) throw new Error(`找不到控件：${selector}`)
  return el
}

const activeView = () => element('nav.rail [aria-current="page"]').getAttribute('aria-label')
const libraryReads = () => api.library.list.mock.calls.length
const click = async (selector: string) => {
  await act(async () => { element<HTMLButtonElement>(selector).click() })
}
const navigate = (name: string) => click(`nav.rail button[aria-label="${name}"]`)
/** 目录课题行（[UI01] 切换发起目标） */
const row = (id: string) => `[data-workspace-id="${id}"] .ws-tree-topic`

function fill(label: string, text: string): void {
  const input = element<HTMLInputElement>(`input[aria-label="${label}"]`)
  // 走原生 setter 让 React 的受控输入收到变更。
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function stillOnLibrary(reads: number): void {
  expect(activeView()).toBe('文献库')
  expect(element('.ws-tree-title').textContent).toBe('课题目录')
  expect(libraryReads()).toBe(reads)
}

async function blockedClick(label: string, reads: number): Promise<void> {
  toastSpy.mockClear()
  await navigate(label)
  stillOnLibrary(reads)
  expect(toastSpy).toHaveBeenCalledWith(busyText, 'info')
}

async function leaveNormally(): Promise<void> {
  toastSpy.mockClear()
  await navigate('设置')
  expect(activeView()).toBe('设置')
  expect(host.querySelector('.ws-tree') === null).toBe(true)
  expect(toastSpy.mock.calls.some(([message]) => message === busyText)).toBe(false)
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('location', { reload })
  vi.stubGlobal('api', { system: api.system })
  vi.stubGlobal('apiEvents', { onWindowState: () => () => undefined })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  for (const fn of Object.values(api.workspaces)) fn.mockReset()
  api.workspaces.list.mockResolvedValue(list)
  api.workspaces.switch.mockResolvedValue(ok({ ok: true }))
  // mockReset 清空实现（本仓 vitest 语义）——桥桩按共享单点重挂
  api.workspaces.folderContext.mockImplementation(
    makeFolderBridge({ workspaceId: 'default', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })
  )
  // [T6.2] 来源工作正例事实（与 folderContext 桥同一 C——无历史/无重挂资格/
  // 无在途；事实由本件显式给出，桥不预放行：switch 终核仍在主端语义内）
  api.workspaces.folderWork.mockImplementation(
    makeFolderWorkBridge(
      makeFolderContext({ workspaceId: 'default', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 })
    )
  )
  api.settings.get.mockResolvedValue(ok({ contactEmail: '', theme: 'light', uiScale: 'small' }))
  api.system.setQuitDirty.mockResolvedValue(ok({ ok: true }))
  api.system.windowControl.mockResolvedValue(ok({ ok: true, maximized: false }))
  api.library.list.mockResolvedValue(ok({ items: [], total: 0 }))
  api.folders.list.mockResolvedValue(ok([]))
  api.tags.list.mockResolvedValue(ok([]))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => { root.render(<App />) })
  expect(activeView()).toBe('文献库')
})

afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
})

it('普通刷新和改名时可以切往设置；选行切换中拒绝导航（设置/阅读器），失败后只响应新点击', async () => {
  // 普通刷新（清单已有）：预置清单失败态，点真实 .ws-tree 错误行重试发起 load
  await act(async () => { useWorkspaceStore.setState({ error: '清单暂不可用' }) })
  const refresh = holdNext('list', list)
  await click('.ws-tree button.ws-retry')
  await refresh.arrived
  expect(api.workspaces.list).toHaveBeenCalledTimes(2)
  expect(element('.ws-tree-title').textContent).toBe('课题目录')
  await leaveNormally()
  await refresh.release()

  await navigate('文献库')
  openTopicRename(element<HTMLButtonElement>(row(a.id)))
  const rename = holdNext('rename', ok({ ok: true }))
  fill('课题名称', '样本甲改')
  await click('button.ws-rename-ok')
  await rename.arrived
  await leaveNormally()
  await rename.release()

  await navigate('文献库')
  const switching = holdNext('switch', conflict)
  await click(row(b.id))
  await switching.arrived
  expect(api.workspaces.switch).toHaveBeenCalledWith({ id: b.id })
  const reads = libraryReads()
  await blockedClick('设置', reads)
  await blockedClick('阅读器', reads)
  await blockedClick('设置', reads)
  await switching.release()
  stillOnLibrary(reads)
  expect(reload).not.toHaveBeenCalled()
  expect(api.workspaces.switch, '失败后只响应新点击（不自动重发）').toHaveBeenCalledTimes(1)
  await leaveNormally()
})

it('创建和随后切换期间都不能离页；冲突后可重选新课题，成功只重载一次', async () => {
  openTopicCreate(host)
  const creating = holdNext('create', ok({ id: c.id }))
  const switching = holdNext('switch', conflict)
  fill('新课题名称', c.name)
  await click('.ws-create')
  await creating.arrived
  const reads = libraryReads()
  await blockedClick('设置', reads)
  api.workspaces.list.mockResolvedValueOnce(ok({ items: [a, b, c], currentId: a.id }))
  await creating.release()
  await switching.arrived
  await blockedClick('阅读器', reads)
  await switching.release()
  stillOnLibrary(reads)
  expect(reload).not.toHaveBeenCalled()

  const created = [...host.querySelectorAll<HTMLButtonElement>('.ws-tree-topic')]
    .find((el) => el.querySelector('.ws-tree-name')?.textContent === c.name)
  if (!created) throw new Error('新建的课题没有保留')
  await act(async () => { created.click() })
  // [T6.2] 门→prepare→recheck→switch 的真实异步链落定沿（显式 act 交接——断言零改）
  await flushAct()
  expect(api.workspaces.create).toHaveBeenCalledTimes(1)
  expect(api.workspaces.switch.mock.calls.map(([req]) => req.id)).toEqual([c.id, c.id])
  expect(reload).toHaveBeenCalledTimes(1)
})
