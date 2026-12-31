/**
 * [W12-E2 01 批中性拆件] reader-history-snapshot 世界件——原单件测试的共享夹具
 * 迁驻（真实签名库双库＋reader/main 服务直连＋structure 订阅桥）。断言与行为
 * 零改动：原件（入口格＋三时点低层逆写直测）与拆出的 notes 行为件共用本世界，
 * beforeEach/afterEach 语义逐行保留，注释随迁。
 *
 * 顺序契约（沿 api-client-mock）：测试文件必须**先** import 本世界、**后** import
 * 被测服务模块——本世界顶层装 stubApiEvents/makeApiStub，注册先于被测模块加载。
 * 可变状态经 `export let` 活绑定供两件读取（写面只在本世界与 setPaperId/
 * setHoldAnnotationEcho——原用例体内 `P = …`/`holdAnnotationEcho = …` 直赋位点
 * 改经 setter，读面零改动）。
 */
import { expect, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { createImportSnapshotService } from '../../../src/main/services/snapshot/import-snapshot.service'
import { createNotesService } from '../../../src/main/services/notes.service'
import { createReaderService } from '../../../src/main/services/reader.service'
import { makeSnapshotSide, pair, type SnapshotSide } from '../../utils/snapshot-lineage-sides'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=tests/utils/renderer-fixture-folder）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { installNoteTopicBridgeFromAssembly, resetNoteTopicBridgeForTests } from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { unregisterDraftFlush } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { clearStack, pushUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import type { peekUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { openReaderOpHistory } from '../../../src/renderer/features/reader/state/reader-op-history-registry'
import { resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { makeTab } from '../../utils/factories'
import type { Annotation } from '../../../src/shared/models/annotation'

export const ownerA = '7a8f9e04-5c6d-4e1f-9a2b-7c8d9e0f1a2b'
export const ownerB = '8b9a0f15-6e7f-4a2b-8c3d-0f1a2b3c4d5e'

const events = vi.hoisted(() => ({
  folders: vi.fn(() => () => undefined),
  lineage: vi.fn(() => () => undefined)
}))
stubApiEvents({ onFoldersChanged: events.folders, onLineageChanged: events.lineage })
const apiStub = makeApiStub({ reader: {}, notes: {} })
export const readerApi = apiStub.reader as {
  listAnnotations(req: { paperId: string }): Promise<{ ok: true; data: Annotation[] }>
  updateAnnotation(req: unknown): Promise<unknown>
}
export const notesApi = apiStub.notes as {
  get(req: { paperId: string }): Promise<{ ok: true; data: unknown }>
  save(request: { paperId: string; contentMd: string; expected?: { row?: { contentMd?: string } } }): Promise<{ ok: true; data: unknown }>
}

export let P = 'p-reader-snapshot'
export const PK = 'p-reader-keep'
export const TOUCH = 'anno-touch'
export const KEEP = 'anno-keep'
export const WORKSPACE = 'default'
export const BASE_AT = '2026-11-01T00:00:00.000Z'
const IMPORT_AT = '2026-11-02T00:00:00.000Z'

/** 用例内切篇（原用例体 `P = …` 直赋位点改经本 setter；读面活绑定零改动）。 */
export function setPaperId(paperId: string): void {
  P = paperId
}

export let target: SnapshotSide
export let source: SnapshotSide
export let reader: ReturnType<typeof createReaderService>
export let notes: ReturnType<typeof createNotesService>
export let disposeEvents: (() => void) | null = null
let foldersCallback: (() => void) | null = null
let lineageCallback: (() => void) | null = null
export let serviceCommits = 0
export let ipcUpdates = 0
export let holdAnnotationEcho: Promise<void> | null = null

/** 回显扣句柄（原用例体 `holdAnnotationEcho = …` 直赋位点改经本 setter）。 */
export function setHoldAnnotationEcho(held: Promise<void> | null): void {
  holdAnnotationEcho = held
}

function insertAnnotation(side: SnapshotSide, paperId: string, id: string, comment: string, updatedAt = BASE_AT): Annotation {
  side.db.prepare(`
    INSERT INTO annotations (
      id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
      start_offset, end_offset, rects_json, sort_key, comment, created_at, updated_at
    ) VALUES (?, ?, 0, 'highlight', 'yellow', '引文', '', '', 1, 2, '[]', '0:00000001', ?, ?, ?)
  `).run(id, paperId, comment, BASE_AT, updatedAt)
  return {
    id,
    paperId,
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: '引文',
    prefixText: '',
    suffixText: '',
    startOffset: 1,
    endOffset: 2,
    rects: [],
    comment,
    createdAt: BASE_AT,
    updatedAt
  }
}

export function importedSide(comment: string): void {
  target = makeSnapshotSide(ownerB)
  source = makeSnapshotSide(ownerA)
  pair(target, source)
  seedPaper(target.db, P)
  seedPaper(source.db, P)
  seedPaper(target.db, PK)
  seedPaper(source.db, PK)
  insertAnnotation(target, P, TOUCH, '当前值')
  insertAnnotation(target, PK, KEEP, '保留旧值')
  insertAnnotation(source, P, TOUCH, comment, IMPORT_AT)
  insertAnnotation(source, PK, KEEP, '保留旧值')
  reader = createReaderService({ repos: target.repos, currentWorkspaceId: () => WORKSPACE })
  notes = createNotesService({ repos: target.repos, currentWorkspaceId: () => WORKSPACE })
  serviceCommits = 0
  ipcUpdates = 0
  holdAnnotationEcho = null
  // [W12-E2 02b] 正向写唯一路由=topic：世界直连真桥（w4 夹具同构——真实协调器＋
  // reader adapter 挂 target.repos＋七方法桥＋业务装配单件安装）
  const adapter = createReaderTopicAdapter({ repos: target.repos, currentWorkspaceId: () => WORKSPACE })
  const coord = createTopicHistoryCoordinator({
    processEpoch: 'snapshot-notes-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T,>(fn: () => T): T => target.repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(target.repos)
  })
  const generation = coord.newSession(WORKSPACE).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（正向写 prepare 冻结同一现值）
  installFixtureFolder(WORKSPACE, generation)
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: WORKSPACE, acknowledgedRequestId: coord.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coord.getSnapshot(generation)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      const data = topicHistoryResponseSchema.parse(await coord.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coord.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coord.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({ ok: true as const, data: topicHistoryCancelResSchema.parse(coord.cancelRequest(req.generation, req.request)) }),
    scopeBoundary: async () => { throw new Error('snapshot 世界不触 scopeBoundary') },
    onEvicted: () => () => undefined
  }
  installNoteTopicBridgeFromAssembly()
  readerApi.listAnnotations = vi.fn(async (req: { paperId: string }) => ({
    ok: true as const,
    data: await reader.listAnnotations(req)
  }))
  readerApi.updateAnnotation = vi.fn(async (req: Parameters<typeof reader.updateAnnotation>[0]) => {
    ipcUpdates += 1
    try {
      const data = await reader.updateAnnotation(req)
      serviceCommits += 1
      if (holdAnnotationEcho !== null) await holdAnnotationEcho
      return { ok: true as const, data }
    } catch (error) {
      const failure = error as { code?: string; reason?: string; message?: string }
      return {
        ok: false as const,
        error: { code: failure.code ?? 'DB_ERROR', reason: failure.reason, message: failure.message ?? '写失败' }
      }
    }
  })
  notesApi.get = vi.fn(async (req: { paperId: string }) => ({ ok: true as const, data: notes.get(req) }))
}

export async function connectAndReconcile(): Promise<void> {
  events.folders.mockClear()
  events.lineage.mockClear()
  const dispose = bindStructureEvents()
  disposeEvents = dispose
  const folderCalls = events.folders.mock.calls as unknown as Array<[() => void]>
  foldersCallback = folderCalls[0]?.[0] ?? null
  expect(foldersCallback).not.toBeNull()
  expect(events.lineage).toHaveBeenCalledTimes(1)
  const lineageCalls = events.lineage.mock.calls as unknown as Array<[() => void]>
  lineageCallback = lineageCalls[0]?.[0] ?? null
}

export function importWithBroadcast(volume: Buffer): ReturnType<ReturnType<typeof createImportSnapshotService>['importFromBuffer']> {
  return createImportSnapshotService({
    repos: target.repos,
    sendFoldersChanged: () => foldersCallback?.(),
    sendLineageChanged: () => lineageCallback?.()
  }).importFromBuffer(volume)
}

export async function seedHistory(): Promise<Annotation> {
  const row = target.repos.annotations.findById(TOUCH)!
  const keep = target.repos.annotations.findById(KEEP)!
  openReaderOpHistory(P)
  openReaderOpHistory(PK)
  pushUndo(PK, { kind: 'comment-edit', before: { ...keep, comment: '未触及撤销值' }, after: keep })
  pushUndo(P, { kind: 'comment-edit', before: { ...row, comment: '撤销目标' }, after: row })
  useReaderStore.setState({
    tabs: {
      [P]: makeTab(P, { annotations: [row], instanceId: 'tab-snapshot' }),
      [PK]: makeTab(PK, { annotations: [keep], instanceId: 'tab-snapshot-keep' })
    },
    order: [P, PK],
    activeId: P
  })
  return row
}

export async function turns(count = 20): Promise<void> {
  for (let i = 0; i < count; i += 1) await Promise.resolve()
}

export function isCommentEdit(entry: ReturnType<typeof peekUndo>): entry is Extract<NonNullable<typeof entry>, { kind: 'comment-edit' }> {
  return entry?.kind === 'comment-edit'
}

export async function authoritativeReaderRows(): Promise<Annotation[]> {
  return await vi.waitFor(() => {
    const rows = useReaderStore.getState().tabs[P]?.annotations
    if (rows === undefined || !rows.some((row) => row.comment === '导入值')) throw new Error('权威重读未完成')
    return rows
  })
}

export function deferred<T>(): { promise: Promise<T>; release(value: T): void } {
  let release!: (value: T) => void
  const promise = new Promise<T>((resolve) => { release = resolve })
  return { promise, release }
}

export async function setupSignedNotes(paperId: string): Promise<ReturnType<typeof useNotesStore.getState>> {
  P = paperId
  importedSide('导入值')
  for (const [side, content, updatedAt] of [
    [target, 'original', BASE_AT],
    [source, 'imported', '2027-01-01T00:00:00.000Z']
  ] as const) {
    side.db.prepare(`
      INSERT INTO notes (id, paper_id, content_md, created_at, updated_at)
      VALUES ('same-note', ?, ?, ?, ?)
    `).run(P, content, BASE_AT, updatedAt)
  }
  await seedHistory()
  await connectAndReconcile()
  return useNotesStore.getState()
}

/** 原 reader-history-snapshot.test.ts beforeEach 体（逐行保留）。 */
export function resetWorldForTest(): void {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(WORKSPACE)
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
}

/** 原 afterEach 体（逐行保留；[02b] 补真桥收口——业务桥/隔离桥/会话绑定）。 */
export function teardownWorldForTest(): void {
  disposeEvents?.()
  unregisterDraftFlush(TOUCH)
  clearStack(P)
  clearStack(PK)
  resetReaderHistoryBackendForTests()
  if (typeof window !== 'undefined' && window.apiHistoryIsolation !== undefined) {
    resetNoteTopicBridgeForTests()
    delete window.apiHistoryIsolation
  }
  resetTopicHistoryClientForTests()
  // [T6.3-B] 已核 C 随世界拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  source?.db.close()
  target?.db.close()
}
