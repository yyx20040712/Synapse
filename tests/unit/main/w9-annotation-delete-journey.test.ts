/**
 * W9③ 独立批注删除合约（矩阵③行·全旅程与边界面；分件——测试件 ≤300 行预算，
 * 与 w9-annotation-delete.test.ts 共用真实迁移 SQLite＋生产 adapter＋W1 协调器
 * 夹具形态，断言不挪松）：
 * 1) 全旅程「创建→更新→删→撤删→撤更新→撤新增→双向重做→再删/再建」——每次重建
 *    新 UUID、两侧无混 ID（全部单元载荷只引用最新重建 id）、再删严格期望最新重建行；
 * 2) 同号同载荷重发共享终态：零第二项零第二次写；
 * 3) W7a 拒绝键下删除单元整项清除，旧目标不得复活、新正向同被拒绝表拦截。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryRequestSchema,
  topicHistoryResponseSchema,
  topicHistorySubmitReqSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let db: Db
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const workspace = 'default'
const paperId = 'p-1'
// [T6.3-B] 已安装的活动夹 C（固定主图；实库行 beforeEach 造——不从请求反推许可）
const activeSource = (): FolderContext => fixtureSource(workspace, generation, '__main__')

function anchorInput(comment: string): AnnotationInput {
  return { page: 0, kind: 'highlight', color: 'yellow', quoteText: '删除探针引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment }
}

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedPaper(db, paperId)
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w9-del-journey-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    ...fixtureFolderPorts(repos, activeSource)
  })
  generation = coordinator.newSession(workspace).sessionGeneration
  nextRequestId = 1
})

afterEach(() => db.close())

function submitParsed(request: TopicHistoryRequest): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((response) => topicHistoryResponseSchema.parse(response))
}

async function submitCreate(comment: string, forceRequestId?: number, unitId?: string): Promise<Annotation> {
  const requestId = forceRequestId ?? nextRequestId
  if (forceRequestId === undefined) nextRequestId += 1
  const response = await submitParsed({
    requestId,
    originInstance: 'tab-w9d',
    source: activeSource(),
    unit: {
      unitId: unitId ?? `w9d-create-${requestId}`,
      domain: 'reader',
      scopeId: [paperId],
      command: 'annotation-create',
      forward: { kind: 'annotation-create', workspaceId: workspace, paperId, input: anchorInput(comment) },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  })
  if (response.status !== 'committed') throw new Error('create 提交失败')
  return (coordinator.getSnapshot(generation).past.at(-1)!.forward as { annotation: Annotation }).annotation
}

async function submitCommentSave(annotationId: string, before: Annotation, afterComment: string): Promise<TopicHistoryUnit> {
  const response = await submitParsed({
    requestId: nextRequestId++,
    originInstance: 'tab-w9d',
    source: activeSource(),
    unit: {
      unitId: `w9d-save-${nextRequestId}`,
      domain: 'reader',
      scopeId: [paperId],
      command: 'annotation-comment-save',
      forward: { kind: 'annotation-comment-save', workspaceId: workspace, paperId, annotationId, before, after: { ...before, comment: afterComment } },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  })
  if (response.status !== 'committed') throw new Error('comment 提交失败')
  return coordinator.getSnapshot(generation).past.at(-1)!
}

async function submitDelete(row: Annotation, forceRequestId?: number, unitId?: string): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const requestId = forceRequestId ?? nextRequestId
  if (forceRequestId === undefined) nextRequestId += 1
  return submitParsed({
    requestId,
    originInstance: 'tab-w9d',
    source: activeSource(),
    unit: {
      unitId: unitId ?? `w9d-delete-${requestId}`,
      domain: 'reader',
      scopeId: [paperId],
      command: 'annotation-delete',
      forward: { kind: 'annotation-delete', workspaceId: workspace, paperId, annotationId: row.id, annotation: row },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  })
}

async function submitReverse(direction: 'undo' | 'redo', expectedUnitId: string): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  return submitParsed({
    requestId: nextRequestId++,
    direction,
    expectedUnitId,
    expectedHistoryVersion: coordinator.getSnapshot(generation).version,
    originInstance: 'tab-w9d',
    source: activeSource()
  })
}

function unitByCommand(units: readonly TopicHistoryUnit[], command: string): TopicHistoryUnit {
  const unit = units.find((item) => item.command === command)
  if (unit === undefined) throw new Error('单元缺失')
  return unit
}

describe('W9③ 独立批注删除合约（全旅程与边界）', () => {
  it('全旅程：创建→更新→删→撤删→撤更新→撤新增→双向重做→再删/再建（两侧无混 ID）', async () => {
    const rowA = await submitCreate('A')
    const commentUnit = await submitCommentSave(rowA.id, rowA, 'B')
    const frozenB = repos.annotations.findById(rowA.id)!
    expect((await submitDelete(frozenB)).status).toBe('committed')
    const deleteUnitId = coordinator.getSnapshot(generation).past.at(-1)!.unitId
    // 撤删得新 UUID
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('committed')
    const rebuilt1 = repos.annotations.listByPaper(paperId)[0]!
    expect(rebuilt1.id).not.toBe(rowA.id)
    // 撤更新→撤新增（物理行删除）
    expect((await submitReverse('undo', commentUnit.unitId)).status).toBe('committed')
    expect(repos.annotations.findById(rebuilt1.id)?.comment).toBe('A')
    const createUnit = unitByCommand(coordinator.getSnapshot(generation).past, 'annotation-create')
    expect((await submitReverse('undo', createUnit.unitId)).status).toBe('committed')
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0)
    // 双向重做：重建（新 UUID）→更新→删除
    expect((await submitReverse('redo', createUnit.unitId)).status).toBe('committed')
    const rebuilt2 = repos.annotations.listByPaper(paperId)[0]!
    expect(rebuilt2.id).not.toBe(rebuilt1.id)
    expect((await submitReverse('redo', commentUnit.unitId)).status).toBe('committed')
    expect(repos.annotations.findById(rebuilt2.id)?.comment).toBe('B')
    expect((await submitReverse('redo', deleteUnitId)).status).toBe('committed')
    expect(repos.annotations.findById(rebuilt2.id)).toBeNull()
    // 再建（第三次重建）：又一新 UUID
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('committed')
    const rebuilt3 = repos.annotations.listByPaper(paperId)[0]!
    expect(rebuilt3.id).not.toBe(rebuilt2.id)
    expect(rebuilt3).toMatchObject({ comment: 'B', quoteText: '删除探针引文' })
    // 两侧无混 ID：全部单元载荷只引用最新重建 id
    const dump = JSON.stringify(coordinator.getSnapshot(generation))
    expect(dump.includes(`"${rowA.id}"`)).toBe(false)
    expect(dump.includes(`"${rebuilt1.id}"`)).toBe(false)
    expect(dump.includes(`"${rebuilt2.id}"`)).toBe(false)
    expect(dump.includes(`"${rebuilt3.id}"`)).toBe(true)
    // 再删：严格期望最新重建行
    expect((await submitReverse('redo', deleteUnitId)).status).toBe('committed')
    expect(repos.annotations.findById(rebuilt3.id)).toBeNull()
  })

  it('同号同载荷重发共享终态：零第二项零第二次写', async () => {
    const row = await submitCreate('A')
    const frozen = repos.annotations.findById(row.id)!
    const first = await submitDelete(frozen, 7, 'w9d-del-replay')
    expect(first.status).toBe('committed')
    expect(first.committedVersion).toBe(2)
    expect(repos.annotations.findById(row.id)).toBeNull()
    const replay = await submitDelete(frozen, 7, 'w9d-del-replay')
    expect(replay.status).toBe('committed')
    expect(replay.committedVersion).toBe(first.committedVersion)
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual(['w9d-create-1', 'w9d-del-replay'])
    expect(coordinator.getSnapshot(generation).version).toBe(2)
  })

  it('W7a 拒绝键下删除单元整项清除，旧目标不得复活、新正向同被拒绝表拦截', async () => {
    const row = await submitCreate('A')
    const frozen = repos.annotations.findById(row.id)!
    expect((await submitDelete(frozen)).status).toBe('committed')
    const deleteUnitId = coordinator.getSnapshot(generation).past.at(-1)!.unitId
    // W7a 永久删除登记 paper 键：删除单元按 deps 整项摘除并登记拒绝键
    const outcome = coordinator.evict(generation, { kind: 'delete-entities', keys: [singleKindKey('paper', paperId)] })
    expect(outcome.status).toBe('evicted')
    expect(outcome.removedPastUnitIds).toContain(deleteUnitId)
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    // 撤删拒绝：整项已摘除，不得以旧 UUID 重挂复活
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('rejected')
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0)
    // 新正向也被拒绝表拦截（paper 键已登记——同篇零可执行单元，不得绕道复活）
    const fresh = await submitParsed({
      requestId: nextRequestId++,
      originInstance: 'tab-w9d',
      source: activeSource(),
      unit: {
        unitId: `w9d-create-${nextRequestId}`,
        domain: 'reader',
        scopeId: [paperId],
        command: 'annotation-create',
        forward: { kind: 'annotation-create', workspaceId: workspace, paperId, input: anchorInput('D2') },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    })
    expect(fresh.status).toBe('rejected')
    expect(fresh.reason).toBe('history-entity-missing')
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0)
  })
})
