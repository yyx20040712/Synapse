// @vitest-environment node
/**
 * [T6.3-B] 主端写前来源核（正向/逆向）：真实 SQLite+协调器+真实 reader 适配器
 * +真实 ActiveFolderScope。入口（既有账本→H→锁→登记冻结→同步核 C）、领域接纳
 * 前/admit 后/最外事务 execute 前四点核 C、整栈归属（b-review：双侧+有效资格
 * ——正向 pushForward 清 future、容量裁决摘资格，不得清掉或挤出异夹有效工
 * 作）、声明/选中单元归属、载荷、截止与逆向原顶 sourceInstance 等值；拒绝零
 * 库写、零双侧、零版本/资格/发布副作用；本夹合法正向不被工作事实误拦。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { replaceStoredAnchor } from '../../utils/annotation-parts'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { makeWriteHarness, WS, type WriteHarness } from './folder-write-fixtures'

describe('写前来源核（真实仓储矩阵）', () => {
  let h: WriteHarness
  beforeEach(() => {
    h = makeWriteHarness()
    h.attach()
  })
  afterEach(() => {
    h.db.close()
  })

  it('缺来源正向：入口登记可确认拒绝终态，零库写零栈，同号同载荷复用原终态', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const pending = h.submitCommentSave('p-a', row, 'B', { source: undefined })
    await expect(pending).resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
    // 零库写：批注正文原样；零双侧零版本
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('A')
    expect(h.coordinator.getSnapshot(h.gen())).toMatchObject({ version: 0, past: [], future: [] })
    // 拒绝已登记：同号同载荷重试返回同一终态（可确认拒绝）
    const same = h.last.request as TopicHistoryRequest
    await expect(h.submit(same)).resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
  })

  it('缺原实例正向/逆向：入口拒绝（主端新号拒缺 originInstance，不限和解）', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    await expect(h.submitCommentSave('p-a', row, 'B', { originInstance: undefined }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
    const saved = await h.submitCommentSave('p-a', row, 'B')
    expect(saved.status).toBe('committed')
    await expect(h.submitUndo(saved.settledUnit!.unitId, 1, { originInstance: undefined }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('B')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([saved.settledUnit!.unitId])
  })

  it('生产缺 requireCurrent 端口：携带来源仍拒绝（缺失必须拒）', async () => {
    const missing = makeWriteHarness({ injectPorts: false })
    missing.attach()
    try {
      // 主图装范围（不触发异夹事实读口——本用例只证端口缺失拒绝）
      missing.insertPaper('p-a', MAIN_GRAPH_ID)
      await missing.install(null)
      const row = missing.annotationRow('p-a', 'A')
      await expect(missing.submitCommentSave('p-a', row, 'B'))
        .resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
      expect(missing.repos.annotations.findById(row.id)?.comment).toBe('A')
    } finally {
      missing.db.close()
    }
  })

  it('缺来源逆向与和解（和解并缺 originInstance）：入口拒绝零写', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B')
    expect(saved.status).toBe('committed')
    const unit = saved.settledUnit
    await expect(h.submitUndo(unit!.unitId, 1, { source: undefined }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
    const undoneRow = { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undoneRow)
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: unit!.unitId, source: 'local-undo',
      actualEndRow: undoneRow, expectedHistoryVersion: 1, envelopeSource: undefined
    })).resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: unit!.unitId, source: 'local-undo',
      actualEndRow: undoneRow, expectedHistoryVersion: 1, originInstance: undefined
    })).resolves.toMatchObject({ status: 'rejected', reason: 'source-missing' })
    // 零副作用：逆向未执行、和解未移栈
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([unit!.unitId])
    expect(snapshot.future).toEqual([])
  })

  it('原号换来源：载荷冲突 unrecorded，原终态不变；旧号复领 request-reclaimed', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B')
    expect(saved.status).toBe('committed')
    const original = h.last.request as TopicHistoryRequest
    const originalSource = (original as { source?: FolderContext }).source!
    const forged = { ...original, source: { ...originalSource, folderEpoch: 99 } }
    const forgedResponse = await h.submit(forged as TopicHistoryRequest)
    expect(forgedResponse).toMatchObject({
      status: 'rejected', reason: 'request-payload-conflict', unrecorded: true
    })
    // 原账不变：原号原载荷仍复用已提交终态
    await expect(h.submit(original)).resolves.toMatchObject({ status: 'committed' })
    // 旧号复领：确认回收后按 H 门拒绝
    expect(h.coordinator.acknowledgeThrough(h.gen(), original.requestId)).toBe(true)
    await expect(h.submit(original)).resolves.toMatchObject({
      status: 'stale', reason: 'request-reclaimed'
    })
  })

  it('甲→乙→甲旧序号、错代与越界夹来源：入口可确认拒绝，零写', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    const cMain = await h.scope.handle({ kind: 'resolve', workspaceId: WS })
    const cA1 = await h.scope.handle({ kind: 'select', expected: cMain, targetFolderId: folderA.id })
    const cB = await h.scope.handle({ kind: 'select', expected: cA1, targetFolderId: folderB.id })
    const cA3 = await h.scope.handle({ kind: 'select', expected: cB, targetFolderId: folderA.id })
    expect(cA3).toMatchObject({ folderId: folderA.id, folderEpoch: 3 })
    const row = h.annotationRow('p-a', 'A')
    // 甲乙甲：首次进入甲（epoch 1）的旧序号 C 不可复用——回甲后序号已 3
    await expect(h.submitCommentSave('p-a', row, 'B', { source: cA1 }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    // 错代来源
    const staleGen = h.C(folderA.id, { generation: 'gen-old' })
    await expect(h.submitCommentSave('p-a', row, 'B', { source: staleGen }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    // 越界夹来源（已核实范围是甲）
    const foreign = h.C(folderB.id)
    await expect(h.submitCommentSave('p-a', row, 'B', { source: foreign }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(0)
    expect(snapshot.past).toEqual([])
    expect(snapshot.future).toEqual([])
    // 拒绝已登记成终态：同号同载荷复用
    const rejected = h.last.request as TopicHistoryRequest
    await expect(h.submit(rejected)).resolves.toMatchObject({
      status: 'rejected', reason: 'source-scope-conflict'
    })
  })

  it('异夹篇正向与移动后的逆向：领域接纳前归属核拒绝，零业务写零移栈', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    h.insertPaper('p-b', folderB.id)
    const inA = await h.install(folderA.id)
    // 异夹篇的正向声明单元（载荷篇在乙夹）：start 门归属核拒绝
    const rowB = h.annotationRow('p-b', 'B')
    await expect(h.submitCommentSave('p-b', rowB, 'B2', { source: inA }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    expect(h.repos.annotations.findById(rowB.id)?.comment).toBe('B')
    // 本夹提交一篇后把篇移到乙夹：逆向实顶归属核拒绝、栈与库原样
    const rowA = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', rowA, 'A2')
    expect(saved.status).toBe('committed')
    h.movePaper('p-a', folderB.id)
    await expect(h.submitUndo(saved.settledUnit!.unitId, 1))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    expect(h.repos.annotations.findById(rowA.id)?.comment).toBe('A2')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([saved.settledUnit!.unitId])
    expect(snapshot.future).toEqual([])
  })

  it('载荷课题造假：start 门一致性核拒绝，零写', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    const inA = await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const request: TopicHistoryRequest = {
      requestId: h.nextId(),
      originInstance: 'tab-1',
      source: inA,
      unit: {
        unitId: 'fake-ws', domain: 'reader', scopeId: ['p-a'], command: 'annotation-comment-save',
        forward: {
          kind: 'annotation-comment-save', workspaceId: '乙', paperId: 'p-a',
          annotationId: row.id, before: row, after: { ...row, comment: 'B' }
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    await expect(h.submit(request)).resolves.toMatchObject({
      status: 'rejected', reason: 'source-scope-conflict'
    })
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('A')
  })

  it('admit 期间夹变化：admit 后复核拒绝，真实适配器零执行', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const pending = h.submitCommentSave('p-a', row, 'B')
    const rid = (h.last.request as TopicHistoryRequest).requestId
    h.gate.hold(rid)
    h.movePaper('p-a', folderB.id)
    h.gate.release(rid)
    await expect(pending).resolves.toMatchObject({
      status: 'rejected', reason: 'source-scope-conflict'
    })
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('A')
    expect(h.coordinator.getSnapshot(h.gen())).toMatchObject({ version: 0, past: [], future: [] })
  })

  it('事务内移夹：结算面再核中止事务，业务写与移夹全部回滚零残留', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    h.gate.beforeExecute = () => {
      h.repos.papers.setFolderId('p-a', folderB.id)
    }
    try {
      await expect(h.submitCommentSave('p-a', row, 'B'))
        .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    } finally {
      h.gate.beforeExecute = undefined
    }
    // TopicTransactionAbort：批注写与事务内移夹全部回滚
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('A')
    expect(h.repos.papers.folderIdOf('p-a')).toBe(folderA.id)
    expect(h.coordinator.getSnapshot(h.gen())).toMatchObject({ version: 0, past: [], future: [] })
  })

  it('异夹 future 混入：本夹合法正向拒绝且零写零变（可合法写入同夹后仅夹具库改归属）', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    h.insertPaper('p-b', folderA.id)
    await h.install(folderA.id)
    const rowA = h.annotationRow('p-a', 'A')
    const saved1 = await h.submitCommentSave('p-a', rowA, 'B1')
    const rowB = h.annotationRow('p-b', 'B')
    const saved2 = await h.submitCommentSave('p-b', rowB, 'B2')
    // 合法逆向把 u2 挪进 future（本夹路径照常）
    const undo2 = await h.submitUndo(saved2.settledUnit!.unitId, 2)
    expect(undo2).toMatchObject({ status: 'committed' })
    // 仅夹具库改归属：乙夹篇漂移（正式版本由移动/删除的结构检查负责，此处
    // 造混入态验证写前整栈核）
    h.movePaper('p-b', folderB.id)
    // 本夹合法正向（p-a 仍在甲夹）：pushForward 会清 future——拒绝且零写
    const rowA2 = h.annotationRow('p-a', 'A2')
    await expect(h.submitCommentSave('p-a', rowA2, 'C'))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    expect(h.repos.annotations.findById(rowA2.id)?.comment).toBe('A2')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(3)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([saved1.settledUnit!.unitId])
    expect(snapshot.future.map((u) => u.unitId)).toEqual([saved2.settledUnit!.unitId])
  })

  it('异夹有效资格混入：本夹合法正向拒绝且零写零变（资格链归属核）', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    h.insertPaper('p-b', folderA.id)
    await h.install(folderA.id)
    const rowA = h.annotationRow('p-a', 'A')
    const saved1 = await h.submitCommentSave('p-a', rowA, 'B1')
    const undoneA = { ...rowA, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undoneA)
    const removed1 = await h.submitReconcileAnnotation('p-a', {
      annotationId: rowA.id, relatedUnitId: saved1.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undoneA, expectedHistoryVersion: 1
    })
    expect(removed1.reconcile?.outcome).toBe('removed')
    const rowB = h.annotationRow('p-b', 'B')
    const saved2 = await h.submitCommentSave('p-b', rowB, 'B2')
    const undoneB = { ...rowB, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' }
    h.repos.annotations.update(undoneB)
    const removed2 = await h.submitReconcileAnnotation('p-b', {
      annotationId: rowB.id, relatedUnitId: saved2.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undoneB, expectedHistoryVersion: 3
    })
    expect(removed2.reconcile?.outcome).toBe('removed')
    // 仅夹具库改归属：乙夹资格原件漂移
    h.movePaper('p-b', folderB.id)
    // 本夹合法正向：资格链存在异夹归属项——拒绝且零写、资格零消费
    const rowA2 = h.annotationRow('p-a', 'A2')
    await expect(h.submitCommentSave('p-a', rowA2, 'C'))
      .resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    expect(h.repos.annotations.findById(rowA2.id)?.comment).toBe('A2')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(4)
    expect(snapshot.past).toEqual([])
    expect(snapshot.future).toEqual([])
  })

  it('本夹合法正向不被工作事实误拦：有历史、有在途、有可恢复资格、publishFault 均放行', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    h.insertPaper('p-b', folderA.id)
    const inA = await h.install(folderA.id)
    const row0 = h.annotationRow('p-a', 'A')
    const saved1 = await h.submitCommentSave('p-a', row0, 'B')
    expect(saved1.status).toBe('committed')
    // 完全抵消产生可恢复重挂资格（hasRecoverableRemount=true）
    const row1 = h.repos.annotations.findById(row0.id) as Annotation
    const undone = { ...row1, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undone)
    const removed = await h.submitReconcileAnnotation('p-a', {
      annotationId: row0.id, relatedUnitId: saved1.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1
    })
    expect(removed).toMatchObject({ status: 'committed' })
    expect(removed.reconcile?.outcome).toBe('removed')
    const facts = await h.scope.readWork({ expected: inA })
    expect(facts).toMatchObject({ hasRecoverableRemount: true })
    // 在途 + 历史 + 资格并存：新的本夹合法正向（独立标注行）入口即接纳
    const rowB = h.annotationRow('p-b', 'B')
    const heldPending = h.submitCommentSave('p-b', rowB, 'B2')
    const rid = (h.last.request as TopicHistoryRequest).requestId
    h.gate.hold(rid)
    const rowC = h.annotationRow('p-b', 'B-x')
    const queuedPending = h.submitCommentSave('p-b', rowC, 'B3')
    // publishFault 置位也不拦合法正向（仅逆向被既有守卫拦）
    h.coordinator.subscribe(h.gen(), () => {
      throw new Error('listener 故障')
    })
    const rowD = h.annotationRow('p-b', 'B-y')
    const faultedPending = h.submitCommentSave('p-b', rowD, 'B4')
    h.gate.release(rid)
    await expect(heldPending).resolves.toMatchObject({ status: 'committed' })
    await expect(queuedPending).resolves.toMatchObject({ status: 'committed' })
    await expect(faultedPending).resolves.toMatchObject({ status: 'committed' })
    expect(h.repos.annotations.findById(rowB.id)?.comment).toBe('B2')
    expect(h.repos.annotations.findById(rowC.id)?.comment).toBe('B3')
    expect(h.repos.annotations.findById(rowD.id)?.comment).toBe('B4')
  })

  it('连续两撤经原 commandQueue 选真实顶/版本：来源核不破坏既有顺序', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row1 = h.annotationRow('p-a', 'A')
    const saved1 = await h.submitCommentSave('p-a', row1, 'B1')
    const row2 = h.annotationRow('p-a', 'A2')
    const saved2 = await h.submitCommentSave('p-a', row2, 'B2')
    const snapshot2 = h.coordinator.getSnapshot(h.gen())
    expect(snapshot2.version).toBe(2)
    expect(snapshot2.past.map((u) => u.unitId)).toEqual([
      saved1.settledUnit!.unitId, saved2.settledUnit!.unitId
    ])
    const undo2 = await h.submitUndo(saved2.settledUnit!.unitId, 2)
    expect(undo2).toMatchObject({ status: 'committed' })
    expect(h.coordinator.getSnapshot(h.gen())).toMatchObject({ version: 3 })
    const undo1 = await h.submitUndo(saved1.settledUnit!.unitId, 3)
    expect(undo1).toMatchObject({ status: 'committed' })
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.past).toEqual([])
    // 后撤者先重做（future 首位=最近撤销单元）
    expect(snapshot.future.map((unit) => unit.unitId)).toEqual([
      saved1.settledUnit!.unitId, saved2.settledUnit!.unitId
    ])
  })

  it('逆向原顶真实 sourceInstance 等值：错实例拒绝，原实例照常', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B', { originInstance: 'tab-1' })
    expect(saved.settledUnit?.sourceInstance).toBe('tab-1')
    await expect(h.submitUndo(saved.settledUnit!.unitId, 1, { originInstance: 'tab-2' }))
      .resolves.toMatchObject({ status: 'rejected', reason: 'history-source-instance-conflict' })
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('B')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([saved.settledUnit!.unitId])
    await expect(h.submitUndo(saved.settledUnit!.unitId, 1, { originInstance: 'tab-1' }))
      .resolves.toMatchObject({ status: 'committed' })
  })

  it('截止先于等值：已截止实例的迟到逆向按 history-instance-expired 拒绝', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row1 = h.annotationRow('p-a', 'A')
    const saved1 = await h.submitCommentSave('p-a', row1, 'B1', { originInstance: 'tab-1' })
    const row2 = h.annotationRow('p-a', 'A2')
    const saved2 = await h.submitCommentSave('p-a', row2, 'B2', { originInstance: 'tab-2' })
    const evicted = h.coordinator.evict(h.gen(), {
      kind: 'expire-scope', domain: 'reader', closedInstance: 'tab-1',
      keys: [
        { kind: 'paper', id: 'p-a' },
        { kind: 'annotation', id: row1.id },
        { kind: 'comment', id: row1.id }
      ]
    })
    expect(evicted.removedPastUnitIds).toEqual([saved1.settledUnit!.unitId])
    const versionAfterEvict = evicted.version
    // 迟到实例（tab-1 已截止）与实顶实例（tab-2）不符：截止判定先行
    const late = await h.submitUndo(saved2.settledUnit!.unitId, versionAfterEvict, {
      originInstance: 'tab-1'
    })
    expect(late).toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
    await expect(h.submitUndo(saved2.settledUnit!.unitId, versionAfterEvict, {
      originInstance: 'tab-2'
    })).resolves.toMatchObject({ status: 'committed' })
  })

  it('既有拒因不改变：逆向 expected 与实际端态不符仍按 conditional-write-conflict', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B')
    expect(saved.status).toBe('committed')
    // 本地改变端态指纹（quoteText 变化）：逆向期望端态（原 A 行）已不成立
    replaceStoredAnchor(h.db, { ...row, quoteText: '已变化', updatedAt: '2026-01-02T00:00:00.000Z' })
    await expect(h.submitUndo(saved.settledUnit!.unitId, 1))
      .resolves.toMatchObject({ status: 'rejected', reason: 'conditional-write-conflict' })
    expect(h.repos.annotations.findById(row.id)?.quoteText).toBe('已变化')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([saved.settledUnit!.unitId])
  })
})
