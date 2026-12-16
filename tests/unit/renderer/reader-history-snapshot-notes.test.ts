// @vitest-environment jsdom
/**
 * [W12-E2 01 批中性拆件] reader 快照三时点的 notes 行为格——原
 * reader-history-snapshot.test.ts :354–499 五格整体迁驻（断言逐字未改；仅
 * `P = …`/`holdAnnotationEcho = …` 直赋位点改经世界件 setter）。共享世界
 * （api 桩/双库/服务/订阅桥/前后钩子）见 reader-snapshot-world.ts——本件
 * 先于被测模块 import 世界件（api-client-mock 注册顺序契约）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  authoritativeReaderRows,
  BASE_AT,
  deferred,
  importWithBroadcast,
  notes,
  notesApi,
  P,
  resetWorldForTest,
  setPaperId,
  setupSignedNotes,
  source,
  target,
  teardownWorldForTest
} from './reader-snapshot-world'
import { recordNoteAuthorityEcho } from '../../../src/renderer/features/notes/notes-authority'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { enqueueTabTask } from '../../../src/renderer/shared/tab-write-lane'
import { exportVol } from '../../utils/snapshot-lineage-sides'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

beforeEach(() => {
  resetWorldForTest()
})

afterEach(() => {
  teardownWorldForTest()
})

describe('reader 快照三时点 —— notes 行为（01 拆件迁驻，断言未改）', () => {
  it('导入采纳后旧 idle 定时器零提交，显式保存可用导入值重试', async () => {
    const state = await setupSignedNotes('p-signed-timer')
    await state.load(P)
    const gate = deferred<void>()
    // [W12-E2 02b] 正向写唯一路由=topic：首写观察=paper-note-save 提交载荷（扁平
    // contentMd＋expectedRow——§5.2「首笔 paper-note-save 预期 original」原 schema），
    // 首笔 committed 前扣住返回（旧回执不覆盖新输入语义不变）；notesApi.save 不承载正向写
    const submits: Array<{ contentMd?: string; expectedRow?: unknown }> = []
    const bridge = window.apiHistoryIsolation!
    const real = bridge.submit.bind(bridge)
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string; expectedRow?: unknown } } }).unit
      if (unit?.command === 'paper-note-save') {
        submits.push({ contentMd: unit.forward?.contentMd, expectedRow: unit.forward?.expectedRow })
        if (submits.length === 1) await gate.promise
      }
      return real(req)
    }
    state.edit(P, { contentMd: 'first' })
    const ordinary = state.persistNow(P)
    await vi.waitFor(() => expect(submits).toHaveLength(1))
    expect(submits[0]?.contentMd).toBe('first')
    expect(submits[0]?.expectedRow).toEqual(target.repos.notes.findByPaper(P))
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

    const submitsAtImport = submits.length
    await new Promise((resolve) => setTimeout(resolve, IDLE_FLUSH_MS + 180))
    expect(submits).toHaveLength(submitsAtImport)
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('imported')
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      pending: true,
      structureConflict: true,
      contentMd: 'local-pending'
    })

    const importedRow = target.repos.notes.findByPaper(P)
    await state.saveNow(P)
    expect(submits).toHaveLength(submitsAtImport + 1)
    // 重试按导入后的真实权威行核账（expectedRow=imported 行），内容=local-pending
    expect(submits.at(-1)?.contentMd).toBe('local-pending')
    expect(submits.at(-1)?.expectedRow).toEqual(importedRow)
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('local-pending')
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({
      pending: false,
      structureConflict: false,
      contentMd: 'local-pending'
    })
    setPaperId('p-reader-snapshot')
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
    setPaperId('p-reader-snapshot')
  })

  it('快照删除总评后，显式保存用缺行基线创建新总评', async () => {
    const state = await setupSignedNotes('p-signed-delete')
    await state.load(P)
    const original = target.repos.notes.findByPaper(P)!
    recordNoteAuthorityEcho(original)
    source.db.prepare('UPDATE notes SET updated_at = ? WHERE paper_id = ?').run(BASE_AT, P)
    source.db.prepare('DELETE FROM notes WHERE paper_id = ?').run(P)
    expect(importWithBroadcast(exportVol(source))).toMatchObject({ outcome: 'applied', stats: { deleted: 1 } })
    await vi.waitFor(() => expect(useNotesStore.getState().noteByPaper[P]?.contentMd).toBe(''))
    expect(target.repos.notes.findByPaper(P)).toBeNull()
    expect(state.historyCommandContext(P, 'undo')?.expectedRow).toEqual(original)
    // [W12-E2 02b] 显式保存走 topic 正向——新提交携显式 expectedRow=null（缺行基线）
    const forwards: Array<{ contentMd?: string; expectedRow?: unknown }> = []
    const bridge = window.apiHistoryIsolation!
    const real = bridge.submit.bind(bridge)
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string; expectedRow?: unknown } } }).unit
      if (unit?.command === 'paper-note-save' && unit.forward !== undefined) forwards.push(unit.forward)
      return real(req)
    }
    state.edit(P, { contentMd: 'new note' })
    await state.saveNow(P)

    expect(forwards).toHaveLength(1)
    expect(forwards[0]?.expectedRow).toBeNull()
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
    // [W12-E2 02b] 零写观察=topic 提交零到达（正向写唯一路由；notesApi.save 不承载正向写）
    const submits: unknown[] = []
    const bridge = window.apiHistoryIsolation!
    const real = bridge.submit.bind(bridge)
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string } }).unit
      if (unit?.command === 'paper-note-save') submits.push(unit)
      return real(req)
    }
    state.edit(P, { contentMd: 'keep draft' })

    importWithBroadcast(exportVol(source))
    await vi.waitFor(() => expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ pending: true, saveFailed: true, structureConflict: true }))
    await state.saveNow(P)
    expect(submits).toHaveLength(0)
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('original')
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ contentMd: 'keep draft', pending: true, structureConflict: true })

    notesApi.get = getNote
    await state.load(P)
    await state.saveNow(P)
    expect(submits).toHaveLength(1)
    expect(target.repos.notes.findByPaper(P)?.contentMd).toBe('keep draft')
  })
})
