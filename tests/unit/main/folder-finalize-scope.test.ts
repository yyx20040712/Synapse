import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { TopicHistoryFinalizeRequest } from '../../../src/shared/history/topic-contract'
import { createPeerHistory, insertPeerHistory } from '../../utils/settled-history-fixture'
import { makeWriteHarness, type WriteHarness } from './folder-write-fixtures'

let h: WriteHarness
let source: FolderContext
let other: string
const snapshot = () => h.coordinator.getSnapshot(h.gen())

beforeEach(async () => {
  h = makeWriteHarness()
  const folder = h.makeFolder('甲')
  other = h.makeFolder('乙').id
  h.insertPaper('a', folder.id)
  h.insertPaper('b', folder.id)
  h.attach()
  source = await h.install(folder.id)
})

afterEach(() => {
  vi.restoreAllMocks()
  h.db.close()
})

function request(): TopicHistoryFinalizeRequest {
  const requestId = h.nextId()
  if (requestId > 1) expect(h.coordinator.acknowledgeThrough(h.gen(), requestId - 1)).toBe(true)
  return { requestId, source: { ...source }, finalize: { kind: 'finalize-folder', expectedHistoryVersion: snapshot().version } }
}

/** 观察发布只到本次定稿返回，恢复归属后的重挂另算。 */
async function expectRefusal(req: TopicHistoryFinalizeRequest, afterSubmit?: () => void): Promise<void> {
  const before = snapshot()
  const publish = vi.fn()
  const subscription = h.coordinator.subscribe(h.gen(), publish)
  try {
    const result = h.submit(req)
    afterSubmit?.()
    const response = await result
    const ledger = h.coordinator.queryRequest(h.gen(), req.requestId)
    expect({ status: response.status, ledger: ledger.status, published: publish.mock.calls.length, version: snapshot().version })
      .toEqual({ status: 'rejected', ledger: 'rejected', published: 0, version: before.version })
    expect(snapshot()).toEqual(before)
    expect((await h.submit(req)).status).toBe('rejected')
    expect(h.coordinator.acknowledgeThrough(h.gen(), req.requestId)).toBe(true)
  } finally {
    subscription.unsubscribe()
  }
}

it('同夹重选不改序号，但已失效的原切夹序号不能用于定稿', async () => {
  const req = request()
  const second = await h.scope.handle({ kind: 'select', expected: source, targetFolderId: other })
  const back = await h.scope.handle({ kind: 'select', expected: second, targetFolderId: source.folderId })
  expect(back.folderEpoch).toBe(source.folderEpoch + 2)
  await expectRefusal(req)
})

it('定稿登记时冻结原范围，同号换来源不共享成功', async () => {
  const req = request()
  const original = structuredClone(req)
  const pending = h.submit(req)
  req.source = { ...source, folderId: other }
  expect((await pending).status).toBe('committed')
  expect((await h.submit(original)).status).toBe('committed')
  expect((await h.submit(req)).status).toBe('rejected')
  expect(snapshot().version).toBe(1)
})

it.each(['撤销侧非顶项', '只剩重做', '归属读取失败'])('队列执行时核实%s，拒绝不清历史、不改总评原行', async (scenario) => {
  const first = await h.submitNoteSave('a', '原文')
  expect(first.status).toBe('committed')
  if (scenario === '只剩重做') expect((await h.submitUndo(first.settledUnit!.unitId, 1)).status).toBe('committed')
  if (scenario === '撤销侧非顶项') expect((await h.submitNoteSave('b', '另一篇')).status).toBe('committed')
  const row = h.repos.notes.findByPaper('a')
  const req = request()
  await expectRefusal(req, () => {
    expect(h.coordinator.queryRequest(h.gen(), req.requestId).status).toBe('accepted')
    if (scenario === '归属读取失败') vi.spyOn(h.repos.papers, 'folderIdOf').mockImplementation(() => { throw new Error('读失败') })
    else h.movePaper('a', other)
  })
  expect(h.repos.notes.findByPaper('a')).toEqual(row)
})

it('只有异夹的可重挂资格时不清除；恢复归属后原锚仍能重挂', async () => {
  const row = h.annotationRow('a', '原文')
  const saved = await h.submitCommentSave('a', row, '修改')
  const relatedUnitId = saved.settledUnit!.unitId
  const removed = await h.submitReconcileAnnotation('a', {
    relatedUnitId, annotationId: row.id, source: 'local-undo', expectedHistoryVersion: 1,
    actualEndRow: h.repos.annotations.update({ ...row, comment: '原文' })!
  })
  const anchor = removed.reconcile?.removedAnchor
  const unit = removed.reconcile?.removedUnit
  if (!anchor || !unit) throw new Error('未取得可重挂的原件')
  expect(h.coordinator.readFolderHistory(source)).toMatchObject({ hasHistory: false, hasRecoverableRemount: true })
  await expectRefusal(request(), () => h.movePaper('a', other))
  h.movePaper('a', source.folderId)
  const remount = await h.submitReconcileAnnotation('a', {
    relatedUnitId, annotationId: row.id, source: 'local-redo', expectedHistoryVersion: 2,
    actualEndRow: h.repos.annotations.update({ ...row, comment: '修改' })!, remount: { anchor, unit }
  })
  expect(remount.status).toBe('committed')
  expect(snapshot().past.map(u => u.unitId)).toEqual([relatedUnitId])
})

// V02b：各夹按自己的来源真实写，混合存量只由夹具构造，不开放异夹业务写。
it('撤销侧有本夹总评、重做侧有旁夹图时，两侧及业务行都保留', async () => {
  expect((await h.submitNoteSave('a', '保留')).status).toBe('committed')
  const peer = createPeerHistory(h.repos, source.workspaceId, other)
  await peer.forward({
    unitId: 'peer-graph', domain: 'lineage', scopeId: [other], command: 'floating-note-add',
    forward: { kind: 'floating-note-add', workspaceId: source.workspaceId, folderId: other, noteId: 'peer', content: '乙', x: 0.1, y: 0.2 },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }, 'peer-instance')
  await peer.undo()
  insertPeerHistory(h.coordinator, h.gen(), peer)
  expect(snapshot().future.map(u => u.unitId)).toEqual(['peer-graph'])
  await expectRefusal(request())
  expect(h.repos.notes.findByPaper('a')?.contentMd).toBe('保留')
  expect(h.repos.lineageHistory.getFloatingNote('peer')).toBeNull()
})
