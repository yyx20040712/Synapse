// @vitest-environment jsdom
/**
 * [回炉 W-D1·T-B02 / 设计稿 §12.2 app-shell 行「全量 flush 后才 switch、失败不 switch」、
 * §2.5 #38、plan §6.2.13] App 组合根的课题切换全量 flush 全链。
 *
 * [T6.2 §6 人工门后夹具 F6 单独裁决——前后分离] App 真实链：`<App />`→Rail「课题」→
 * WorkspacesPage 点目标卡→blockWorkspaceEntry 前门→window.confirm（SWITCH_DIRTY_TEXT）→
 * ViewHost 注入的 prepareWorkspaceSwitch（全 registry flush——[W12-E2 02d] 不清史）→
 * recheckWorkspaceEntry 终检→api.workspaces.switch→afterSwitch 清史→location.reload。
 * - F6 前段走真门（应用注入端口的真实现）：来源 C 与实际装配严格同源
 *   （f6-workspace-fixture 单源——workspaceId=w1、gen=定稿桥代），两图真实在途
 *   （beforeEach 经真实写链物化的队列）在已核 C 上本地即判拦——零来源查询、零确认、
 *   零写、零切换；旧门族凭证（真实定稿收口建立）之后手注新在途仍拦——凭证不放行。
 * - 仅 F6 后段（手注测试状态出现前）以 vi.mock 组合层单点 spy 应用注入的
 *   blockWorkspaceEntry/recheckWorkspaceEntry：默认逐字透传真门并记录真实判定，
 *   armF6Admit 后仅放行真实判拦的调用——「人工让准入通过后检验全量保存，并非业务
 *   允许两夹工作」。不 mock App、prepare 或写入。
 * [Task 4 L2/R23] 旧恢复副本桩（recovery.peek/release、resetRecoveryScheduler）随
 * RecoveryBarHost 与调度器退役撤出，业务断言零改。lineage 两会话（主图活动、f-b 挂起）
 * 各持一条待写；写通道接真 lineage.service+内存真库——「switch IPC 前 DB 落库」在
 * switch 桩内回读真库。always-active（app-shell 族同口径）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

// [T6.2 §6 F6 后段] 组合层单点 spy（f6-workspace-fixture）：默认逐字透传真门并记录
// 真实判定；armF6Admit 后仅放行真实判拦的调用。前段与本默认态=真门原实现，零改判据。
vi.mock('../../../src/renderer/app/workspace-entry', async (importOriginal) => {
  const actual = await importOriginal<WorkspaceEntryModule>()
  const { makeF6EntryModule } = await import('./f6-workspace-fixture')
  return makeF6EntryModule(actual)
})

const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), patchNode: vi.fn() },
  library: { list: vi.fn() },
  settings: { get: vi.fn(), set: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  workspaces: {
    list: vi.fn(),
    switch: vi.fn(),
    // [T6.2 §6] 已核 C 与 folderWork 事实桥（f6-workspace-fixture 单源——与实际装配
    // 严格同源；真门据此实核来源工作，缺桥/错包负例不在此补默认成功）
    folderContext: vi.fn(makeF6FolderContextBridge()),
    folderWork: vi.fn(makeF6FolderWorkBridge())
  },
  folders: { list: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { DomainError } from '../../../src/main/services/shared/domain-error'
import { createLineageService } from '../../../src/main/services/lineage/lineage.service'
import { makeLineageDb, seedFolder, type Db } from '../../utils/lineage-history-db'
import { App } from '../../../src/renderer/app/App'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import {
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { dismissFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { installGateBridge } from './folder-gate-bridge'
import {
  armF6Admit,
  clickNoticeCancel,
  disarmF6Admit,
  f6Entry,
  F6_CTX,
  F6_GATE_GENERATION,
  F6_WORKSPACE_ID,
  makeF6FolderContextBridge,
  makeF6FolderWorkBridge,
  noticeText,
  resetF6EntryVerdicts,
  type WorkspaceEntryModule
} from './f6-workspace-fixture'
import type { LineageNode } from '../../../src/shared/models/lineage'

/** 凭证建立：两会话 beforeEach 已物化（捕获集内——01a §7.2 边界）。[T6.4] 来源夹
 *  定稿只收口主图，异夹仍有未决或未确认工作即拒绝：先由挂起图自身的显式定稿
 *  （lane.finalize——图内既有低层定稿体：排空待写→清账 U）经真实写链落库乙的
 *  待写，再经真实 runTopicGlobalFinalize（真实写链 stub→真 lineage.service→真库）
 *  收口主图并建立凭证。这是组件测试对「乙图旧历史的独立造数」，不是生产新增
 *  入口，也不表示两夹工作可以并存。T6.2 进入判定不消费该凭证——此处仅建立
 *  「旧凭证在手」前提，供前段证明手注在途仍被真门拒绝。 */
async function establishCredential(): Promise<void> {
  // 挂起图乙：自身显式定稿（真实写链落库、队列清零、U 清账）
  let suspendedFinalized = false
  await act(async () => {
    suspendedFinalized = await lineageRegistry.lane(SUSPENDED).finalize()
  })
  expect(suspendedFinalized, '前提：挂起图显式定稿落定').toBe(true)
  expect(dbNodes().find((n) => n.id === 'B1'), '前提：挂起图待写已实际落库').toEqual({ id: 'B1', x: 20, y: 20 })
  const suspended = lineageRegistry.entry(SUSPENDED)?.data
  expect(
    { queue: suspended?.queue.length, unfinalized: suspended?.unfinalized },
    '前提：乙队列清零且 U=false'
  ).toEqual({ queue: 0, unfinalized: false })
  // 主图：真实来源夹定稿收口并建立凭证
  installGateBridge(F6_WORKSPACE_ID, F6_GATE_GENERATION)
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(F6_WORKSPACE_ID)
  resetTopicHistoryClientForTests()
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
  expect(isCurrentFinalized(), '前提：旧门族凭证谓词为真（T6.2 真门不消费它）').toBe(true)
}

// App 级真渲染：声明 act 环境（React 的 act 配置检查——未声明时每次 act 都告警）
;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const MAIN = '__main__'
const SUSPENDED = 'f-b'

function node(id: string, folderId: string): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId, createdAt: 't', updatedAt: 't' }
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let reloadSpy: ReturnType<typeof vi.fn>
/** window.confirm 桩的结构类型（vi.spyOn 的泛型实例类型随重载形参漂移——只取本件用到的两面） */
let confirmSpy: { mock: { calls: unknown[][] }; mockRestore(): void }
let db: Db

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

const flush = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

/** rail 内按 aria-label 取按钮（app-shell.test 同式） */
function railButton(label: string): HTMLButtonElement {
  const rail = document.querySelector('nav.rail')
  const btn = Array.from(rail?.querySelectorAll('button') ?? []).find((b) => b.getAttribute('aria-label') === label)
  if (btn === undefined) throw new Error(`rail 应含 aria-label「${label}」的 button`)
  return btn
}

/** 进入课题管理页并点击目标课题卡 w2（确认框按 confirmSpy 返回） */
async function pickWorkspace(): Promise<void> {
  act(() => {
    railButton('课题').click()
  })
  const cards = document.querySelectorAll('main .ws-card')
  expect(cards.length).toBe(2)
  await act(async () => {
    cards[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(20)
}

const patchIds = (): Array<string | undefined> => stubApi.lineage.patchNode.mock.calls.map((c) => (c[0] as { id?: string }).id).sort()
/** 真库回读（id→坐标） */
const dbNodes = (): Array<{ id: string; x: number | null; y: number | null }> =>
  (db.prepare('SELECT id, x, y FROM lineage_nodes ORDER BY id').all() as Array<{ id: string; x: number | null; y: number | null }>)
/** 注册表全部会话的 U/历史/队列快照 */
const historyOf = (): Array<{ key: string; undo: number; redo: number; unfinalized: boolean; queue: number; phase: string }> =>
  lineageRegistry
    .sessions()
    .map((e) => ({ key: e.key, undo: e.data.undoStack.length, redo: e.data.redoStack.length, unfinalized: e.data.unfinalized, queue: e.data.queue.length, phase: e.data.saveStatus }))
    .sort((a, b) => a.key.localeCompare(b.key))

beforeEach(() => {
  vi.clearAllMocks()
  resetF6EntryVerdicts()
  dismissFolderNotice()
  stubApi.lineage.graph.mockReset()
  stubApi.lineage.patchNode.mockReset()
  stubApi.library.list.mockReset()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.switch.mockReset()
  // jsdom location.reload not implemented：整体替换（app-shell.test 同型）
  reloadSpy = vi.fn()
  Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { system: { setQuitDirty: stubApi.system.setQuitDirty, windowControl: stubApi.system.windowControl } }
  })
  Object.defineProperty(window, 'apiEvents', {
    configurable: true,
    value: { onWindowState: vi.fn(() => () => undefined) }
  })
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  stubApi.folders.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.settings.get.mockResolvedValue({ ok: true, data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'small' } })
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
  // 真库：主图节点 A1、f-b 节点 B1（各在原位 (1,1)）
  const made = makeLineageDb()
  db = made.db
  seedFolder(db, SUSPENDED, '夹乙')
  const insert = db.prepare(
    `INSERT INTO lineage_nodes (id, paper_id, title, core_idea, year, x, y, month, slot, created_at, updated_at, folder_id)
     VALUES (?, NULL, ?, '', 2022, 1, 1, 9, 0, 't', 't', ?)`
  )
  insert.run('A1', '节点A1', null)
  insert.run('B1', '节点B1', SUSPENDED)
  // 写通道接真 lineage.service（桩只承载传输）
  const svc = createLineageService({ repo: made.repos.lineage })
  stubApi.lineage.patchNode.mockImplementation(async (req: { id: string } & Record<string, unknown>) => {
    const { id, ...patch } = req
    try {
      return { ok: true as const, data: svc.patchNode(id, patch as Parameters<typeof svc.patchNode>[1]) }
    } catch (e) {
      if (e instanceof DomainError) return { ok: false as const, error: { code: e.code, message: e.message } }
      throw e
    }
  })
  resetLineageSessionsForTests()
  useWorkspaceStore.setState({ items: [], currentId: '', loading: false, error: null })
  // lineage 两会话各持一条待写（主图活动、f-b 挂起）：Q=1、undo 1、U=1
  useLineageStore.setState({
    nodes: [node('A1', MAIN)], edges: [], floatingNotes: [], status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null,
    queue: [], flushing: false, inflight: null, needsReload: false, undoStack: [], redoStack: [], unfinalized: false, folderId: MAIN
  })
  lineageRegistry.ensure(SUSPENDED)
  lineageRegistry.update(SUSPENDED, { nodes: [node('B1', SUSPENDED)], status: 'ready' })
  useLineageStore.getState().moveNode('A1', 10, 10)
  lineageRegistry.lane(SUSPENDED).commands.moveNode('B1', 20, 20)
  expect(historyOf()).toEqual([
    { key: MAIN, undo: 1, redo: 0, unfinalized: true, queue: 1, phase: 'dirty' },
    { key: SUSPENDED, undo: 1, redo: 0, unfinalized: true, queue: 1, phase: 'dirty' }
  ])
  stubApi.lineage.patchNode.mockClear()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  confirmSpy.mockRestore()
  lineageRegistry.cancelAllIdle()
  resetLineageSessionsForTests()
  dismissFolderNotice()
  resetF6EntryVerdicts()
  delete window.apiHistoryIsolation
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
  db.close()
})

describe('App 组合根：课题切换全量 flush 全链（[回炉 W-D1] §2.5 #38、§12.2 app-shell 行；T6.2 §6 F6 前后分离）', () => {
  it('F6 前段·真门：两图真实在途在已核 C 上先拦——零来源查询/零确认/零写/零切换（等待提示恰一次）；取消后再选重新判仍拦；旧凭证（真实定稿收口）后手注新在途仍拦', async () => {
    mount(<App />)
    await flush()
    expect(document.querySelector('main .ws-page')).toBeNull()
    // ── 真门负格：本地在途即判（已核 C 在场——settle 提示面=未核夹不会出的提示）──
    toastStoreSpy.mockClear()
    await pickWorkspace()
    expect(noticeText(), '真门在已核 C 上判工作（settle 提示——拦截非未核夹）').toContain('请等待正在处理的操作完成')
    expect(stubApi.workspaces.folderWork, '本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(confirmSpy, '门拦先于 confirm').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch, '门拦=零 IPC').not.toHaveBeenCalled()
    expect(reloadSpy, '门拦=零 reload').not.toHaveBeenCalled()
    expect(patchIds(), '门拦=零写').toEqual([])
    expect(toastStoreSpy, '门提示恰一次（W6a）').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(document.querySelector('main .ws-page'), '拦后留课题页可重试').not.toBeNull()
    // ── 取消后不自动重试；再次选择=新请求重新判（仍拦，恰再一次提示）──
    await clickNoticeCancel()
    expect(noticeText(), '取消后提示离场').toBeNull()
    await pickWorkspace()
    expect(toastStoreSpy, '再次选择重新判仍拦').toHaveBeenCalledTimes(2)
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    // ── 旧凭证：乙图先经自身显式定稿落库，主图经真实定稿收口（真实写链落库；T6.2 真门不消费凭证）──
    await establishCredential()
    stubApi.lineage.patchNode.mockClear()
    // 手注新在途（F6 夹具注入不改修订——非真实用户路径）：旧凭证在手真门仍拦
    act(() => {
      lineageRegistry.update(MAIN, { queue: [{ kind: 'patch-node', id: 'A1', patch: { x: 10, y: 10 } }], saveStatus: 'dirty', unfinalized: true })
    })
    await pickWorkspace()
    expect(stubApi.workspaces.folderWork, '手注在途本地即判：仍零来源查询').not.toHaveBeenCalled()
    expect(confirmSpy, '旧凭证不放行：仍先于 confirm 拦').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(patchIds(), '拦下零写').toEqual([])
    expect(noticeText(), '仍给等待提示').toContain('请等待正在处理的操作完成')
    expect(f6Entry.blockVerdicts, '三次点击真门均真实判拦（前段零放行）').toEqual([true, true, true])
  })

  it('F6 后段·门后夹具（人工放行面）：真门前门/终检对手注两会话队列均判拦，单点放行后 confirm→全量 flush——atSwitch 读真库两图已写、Q/F 空但原会话历史/U 仍在→switch→afterSwitch 才清→reload 一次（按事件记录）', async () => {
    let atSwitch: unknown = null
    stubApi.workspaces.switch.mockImplementation(async (req: { id: string }) => {
      // switch IPC 到达时刻的真库与注册表现场（判别「switch 前 DB 落库」「清史在 afterSwitch」）
      atSwitch = { req, nodes: dbNodes(), history: historyOf(), sessions: lineageRegistry.sessions().map((e) => e.key) }
      return { ok: true, data: { ok: true } }
    })
    mount(<App />)
    await flush()
    await establishCredential()
    stubApi.lineage.patchNode.mockClear()
    stubApi.workspaces.switch.mockClear()
    // ── [F6 后段] spy 在手注测试状态出现前武装：真门继续运行并记录判定，仅放行真实判拦 ──
    armF6Admit()
    // ── 门后两真实队列（F6 夹具注入不改修订——非真实用户路径；历史/U 驻留同面恢复）──
    act(() => {
      lineageRegistry.update(MAIN, { queue: [{ kind: 'patch-node', id: 'A1', patch: { x: 10, y: 10 } }], saveStatus: 'dirty', unfinalized: true })
      lineageRegistry.update(SUSPENDED, { queue: [{ kind: 'patch-node', id: 'B1', patch: { x: 20, y: 20 } }], saveStatus: 'dirty', unfinalized: true })
    })
    const resetSpy = vi.spyOn(lineageRegistry, 'resetWorkspace')
    await pickWorkspace()
    // 放行证据：真门两道均真实判拦（非业务允许两夹工作），放行仅隔离门决策
    expect(f6Entry.blockVerdicts, '真门前门：手注在途本地即判拦（放行前已真判）').toEqual([true])
    expect(f6Entry.recheckVerdicts, '真门终检：全量保存后仍判拦（实改/来源工作事实）').toEqual([true])
    expect(stubApi.workspaces.folderWork, '终检真实核实来源 C 恰一次（前门本地即判不查）').toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.folderWork.mock.calls[0]).toEqual([{ expected: F6_CTX }])
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(String(confirmSpy.mock.calls[0]![0])).toContain('先保存全部修改')
    // switch IPC 到达时刻的现场：真库已落两图的写、Q/F 空但原会话历史/U 仍在（清史=afterSwitch）
    expect(atSwitch, 'switch IPC 到达时：真库已落两图的写、两会话历史/U 仍在、注册表两会话在册（afterSwitch 才清）').toEqual({
      req: { id: 'w2' },
      nodes: [
        { id: 'A1', x: 10, y: 10 },
        { id: 'B1', x: 20, y: 20 }
      ],
      history: [
        { key: MAIN, undo: 1, redo: 0, unfinalized: true, queue: 0, phase: 'clean' },
        { key: SUSPENDED, undo: 1, redo: 0, unfinalized: true, queue: 0, phase: 'clean' }
      ],
      sessions: [MAIN, SUSPENDED]
    })
    expect(patchIds(), '两图的写都已发出').toEqual(['A1', 'B1'])
    expect(
      Math.max(...stubApi.lineage.patchNode.mock.invocationCallOrder),
      '写 IPC 全部先于 switch IPC'
    ).toBeLessThan(stubApi.workspaces.switch.mock.invocationCallOrder[0]!)
    expect(stubApi.workspaces.switch).toHaveBeenCalledTimes(1)
    // 事件记录：清史单点=afterSwitch（switch 成功后、reload 前）
    expect(resetSpy.mock.invocationCallOrder[0]!, 'afterSwitch 清史在 switch IPC 之后').toBeGreaterThan(
      stubApi.workspaces.switch.mock.invocationCallOrder[0]!
    )
    expect(reloadSpy, '切换成功即 reload 一次').toHaveBeenCalledTimes(1)
    resetSpy.mockRestore()
    disarmF6Admit()
  })

  it('F6 后段·门后夹具：真门前门判拦后放行，确认通过仍不 switch、不 reload——失败写未落库、留旧课题、全部会话历史与失败写保留；修复后重试同链成功', async () => {
    const okImpl = stubApi.lineage.patchNode.getMockImplementation()!
    mount(<App />)
    await flush()
    await establishCredential()
    stubApi.lineage.patchNode.mockClear()
    stubApi.workspaces.switch.mockClear()
    // ── [F6 后段] spy 在手注测试状态出现前武装（真门继续运行并记录判定）──
    armF6Admit()
    // ── 门后挂起会话真实队列（F6 夹具注入——非用户路径），写面挂起会话失败 ──
    stubApi.lineage.patchNode.mockImplementation(async (req: { id: string } & Record<string, unknown>) =>
      req.id === 'B1' ? { ok: false as const, error: { code: 'DB_ERROR', message: '挂起会话写失败' } } : okImpl(req)
    )
    act(() => {
      lineageRegistry.update(SUSPENDED, { queue: [{ kind: 'patch-node', id: 'B1', patch: { x: 33, y: 44 } }], saveStatus: 'dirty', unfinalized: true })
      lineageRegistry.update(MAIN, { unfinalized: true })
    })
    await pickWorkspace()
    expect(f6Entry.blockVerdicts, '真门前门对失败在途同样判拦（放行仅隔离门决策）').toEqual([true])
    expect(f6Entry.recheckVerdicts, '失败轮全量准备未过：终检未达').toEqual([])
    expect(stubApi.workspaces.folderWork, '失败轮本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.switch, '任一会话未落库：不 switch').not.toHaveBeenCalled()
    expect(reloadSpy, '不 switch 即不 reload').not.toHaveBeenCalled()
    expect(dbNodes(), '失败写（33,44）未落库（活动图无新写；B1=定稿收口已落值）').toEqual([
      { id: 'A1', x: 10, y: 10 },
      { id: 'B1', x: 20, y: 20 }
    ])
    expect(historyOf(), '零清账：两会话历史保留、失败写保留在队首').toEqual([
      { key: MAIN, undo: 1, redo: 0, unfinalized: true, queue: 0, phase: 'clean' },
      { key: SUSPENDED, undo: 1, redo: 0, unfinalized: true, queue: 1, phase: 'error' }
    ])
    expect(lineageRegistry.entry(SUSPENDED)!.data.lastWriteError).toBe('挂起会话写失败')
    expect(useWorkspaceStore.getState().currentId, '留旧课题').toBe('w1')
    expect(document.querySelector('main .ws-page'), '留在课题页可重试').not.toBeNull()
    expect(patchIds(), '挂起图的写确曾发出').toEqual(['B1'])
    // 写面恢复→同链重试成功（失败零副作用：历史未丢、未 discard）
    stubApi.lineage.patchNode.mockImplementation(okImpl)
    stubApi.lineage.patchNode.mockClear()
    await pickWorkspace()
    expect(confirmSpy).toHaveBeenCalledTimes(2)
    expect(patchIds(), '活动图已落库的写不重发；只重发失败写').toEqual(['B1'])
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'w2' })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    expect(dbNodes()).toEqual([
      { id: 'A1', x: 10, y: 10 },
      { id: 'B1', x: 33, y: 44 }
    ])
    expect(stubApi.workspaces.folderWork, '重试轮终检真实核实来源 C 恰一次').toHaveBeenCalledTimes(1)
    expect(f6Entry.recheckVerdicts, '重试轮真门终检仍判拦（实改/来源事实），放行仅隔离门决策').toEqual([true])
    disarmF6Admit()
  })
})
