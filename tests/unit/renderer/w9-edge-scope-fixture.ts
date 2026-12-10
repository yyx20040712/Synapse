/**
 * [W9④ 测试夹具] w9-edge-isolation.test.ts 装配单源（沿 w8-lineage-scope-fixture
 * 先例：真库/真协调器/隔离桥桩/图会话投影；只保留边族所需面——无 reader 部分）。
 * 测试文件先 import 本件、后 import 被测模块（api-client-mock 顺序契约）。
 * vi.mock 在本件注册：HISTORY_ISOLATION_BUILD=true＋note-draft 提交计数。
 */
import { vi } from 'vitest'
import type * as noteDraftModule from '../../../src/renderer/features/lineage/lineage-note-draft'

const noteCommit = vi.hoisted(() => ({ commit: 0 }))
export const noteCommitCount = (): number => noteCommit.commit
vi.mock('../../../src/renderer/features/lineage/lineage-note-draft', async (importOriginal) => {
  const actual = await importOriginal<typeof noteDraftModule>()
  return { ...actual, fireLineageNoteCommit: () => { noteCommit.commit += 1 } }
})
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
export const api = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    upsertEdge: vi.fn(async () => ({ ok: true as const, data: { id: 'x', fromNode: 'x', toNode: 'x', label: '', dashed: false, color: '#c07a2a', createdAt: '', updatedAt: '' } })),
    removeEdge: vi.fn(async () => ({ ok: true as const, data: { deleted: 1 } })),
    // [W11-G 回炉 B5] 旧节点删除 IPC 桩追加（缺行真实路径定向——真实 IPC 无条件
    // {ok:true} 且不回传 changes：src/main/ipc/lineage.ts removeNode 同 removeEdge
    // 形；repo 删零行仅 changes=0 无错误。桩镜像无条件 ok 面）
    removeNode: vi.fn(async () => ({ ok: true as const, data: { ok: true } })),
    // [W9⑥] 悬浮笔记 B8 落库口（恢复重放等常规链的 DB 真写——stub 落 repos）
    upsertFloatingNote: vi.fn(async (input: { id?: string; folderId: string; x: number; y: number; content: string }) => {
      await Promise.resolve()
      const row = repos.floatingNotes.upsert(input)
      return { ok: true as const, data: row }
    }),
    removeFloatingNote: vi.fn(async (req: { id: string }) => {
      await Promise.resolve()
      return { ok: true as const, data: { deleted: repos.floatingNotes.remove(req.id) } }
    })
  }
})
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { lineageRegistry, type LineageSession } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { runGlobalHistory, resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import type { FloatingNote, LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

export const FOLDER = 'folder-edge'
export const FOLDER_B = 'folder-edge-b'
export type SubmitRecord = { requestId: number; command?: string; direction?: 'undo' | 'redo'; originInstance?: string }

let root = ''
let db!: SqliteDb
let repos!: ReturnType<typeof createRepos>
let coordinator!: ReturnType<typeof createTopicHistoryCoordinator>
let generation = ''
let holdSubmit = false
let releaseSubmit: (() => void) | null = null
let failPreMainIds: readonly number[] = []
const submitCalls: SubmitRecord[] = []
export const forwardSubmits = (): SubmitRecord[] => submitCalls.filter((c) => c.command !== undefined)
export const reverseSubmits = (): SubmitRecord[] => submitCalls.filter((c) => c.direction !== undefined)

export async function setupEdgeScope(): Promise<void> {
  noteCommit.commit = 0
  resetLineageSessionsForTests()
  root = mkdtempSync(join(tmpdir(), 'w9-edge-'))
  db = openDatabase(join(root, 'test.db'))
  migrate(db)
  seedFolder(db, FOLDER, '边族图')
  seedFolder(db, FOLDER_B, '边族图乙')
  seedPaper(db, 'pa', FOLDER)
  seedPaper(db, 'pb', FOLDER)
  repos = createRepos(db)
  repos.lineage.upsertNode({ id: 'n-a', paperId: 'pa', title: 'A 图卡', year: 2026, month: 1, slot: 0, folderId: FOLDER, x: 1, y: 2 })
  repos.lineage.upsertNode({ id: 'n-b', paperId: 'pb', title: 'B 图卡', year: 2026, month: 1, slot: 1, folderId: FOLDER, x: 3, y: 4 })
  holdSubmit = false; releaseSubmit = null; failPreMainIds = []; submitCalls.length = 0
  coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn)
  })
  generation = coordinator.newSession('default').sessionGeneration
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async (req) => {
      const r = req.request
      submitCalls.push('unit' in r
        ? { requestId: r.requestId, command: (r as { unit: { command: string } }).unit.command, originInstance: r.originInstance }
        : { requestId: r.requestId, direction: (r as { direction?: 'undo' | 'redo' }).direction, originInstance: (r as { originInstance?: string }).originInstance })
      if (failPreMainIds.includes(r.requestId)) {
        failPreMainIds = failPreMainIds.filter((id) => id !== r.requestId)
        throw new Error('transport down')
      }
      const send = async () => ({ ok: true as const, data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, r)) })
      if (!holdSubmit) return await send()
      return await new Promise<Awaited<ReturnType<typeof send>>>((resolve) => { releaseSubmit = () => { void send().then(resolve) } })
    },
    snapshot: async (req) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async (req) => ({ ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } })
  }
  configureReaderHistoryBackend('reader')
  resetTopicHistoryClientForTests()
  setReaderHistoryWorkspaceId('default')
  await window.apiHistoryIsolation.start()
  lineagePageMounted()
}

export function teardownEdgeScope(): void {
  resetLineageSessionsForTests()
  lineagePageUnmounted()
  db.close()
  delete window.apiHistoryIsolation
  configureReaderHistoryBackend('off')
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetGlobalHistoryCommandForTests()
  rmSync(root, { recursive: true, force: true })
}

export const dbEdge = (id: string): LineageEdge | null => repos.lineageHistory.getEdge(id)
/** [W9⑥] 悬浮笔记行实读（history repo 同读口——W1 单元结算面同源） */
export const dbNote = (id: string): FloatingNote | null => repos.lineageHistory.getFloatingNote(id)
export const dbNoteRows = (): FloatingNote[] => repos.floatingNotes.listAll()
// ── [W9⑦] 拖放重排面（追加导出——④⑤⑥消费面零改动）──
/** 节点行实读（history repo 同读口——slot 断言与结算面同源） */
export const dbNode = (id: string): LineageNode | null => repos.lineageHistory.getNode(id)
export const storeNodes = (): LineageNode[] => useLineageStore.getState().nodes
/** 追加文献行（重排帧第三卡专用——一文献一节点守卫需独立 paper） */
export function seedFramePaper(id: string, folderId = FOLDER): void {
  db.prepare(
    `INSERT INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id)
     VALUES (?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`
  ).run(id, `f/${id}.pdf`, `sha-${id}`, `文献${id}`, folderId)
}
/** 重排帧节点种子（直写 repo——读图投影经 show() 再水化） */
export function seedFrameNode(id: string, paperId: string, title: string, slot: number, folderId = FOLDER): void {
  repos.lineage.upsertNode({ id, paperId, title, year: 2026, month: 1, slot, folderId, x: null, y: null })
}
/** 带 via 边种子（upsert 后 putEdgeExact 直写 via——w9-edge M 件同型预置） */
export function seedViaEdge(id: string, from: string, to: string, via: Array<{ x: number; y: number }>): void {
  repos.lineageHistory.putEdgeExact({ ...repos.lineage.upsertEdge({ id, fromNode: from, toNode: to, label: `边${id}` }), via })
}
// ── [W9⑧] 删节点级联面（追加导出——④⑤⑥⑦消费面零改动）──
/** 无 via 边种子（级联边预置——直写 repo，读图投影经 show() 再水化） */
export function seedEdge(id: string, from: string, to: string): void {
  repos.lineage.upsertEdge({ id, fromNode: from, toNode: to, label: `边${id}` })
}
/** 破坏性种子旁路（测试预置条件非运行时写点——移夹/永久删 paper 的直写面） */
export function bypassSql(sql: string, params: unknown[] = []): void {
  db.prepare(sql).run(...params)
}
/** [W9 返工 B2] 权威图响应（api.lineage.graph 桩的 applyKeyed 输入——链尾和解
 *  单飞读的服务器真值；activeFolder 的图域行集） */
export function graphPayload(): LineageGraphRes {
  const graph = repos.lineage.listGraph()
  return {
    nodes: graph.nodes.map((n) => structuredClone(n)),
    edges: graph.edges.map((e) => structuredClone(e)),
    floatingNotes: repos.floatingNotes.listAll().map((n) => structuredClone(n)),
    paperMetrics: {}, pubNos: {}, tagNames: {},
    lineTypeNames: repos.lineage.getLineTypeNames(lineageRegistry.activeFolder())
  }
}
/** [W9⑥] 笔记行种子（直写 repo——读图投影经 show() 再水化） */
export function seedNote(id: string, content: string, x = 30, y = 40, folderId = FOLDER): void {
  repos.floatingNotes.upsert({ id, folderId, x, y, content })
}
/** [W9⑤] 色行名 meta 行实读（键=lineTypeNamesKey(folderId) 同字面量） */
export const dbNamesMeta = (folderId: string): string[] | null => {
  const row = db.prepare('SELECT value FROM lineage_graph_meta WHERE key = ?').get(`lineTypeNames:${folderId}`) as { value: string } | undefined
  return row === undefined ? null : (JSON.parse(row.value) as string[])
}
/** [W9⑤] registry 会话数据读口（迟到回执写入原夹会话的断言面） */
export const entryData = (folderId: string): LineageSession =>
  lineageRegistry.entry(folderId)!.data
export const snap = (): ReturnType<typeof coordinator.getSnapshot> => coordinator.getSnapshot(generation)
export const requestIds = (): number[] => submitCalls.map((c) => c.requestId)
export const storeEdges = (): LineageEdge[] => useLineageStore.getState().edges
export const storeNotes = (): FloatingNote[] => useLineageStore.getState().floatingNotes
export const storeLineTypeNames = (): string[] => useLineageStore.getState().lineTypeNames
export const undoStackDepth = (): number => useLineageStore.getState().undoStack.length
export const holdMain = (): void => { holdSubmit = true }
export const releaseMain = (): void => { holdSubmit = false; releaseSubmit!() }
export const failSubmitPreMain = (ids: number[]): void => { failPreMainIds = ids }

/** 激活 folder 并把该图当前库态植入为 ready 活动会话（nodes+edges 投影）。
 *  [W9⑤] lineTypeNames 投影同步植入（与会话 entry 默认六行一致——真实宿主
 *  LineageEditTools 由 store 投影构造整批载荷，expected=entry 手势值）。 */
export function show(): void {
  lineageRegistry.activate(FOLDER)
  const nodes = repos.lineage.listGraph().nodes.filter((n) => n.folderId === FOLDER)
  const edges = repos.lineage.listGraph().edges
  useLineageStore.setState({
    nodes: nodes.map((n) => structuredClone(n)) as LineageNode[], edges: edges.map((e) => structuredClone(e)),
    floatingNotes: repos.floatingNotes.listByFolder(FOLDER).map((n) => structuredClone(n)),
    folderId: FOLDER, status: 'ready', queue: [], undoStack: [], redoStack: [], saveStatus: 'clean',
    lastWriteError: null, lastWriteErrorSource: null, flushing: false, inflight: null, unfinalized: false,
    editRevision: 0, needsReload: false, restoredAwaitingCommand: false,
    lineTypeNames: repos.lineage.getLineTypeNames(FOLDER)
  })
}

/** [W9⑤] 第二夹（迟到旧夹回执/换图拒绝面的他图）：激活并植入空图 ready 会话。
 *  [W9⑥] floatingNotes 投影同步植入（本夹笔记种子读面）。 */
export function showOther(): void {
  lineageRegistry.activate(FOLDER_B)
  useLineageStore.setState({
    nodes: [], edges: [], floatingNotes: repos.floatingNotes.listByFolder(FOLDER_B).map((n) => structuredClone(n)),
    folderId: FOLDER_B, status: 'ready', queue: [], undoStack: [], redoStack: [],
    saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null, flushing: false, inflight: null,
    unfinalized: false, editRevision: 0, needsReload: false, restoredAwaitingCommand: false,
    lineTypeNames: repos.lineage.getLineTypeNames(FOLDER_B)
  })
}

export function runKeyboard(direction: 'undo' | 'redo'): Promise<boolean> {
  const readerPort = {
    captureTabsRef: () => ({}),
    instanceIn: () => undefined,
    currentInstance: () => undefined,
    runFromTop: async () => false,
    reconcileUnresolved: async () => null
  }
  return runGlobalHistory(direction, { reader: readerPort, lineage: lineageGlobalHistoryPort })
}
