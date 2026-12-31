/**
 * W11 片 K：课题会话有效历史容量合同——满额和解与重挂面。真实 reader 适配器
 * ＋和解判定端口：满额重挂经同一容量裁决（保原锚/原提交位置、最老身份被截）、
 * 「插回者自己最老」净零变化登记 no_change、锚被截拒绝不猜新位置、部分抵消
 * 改指原位替换不增长、单次版本/发布、已成功的局部文字逆写不回滚。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import {
  createAnnotationReconcileRequestBuilder,
  readerHistoryPorts,
  readerHistorySource
} from './reader-history-scope-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryRequestSchema,
  topicHistoryResponseSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let ldb: Db
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number
let publishCount: number
const workspace = 'default'
const paperId = 'p-cap'
// [T6.3-B] 已安装的活动夹 C（固定主图；实库行 beforeEach 造——不从请求反推许可）
const activeSource = (): FolderContext => readerHistorySource(workspace, generation)

function annotationInput(comment: string): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'capacity anchor',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    comment
  }
}

beforeEach(() => {
  const made = makeLineageDb()
  ldb = made.db
  repos = made.repos
  seedPaper(ldb, paperId)
  publishCount = 0
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  const lineageAdapter = createLineageTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w11-capacity-epoch',
    domainAdapters: new Map([['reader', adapter], ['lineage', lineageAdapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    ...readerHistoryPorts(repos, activeSource)
  })
  generation = coordinator.newSession(workspace).sessionGeneration
  coordinator.subscribe(generation, () => {
    publishCount += 1
  })
  nextRequestId = 1
})

afterEach(() => {
  ldb.close()
})

function insertAnnotation(comment: string): Annotation {
  return repos.annotations.insert(paperId, annotationInput(comment))
}

async function submitParsed(request: TopicHistoryRequest): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const parsed = topicHistoryRequestSchema.parse(request)
  return topicHistoryResponseSchema.parse(await coordinator.submit(generation, parsed))
}

/** 链式 comment 保存：before 取调用方给的当前行，unitId=save-<请求号>。 */
async function saveComment(beforeRow: Annotation, afterComment: string): Promise<string> {
  const requestId = nextRequestId
  nextRequestId += 1
  const unitId = `save-${requestId}`
  const response = await submitParsed({
    requestId,
    unit: {
      unitId,
      domain: 'reader',
      scopeId: [paperId],
      command: 'annotation-comment-save',
      forward: {
        kind: 'annotation-comment-save',
        workspaceId: workspace,
        paperId,
        annotationId: beforeRow.id,
        before: beforeRow,
        after: { ...beforeRow, comment: afterComment }
      },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    } satisfies TopicHistoryUnit,
    originInstance: 'tab-cap',
    source: activeSource()
  })
  if (response.status !== 'committed') throw new Error(`comment 保存失败：${response.status}`)
  return unitId
}

function rowWithComment(row: Annotation, comment: string): Annotation {
  return { ...row, comment }
}

function commentOf(rowId: string): string {
  const current = repos.annotations.findById(rowId)
  if (current === null) throw new Error('行缺失')
  return current.comment
}

async function fillSaves(from: number, to: number, startRow: Annotation): Promise<void> {
  let current = startRow
  for (let i = from; i <= to; i += 1) {
    current = rowWithComment(current, `c${i}`)
    await saveComment(current, `c${i}`)
  }
}

// [T6.3-B] 和解请求构造器迁 reader-history-scope-fixture（信封补顶层
// originInstance='tab-cap'（原件实例——和解门核 sourceInstance 等值）与
// source=已安装 C；requestId 经共享计数器分配，本件行数与原 builder 等价）
const reconcileRequest = createAnnotationReconcileRequestBuilder({
  workspaceId: workspace,
  paperId,
  originInstance: 'tab-cap',
  allocateRequestId: () => {
    const requestId = nextRequestId
    nextRequestId += 1
    return requestId
  },
  current: activeSource
})

describe('W11 片 K 满额和解与重挂（真实 reader 域）', () => {
  it('满额重挂经同一容量裁决：重挂者保原位，最老身份被截，单次版本/发布', async () => {
    const row = insertAnnotation('A')
    const unit1 = await saveComment(rowWithComment(row, 'A'), 'B')
    const unit2 = await saveComment(rowWithComment(row, 'B'), 'C')
    // 局部撤销 C→B：完全抵消 unit2，登记重挂资格（锚=unit1）
    repos.annotations.update({ ...rowWithComment(row, 'B'), updatedAt: '2026-02-01T00:00:00.000Z' })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit2, source: 'local-undo',
      actualEndRow: rowWithComment(row, 'B'), expectedHistoryVersion: 2
    }))
    expect(removed.status).toBe('committed')
    expect(removed.reconcile?.removedAnchor).toEqual({ side: 'past', predecessorUnitId: unit1 })
    await fillSaves(3, 65, rowWithComment(row, 'B'))
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past).toHaveLength(64)
    expect(snap.past[0]?.unitId).toBe(unit1)
    // 满额重挂 unit2（先局部重做落库 C）：插回原位 → 65 → 截最老 unit1
    repos.annotations.update({ ...rowWithComment(row, 'C'), updatedAt: '2026-02-02T00:00:00.000Z' })
    const publishesBefore = publishCount
    const remount = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit2, source: 'local-redo',
      actualEndRow: rowWithComment(row, 'C'), expectedHistoryVersion: snap.version,
      remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    }))
    expect(remount.status).toBe('committed')
    expect(remount.committedVersion).toBe(snap.version + 1)
    expect(publishCount - publishesBefore).toBe(1)
    const after = coordinator.getSnapshot(generation)
    expect(after.past).toHaveLength(64)
    expect(after.past[0]?.unitId).toBe(unit2)
    expect(after.past.some((unit) => unit.unitId === unit1)).toBe(false)
    expect(commentOf(row.id)).toBe('C')
  })

  it('重挂者自己最老：插回后被容量再截，净零变化登记 no_change、零版本/零发布、资格已消费', async () => {
    const row = insertAnnotation('A')
    const unit1 = await saveComment(rowWithComment(row, 'A'), 'B')
    const createRequestId = nextRequestId
    nextRequestId += 1
    const created = await submitParsed({
      requestId: createRequestId,
      unit: {
        unitId: `create-${createRequestId}`,
        domain: 'reader',
        scopeId: [paperId],
        command: 'annotation-create',
        forward: { kind: 'annotation-create', workspaceId: workspace, paperId, input: annotationInput('独立批注') },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      },
      originInstance: 'tab-cap',
      source: activeSource()
    })
    expect(created.status).toBe('committed')
    // 局部撤销 B→A：完全抵消最老项 unit1（null 锚资格）
    repos.annotations.update({ ...rowWithComment(row, 'A'), updatedAt: '2026-02-01T00:00:00.000Z' })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit1, source: 'local-undo',
      actualEndRow: rowWithComment(row, 'A'), expectedHistoryVersion: 2
    }))
    expect(removed.status).toBe('committed')
    expect(removed.reconcile?.removedAnchor).toEqual({ side: 'past', predecessorUnitId: null })
    await fillSaves(2, 64, rowWithComment(row, 'A'))
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past).toHaveLength(64)
    const orderBefore = snap.past.map((unit) => unit.unitId)
    const versionBefore = snap.version
    // 重挂 unit1（null 锚=栈首）→ 65 → 最老=插回者自己 → 再截，净零变化
    repos.annotations.update({ ...rowWithComment(row, 'B'), updatedAt: '2026-02-02T00:00:00.000Z' })
    const publishesBefore = publishCount
    const remount = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit1, source: 'local-redo',
      actualEndRow: rowWithComment(row, 'B'), expectedHistoryVersion: versionBefore,
      remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    }))
    expect(remount.status).toBe('no_change')
    expect(remount.reason).toBe('reconcile-remount-capacity-evicted')
    expect(coordinator.getSnapshot(generation).version).toBe(versionBefore)
    expect(publishCount - publishesBefore).toBe(0)
    expect(coordinator.getSnapshot(generation).past.map((unit) => unit.unitId)).toEqual(orderBefore)
    expect(commentOf(row.id)).toBe('B')
    const retry = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit1, source: 'local-redo',
      actualEndRow: rowWithComment(row, 'B'), expectedHistoryVersion: versionBefore,
      remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    }))
    expect(retry.status).toBe('rejected')
    expect(retry.reason).toBe('reconcile-remount-grant-missing')
  })

  it('锚被容量截掉的重挂：拒绝不猜新位置，零写零版本', async () => {
    const row = insertAnnotation('A')
    const unit1 = await saveComment(rowWithComment(row, 'A'), 'B')
    const unit2 = await saveComment(rowWithComment(row, 'B'), 'C')
    repos.annotations.update({ ...rowWithComment(row, 'B'), updatedAt: '2026-02-01T00:00:00.000Z' })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit2, source: 'local-undo',
      actualEndRow: rowWithComment(row, 'B'), expectedHistoryVersion: 2
    }))
    expect(removed.status).toBe('committed')
    // save-66 使 65 项溢出，最老 unit1（重挂锚）被截
    await fillSaves(3, 66, rowWithComment(row, 'B'))
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past).toHaveLength(64)
    expect(snap.past.some((unit) => unit.unitId === unit1)).toBe(false)
    repos.annotations.update({ ...rowWithComment(row, 'C'), updatedAt: '2026-02-02T00:00:00.000Z' })
    const publishesBefore = publishCount
    const remount = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit2, source: 'local-redo',
      actualEndRow: rowWithComment(row, 'C'), expectedHistoryVersion: snap.version,
      remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    }))
    expect(remount.status).toBe('rejected')
    // 锚被截=该资格确定性不可再消费（重挂必须邻接锚插回，缺锚不猜新位置），
    // 已在同一同步段释放，故拒绝面是 grant-missing 而非猜测新位置
    expect(remount.reason).toBe('reconcile-remount-grant-missing')
    expect(coordinator.getSnapshot(generation).version).toBe(snap.version)
    expect(publishCount - publishesBefore).toBe(0)
    expect(coordinator.getSnapshot(generation).past.some((unit) => unit.unitId === unit2)).toBe(false)
  })

  it('满额部分抵消改指：原位替换不增长、零截断', async () => {
    const row = insertAnnotation('A')
    let current = row
    for (let i = 1; i <= 64; i += 1) {
      current = rowWithComment(current, `c${i}`)
      await saveComment(current, `c${i}`)
    }
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past).toHaveLength(64)
    const orderBefore = snap.past.map((unit) => unit.unitId)
    // 局部撤销到中间值 M：恰一次 SQLite 逆写后和解改指（原位替换，不增长）
    repos.annotations.update({ ...rowWithComment(current, 'm-middle'), updatedAt: '2026-03-01T00:00:00.000Z' })
    const repoint = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: orderBefore[63]!, source: 'local-undo',
      actualEndRow: rowWithComment(current, 'm-middle'), expectedHistoryVersion: 64
    }))
    expect(repoint.status).toBe('committed')
    expect(repoint.reconcile?.outcome).toBe('repointed')
    const after = coordinator.getSnapshot(generation)
    expect(after.past).toHaveLength(64)
    expect(after.past.map((unit) => unit.unitId)).toEqual(orderBefore)
    expect(after.past[0]?.unitId).toBe(orderBefore[0])
  })
})
