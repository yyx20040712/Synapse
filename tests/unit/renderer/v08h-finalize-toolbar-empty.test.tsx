// @vitest-environment jsdom
/**
 * [RW4 / V08h / D8] 定稿入口「已证无工作」的观察点（图页主钮与图页 Ctrl+S 同一
 * 入口 requestFolderFinalize）：
 * - 初空（版本 0、无工作、范围已公布）：主钮原生禁用、零只读核实；Ctrl+S 仍
 *   阻浏览器另存，但不撤「尚未切换」通知、不起忙态、不发定稿命令。
 * - 双侧为空但资格未明（版本>0）：只读核实等待与失败都不授权；真实工作到达
 *   即刷新可用；迟到的「无需定稿」回包不改判在场工作。
 * - 只读核实失败后经 WorkspaceBar「重试核实定稿状态」显式再核（同来源同版本
 *   一次），核出可恢复重挂资格＝真实工作（公共 Ctrl+S 可达命令）。
 * 只经现有业务入口：LineageToolbar 主保存槽、useLineageHistoryShortcuts、
 * WorkspaceBar、FolderNavigationNotice、library.store 已核范围与课题历史投影
 * 版本、api.workspaces.folderWork 只读核实桥；不 import 专测钩子。三视图同形
 * 与实际数据、版本由真窗另验（v08h 其余观察点）。新题在旧实现上均有可观测
 * 红因（旧版主钮在空态可点、Ctrl+S 直接发令）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), patchNode: vi.fn(), removeNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn(), upsertLineTypes: vi.fn(), historyUnit: vi.fn() },
  workspaces: { folderWork: vi.fn() }
})

import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { FolderWork } from '../../../src/shared/history/folder-context'
import { ensureTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import * as coordinator from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { getTopicFinalizeView, resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import { dismissFolderNotice, FolderNavigationNotice, showFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'
import { WorkspaceBar } from '../../../src/renderer/app/WorkspaceBar'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import { useLineageHistoryShortcuts } from '../../../src/renderer/features/lineage/use-lineage-history-shortcuts'
import type { LineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { installCommandFolder } from './folder-command-fixture'
import { publishGraphWork } from './folder-finalize-work-fixture'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

const GENERATION = 'v08h:1'
const FOLDER = '__main__'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 与 toolbar-finalize-routing 同形的轻量隔离桥：只承载课题历史投影版本推进，不发真实命令。 */
function installBridge(): void {
  const snapshotOf = (version: number) => topicHistorySnapshotSchema.parse({
    status: 'active', generation: GENERATION, version, past: [], future: [],
    currentGeneration: GENERATION, currentVersion: version
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(0) } }),
    submit: async () => ({ ok: true as const, data: topicHistoryResponseSchema.parse({ generation: GENERATION, requestId: 1, status: 'cancelled', currentGeneration: GENERATION, currentVersion: 0 }) }),
    snapshot: async () => ({ ok: true as const, data: snapshotOf(0) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation: GENERATION, requestId: 1, status: 'cancelled' as const, currentGeneration: GENERATION, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

const PANES: LineagePaneControls = {
  navCollapsed: false,
  toggleNav: () => undefined,
  sidebar: {
    width: 252,
    collapsed: false,
    onResizeStart: () => undefined,
    onResizeKey: () => undefined,
    collapse: () => undefined,
    expand: () => undefined
  }
}

function ShortcutHost(): JSX.Element | null {
  useLineageHistoryShortcuts()
  return null
}

let root: Root | null = null
let host: HTMLDivElement | null = null

/** 图页同构挂载：工具栏主钮＋图页 Ctrl+S 宿主＋切换通知＋工作区上沿（含夹状态与重试入口）。 */
async function mountGraphPage(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(
      <>
        <FolderNavigationNotice />
        <ShortcutHost />
        <WorkspaceBar view="lineage" />
        <LineageToolbar graphName="主图" panes={PANES} />
      </>
    )
  })
}

function saveButton(): HTMLButtonElement {
  const found = host?.querySelector<HTMLButtonElement>('[data-testid="lineage-save-btn"]')
  if (found === null || found === undefined) throw new Error('图页定稿主钮未渲染')
  return found
}

/** 图页 Ctrl+S（document 级真实监听位置），返回事件以核对是否仍被拦截。 */
function ctrlS(): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}

const noticeShown = (): boolean => host?.querySelector('[data-testid="folder-navigation-notice"]') != null

/** 课题历史投影推进到指定版本（双侧仍空——资格核实由 folderWork 桥承载）。
 *  绑定（ensure）本身也会同步发布 projection，与 refresh 同包一个 act，不外泄更新。 */
async function advanceHistory(version: number): Promise<void> {
  await act(async () => {
    const session = await ensureTopicHistorySession()
    const initial = session.projection.snapshot!
    session.projection.refresh({ ...initial, version, currentVersion: version, past: [], future: [] })
  })
}

const workOf = (version: number, hasHistory: boolean, hasRecoverableRemount = false): FolderWork => ({
  source: useLibraryStore.getState().ctx!, version, hasHistory, hasInFlight: false, hasRecoverableRemount
})

beforeEach(() => {
  vi.restoreAllMocks()
  vi.mocked(stubApi.workspaces.folderWork).mockReset()
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  installBridge()
  installCommandFolder('default', GENERATION, FOLDER)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  dismissFolderNotice() // 通知为模块态：不泄入后续用例
  delete window.apiHistoryIsolation
})

it('初空：主钮原生禁用且零只读核实；Ctrl+S 仍阻浏览器另存，但不撤通知、不起忙、不发命令', async () => {
  const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
  act(() => {
    showFolderNotice(FOLDER, false)
  })
  await mountGraphPage()
  expect(noticeShown()).toBe(true)
  expect(saveButton().disabled, '已证无工作（初空）＝原生禁用').toBe(true)
  expect(stubApi.workspaces.folderWork, '初空（版本 0）不发只读核实——D1 不查初始空库').not.toHaveBeenCalled()
  const event = ctrlS()
  expect(event.defaultPrevented, 'Ctrl+S 仍阻浏览器另存').toBe(true)
  expect(run, '不发定稿命令').not.toHaveBeenCalled()
  expect(getTopicFinalizeView().kind, '不起忙态').toBe('idle')
  expect(noticeShown(), '被拒不撤切换通知').toBe(true)
  act(() => {
    saveButton().click()
  })
  expect(run).not.toHaveBeenCalled()
  expect(getTopicFinalizeView().kind).toBe('idle')
})

it('资格未明：核实等待不授权；真实工作到达即刷新可用，迟到的「无需定稿」回包不改判在场工作', async () => {
  const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
  const pending = deferred()
  vi.mocked(stubApi.workspaces.folderWork).mockReturnValueOnce(pending.promise.then(() => ({ ok: true as const, data: workOf(2, false) })))
  await mountGraphPage()
  await advanceHistory(2)
  expect(stubApi.workspaces.folderWork).toHaveBeenCalledTimes(1)
  expect(saveButton().disabled, '只读核实等待：不授权').toBe(true)
  const waiting = ctrlS()
  expect(waiting.defaultPrevented, '等待期 Ctrl+S 仍阻浏览器另存').toBe(true)
  expect(run, '等待期零发令').not.toHaveBeenCalled()
  // 真实工作到达（等待未回）：按原会话发布图修改事实——可用性即刷新
  publishGraphWork(FOLDER)
  expect(saveButton().disabled, '真实工作到达：可用').toBe(false)
  // 迟到的空核实回包（同来源同版本）不得把在场工作改判为无工作
  await act(async () => {
    await pending.release()
  })
  expect(saveButton().disabled, '迟到回包不改判在场工作').toBe(false)
  await act(async () => {
    saveButton().click()
  })
  expect(run, '在场工作下命令可达').toHaveBeenCalledTimes(1)
})

it('只读核实失败不授权；WorkspaceBar「重试核实定稿状态」同源同版本再核，核出可恢复重挂资格后可用', async () => {
  const run = vi.spyOn(coordinator, 'runTopicGlobalFinalize').mockResolvedValue({ outcome: 'busy' })
  vi.mocked(stubApi.workspaces.folderWork).mockRejectedValueOnce(new Error('只读核实失败'))
  await mountGraphPage()
  await advanceHistory(3)
  expect(saveButton().disabled, '核实失败：不授权').toBe(true)
  const failed = ctrlS()
  expect(failed.defaultPrevented, '失败态 Ctrl+S 仍阻浏览器另存').toBe(true)
  expect(run, '失败态零发令').not.toHaveBeenCalled()
  // 显式重试＝同来源同版本的只读再核一次（不自动续做、不模拟许可）
  vi.mocked(stubApi.workspaces.folderWork).mockResolvedValueOnce({ ok: true as const, data: workOf(3, false, true) })
  const retry = host?.querySelector<HTMLButtonElement>('[aria-label="重试核实定稿状态"]') ?? null
  expect(retry !== null, 'WorkspaceBar 重试入口在场').toBe(true)
  await act(async () => {
    retry?.click()
  })
  expect(stubApi.workspaces.folderWork, '初次核实＋显式重试各一次').toHaveBeenCalledTimes(2)
  const expected = useLibraryStore.getState().ctx!
  for (const [req] of vi.mocked(stubApi.workspaces.folderWork).mock.calls) {
    expect(req.expected, '两次核实同源').toEqual(expected)
  }
  expect(saveButton().disabled, '重核出的可恢复重挂资格＝真实工作：可用').toBe(false)
  const reached = ctrlS()
  expect(reached.defaultPrevented, '资格刷新后公共 Ctrl+S 仍接管').toBe(true)
  expect(run, '资格刷新后公共 Ctrl+S 可达命令').toHaveBeenCalledTimes(1)
})
