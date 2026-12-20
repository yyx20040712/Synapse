/**
 * W4 局部文本撤销和解（裁决 1/2/5）：真实 SQLite + W1 协调器 + 真实 reader 判定
 * 端口。断言完全抵消移栈（可执行顶后移+重挂锚）、端态等于后值零变化（零版本零
 * 发布）、部分抵消改指（全局重做写实际端态）、future 侧拒绝（规划外语义）、重挂
 * 原位插回（past/future 精确顺序+future 保留+同号重试只插一次+已在栈内 no_change）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { createAnnotationReconcileRequestBuilder, readerHistoryPorts, readerHistorySource } from './reader-history-scope-fixture'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryRequestSchema,
  topicHistoryResponseSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type {
  TopicHistoryEvent,
  TopicHistoryRequest,
  TopicHistoryReconcileOutcome,
  TopicHistoryUnit
} from '../../../src/shared/history/topic-contract'

let db: Db
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number
let publishCount: number
let lastEvent: TopicHistoryEvent | null

const workspace = 'default'
const paperId = 'p-1'
// [T6.3-B] 已安装的活动夹 C（固定主图；实库行 beforeEach 造——不从请求反推许可）
const activeSource = () => readerHistorySource(workspace, generation)

function annotationInput(comment: string): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'W4 anchor',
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
  db = made.db
  repos = made.repos
  seedPaper(db, paperId)
  publishCount = 0
  lastEvent = null
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  const lineageAdapter = createLineageTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  function withTransaction<T>(fn: () => T): T {
    return repos.withTransaction(fn)
  }
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w4-reconcile-epoch',
    domainAdapters: new Map([['reader', adapter], ['lineage', lineageAdapter]]),
    withTransaction,
    reconcileJudge: createReaderTextReconcileJudge(),
    ...readerHistoryPorts(repos, activeSource)
  })
  generation = coordinator.newSession(workspace).sessionGeneration
  coordinator.subscribe(generation, (event) => {
    publishCount += 1
    lastEvent = event
  })
  nextRequestId = 1
})

afterEach(() => {
  db.close()
})

function insertAnnotation(comment: string): Annotation {
  return repos.annotations.insert(paperId, annotationInput(comment))
}

async function submitParsed(request: TopicHistoryRequest): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const parsed = topicHistoryRequestSchema.parse(request)
  return topicHistoryResponseSchema.parse(await coordinator.submit(generation, parsed))
}

async function saveComment(row: Annotation, afterComment: string): Promise<{ unit: TopicHistoryUnit; response: Awaited<ReturnType<typeof submitParsed>> }> {
  const requestId = nextRequestId
  nextRequestId += 1
  const unit: TopicHistoryUnit = {
    unitId: `save-${requestId}`,
    domain: 'reader',
    scopeId: [paperId],
    command: 'annotation-comment-save',
    forward: {
      kind: 'annotation-comment-save',
      workspaceId: workspace,
      paperId,
      annotationId: row.id,
      before: row,
      after: { ...row, comment: afterComment }
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  // W7d：W4 comment 保存请求的 originInstance 必填（strict schema 拒绝缺省）；
  // [T6.3-B] 顶层 source=已安装活动夹 C（submit 门核，缺省 source-missing 拒绝）
  const response = await submitParsed({ requestId, unit, originInstance: 'tab-w4', source: activeSource() })
  if (response.status !== 'committed') throw new Error(`comment 保存失败：${response.status}`)
  const settled = coordinator.getSnapshot(generation).past.find((candidate) => candidate.unitId === unit.unitId)
  if (settled === undefined) throw new Error('结算单元缺失')
  return { unit: settled, response }
}

/** X=另一批注的 create 单元（与 comment 保存无因果的后续正向项）。 */
async function pushCreateUnit(comment: string): Promise<{ unit: TopicHistoryUnit; row: Annotation }> {
  const row = insertAnnotation(comment)
  const requestId = nextRequestId
  nextRequestId += 1
  const unit: TopicHistoryUnit = {
    unitId: `create-${requestId}`,
    domain: 'reader',
    scopeId: [paperId],
    command: 'annotation-create',
    forward: {
      kind: 'annotation-create',
      workspaceId: workspace,
      paperId,
      input: annotationInput(comment)
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  const response = await submitParsed({ requestId, unit , originInstance: 'tab-w4', source: activeSource() })
  if (response.status !== 'committed') throw new Error(`批注新增失败：${response.status}`)
  return { unit, row }
}

function rowWithComment(row: Annotation, comment: string, updatedAt?: string): Annotation {
  return { ...row, comment, ...(updatedAt === undefined ? {} : { updatedAt }) }
}

// [T6.3-B] 和解请求构造器迁 reader-history-scope-fixture（本件行数锁 504）：信封
// 补顶层 originInstance='tab-w4'（原件实例——和解门核 sourceInstance 等值）与
// source=已安装 C；载荷内 source 仍是 local-undo/local-redo 方向。requestId 经
// 共享计数器分配。
const reconcileRequest = createAnnotationReconcileRequestBuilder({
  workspaceId: workspace,
  paperId,
  originInstance: 'tab-w4',
  allocateRequestId: () => {
    const requestId = nextRequestId
    nextRequestId += 1
    return requestId
  },
  current: activeSource
})

describe('W4 局部文本和解结算', () => {
  it('完全抵消：单元移栈、可执行顶后移到 X、恰一次发布、响应携带重挂锚', async () => {
    const row = insertAnnotation('A')
    const { unit } = await saveComment(row, 'B')
    const { unit: createUnit } = await pushCreateUnit('后续高亮')
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unit.unitId, createUnit.unitId])
    // 局部撤销的恰一次 SQLite 逆写（updatedAt 独立刷新——指纹语义不得误判为部分抵消）
    const publishesBefore = publishCount
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    const endRow = rowWithComment(row, 'A', '2026-01-02T00:00:00.000Z')
    const response = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit.unitId,
      source: 'local-undo',
      actualEndRow: endRow,
      expectedHistoryVersion: 2
    }))
    expect(response.status).toBe('committed')
    expect(response.committedVersion).toBe(3)
    const outcome = response.reconcile as TopicHistoryReconcileOutcome
    expect(outcome.outcome).toBe('removed')
    expect(outcome.removedUnit?.unitId).toBe(unit.unitId)
    expect(outcome.removedAnchor).toEqual({ side: 'past', predecessorUnitId: null })
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.past.map((item) => item.unitId)).toEqual([createUnit.unitId])
    expect(publishCount - publishesBefore).toBe(1)
    expect(lastEvent?.past.map((item) => item.unitId)).toEqual([createUnit.unitId])
    // 可执行顶后移到 X：后续同值失焦零写后全局撤销自 X 连续推进
    const undoTop = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: createUnit.unitId, expectedHistoryVersion: 3 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoTop.status).toBe('committed')
  })

  it('端态等于后值（单元在 past 侧）：栈不变、零版本、零发布', async () => {
    const row = insertAnnotation('A')
    const { unit } = await saveComment(row, 'B')
    const before = coordinator.getSnapshot(generation)
    const publishesBefore = publishCount
    const response = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit.unitId,
      source: 'local-redo',
      actualEndRow: rowWithComment(row, 'B', '2026-01-02T00:00:00.000Z'),
      expectedHistoryVersion: before.version
    }))
    expect(response.status).toBe('no_change')
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(before.version)
    expect(snapshot.past.map((item) => item.unitId)).toEqual([unit.unitId])
    expect(publishCount - publishesBefore).toBe(0)
    expect(rowOfComment(row.id)).toBe('B')
  })

  it('部分抵消：forward 与 inverse.redo 同改指实际端态，全局撤销回前值、重做写实际端态、不新增正向记录', async () => {
    const row = insertAnnotation('A')
    const { unit } = await saveComment(row, 'C')
    // 局部撤销只回到中间值 M（B 未落库的合并单元）：恰一次 SQLite 逆写先落库
    repos.annotations.update({ ...row, comment: 'M', updatedAt: new Date().toISOString() })
    const response = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit.unitId,
      source: 'local-undo',
      actualEndRow: rowWithComment(row, 'M'),
      expectedHistoryVersion: 1
    }))
    expect(response.status).toBe('committed')
    expect(response.committedVersion).toBe(2)
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.past.map((item) => item.unitId)).toEqual([unit.unitId])
    const repointed = response.reconcile?.repointedUnit
    expect(repointed?.forward).toMatchObject({ after: { comment: 'M' } })
    expect(repointed?.inverse.redo).toMatchObject({ after: { comment: 'M' } })
    expect(repointed?.inverse.undo).toMatchObject({ before: { comment: 'M' }, after: { comment: 'A' } })
    // 全局撤销：写回前值 A
    const undo = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: unit.unitId, expectedHistoryVersion: 2 , originInstance: 'tab-w4', source: activeSource() })
    expect(undo.status).toBe('committed')
    expect(rowOfComment(row.id)).toBe('A')
    // 全局重做：写实际端态 M（不再写冻结的 C）
    const redo = await submitParsed({ requestId: nextRequestId++, direction: 'redo', expectedUnitId: unit.unitId, expectedHistoryVersion: 3 , originInstance: 'tab-w4', source: activeSource() })
    expect(redo.status).toBe('committed')
    expect(rowOfComment(row.id)).toBe('M')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
  })

  it('关联单元在 future 侧（先被全局撤销）：拒绝零写——规划外语义不执行', async () => {
    const row = insertAnnotation('A')
    const { unit } = await saveComment(row, 'B')
    const undone = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: unit.unitId, expectedHistoryVersion: 1 , originInstance: 'tab-w4', source: activeSource() })
    expect(undone.status).toBe('committed')
    expect(rowOfComment(row.id)).toBe('A')
    const response = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit.unitId,
      source: 'local-undo',
      actualEndRow: rowWithComment(row, 'A'),
      expectedHistoryVersion: 2
    }))
    expect(response.status).toBe('rejected')
    expect(response.reason).toBe('reconcile-future-side')
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(2)
    expect(snapshot.future.map((item) => item.unitId)).toEqual([unit.unitId])
  })

  it('完全抵消后局部重做：同单元原位重挂（邻接锚），不搬移后继单元、不清 future', async () => {
    const row = insertAnnotation('A')
    const { unit: unit1 } = await saveComment(row, 'B')
    const { unit: unit2 } = await saveComment(row, 'C')
    const { unit: createX } = await pushCreateUnit('后继高亮')
    const { unit: createY } = await pushCreateUnit('更晚高亮')
    // 全局撤销 Y → future=[Y] 保留断言面
    const undoY = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: createY.unitId, expectedHistoryVersion: 4 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoY.status).toBe('committed')
    // 局部撤销文字（恰一次 SQLite 逆写落库 B）→ 完全抵消 unit2（前驱 unit1、后继 X 仍在 past）
    repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-02T00:00:00.000Z' })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit2.unitId,
      source: 'local-undo',
      actualEndRow: rowWithComment(row, 'B'),
      expectedHistoryVersion: 5
    }))
    expect(removed.status).toBe('committed')
    const anchor = removed.reconcile?.removedAnchor
    expect(anchor).toEqual({ side: 'past', predecessorUnitId: unit1.unitId })
    expect(removed.reconcile?.removedUnit?.unitId).toBe(unit2.unitId)
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unit1.unitId, createX.unitId])
    // 局部重做（SQLite 逆写落库 C）→ 重挂回原位：[unit1, unit2, X]，future 保留 [Y]
    repos.annotations.update({ ...row, comment: 'C', updatedAt: '2026-01-03T00:00:00.000Z' })
    const remount = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit2.unitId,
      source: 'local-redo',
      actualEndRow: rowWithComment(row, 'C'),
      expectedHistoryVersion: 6,
      remount: { anchor: anchor!, unit: removed.reconcile!.removedUnit! }
    }))
    expect(remount.status).toBe('committed')
    expect(remount.committedVersion).toBe(7)
    expect(remount.reconcile?.remountedUnit?.unitId).toBe(unit2.unitId)
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.past.map((item) => item.unitId)).toEqual([unit1.unitId, unit2.unitId, createX.unitId])
    expect(snapshot.future.map((item) => item.unitId)).toEqual([createY.unitId])
    expect(rowOfComment(row.id)).toBe('C')
    // 重挂后两方向全局命令均可用：先重做 Y（future 顶），再按真实顶连续撤销
    const redoY = await submitParsed({ requestId: nextRequestId++, direction: 'redo', expectedUnitId: createY.unitId, expectedHistoryVersion: 7 , originInstance: 'tab-w4', source: activeSource() })
    expect(redoY.status).toBe('committed')
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unit1.unitId, unit2.unitId, createX.unitId, createY.unitId])
    const undoYAgain = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: createY.unitId, expectedHistoryVersion: 8 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoYAgain.status).toBe('committed')
    const undoX = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: createX.unitId, expectedHistoryVersion: 9 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoX.status).toBe('committed')
    const undoText = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: unit2.unitId, expectedHistoryVersion: 10 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoText.status).toBe('committed')
    expect(rowOfComment(row.id)).toBe('B')
  })


  it('重挂幂等：单元已在栈内返回 no_change；同号重试只插一次', async () => {
    const row = insertAnnotation('A')
    const { unit } = await saveComment(row, 'B')
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit.unitId,
      source: 'local-undo',
      actualEndRow: rowWithComment(row, 'A'),
      expectedHistoryVersion: 1
    }))
    expect(removed.status).toBe('committed')
    repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
    const remountPayload = {
      annotationId: row.id,
      relatedUnitId: unit.unitId,
      source: 'local-redo' as const,
      actualEndRow: rowWithComment(row, 'B'),
      expectedHistoryVersion: 2,
      remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    }
    const firstRequest = reconcileRequest(remountPayload)
    const first = await submitParsed(firstRequest)
    expect(first.status).toBe('committed')
    const versionAfterFirst = coordinator.getSnapshot(generation).version
    // 同号同载荷重试：共享一次执行与终态
    const retryResponse = topicHistoryResponseSchema.parse(
      await coordinator.submit(generation, topicHistoryRequestSchema.parse(firstRequest))
    )
    expect(retryResponse.status).toBe('committed')
    expect(retryResponse.committedVersion).toBe(first.committedVersion)
    // 新请求号重发：单元已在栈内 → no_change（期望版本取当前权威版本）
    const second = await submitParsed(reconcileRequest({
      ...remountPayload,
      expectedHistoryVersion: coordinator.getSnapshot(generation).version
    }))
    expect(second.status).toBe('no_change')
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(versionAfterFirst)
    expect(snapshot.past.filter((item) => item.unitId === unit.unitId)).toHaveLength(1)
  })

  it('期望版本不符：拒绝零写（与逆向命令同门）', async () => {
    const row = insertAnnotation('A')
    const { unit } = await saveComment(row, 'B')
    const response = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unit.unitId,
      source: 'local-undo',
      actualEndRow: rowWithComment(row, 'A'),
      expectedHistoryVersion: 99
    }))
    expect(response.status).toBe('rejected')
    expect(response.reason).toBe('history-version-conflict')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 1 })
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unit.unitId])
  })

  it('无重挂载荷的未知单元：无栈结算项时零写 no_change（幂等），栈零变化', async () => {
    const response = await submitParsed(reconcileRequest({
      annotationId: 'missing-annotation',
      relatedUnitId: 'no-such-unit',
      source: 'local-undo',
      actualEndRow: insertAnnotation('A'),
      expectedHistoryVersion: 0
    }))
    expect(response.status).toBe('no_change')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 0 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('两域联验（简报 #6）：批注 A→B、边 X、B→C 同序；局部撤回 A 一次逆写、X 顺序保持、可执行顶=X、同值失焦零写；中插 X 的全局撤销依次 C→B、X、B→A', async () => {
    repos.lineage.upsertNode({ id: 'node-x', paperId, title: '图卡X', year: 2026, month: 1, slot: 0, x: null, y: null })
    repos.lineage.upsertNode({ id: 'node-x2', paperId: null, title: '图卡X2', year: 2026, month: 1, slot: 1, x: null, y: null })
    const row = insertAnnotation('A')
    const { unit: unitAB } = await saveComment(row, 'B')
    // [批二 C3] 载荷样本换保留成员 edge-label（真协调器件——实边行冻结形状）
    const edgeExpected = lineageEdgeStateOf(repos.lineage.upsertEdge({ id: 'edge-x', fromNode: 'node-x', toNode: 'node-x2', label: '原名' }))
    const moveX = {
      requestId: nextRequestId++,
      originInstance: 'graph-reconcile', // W7c/R3-补编：lineage 正向信封 strict 必填
      source: activeSource(), // [T6.3-B] 顶层来源 C（submit 门核；图单元归属=主图实夹）
      unit: {
        unitId: 'edge-x-label', domain: 'lineage' as const, scopeId: ['__main__'], command: 'edge-label',
        forward: { kind: 'edge-label', workspaceId: workspace, folderId: '__main__', edgeId: 'edge-x', expected: edgeExpected, label: '改X名' },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    const moved = await submitParsed(moveX)
    expect(moved.status).toBe('committed')
    expect(repos.lineageHistory.getEdge('edge-x')!.label).toBe('改X名')
    const { unit: unitBC } = await saveComment(row, 'C')
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unitAB.unitId, 'edge-x-label', unitBC.unitId])
    // 局部撤回 C→B：恰一次 SQLite 逆写，和解移除 C 项
    repos.annotations.update({ ...row, comment: 'B', updatedAt: new Date().toISOString() })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unitBC.unitId,
      source: 'local-undo',
      actualEndRow: rowWithComment(row, 'B'),
      expectedHistoryVersion: 3
    }))
    expect(removed.status).toBe('committed')
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unitAB.unitId, 'edge-x-label'])
    // 可执行顶=X；同值失焦零写（comment 已等于当前端态 → no_change）
    const sameValueBlur = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unitAB.unitId,
      source: 'local-redo',
      actualEndRow: rowWithComment(row, 'B'),
      expectedHistoryVersion: 4
    }))
    expect(sameValueBlur.status).toBe('no_change')
    expect(coordinator.getSnapshot(generation).version).toBe(4)
    // 全局撤销按真实顶连续推进：先 X（边回原名），再 B→A
    // [T6.3-B] 逆向携带被撤原件的真实提交实例（写前门核原顶 sourceInstance 等值
    // ——edge 单元由 graph-reconcile 产生，不得用文本 tab 身份改签）
    const undoX = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: 'edge-x-label', expectedHistoryVersion: 4 , originInstance: 'graph-reconcile', source: activeSource() })
    expect(undoX.status).toBe('committed')
    expect(repos.lineageHistory.getEdge('edge-x')!.label).toBe('原名')
    const undoText = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: unitAB.unitId, expectedHistoryVersion: 5 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoText.status).toBe('committed')
    expect(rowOfComment(row.id)).toBe('A')
    // 中插 X 的纯全局撤销序列：依次 C→B、X、B→A（无局部往返的对照组）
    const row2 = insertAnnotation('A')
    await saveComment(row2, 'B')
    await submitParsed({ ...moveX, requestId: nextRequestId++ })
    const { unit: unitBC2 } = await saveComment(row2, 'C')
    const undoC = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: unitBC2.unitId, expectedHistoryVersion: 9 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoC.status).toBe('committed')
    expect(rowOfComment(row2.id)).toBe('B')
    const undoX2 = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: 'edge-x-label', expectedHistoryVersion: 10 , originInstance: 'graph-reconcile', source: activeSource() })
    expect(undoX2.status).toBe('committed')
    const undoA = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: row2CommentUnitId(row2.id), expectedHistoryVersion: 11 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoA.status).toBe('committed')
    expect(rowOfComment(row2.id)).toBe('A')
  })

  function row2CommentUnitId(_rowId: string): string {
    const past = coordinator.getSnapshot(generation).past
    const unit = past.find((item) => item.command === 'annotation-comment-save' && (item.forward as { annotationId?: string }).annotationId === _rowId)
    if (unit === undefined) throw new Error('comment 单元缺失')
    return unit.unitId
  }

  it('复审 RR2 锚（修正裁决）：A→B→A→C 局部撤回 C→A 只移除关联单元，首项 A→B 保留可执行', async () => {
    const row = insertAnnotation('A')
    const { unit: unitAB } = await saveComment(row, 'B')
    const { unit: unitBA } = await saveComment(row, 'A')
    const { unit: unitAC } = await saveComment(row, 'C')
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unitAB.unitId, unitBA.unitId, unitAC.unitId])
    // 局部撤销 C→A：恰一次 SQLite 逆写落库 A，和解只移除关联末项 unitAC；
    // 首项 unitAB 的前值 A 与实际端态同值属巧合——不以端态巧合移除任何其他单元
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id,
      relatedUnitId: unitAC.unitId,
      source: 'local-undo',
      actualEndRow: rowWithComment(row, 'A', '2026-01-02T00:00:00.000Z'),
      expectedHistoryVersion: 3
    }))
    expect(removed.status).toBe('committed')
    expect(removed.reconcile?.removedUnit?.unitId).toBe(unitAC.unitId)
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([unitAB.unitId, unitBA.unitId])
    // 历史未丢：全局撤销依次 B→A 项（写回 B）、A→B 项（写回 A），最后清空
    const undoSecond = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: unitBA.unitId, expectedHistoryVersion: 4 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoSecond.status).toBe('committed')
    expect(rowOfComment(row.id)).toBe('B')
    const undoFirst = await submitParsed({ requestId: nextRequestId++, direction: 'undo', expectedUnitId: unitAB.unitId, expectedHistoryVersion: 5 , originInstance: 'tab-w4', source: activeSource() })
    expect(undoFirst.status).toBe('committed')
    expect(rowOfComment(row.id)).toBe('A')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  function rowOfComment(annotationId: string): string {
    const row = repos.annotations.findById(annotationId)
    if (row === null) throw new Error('行缺失')
    return row.comment
  }
})
