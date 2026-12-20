/**
 * [W12-E2 01 批中性拆件] lineage-switch-gate 世界件——原单件的共享夹具迁驻
 * （桥桩/图桩/finalize 助手/挂载与 picker 交互助手/前后钩子体）。断言与行为
 * 零改动：原件七个 describe 全部留驻，仅经本世界取夹具（host 为 export let
 * 活绑定读面；写面只在 mount/unmount）。 HISTORY_ISOLATION_BUILD 的模块桩由
 * 各测试文件自持（vi.mock 文件本地作用域——vitest 提升到测试文件全部 import
 * 之前，本世界内组件加载同获该桩）。
 *
 * [T6.1-B 迁移扩面（graph-delta §C）] 新增 workspaces.folderContext 局部桥
 * （显式实夹+严格 expected 四键 CAS——禁全局默认核成）与 verifyCurrentFolder
 * 真实首核入口：已核 C 只经 resolve/select 回执换装（generation 与本世界真桥
 * installBridge 同源——客户端 verifyContext 核回包代=已绑定历史代才能通过）。
 * 旧 scopeTo（手改 query 制造切图）随范围收紧退役删除。
 * [T6.2 迁移扩面] 新增 workspaces.folderWork 只读事实桥（installFolderWorkBridge
 * 显式装配——完整来源四键+目标在册严格核对，事实由用例显式给；setupWorld 复位
 * 为未装配态，缺桥负例环境保留，缺桥不得假通过）。
 */
import { CLEAN_FOLDER_WORK, makeFolderWorkBridge, type FolderWorkFacts } from './local-entry-fixture'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

export const stubApi = makeApiStub({
  workspaces: { folderContext: vi.fn(), folderWork: vi.fn() },
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn() },
  folders: { list: vi.fn() },
  notes: { get: vi.fn() },
  reader: { listAnnotations: vi.fn() },
  ai_sensor: { listByPaper: vi.fn() },
  library: { detail: vi.fn(() => Promise.reject(new Error('library.detail: 侧栏接缝面未桩接'))) }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
import { ensureActiveFolderVerified } from '../../../src/renderer/app/folder-navigation'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { closeFinalizeIoWorlds, installCommentWriteGate, setupFinalizeIoWorld, startRealCommentWrite } from '../../utils/w11-t-finalize-io'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { LineageNode } from '../../../src/shared/models/lineage'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const generation = 'w6-lineage-gate:1'
/** [T6.1-B] 实夹/真桥同代常量（folder-context 回包交叉核对=已绑定历史代——两处同源） */
export const GATE_GEN = generation
export const WS_ID = 'default'
let bridgeVersion = 0

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async () => {
      bridgeVersion += 1
      return { ok: true as const, data: { generation, requestId: 1, status: 'committed', committedVersion: bridgeVersion, currentGeneration: generation, currentVersion: bridgeVersion } }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

// ── [T6.1-B] workspaces.folderContext 局部桥（主端模拟：显式实夹+严格 expected）──
// resolve=回当前实夹；select=目标实存（活夹清单）→expected 四键全等 CAS（错代/旧
// 序号/异键拒绝零改）→真实不同夹才推进 folderEpoch。本世界活夹清单固定
// [__main__, f-x, f-y]（与 folders.list 桩一致；主图恒在列）。
let clampCtx: { workspaceId: string; generation: string; folderId: string; folderEpoch: number } = {
  workspaceId: 'default', generation, folderId: '__main__', folderEpoch: 0
}
const ALIVE_FOLDER_IDS = ['__main__', 'f-x', 'f-y']

export function setMainClamp(folderId: string): void {
  clampCtx = { workspaceId: WS_ID, generation, folderId, folderEpoch: clampCtx.folderEpoch }
}

export const folderContext = stubApi.workspaces.folderContext
const ctxCalls = (): Array<Record<string, unknown>> => folderContext.mock.calls.map((c) => c[0] as Record<string, unknown>)
export const selectCalls = (): Array<{ kind: string; expected: Record<string, unknown>; targetFolderId: string }> =>
  ctxCalls().filter((c) => c.kind === 'select') as Array<{ kind: string; expected: Record<string, unknown>; targetFolderId: string }>

folderContext.mockImplementation(async (req: Record<string, unknown>): Promise<unknown> => {
  const okData = (data: unknown): unknown => ({ ok: true as const, data })
  const failData = (message: string): unknown => ({ ok: false as const, error: { code: 'DB_ERROR', message } })
  if (req.kind === 'resolve') return okData({ ...clampCtx })
  const target = String(req.targetFolderId)
  if (!ALIVE_FOLDER_IDS.includes(target)) return failData('目标文件夹不存在')
  const expected = req.expected as Record<string, unknown>
  const same =
    expected.workspaceId === clampCtx.workspaceId &&
    expected.generation === clampCtx.generation &&
    expected.folderId === clampCtx.folderId &&
    expected.folderEpoch === clampCtx.folderEpoch
  if (!same) return failData(`expected 与主端实夹不符：主端=${JSON.stringify(clampCtx)}`)
  if (target !== clampCtx.folderId) {
    clampCtx = { ...clampCtx, folderId: target, folderEpoch: clampCtx.folderEpoch + 1 }
  }
  return okData({ ...clampCtx })
})

// ── [T6.2 迁移] workspaces.folderWork 只读事实桥（显式装配——setupWorld 复位为
// 未装配态，缺桥负例环境保留）。严格核对完整来源 expected 四键（与 folderContext
// 桥同一实夹 clampCtx）与目标在册；事实由用例显式给：原 W6b picker / W6a 异夹
// 回库的仅只读签负例=准确 hasHistory 真。查询不改变选择、不预放行——目标篇归属
// 与真实交换仍由 select 终核（readFolderWork 客户端只交叉核对来源）。 ──
export const folderWork = stubApi.workspaces.folderWork
export function installFolderWorkBridge(facts: Partial<FolderWorkFacts>): void {
  folderWork.mockImplementation(makeFolderWorkBridge(
    () => clampCtx, { ...CLEAN_FOLDER_WORK, ...facts },
    (target, paperId) => ALIVE_FOLDER_IDS.includes(target) && (!paperId || (paperId === 'paper-A' && target === 'f-x'))
  ))
}

/** [T6.1-B] 已核 C 唯一安装入口（显式实夹+真实 resolve 回执换装——禁全局默认核成） */
export async function verifyCurrentFolder(folderId = '__main__'): Promise<void> {
  setMainClamp(folderId)
  useWorkspaceStore.setState({ ...createWorkspaceStoreInitialState(), currentId: WS_ID })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  await ensureActiveFolderVerified()
  const ctx = useLibraryStore.getState().ctx
  if (ctx === null || ctx.folderId !== folderId || ctx.workspaceId !== WS_ID) {
    throw new Error(`已核 C 未按实夹安装（真实 resolve 回执沿）：期望 ${folderId}，实得 ${JSON.stringify(ctx)}`)
  }
}

export function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2021,
    x: null,
    y: null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't',
    ...patch
  }
}

/** 三节点链（主图内容——投影仍显示的文本锚=「扩散模型起点」） */
export function chainGraph() {
  return {
    ok: true as const,
    data: {
      nodes: [node('A', { title: '扩散模型起点' }), node('B', { paperId: null, title: '主题分组' })],
      edges: []
    }
  }
}

export async function finalizeSuccessfully(): Promise<void> {
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-lineage-gate': makeTab('p-lineage-gate', { instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
    order: [...s.order, 'p-lineage-gate'],
    activeId: 'p-lineage-gate'
  }))
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

export async function finalizeFailed(): Promise<void> {
  // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：目标行真库触发器拒一次——真实
  // 写事务中止→协调器真实终态失败回执（失败凭据→dirty/收口凭据）
  const world = setupFinalizeIoWorld()
  const target = world.seedCommentTarget('p-lineage-gate', { instanceId: 'i1', editRevision: 0 })
  const gate = installCommentWriteGate({ rejectOnceFor: { paperId: 'p-lineage-gate', annotationId: target.id } })
  const write = startRealCommentWrite('p-lineage-gate', 'W6b 失败批注正文')
  const result = (await write) as { ok: boolean }
  expect(result.ok, '前提：真实写一次被拒（真实终态失败）').toBe(false)
  expect(gate.requests()).toHaveLength(1)
  // 真实协调器终态（合成回执替代=delegateRaw 缺席即红）
  expect(gate.delegateRaw()?.data).toMatchObject({ status: 'failed' })
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('failed')
}

let root: Root | null = null
export let host: HTMLDivElement | null = null

export async function mount(element: JSX.Element): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(element)
  })
}

export async function unmount(): Promise<void> {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
}

export const flush = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

export const graphCalls = (): Array<{ folderId: string }> =>
  stubApi.lineage.graph.mock.calls.map((c) => c[0] as { folderId: string })

/** picker 独立挂载（nav-graph-picker 既有测试同型） */
export async function renderPicker(): Promise<void> {
  await mount(<NavGraphPicker />)
  await flush(4)
}

function pickerButton(): HTMLButtonElement {
  const el = host?.querySelector('[data-testid="lineage-nav-graph"]')
  if (el === null || el === undefined) throw new Error('picker 按钮未渲染')
  return el as HTMLButtonElement
}

export async function openMenu(): Promise<void> {
  await act(async () => {
    pickerButton().dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(2)
}

export async function pickFolder(id: string): Promise<void> {
  const el = host?.querySelector(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`)
  if (el === null || el === undefined) throw new Error(`picker 选项未渲染：${id}`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(4)
}

/** 原 lineage-switch-gate.test.ts beforeEach 体（逐行保留）。 */
export function setupWorld(): void {
  vi.clearAllMocks()
  stubApi.folders.list.mockReset()
  stubApi.lineage.graph.mockReset()
  stubApi.notes.get.mockReset()
  stubApi.reader.listAnnotations.mockReset()
  stubApi.ai_sensor.listByPaper.mockReset()
  // [T6.2] folderWork 事实桥复位为未装配态（事实不跨用例泄漏——用例经
  // installFolderWorkBridge 显式装配）
  stubApi.workspaces.folderWork.mockReset()
  stubApi.folders.list.mockImplementation(async () => ({
    ok: true as const,
    data: [
      { id: '__main__', name: '主图', position: 0, paperCount: 0 },
      { id: 'f-x', name: '测试图乙', position: 1, paperCount: 0 },
      { id: 'f-y', name: '测试图丙', position: 2, paperCount: 0 }
    ]
  }))
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [], paperMetrics: {}, lineTypes: [], pubNos: {} } })
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.notes.get.mockResolvedValue({ ok: true, data: null })
  stubApi.reader.listAnnotations.mockResolvedValue({ ok: true, data: [] })
  stubApi.ai_sensor.listByPaper.mockResolvedValue({ ok: true, data: [] })
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
  // [W11-T] 真实失败回执的失败凭据按篇键持久（R3 语义）——用例间清真实写链状态
  resetCommentIsolationForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  // 裁决 13：blocked 判定前提=课题有可定稿对象——seed 一个 reader tab
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-lin-base': makeTab('p-lin-base', { instanceId: 'i1', editRevision: 0 } as never) },
    order: [...s.order, 'p-lin-base'],
    activeId: 'p-lin-base'
  }))
  useLineageStore.setState({
    nodes: [],
    edges: [],
    floatingNotes: [],
    status: 'loading',
    error: null,
    folderId: '__main__',
    saveStatus: 'clean',
    lastWriteError: null,
    needsReload: false,
    queue: [],
    flushing: false,
    inflight: null,
    undoStack: [],
    redoStack: []
  })
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null })
  // [T6.1-B] 已核 C 域复位：ctxState=idle（C 只经 verifyCurrentFolder 真实首核
  // 回执换装——禁全局默认核成；原 query 预置随 scopeTo 退役删除）
  clampCtx = { workspaceId: WS_ID, generation, folderId: '__main__', folderEpoch: 0 }
  useWorkspaceStore.setState({ ...createWorkspaceStoreInitialState(), currentId: WS_ID })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  toastStoreSpy.mockClear()
}

/** 原 afterEach 体（逐行保留）。 */
export async function teardownWorld(): Promise<void> {
  if (root !== null) await unmount()
  closeFinalizeIoWorlds()
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
}
