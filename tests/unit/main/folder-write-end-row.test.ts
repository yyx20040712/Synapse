// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { TopicHistoryReconcileRequest } from '../../../src/shared/history/topic-contract'
import type { Note } from '../../../src/shared/models/note'
import { makeWriteHarness, type WriteHarness } from './folder-write-fixtures'

describe('局部和解只认原对象的实库端态', () => {
  const paperId = 'paper-a'
  let h: WriteHarness
  let source: FolderContext
  beforeEach(async () => {
    h = makeWriteHarness()
    h.attach()
    const folder = h.makeFolder('A')
    h.insertPaper(paperId, folder.id)
    source = await h.install(folder.id)
  })
  afterEach(() => { h.db.close() })

  function noteRequest(relatedUnitId: string, row: Note, version: number): TopicHistoryReconcileRequest {
    return {
      requestId: h.nextId(), originInstance: 'tab-1', source,
      reconcile: {
        kind: 'text-local-reconcile', workspaceId: source.workspaceId, paperId,
        noteId: row.id, relatedUnitId, source: 'local-undo', actualEndRow: row,
        expectedHistoryVersion: version
      }
    }
  }

  it('总评声明已撤至空行，库内仍有正文：不移栈；真实撤回后同 ID 可移除，复领不重判', async () => {
    const saved = await h.submitNoteSave(paperId, 'A')
    const id = saved.settledUnit!.unitId
    const note = h.repos.notes.findByPaper(paperId)!
    const rejected = await h.submit(noteRequest(id, { ...note, contentMd: '' }, 1))
    expect(rejected).toMatchObject({ status: 'rejected', reason: 'reconcile-unit-payload-conflict' })
    expect(h.repos.notes.findByPaper(paperId)).toEqual(note)
    expect(h.coordinator.getSnapshot(h.gen()).past.map(unit => unit.unitId)).toEqual([id])
    const blank = h.repos.notes.upsert({ paperId, contentMd: '' })
    expect(blank.id).toBe(note.id)
    const request = noteRequest(id, blank, 1)
    const removed = await h.submit(request)
    expect(removed.reconcile?.outcome).toBe('removed')
    h.repos.notes.upsert({ paperId, contentMd: 'B' })
    expect((await h.submit(request)).reconcile).toEqual(removed.reconcile)
    expect(h.coordinator.getSnapshot(h.gen()).version).toBe(2)
    expect(h.repos.notes.findByPaper(paperId)?.contentMd).toBe('B')
  })

  it('事务内判读原行，读事务未成功结束不移栈，后续仍能按原版本结算', async () => {
    const saved = await h.submitNoteSave(paperId, 'A')
    const id = saved.settledUnit!.unitId
    const blank = h.repos.notes.upsert({ paperId, contentMd: '' })
    const read = h.repos.notes.findByPaper
    let readInTransaction = false
    vi.spyOn(h.repos.notes, 'findByPaper').mockImplementation(key => {
      readInTransaction = h.db.inTransaction
      return read(key)
    })
    vi.spyOn(h.repos, 'withTransaction').mockImplementationOnce(fn => h.db.transaction(() => {
      fn()
      throw new Error('本次读事务未成功结束')
    })())
    const failed = await h.submit(noteRequest(id, blank, 1))
    expect(readInTransaction).toBe(true)
    expect(failed.status).toBe('failed')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map(unit => unit.unitId)).toEqual([id])
    expect((await h.submit(noteRequest(id, blank, 1))).reconcile?.outcome).toBe('removed')
    expect(h.repos.notes.findByPaper(paperId)).toEqual(blank)
  })

  it('总评局部改指不接受另一修订的正文；仅更新时间不同按实库行改指', async () => {
    const saved = await h.submitNoteSave(paperId, 'ABC')
    const id = saved.settledUnit!.unitId
    const row = h.repos.notes.upsert({ paperId, contentMd: 'AB' })
    const old = await h.submit(noteRequest(id, { ...row, contentMd: 'A' }, 1))
    expect(old.status).toBe('rejected')
    expect(h.coordinator.getSnapshot(h.gen()).version).toBe(1)
    const repointed = await h.submit(noteRequest(id, { ...row, updatedAt: '2025-01-01T00:00:00.000Z' }, 1))
    expect(repointed.reconcile?.outcome).toBe('repointed')
    expect(repointed.reconcile?.repointedUnit?.forward).toMatchObject({ after: row })
    expect(h.repos.notes.findByPaper(paperId)).toEqual(row)
  })

  it('批注正文相同但颜色已变：拒绝旧指纹，不以当前行代替旧回执改指', async () => {
    const a = h.annotationRow(paperId, 'A')
    const saved = await h.submitCommentSave(paperId, a, 'B')
    const id = saved.settledUnit!.unitId
    const changed = h.repos.annotations.update({ ...a, color: 'blue' })
    expect(changed?.color).toBe('blue')
    const rejected = await h.submitReconcileAnnotation(paperId, {
      annotationId: a.id, relatedUnitId: id, source: 'local-undo', actualEndRow: a, expectedHistoryVersion: 1
    })
    expect(rejected).toMatchObject({ status: 'rejected', reason: 'reconcile-unit-payload-conflict' })
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map(unit => unit.unitId)).toEqual([id])
    expect(snapshot.future).toEqual([])
    expect(h.repos.annotations.findById(a.id)).toEqual(changed)
  })

  it('批注重做声明后值但实库仍为前值：原锚不消费，真实写回后才允许重挂', async () => {
    const a = h.annotationRow(paperId, 'A')
    const saved = await h.submitCommentSave(paperId, a, 'B')
    const id = saved.settledUnit!.unitId
    const b = h.repos.annotations.findById(a.id)!
    const undone = h.repos.annotations.update(a)!
    const removed = await h.submitReconcileAnnotation(paperId, {
      annotationId: a.id, relatedUnitId: id, source: 'local-undo', actualEndRow: undone, expectedHistoryVersion: 1
    })
    expect(removed.reconcile?.outcome).toBe('removed')
    const remount = { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    const redo = () => h.submitReconcileAnnotation(paperId, {
      annotationId: a.id, relatedUnitId: id, source: 'local-redo', actualEndRow: b, expectedHistoryVersion: 2, remount
    })
    expect(await redo()).toMatchObject({ status: 'rejected', reason: 'reconcile-remount-state-conflict' })
    expect(h.coordinator.getSnapshot(h.gen()).version).toBe(2)
    expect(h.coordinator.getSnapshot(h.gen()).past).toEqual([])
    expect(h.repos.annotations.findById(a.id)).toEqual(undone)
    h.repos.annotations.update(b)
    expect((await redo()).reconcile?.outcome).toBe('remounted')
    expect(h.coordinator.getSnapshot(h.gen()).past.map(unit => unit.unitId)).toEqual([id])
  })
})
