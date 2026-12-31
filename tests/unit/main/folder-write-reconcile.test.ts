// @vitest-environment node
/**
 * [T6.3-B] 和解命令的来源与实库端态核实：
 * commandQueue 内先核 C、原件实例（originInstance 与结算单元 sourceInstance
 * 等值）、scope/课题/篇/目标类型和 ID 归属，再走既有结算。既有拒因（版本、
 * future 侧、资格全等、原锚）与 no_change 语义全部保留，新增核拒绝零移栈零
 * 版本零资格副作用。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { Annotation } from '../../../src/shared/models/annotation'
import { makeWriteHarness, type WriteHarness } from './folder-write-fixtures'

describe('和解同源门（真实仓储矩阵）', () => {
  let h: WriteHarness
  beforeEach(() => {
    h = makeWriteHarness()
    h.attach()
  })
  afterEach(() => {
    h.db.close()
  })

  /** 提交一笔真实 comment 保存并本地逆写回前值，返回 removed 结算要素 */
  async function commitAndRemove(): Promise<{
    row: Annotation
    savedUnitId: string
    removedAnchor: { side: 'past'; predecessorUnitId: string | null }
    removedUnit: TopicHistoryUnit
    removedResponseVersion: number
  }> {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B')
    expect(saved.status).toBe('committed')
    const undone = { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undone)
    const removed = await h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: saved.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1, originInstance: 'tab-1'
    })
    expect(removed).toMatchObject({ status: 'committed' })
    expect(removed.reconcile?.outcome).toBe('removed')
    return {
      row,
      savedUnitId: saved.settledUnit!.unitId,
      removedAnchor: removed.reconcile!.removedAnchor!,
      removedUnit: removed.reconcile!.removedUnit!,
      removedResponseVersion: removed.committedVersion!
    }
  }

  it('原件实例不符：和解拒绝且零移栈零版本；原实例照常结算', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B', { originInstance: 'tab-1' })
    expect(saved.settledUnit?.sourceInstance).toBe('tab-1')
    const undone = { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undone)
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: saved.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1, originInstance: 'tab-9'
    })).resolves.toMatchObject({ status: 'rejected', reason: 'reconcile-source-instance-conflict' })
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([saved.settledUnit!.unitId])
    expect(snapshot.future).toEqual([])
    // 原实例照常完全抵消
    const removed = await h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: saved.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1, originInstance: 'tab-1'
    })
    expect(removed.reconcile?.outcome).toBe('removed')
  })

  it('目标类型与 ID 归属：annotationId/paperId/workspaceId 与原件不符按载荷冲突拒绝', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    const inA = await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B')
    const unitId = saved.settledUnit!.unitId
    const undone = { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undone)
    // 声明目标 annotationId 与原件 change.annotationId 不符
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: 'ann-fake', relatedUnitId: unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1
    })).resolves.toMatchObject({ status: 'rejected', reason: 'reconcile-unit-payload-conflict' })
    // 声明篇与原件 scopeId 不符
    await expect(h.submitReconcileAnnotation('p-other', {
      annotationId: row.id, relatedUnitId: unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1
    })).resolves.toMatchObject({ status: 'rejected', reason: 'reconcile-unit-payload-conflict' })
    // 和解载荷课题与来源不符
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1, workspaceId: '乙'
    })).resolves.toMatchObject({ status: 'rejected', reason: 'reconcile-unit-payload-conflict' })
    // 总评目标声明用在批注原件上：目标类型不符
    const noteTargetRequest = {
      requestId: h.nextId(),
      originInstance: 'tab-1',
      source: inA,
      reconcile: {
        kind: 'text-local-reconcile', workspaceId: '甲', paperId: 'p-a', noteId: 'note-1',
        relatedUnitId: unitId, source: 'local-undo', actualEndRow: h.noteRow('p-a', 'x'),
        expectedHistoryVersion: 1
      }
    } as unknown as TopicHistoryRequest
    await expect(h.submit(noteTargetRequest)).resolves.toMatchObject({
      status: 'rejected', reason: 'reconcile-unit-payload-conflict'
    })
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([unitId])
    expect(snapshot.future).toEqual([])
    // 原目标照常完全抵消
    const removed = await h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1
    })
    expect(removed.reconcile?.outcome).toBe('removed')
  })

  it('原件篇移夹：和解归属核拒绝、零移栈零资格', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B')
    h.movePaper('p-a', folderB.id)
    const undone = { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undone)
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: saved.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone, expectedHistoryVersion: 1
    })).resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(1)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([saved.settledUnit!.unitId])
    expect(snapshot.future).toEqual([])
  })

  it('既有拒因保留：版本冲突、future 侧、资格全等、原锚缺失、未命中仍 no_change', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    const inA = await h.install(folderA.id)
    const row1 = h.annotationRow('p-a', 'A')
    const saved1 = await h.submitCommentSave('p-a', row1, 'B1')
    const row2 = h.annotationRow('p-a', 'A2')
    const saved2 = await h.submitCommentSave('p-a', row2, 'B2')
    // 版本冲突（来源合法、版本过期）
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row1.id, relatedUnitId: saved1.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: row1, expectedHistoryVersion: 0
    })).resolves.toMatchObject({ status: 'rejected', reason: 'history-version-conflict' })
    // 未命中且无挂载：仍 no_change
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row1.id, relatedUnitId: 'ghost-unit', source: 'local-undo',
      actualEndRow: row1, expectedHistoryVersion: 2
    })).resolves.toMatchObject({ status: 'no_change', reason: 'unchanged' })
    // 真实 removed：先撤后继 u2（锚=u1），再撤前驱 u1（锚=null）
    const undone2 = { ...row2, comment: 'A2', updatedAt: '2026-01-03T00:00:00.000Z' }
    h.repos.annotations.update(undone2)
    const removed2 = await h.submitReconcileAnnotation('p-a', {
      annotationId: row2.id, relatedUnitId: saved2.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone2, expectedHistoryVersion: 2
    })
    expect(removed2.reconcile?.outcome).toBe('removed')
    expect(removed2.reconcile?.removedAnchor).toEqual({
      side: 'past', predecessorUnitId: saved1.settledUnit!.unitId
    })
    const undone1 = { ...row1, comment: 'A', updatedAt: '2026-01-04T00:00:00.000Z' }
    h.repos.annotations.update(undone1)
    const removed1 = await h.submitReconcileAnnotation('p-a', {
      annotationId: row1.id, relatedUnitId: saved1.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone1, expectedHistoryVersion: 3
    })
    expect(removed1.reconcile?.outcome).toBe('removed')
    // future 侧：新提交一笔合法保存后撤销进 future，再对其实施和解
    const row3 = h.annotationRow('p-a', 'A3')
    const saved3 = await h.submitCommentSave('p-a', row3, 'B3')
    const undo3 = await h.submitUndo(saved3.settledUnit!.unitId, 5)
    expect(undo3).toMatchObject({ status: 'committed' })
    expect(h.coordinator.getSnapshot(h.gen()).future.map((u) => u.unitId))
      .toEqual([saved3.settledUnit!.unitId])
    const undone3 = { ...row3, comment: 'A3', updatedAt: '2026-01-05T00:00:00.000Z' }
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row3.id, relatedUnitId: saved3.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: undone3, expectedHistoryVersion: 6
    })).resolves.toMatchObject({ status: 'rejected', reason: 'reconcile-future-side' })
    // 资格全等：篡改载荷的挂载按 grant-missing 拒绝
    const forgedUnit = {
      ...removed2.reconcile!.removedUnit!,
      forward: {
        ...(removed2.reconcile!.removedUnit!.forward as Record<string, unknown>),
        annotationId: 'ann-forged'
      }
    } as TopicHistoryUnit
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row2.id, relatedUnitId: saved2.settledUnit!.unitId, source: 'local-redo',
      actualEndRow: undone2, expectedHistoryVersion: 6,
      remount: { anchor: removed2.reconcile!.removedAnchor!, unit: forgedUnit }
    })).resolves.toMatchObject({
      status: 'rejected', reason: 'reconcile-remount-grant-missing'
    })
    // 原锚缺失：资格可用（原锚=u1）但锚前驱已不在两侧——判读按实际端态
    // （after 侧）通过后插入失败，不猜新位置
    const redone2 = { ...row2, comment: 'B2', updatedAt: '2026-01-06T00:00:00.000Z' }
    h.repos.annotations.update(redone2)
    await expect(h.submitReconcileAnnotation('p-a', {
      annotationId: row2.id, relatedUnitId: saved2.settledUnit!.unitId, source: 'local-redo',
      actualEndRow: redone2, expectedHistoryVersion: 6,
      remount: { anchor: removed2.reconcile!.removedAnchor!, unit: removed2.reconcile!.removedUnit! }
    })).resolves.toMatchObject({
      status: 'rejected', reason: 'reconcile-remount-anchor-missing'
    })
    // 版本/资格均未被失败尝试消耗：合法挂载（u1，根锚；端态=after）照常成功
    const redone1 = { ...row1, comment: 'B1', updatedAt: '2026-01-07T00:00:00.000Z' }
    h.repos.annotations.update(redone1)
    const remounted = await h.submitReconcileAnnotation('p-a', {
      annotationId: row1.id, relatedUnitId: saved1.settledUnit!.unitId, source: 'local-redo',
      actualEndRow: redone1, expectedHistoryVersion: 6,
      remount: { anchor: removed1.reconcile!.removedAnchor!, unit: removed1.reconcile!.removedUnit! }
    })
    expect(remounted).toMatchObject({ status: 'committed' })
    expect(remounted.reconcile?.outcome).toBe('remounted')
    void inA
  })

  it('有效资格+实库端态匹配：伪造外层目标拒绝且库/栈/资格不变，正确目标同一原件成功', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-a', folderA.id)
    const inA = await h.install(folderA.id)
    const row = h.annotationRow('p-a', 'A')
    const saved = await h.submitCommentSave('p-a', row, 'B', { originInstance: 'tab-1' })
    expect(saved.status).toBe('committed')
    // 本地逆写回前值 → 真实 removed 登记资格（v2）
    const restored = h.repos.annotations.update({ ...row, comment: 'A' }) as Annotation
    const removed = await h.submitReconcileAnnotation('p-a', {
      annotationId: row.id, relatedUnitId: saved.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: restored, expectedHistoryVersion: 1, originInstance: 'tab-1'
    })
    expect(removed.reconcile?.outcome).toBe('removed')
    expect(h.coordinator.getSnapshot(h.gen()).version).toBe(2)
    // 实库端态推到 after，排除端态不符，单验原件目标绑定。
    const current = h.repos.annotations.update({ ...restored, comment: 'B' }) as Annotation
    expect(current.comment).toBe('B')
    h.scope.requireCurrent(inA)
    const submitRemount = (annotationId: string) => h.submitReconcileAnnotation('p-a', {
      annotationId, relatedUnitId: saved.settledUnit!.unitId, source: 'local-redo',
      actualEndRow: current, expectedHistoryVersion: 2, originInstance: 'tab-1',
      remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    })
    // 资格全等通过、目标类型/ID 伪造：拒绝且零写零移栈零版本、资格未消费
    await expect(submitRemount('not-the-original-id')).resolves.toMatchObject({
      status: 'rejected', reason: 'reconcile-unit-payload-conflict'
    })
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('B')
    const snapshot = h.coordinator.getSnapshot(h.gen())
    expect(snapshot.version).toBe(2)
    expect(snapshot.past).toEqual([])
    expect(snapshot.future).toEqual([])
    // 同一原件、正确目标：资格仍可消费，照常插回
    const remounted = await submitRemount(row.id)
    expect(remounted).toMatchObject({ status: 'committed' })
    expect(remounted.reconcile?.outcome).toBe('remounted')
    const finalSnapshot = h.coordinator.getSnapshot(h.gen())
    expect(finalSnapshot.version).toBe(3)
    expect(finalSnapshot.past.map((u) => u.unitId)).toEqual([saved.settledUnit!.unitId])
  })

  it('同号复领完整回传原 reconcile：removed 重试返回同一移除锚与原载荷', async () => {
    const committed = await commitAndRemove()
    expect(committed.removedUnit).toBeDefined()
    const original = h.last.request as TopicHistoryRequest
    const again = await h.submit(original)
    expect(again).toMatchObject({ status: 'committed', committedVersion: committed.removedResponseVersion })
    expect(again.reconcile?.outcome).toBe('removed')
    expect(again.reconcile?.removedAnchor).toEqual(committed.removedAnchor)
    expect(again.reconcile?.removedUnit).toEqual(committed.removedUnit)
  })
})
