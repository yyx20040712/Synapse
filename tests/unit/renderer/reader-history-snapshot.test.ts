// @vitest-environment jsdom
/**
 * Task 4 reader 快照三时点验收。双库为真实签名库，reader/main 服务直连；
 * 结构失效必须由导入服务提交后的 folders/lineage changed 订阅回调驱动。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const ownerA = '7a8f9e04-5c6d-4e1f-9a2b-7c8d9e0f1a2b'
const ownerB = '8b9a0f15-6e7f-4a2b-8c3d-0f1a2b3c4d5e'

const events = vi.hoisted(() => ({
  folders: vi.fn(() => () => undefined),
  lineage: vi.fn(() => () => undefined)
}))
stubApiEvents({ onFoldersChanged: events.folders, onLineageChanged: events.lineage })
const apiStub = makeApiStub({ reader: {}, notes: {} })
const readerApi = apiStub.reader as {
  listAnnotations(req: { paperId: string }): Promise<{ ok: true; data: Annotation[] }>
  updateAnnotation(req: unknown): Promise<unknown>
}
const notesApi = apiStub.notes as {
  get(req: { paperId: string }): Promise<{ ok: true; data: unknown }>
  save(request: { paperId: string; contentMd: string; expected?: { row?: { contentMd?: string } } }): Promise<{ ok: true; data: unknown }>
}

import { createImportSnapshotService } from '../../../src/main/services/snapshot/import-snapshot.service'
import { createNotesService } from '../../../src/main/services/notes.service'
import { createReaderService } from '../../../src/main/services/reader.service'
import { makeSnapshotSide, pair, exportVol, type SnapshotSide } from '../../utils/snapshot-lineage-sides'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  configureReaderHistoryBackend,
  currentReaderAuthorityEpoch,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import {
  annotationWriteGen,
  registerDraftFlush,
  unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { clearStack, peekUndo, pushUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { openReaderOpHistory } from '../../../src/renderer/features/reader/state/reader-op-history-registry'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import { resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { recordNoteAuthorityEcho } from '../../../src/renderer/features/notes/notes-authority'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { enqueueTabTask, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { DELIVERED_UNDO_ROLLOUT, resolveStartupUndoRollout } from '../../../src/shared/undo-rollout'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { makeTab } from '../../utils/factories'
import type { Annotation } from '../../../src/shared/models/annotation'

let P = 'p-reader-snapshot'
const PK = 'p-reader-keep'
const TOUCH = 'anno-touch'
const KEEP = 'anno-keep'
const WORKSPACE = 'default'
const BASE_AT = '2026-11-01T00:00:00.000Z'
const IMPORT_AT = '2026-11-02T00:00:00.000Z'

let target: SnapshotSide
let source: SnapshotSide
let reader: ReturnType<typeof createReaderService>
let notes: ReturnType<typeof createNotesService>
let disposeEvents: (() => void) | null = null
let foldersCallback: (() => void) | null = null
let lineageCallback: (() => void) | null = null
let serviceCommits = 0
let ipcUpdates = 0
let holdAnnotationEcho: Promise<void> | null = null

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

function importedSide(comment: string): void {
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

async function connectAndReconcile(): Promise<void> {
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

function importWithBroadcast(volume: Buffer): ReturnType<ReturnType<typeof createImportSnapshotService>['importFromBuffer']> {
  return createImportSnapshotService({
    repos: target.repos,
    sendFoldersChanged: () => foldersCallback?.(),
    sendLineageChanged: () => lineageCallback?.()
  }).importFromBuffer(volume)
}

async function seedHistory(): Promise<Annotation> {
  const row = target.repos.annotations.findById(TOUCH)!
  const keep = target.repos.annotations.findById(KEEP)!
  openReaderOpHistory(P)
  openReaderOpHistory(PK)
  pushUndo(PK, { kind: 'comment-edit', before: { ...keep, comment: '未触及撤销值' }, after: keep })
  pushUndo(P, { kind: 'comment-edit', before: { ...row, comment: '撤销目标' }, after: row })
  useReaderStore.setState({
    tabs: {
      [P]: makeTab(P, { annotations: [row] }),
      [PK]: makeTab(PK, { annotations: [keep] })
    },
    order: [P, PK],
    activeId: P
  })
  return row
}

async function turns(count = 20): Promise<void> {
  for (let i = 0; i < count; i += 1) await Promise.resolve()
}

function isCommentEdit(entry: ReturnType<typeof peekUndo>): entry is Extract<NonNullable<typeof entry>, { kind: 'comment-edit' }> {
  return entry?.kind === 'comment-edit'
}

async function authoritativeReaderRows(): Promise<Annotation[]> {
  return await vi.waitFor(() => {
    const rows = useReaderStore.getState().tabs[P]?.annotations
    if (rows === undefined || !rows.some((row) => row.comment === '导入值')) throw new Error('权威重读未完成')
    return rows
  })
}

function deferred<T>(): { promise: Promise<T>; release(value: T): void } {
  let release!: (value: T) => void
  const promise = new Promise<T>((resolve) => { release = resolve })
  return { promise, release }
}

async function setupSignedNotes(paperId: string): Promise<ReturnType<typeof useNotesStore.getState>> {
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

beforeEach(() => {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(WORKSPACE)
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
})

afterEach(() => {
  disposeEvents?.()
  unregisterDraftFlush(TOUCH)
  clearStack(P)
  clearStack(PK)
  resetReaderHistoryBackendForTests()
  source?.db.close()
  target?.db.close()
})

describe('reader 快照三时点', () => {
  it('[W12 §2] 本版唯一交付档 lineage；query 注 off 按普通非法输入回退 lineage（无关闭开关）', () => {
    expect(DELIVERED_UNDO_ROLLOUT).toBe('lineage')
    expect(resolveStartupUndoRollout('').rollout).toBe('lineage')
    expect(resolveStartupUndoRollout('?undoRollout=off').rollout).toBe('lineage')
  })

  it('预写后逆写派发前导入：superseded(false)，零逆写，权威重读', async () => {
    P = 'p-reader-snapshot-preflight'
    importedSide('导入值')
    await seedHistory()
    await connectAndReconcile()
    let releasePreflush!: () => void
    const holdEcho = new Promise<void>((resolve) => { releasePreflush = () => resolve() })
    const rowAtPreflush = target.repos.annotations.findById(TOUCH)!
    registerDraftFlush(TOUCH, () => Promise.resolve('clean'), {
      paperId: P,
      prepare: () => ({
        pending: rowAtPreflush.comment,
        run: async () => {
          try {
            await reader.updateAnnotation({
              annotation: { ...rowAtPreflush, comment: '预写提交值' },
              expected: {
                workspaceId: WORKSPACE,
                paperId: P,
                annotationId: TOUCH,
                row: rowAtPreflush
              }
            })
          } catch {
            return false
          }
          await holdEcho
          return true
        },
        release: () => undefined
      })
    })
    const gen = annotationWriteGen(TOUCH)
    holdAnnotationEcho = holdEcho
    const command = undoTabOperations(P)
    await vi.waitFor(() => expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('预写提交值'))
    expect(currentReaderAuthorityEpoch()).toBe(0)
    importWithBroadcast(exportVol(source))
    await vi.waitFor(() => expect(currentReaderAuthorityEpoch()).toBeGreaterThan(0))
    await authoritativeReaderRows()
    releasePreflush()
    holdAnnotationEcho = null
    const outcome = await command
    expect(outcome).toEqual({ done: false, reason: 'busy' })
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
    const top = peekUndo(P)
    expect(isCommentEdit(top) && top.before.id === TOUCH).toBe(true)
    await authoritativeReaderRows()
    expect(annotationWriteGen(TOUCH)).toBeGreaterThan(gen)
    unregisterDraftFlush(TOUCH)
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: false, reason: 'api-failed' })
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
    expect(ipcUpdates).toBe(1)
    P = 'p-reader-snapshot'
  })

  it('命令开始前导入：触及项 CONFLICT 零写，未触及项可撤', async () => {
    importedSide('导入值')
    await seedHistory()
    await connectAndReconcile()
    const volume = exportVol(source)
    const importResult = importWithBroadcast(volume)
    expect(importResult.stats).toMatchObject({ updated: 1, skippedStale: 0 })
    await authoritativeReaderRows()
    const epochBefore = currentReaderAuthorityEpoch()
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: false, reason: 'api-failed' })
    expect(currentReaderAuthorityEpoch()).toBe(epochBefore)
    expect(ipcUpdates).toBe(1)
    expect(serviceCommits).toBe(0)
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
    expect(peekUndo(P)).not.toBeNull()
    await expect(undoTabOperations(PK)).resolves.toMatchObject({
      done: true,
      apply: { type: 'upsert', annotation: expect.objectContaining({ id: KEEP, comment: '未触及撤销值' }) }
    })
    expect(ipcUpdates).toBe(2)
    expect(target.repos.annotations.findById(KEEP)?.comment).toBe('未触及撤销值')
  })

  it('main 提交后回显前导入：superseded(true)，陈旧回显不应用，再执行 CONFLICT', async () => {
    importedSide('导入值')
    await seedHistory()
    await connectAndReconcile()
    let releaseWrite!: () => void
    holdAnnotationEcho = new Promise<void>((resolve) => { releaseWrite = resolve })
    const command = undoTabOperations(P)
    await turns(8)
    expect(ipcUpdates).toBe(1)
    await vi.waitFor(() => {
      expect(readerApi.updateAnnotation).toHaveBeenCalledTimes(1)
      expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('撤销目标')
    })
    importWithBroadcast(exportVol(source))
    await authoritativeReaderRows()
    releaseWrite()
    const outcome = await command
    expect(outcome).toEqual({ done: false, reason: 'busy' })
    expect(useReaderStore.getState().tabs[P]?.annotations.find((a) => a.id === TOUCH)?.comment).toBe('导入值')
    expect(ipcUpdates).toBe(1)
    const top = peekUndo(P)
    expect(isCommentEdit(top) && top.before.id === TOUCH).toBe(true)
    await expect(undoTabOperations(P)).resolves.toMatchObject({ done: false, reason: 'api-failed' })
    expect(ipcUpdates).toBe(2)
    expect(serviceCommits).toBe(1)
    expect(target.repos.annotations.findById(TOUCH)?.comment).toBe('导入值')
  })

  it('导入采纳后旧 idle 定时器零提交，显式保存可用导入值重试', async () => {
    const state = await setupSignedNotes('p-signed-timer')
    await state.load(P)
    const gate = deferred<void>()
    const receipts: Array<{ content: string; expected: string | undefined }> = []
    notesApi.save = async (request: { paperId: string; contentMd: string; expected?: { row?: { contentMd?: string } } }) => {
      const row = await notes.save(request as Parameters<typeof notes.save>[0])
      receipts.push({ content: row.contentMd, expected: request.expected?.row?.contentMd })
      if (receipts.length === 1) await gate.promise
      return { ok: true as const, data: row }
    }
    state.edit(P, { contentMd: 'first' })
    const ordinary = state.persistNow(P)
    await vi.waitFor(() => expect(receipts).toHaveLength(1))
    state.edit(P, { contentMd: 'local-pending' })
    gate.release()
    await ordinary

    importWithBroadcast(exportVol(source))
    await authoritativeReaderRows()
    await vi.waitFor(() => expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      pending: true,
      saveFailed: true,
      structureConflict: true,
      contentMd: 'local-pending'
    }))
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('imported')

    const receiptsAtImport = receipts.length
    await new Promise((resolve) => setTimeout(resolve, IDLE_FLUSH_MS + 180))
    expect(receipts).toHaveLength(receiptsAtImport)
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('imported')
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      pending: true,
      structureConflict: true,
      contentMd: 'local-pending'
    })

    await state.saveNow(P)
    expect(receipts).toHaveLength(receiptsAtImport + 1)
    expect(receipts.at(-1)).toEqual({ content: 'local-pending', expected: 'imported' })
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('local-pending')
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      pending: false,
      structureConflict: false,
      contentMd: 'local-pending'
    })
    P = 'p-reader-snapshot'
  })

  it('导入采纳后旧普通总评读不得覆盖界面', async () => {
    const state = await setupSignedNotes('p-signed-ordinary')
    const originalNote = await notes.get({ paperId: P })
    expect(originalNote?.contentMd).toBe('original')
    const ordinaryNote = deferred<{ ok: true; data: unknown }>()
    let ordinaryReadCaptured = false
    const ordinaryGet = vi.fn(async (request: { paperId: string }) => {
      if (request.paperId === P && !ordinaryReadCaptured) {
        ordinaryReadCaptured = true
        return ordinaryNote.promise
      }
      return { ok: true as const, data: await notes.get(request) }
    })
    notesApi.get = ordinaryGet
    const ordinary = state.load(P)
    await vi.waitFor(() => expect(notesApi.get).toHaveBeenCalledTimes(1))

    importWithBroadcast(exportVol(source))
    await authoritativeReaderRows()
    await vi.waitFor(() => {
      expect(ordinaryGet.mock.calls.filter(([request]) => request.paperId === P)).toHaveLength(2)
      expect(useNotesStore.getState().noteByPaper[P]?.contentMd).toBe('imported')
    })

    ordinaryNote.release({ ok: true as const, data: originalNote })
    await ordinary
    expect(useNotesStore.getState().noteByPaper[P]?.contentMd).toBe('imported')
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('imported')
    P = 'p-reader-snapshot'
  })

  it('快照删除总评后，显式保存用缺行基线创建新总评', async () => {
    const state = await setupSignedNotes('p-signed-delete')
    await state.load(P)
    const original = target.repos.notes.findByPaper(P)!
    recordNoteAuthorityEcho(original)
    source.db.prepare('UPDATE notes SET updated_at = ? WHERE paper_id = ?').run(BASE_AT, P)
    source.db.prepare('DELETE FROM notes WHERE paper_id = ?').run(P)
    notesApi.save = vi.fn(async (request) => ({ ok: true as const, data: await notes.save(request as Parameters<typeof notes.save>[0]) }))
    expect(importWithBroadcast(exportVol(source))).toMatchObject({ outcome: 'applied', stats: { deleted: 1 } })
    await vi.waitFor(() => expect(useNotesStore.getState().noteByPaper[P]?.contentMd).toBe(''))
    expect(target.repos.notes.findByPaper(P)).toBeNull()
    expect(state.historyCommandContext(P, 'undo')?.expectedRow).toEqual(original)
    state.edit(P, { contentMd: 'new note' })
    await state.saveNow(P)

    expect(notesApi.save).toHaveBeenCalledWith(expect.objectContaining({ expected: expect.objectContaining({ row: null }) }))
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('new note')
  })

  it('导入前已在队列里的旧写在进入 IPC 前停止', async () => {
    const state = await setupSignedNotes('p-signed-queued')
    await state.load(P)
    source.db.prepare('UPDATE notes SET content_md = ? WHERE paper_id = ?').run('original', P)
    const lane = deferred<void>()
    void enqueueTabTask(P, () => lane.promise)
    notesApi.save = vi.fn(async (request) => ({ ok: true as const, data: await notes.save(request as Parameters<typeof notes.save>[0]) }))
    state.edit(P, { contentMd: 'old queue' })
    const queued = state.persistNow(P)

    importWithBroadcast(exportVol(source))
    try {
      await vi.waitFor(() => expect(useNotesStore.getState().noteByPaper[P]?.structureConflict).toBe(true))
    } finally {
      lane.release()
      await expect(queued).resolves.toBe(false)
    }
    expect(notesApi.save).not.toHaveBeenCalled()
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('original')
  })

  it('权威读失败时显式保存零写，后续实际读取成功才可重试', async () => {
    const state = await setupSignedNotes('p-signed-read-failure')
    await state.load(P)
    source.db.prepare('UPDATE notes SET content_md = ? WHERE paper_id = ?').run('original', P)
    const getNote = notesApi.get
    notesApi.get = vi.fn(async (request) => {
      if (request.paperId === P) throw new Error('权威读取失败')
      return getNote(request)
    })
    notesApi.save = vi.fn(async (request) => ({ ok: true as const, data: await notes.save(request as Parameters<typeof notes.save>[0]) }))
    state.edit(P, { contentMd: 'keep draft' })

    importWithBroadcast(exportVol(source))
    await vi.waitFor(() => expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ pending: true, saveFailed: true, structureConflict: true }))
    await state.saveNow(P)
    expect(notesApi.save).not.toHaveBeenCalled()
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('original')
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ contentMd: 'keep draft', pending: true, structureConflict: true })

    notesApi.get = getNote
    await state.load(P)
    await state.saveNow(P)
    expect(notesApi.save).toHaveBeenCalledTimes(1)
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('keep draft')
  })
})
