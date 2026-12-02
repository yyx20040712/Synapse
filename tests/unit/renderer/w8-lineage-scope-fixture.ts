/**
 * [W8/S2 测试夹具] w8-lineage-history-scope.test.ts 的装配单源（拆件申报：测试
 * 文件行数预算 ≤265，按裁决「超限先申报再拆件」把真库/真协调器/隔离桥桩与
 * 切图建栈助手外移本件；断言全部留在测试文件，无弱化）。
 * 真 SQLite+真 W1 协调器（reader+lineage 双适配器）沿 w3-rework-races 装配先
 * 例；vi.mock 在本件注册——测试文件必须先 import 本件、后 import 被测模块
 * （api-client-mock 同款顺序契约）。holdSubmit 扣「传输→main 处理」而不扣回
 * 执回传——dispatch 后偏移/改写窗的语义。
 */
import { vi } from 'vitest'
import type * as noteDraftModule from '../../../src/renderer/features/lineage/lineage-note-draft'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const noteCommit = vi.hoisted(() => ({ commit: 0, idle: 0 }))
/** vi.hoisted 变量不可直接再导出（vitest 限制）——计数经本访问器读取。 */
export const noteCommitCount = (): number => noteCommit.commit
vi.mock('../../../src/renderer/features/lineage/lineage-note-draft', async (importOriginal) => {
  const actual = await importOriginal<typeof noteDraftModule>()
  return {
    ...actual,
    fireLineageNoteCommit: () => { noteCommit.commit += 1 },
    fireLineageNoteIdleCommit: () => { noteCommit.idle += 1; return false }
  }
})
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
export const api = makeApiStub({
  lineage: { graph: vi.fn(), patchNode: vi.fn(async () => ({ ok: true as const, data: { id: 'n-a', paperId: 'pa', title: 'A 图卡', year: 2026, month: 1, slot: 0, folderId: 'folder-a', x: 0, y: 0, createdAt: '', updatedAt: '' } })) }
})
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { prepareTopicAnnotationCreate, resetTopicHistoryClientForTests, submitPreparedTopicAnnotationCreate } from '../../../src/renderer/shared/history/topic-history-client'
import { runGlobalHistory, resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { runReaderReverseFromTop, resetReaderReverseForTests, reconcileUnresolvedReaderDispatches } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { makeTab } from '../../utils/factories'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

export const FOLDER_A = 'folder-a'
export const FOLDER_B = 'folder-b'
const ANNOTATION = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W8 图域用例引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
export type SubmitRecord = { requestId: number; direction?: 'undo' | 'redo'; expectedUnitId?: string; originInstance?: string }

let root = ''
let db!: SqliteDb
let repos!: ReturnType<typeof createRepos>
let coordinator!: ReturnType<typeof createTopicHistoryCoordinator>
let generation = ''
let faulted = false
let holdSubmit = false
let releaseSubmit: (() => void) | null = null
let snapshotHook: (() => void) | null = null
let snapshotCalls = 0
/** [W8 返工 F1] 提交后丢回执旋钮：coordinator.submit 落账后、响应回传前抛传输异常（区别于 holdMain 的提交前扣住）。 */
let loseAfterCommitIds: readonly number[] = []
/** [W8 返工 r2] 未抵 main 旋钮：请求记录在案后、coordinator.submit 前抛传输异常（「已派发未达」形态）。 */
let failPreMainIds: readonly number[] = []
const submitCalls: SubmitRecord[] = []
export const reverseSubmits = (): SubmitRecord[] => submitCalls.filter((c) => c.direction !== undefined)
export const submitCount = (): number => submitCalls.length

export async function setupW8Scope(): Promise<void> {
  noteCommit.commit = 0; noteCommit.idle = 0
  resetLineageSessionsForTests()
  root = mkdtempSync(join(tmpdir(), 'w8-scope-'))
  db = openDatabase(join(root, 'test.db')); migrate(db)
  seedFolder(db, FOLDER_A, '图 A'); seedFolder(db, FOLDER_B, '图 B')
  seedPaper(db, 'pa', FOLDER_A); seedPaper(db, 'pb', FOLDER_B); seedPaper(db, 'q')
  repos = createRepos(db)
  repos.lineage.upsertNode({ id: 'n-a', paperId: 'pa', title: 'A 图卡', year: 2026, month: 1, slot: 0, folderId: FOLDER_A, x: 1, y: 2 })
  repos.lineage.upsertNode({ id: 'n-b', paperId: 'pb', title: 'B 图卡', year: 2026, month: 1, slot: 0, folderId: FOLDER_B, x: 3, y: 4 })
  faulted = false; holdSubmit = false; releaseSubmit = null; snapshotHook = null; snapshotCalls = 0
  loseAfterCommitIds = []
  failPreMainIds = []
  submitCalls.length = 0
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]
    ]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    isHistoryFaulted: () => faulted
  })
  generation = coordinator.newSession('default').sessionGeneration
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async (req) => {
      submitCalls.push('direction' in req.request
        ? { requestId: req.request.requestId, direction: req.request.direction, expectedUnitId: req.request.expectedUnitId, originInstance: req.request.originInstance }
        : { requestId: req.request.requestId })
      if (failPreMainIds.includes(req.request.requestId)) {
        failPreMainIds = failPreMainIds.filter((id) => id !== req.request.requestId)
        throw new Error('transport down')
      }
      const send = async () => {
        const data = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
        // 只丢首发（核账重试同号放行——丢失回执后第二次到达必须送达）
        if (loseAfterCommitIds.includes(req.request.requestId)) {
          loseAfterCommitIds = loseAfterCommitIds.filter((id) => id !== req.request.requestId)
          throw new Error('receipt lost after commit')
        }
        return { ok: true as const, data }
      }
      if (!holdSubmit) return await send()
      return await new Promise<Awaited<ReturnType<typeof send>>>((resolve) => { releaseSubmit = () => { void send().then(resolve) } })
    },
    snapshot: async (req) => {
      snapshotCalls += 1
      // [W8 返工 r3] hook 可返回 promise（快照窗门——扣住 getSnapshot 求值以构造
      // 「第二键读顶晚于第一键提交」窗口）；void hook 与既有用法兼容。
      await snapshotHook?.()
      return { ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }
    },
    acknowledge: async (req) => ({ ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
  }
  configureReaderHistoryBackend('reader')
  resetTopicHistoryClientForTests()
  setReaderHistoryWorkspaceId('default')
  await window.apiHistoryIsolation.start()
  lineagePageMounted()
}

export function teardownW8Scope(): void {
  resetLineageSessionsForTests()
  lineagePageUnmounted()
  db.close()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  rmSync(root, { recursive: true, force: true })
}

export const dbNode = (id: string): LineageNode =>
  repos.lineage.listGraph().nodes.find((n) => n.id === id)!
export const twoNodes = (): LineageNode[] => [dbNode('n-a'), dbNode('n-b')]
export const snap = (): ReturnType<typeof coordinator.getSnapshot> => coordinator.getSnapshot(generation)
export const genA = (): string => String(lineageRegistry.entry(FOLDER_A)!.data.sessionGeneration)
export const requestIds = (): number[] => submitCalls.map((c) => c.requestId)
export const annotationsCount = (paperId: string): number => repos.annotations.countByPaper(paperId)
export const readerTabAnnotations = (paperId: string): number => useReaderStore.getState().tabs[paperId]?.annotations.length ?? -1
/** 高位探针号直注协调器（W7 900003 先例——绕开传输桩的 hold，直接落 main 侧）。 */
export async function submitProbe(request: { requestId: number; originInstance: string; unit: unknown }): Promise<{ status: string }> {
  const data = topicHistoryResponseSchema.parse(await coordinator.submit(generation, request as never))
  return { status: data.status }
}
export const dbHandle = (): SqliteDb => db
export const snapshotDelta = (before: number): number => snapshotCalls - before
export const submitDelta = (before: number): number => submitCalls.length - before
export const patchNodeCalls = (): number => (api.lineage.patchNode as unknown as { mock: { calls: unknown[] } }).mock.calls.length
export const setFaulted = (v: boolean): void => { faulted = v }
export const holdMain = (): void => { holdSubmit = true }
export const releaseMain = (): void => { holdSubmit = false; releaseSubmit!() }
export const loseReceiptAfterCommit = (ids: number[]): void => { loseAfterCommitIds = ids }
export const failSubmitPreMain = (ids: number[]): void => { failPreMainIds = ids }
export const setSnapshotHook = (hook: (() => void) | null): void => { snapshotHook = hook }
export const snapshotCount = (): number => snapshotCalls

/** 激活 folder 并把该图当前库态植入为 ready 活动会话（测试级切图；W6b 页面门不在本片面）。 */
export function show(folderId: string): void {
  lineageRegistry.activate(folderId)
  useLineageStore.setState({
    nodes: [structuredClone(dbNode(folderId === FOLDER_A ? 'n-a' : 'n-b'))], folderId, status: 'ready',
    queue: [], undoStack: [], redoStack: [], saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null,
    flushing: false, inflight: null, unfinalized: false, editRevision: 0, needsReload: false, restoredAwaitingCommand: false
  })
}

/** 正向隔离位移建栈（写链串行——save 等隔离位移 submit 落定后再返回）。 */
export async function forwardMove(folderId: string, x: number, y: number): Promise<void> {
  show(folderId)
  useLineageStore.getState().moveNode(folderId === FOLDER_A ? 'n-a' : 'n-b', x, y)
  await useLineageStore.getState().save()
}

export async function createOn(paperId: string, originInstance: string): Promise<void> {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId, originInstance, annotation: ANNOTATION })
  if (!prepared.done) throw new Error('create 准备失败')
  await submitPreparedTopicAnnotationCreate(prepared.prepared)
}

export function seedReaderTab(paperId: string, instanceId: string): void {
  useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { instanceId }) }, order: [paperId], activeId: paperId })
}

export function holdPatchNodeOnce(release: { current: (() => void) | null }): void {
  ;(api.lineage.patchNode as unknown as { mockImplementationOnce: (fn: () => Promise<unknown>) => void }).mockImplementationOnce(() =>
    new Promise((resolve) => { release.current = () => resolve({ ok: true as const, data: dbNode('n-a') }) })
  )
}

/** 键盘全局命令（图端口=lineageGlobalHistoryPort 生产适配；reader 端口=共享执行体）。 */
type ReaderTabs = ReturnType<typeof useReaderStore.getState>['tabs']

export function runKeyboard(direction: 'undo' | 'redo'): Promise<boolean> {
  const readerPort = {
    captureTabsRef: () => useReaderStore.getState().tabs,
    instanceIn: (t: ReaderTabs, target: string) => t[target]?.instanceId,
    currentInstance: (target: string) => useReaderStore.getState().tabs[target]?.instanceId,
    runFromTop: (top: Parameters<typeof runReaderReverseFromTop>[0]) => runReaderReverseFromTop(top),
    reconcileUnresolved: (direction: 'undo' | 'redo') => reconcileUnresolvedReaderDispatches(direction)
  }
  return runGlobalHistory(direction, { reader: readerPort, lineage: lineageGlobalHistoryPort })
}
