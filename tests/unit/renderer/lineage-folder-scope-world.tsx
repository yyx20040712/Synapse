/** [T6.1-B] 图页挂载和侧板跳转使用真实范围核实与投影同步。夹具只提供清单、
 *  图与主端回执。首核不预置 renderer 范围，选择请求按来源四键和在册目标检查。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import type {
  FolderContext,
  FolderContextRequest,
  FolderContextSelectRequest
} from '../../../src/shared/history/folder-context'

export const ok = <T,>(data: T): { ok: true; data: T } => ({ ok: true, data })
const fail = (message: string): { ok: false; error: { code: string; message: string } } => ({
  ok: false,
  error: { code: 'DB_ERROR', message }
})

const WS_ID = 'default'
export const MAIN = '__main__'
export const F_X = 'f-x'
/** 实夹/真桥同代（verifyContext 核回包代=已绑定历史代——两处必须同源） */
const FOLDER_GEN = 'lineage-folder-scope:1'

interface FolderRow { id: string; name: string; position: number; paperCount: number }

export const stubApi = makeApiStub({
  workspaces: { folderContext: vi.fn(), folderWork: vi.fn() },
  folders: { list: vi.fn() },
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn(), removeNode: vi.fn(), upsertLineTypes: vi.fn() },
  notes: { get: vi.fn() },
  reader: { listAnnotations: vi.fn() },
  ai_sensor: { listByPaper: vi.fn() },
  library: { list: vi.fn(), detail: vi.fn(() => Promise.reject(new Error('library.detail: 侧栏接缝面未桩接'))) }
})
stubApi.library.list.mockImplementation(async () => ok({ items: [], total: 0 }))
stubApi.notes.get.mockResolvedValue(ok(null))
stubApi.reader.listAnnotations.mockResolvedValue(ok([]))
stubApi.ai_sensor.listByPaper.mockResolvedValue(ok([]))
stubApi.lineage.removeEdge.mockResolvedValue(ok({ ok: true }))

stubApiEvents({ onFoldersChanged: () => () => undefined })

// ── 世界数据：活夹清单（folders.list 桩源+select 目标实存判据；主图恒在列）──
let foldersNow: FolderRow[] = [
  { id: MAIN, name: '主图', position: 0, paperCount: 0 },
  { id: F_X, name: '测试图乙', position: 1, paperCount: 0 }
]
export function setFoldersNow(rows: FolderRow[]): void {
  if (!rows.some((f) => f.id === MAIN)) throw new Error('主图恒在列（不可删）')
  foldersNow = rows
}

stubApi.folders.list.mockImplementation(async () => ok(foldersNow.map((f) => ({ ...f }))))

// ── 主端实夹状态（显式实夹——非全局默认核成：值只经 verifyCurrentFolder 的
// 真实 resolve 回执进入 renderer）──
let cur: FolderContext = { workspaceId: WS_ID, generation: FOLDER_GEN, folderId: MAIN, folderEpoch: 0 }

const folderContext = stubApi.workspaces.folderContext
const ctxCalls = (): FolderContextRequest[] => folderContext.mock.calls.map((c) => c[0] as FolderContextRequest)
export const selectCalls = (): FolderContextSelectRequest[] =>
  ctxCalls().filter((c): c is FolderContextSelectRequest => c.kind === 'select')

// 桥分派（唯一收口；resetLineageWorld 复位实夹与清单）
folderContext.mockImplementation(async (req: FolderContextRequest): Promise<unknown> => {
  if (req.kind === 'resolve') {
    // 已绑定夹确已丢失且主图已核实→结构回退一次、序号加一（回退后主图恒在列
    // ——重复通知不再加）
    if (!foldersNow.some((f) => f.id === cur.folderId)) {
      cur = { ...cur, folderId: MAIN, folderEpoch: cur.folderEpoch + 1 }
    }
    return ok({ ...cur })
  }
  if (!foldersNow.some((f) => f.id === req.targetFolderId)) return fail('目标文件夹不存在')
  const same =
    req.expected.workspaceId === cur.workspaceId &&
    req.expected.generation === cur.generation &&
    req.expected.folderId === cur.folderId &&
    req.expected.folderEpoch === cur.folderEpoch
  if (!same) return fail(`expected 与主端实夹不符：主端=${JSON.stringify(cur)}`)
  if (req.targetFolderId !== cur.folderId) {
    cur = { ...cur, folderId: req.targetFolderId, folderEpoch: cur.folderEpoch + 1 }
  }
  return ok({ ...cur })
})

// ── 宿主与挂载 ──
export let host: HTMLDivElement | null = null
let root: Root | null = null

export async function mount(element: JSX.Element): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(element)
  })
}

export async function unmount(): Promise<void> {
  if (root !== null) {
    await act(async () => {
      root?.unmount()
    })
    root = null
  }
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

// ── 首核唯一入口（显式实夹+真实 resolve 回执换装——禁全局默认核成）──
export async function verifyCurrentFolder(folderId: string = MAIN): Promise<void> {
  cur = { ...cur, folderId }
  useWorkspaceStore.setState({ ...createWorkspaceStoreInitialState(), currentId: WS_ID })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  await ensureActiveFolderVerified()
  const ctx = useLibraryStore.getState().ctx
  if (ctx === null || ctx.folderId !== folderId || ctx.workspaceId !== WS_ID) {
    throw new Error(`已核 C 未按实夹安装（真实 resolve 回执沿）：期望 ${folderId}，实得 ${JSON.stringify(ctx)}`)
  }
}

/** 每用例装配：store/registry/历史后端/桥复位（桩实现重装默认，调用记录清零） */
export function resetLineageWorld(): void {
  vi.clearAllMocks()
  stubApi.folders.list.mockImplementation(async () => ok(foldersNow.map((f) => ({ ...f }))))
  stubApi.library.list.mockImplementation(async () => ok({ items: [], total: 0 }))
  stubApi.notes.get.mockResolvedValue(ok(null))
  stubApi.reader.listAnnotations.mockResolvedValue(ok([]))
  stubApi.ai_sensor.listByPaper.mockResolvedValue(ok([]))
  stubApi.lineage.removeEdge.mockResolvedValue(ok({ ok: true }))
  stubApi.lineage.graph.mockResolvedValue(ok({ nodes: [], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'] }))
  stubApi.lineage.patchNode.mockImplementation(async (req: unknown) => ({
    ok: true as const,
    data: { id: (req as { id?: unknown }).id, ...(req as Record<string, unknown>), updatedAt: 'server' }
  }))
  cur = { workspaceId: WS_ID, generation: FOLDER_GEN, folderId: MAIN, folderEpoch: 0 }
  foldersNow = [
    { id: MAIN, name: '主图', position: 0, paperCount: 0 },
    { id: F_X, name: '测试图乙', position: 1, paperCount: 0 }
  ]
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
  resetCommentIsolationForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
  useLineageStore.setState({
    nodes: [],
    edges: [],
    floatingNotes: [],
    status: 'loading',
    error: null,
    folderId: MAIN,
    saveStatus: 'clean',
    lastWriteError: null,
    needsReload: false,
    queue: [],
    flushing: false,
    inflight: null,
    undoStack: [],
    redoStack: []
  })
  useLineageViewStore.setState({ focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useImportBusyStore.getState().setBusy(false)
  toastStoreSpy.mockClear()
  delete window.apiHistoryIsolation
}

export async function teardownLineageWorld(): Promise<void> {
  await unmount()
  resetLineageWorld()
}

// ── 被测模块（本世界顶部 mock 的 api/client 桩对其生效；store 引用由测试文件
// 直取 src 模块——本世界只消费不转口）──
import { ensureActiveFolderVerified } from '../../../src/renderer/app/folder-navigation'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
