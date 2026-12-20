/**
 * [W12-E2 01 批中性拆件] reader-notes-history 世界件——原单件的共享夹具迁驻
 * （api 桩/notes 回执 spy/挂载与键入助手/前后钩子体/mountLoaded）。
 * [W12-E2 02b 迁移] 正向写唯一路由=topic：世界直连真桥（真实 worldDb＋reader
 * adapter＋七方法桥＋业务装配单件安装，workspace='ws-dual-mode'）；notesSave 桩
 * 只承载局部逆写（undo/redo/裸预写的 strict notes.save 面），正向写观察=桥 submit
 * 包装。root/host 写面只在 mount/unmount；realDb 为 export let 活绑定（写面经
 * setRealDb——世界桥库即默认 realDb）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { expect, vi } from 'vitest'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { createNotesService } from '../../../src/main/services/notes.service'
import { createRepos, type Repos } from '../../../src/main/db/repos'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=tests/utils/renderer-fixture-folder——严格四字段比较＋live 仓储）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { installNoteTopicBridgeFromAssembly, resetNoteTopicBridgeForTests } from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { createTestDb } from '../../utils/fixtures'
import { seedPaper } from '../../utils/lineage-history-db'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { openReaderOpHistory } from '../../../src/renderer/features/reader/state/reader-op-history-registry'
import type { SqliteDb } from '../../../src/main/db/connection'

export const stubApi = makeApiStub({ notes: { get: vi.fn(), save: vi.fn() } })
export const notesGet = vi.fn()
stubApi.notes.get = notesGet
export const notesSave = vi.fn()
stubApi.notes.save = notesSave

import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

export const WORLD_WS = 'ws-dual-mode'

let root: Root | null = null
let host: HTMLDivElement | null = null
export let realDb: SqliteDb
/** [02b] 世界桥库直连面（真实 repos/notes service——正向写落此库，反向 strict 直连同库） */
export let worldRepos: Repos
export let worldNotes: ReturnType<typeof createNotesService>

/** 原用例体 `realDb = …` 直赋位点收口（读面活绑定零改动）。 */
export function setRealDb(db: SqliteDb): void {
  realDb = db
}

export function mount(node: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(node)
  })
}

export function body(): HTMLTextAreaElement {
  return host!.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
}

export function typeInto(text: string): void {
  const el = body()
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

export function press(init: KeyboardEventInit): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => {
    body().dispatchEvent(ev)
  })
  return ev
}

/** 冲微任务到链终态（undo/redo=关闭单元→drain→反向写→成功移栈） */
export async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

export async function idle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
  })
}

export const noteData = (contentMd: string, updatedAt: string) => ({
  ok: true as const,
  data: { id: 'n-1', paperId: 'p-1', contentMd, createdAt: 't', updatedAt }
})

export const undo = async (): Promise<void> => {
  press({ key: 'z', ctrlKey: true })
  await settle()
}

export const redo = async (): Promise<void> => {
  press({ key: 'y', ctrlKey: true })
  await settle()
}

/** 原 reader-notes-history.test.ts beforeEach 体（逐行保留；[02b] 档位恒 reader＋
 *  世界直连真桥——正向写落 worldDb，桥 workspace=WORLD_WS）。 */
export function setupWorld(): void {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(WORLD_WS)

  vi.useFakeTimers()
  vi.clearAllMocks()
  realDb = createTestDb()
  seedPaper(realDb, 'p-1')
  worldRepos = createRepos(realDb)
  worldNotes = createNotesService({ repos: worldRepos, currentWorkspaceId: () => WORLD_WS })
  const adapter = createReaderTopicAdapter({ repos: worldRepos, currentWorkspaceId: () => WORLD_WS })
  const coord = createTopicHistoryCoordinator({
    processEpoch: 'notes-history-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T,>(fn: () => T): T => worldRepos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(worldRepos)
  })
  const generation = coord.newSession(WORLD_WS).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（正向写 prepare 冻结同一现值）
  installFixtureFolder(WORLD_WS, generation)
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: WORLD_WS, acknowledgedRequestId: coord.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coord.getSnapshot(generation)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      const data = topicHistoryResponseSchema.parse(await coord.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coord.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coord.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({ ok: true as const, data: topicHistoryCancelResSchema.parse(coord.cancelRequest(req.generation, req.request)) }),
    scopeBoundary: async () => { throw new Error('notes-history 世界不触 scopeBoundary') },
    onEvicted: () => () => undefined
  }
  installNoteTopicBridgeFromAssembly()
  notesSave.mockResolvedValue(noteData('', 't2'))
  useReaderStore.setState({
    tabs: { 'p-1': makeTab('p-1', { instanceId: 'tab-notes' }), 'p-2': makeTab('p-2', { instanceId: 'tab-notes-2' }) },
    order: ['p-1', 'p-2'],
    activeId: 'p-1'
  })
  useNotesStore.setState({ noteByPaper: {} })
  // [02b 模式 10] 模块级权威基线/编辑元数据按格清（serverNoteByPaper 泄漏会使
  // 预写 expected 对新库冲突——undo 链 write-failed）
  useNotesStore.getState().resetEditStateForTests()
  resetNoteAuthorityForTests()
  clearAllTextHistory()
  resetTabLanes()
  // [02b] 生产打开篇即开 scope——共享执行体起步核 scope（文本/操作 undo 同依赖）
  openReaderOpHistory('p-1')
  openReaderOpHistory('p-2')
}

/** 原 afterEach 体（逐行保留；[02b] 补真桥收口）。 */
export function teardownWorld(): void {
  resetReaderHistoryBackendForTests()

  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  vi.useRealTimers()
  resetNoteTopicBridgeForTests()
  delete window.apiHistoryIsolation
  resetTopicHistoryClientForTests()
  resetTabLanes()
  clearAllTextHistory()
  // [T6.3-B] 已核 C 随世界拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  realDb.close()
}

export async function mountLoaded(): Promise<void> {
  notesGet.mockResolvedValue({ ok: true, data: null })
  mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
  expect(body().value).toBe('')
}

// toastSpy 随本世界转出（原单件从 api-client-mock 直取；拆件后两件共用同一 spy）
export { toastSpy }
