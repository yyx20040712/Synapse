/**
 * W4 批注 comment 隔离保存（裁决 3/4）：真实 SQLite + W1 协调器 + reader 适配器。
 * 断言真实行端态、行数、两侧 unitId、session.version 推进与 noop 零单元；补写
 * 语义（旧写落后一修订→撤销回实读行）；传输 schema 拒绝非 reader 域 comment 命令。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { readerHistoryPorts, readerHistorySource } from './reader-history-scope-fixture'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryRequestSchema,
  topicHistoryResponseSchema,
  topicHistorySubmitReqSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let db: Db
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const workspace = 'default'
const paperId = 'p-1'
// [T6.3-B] 已安装的活动夹 C（从安装面构造，不从请求反推）
const activeSource = (): FolderContext => readerHistorySource(workspace, generation)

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
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w4-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    ...readerHistoryPorts(repos, activeSource)
  })
  generation = coordinator.newSession(workspace).sessionGeneration
  nextRequestId = 1
})

afterEach(() => {
  db.close()
})

function insertAnnotation(comment: string): Annotation {
  return repos.annotations.insert(paperId, annotationInput(comment))
}

function commentSaveUnit(annotationId: string, before: Annotation, after: Annotation): TopicHistoryUnit {
  return {
    unitId: `w4-unit-${nextRequestId}`,
    domain: 'reader',
    scopeId: [paperId],
    command: 'annotation-comment-save',
    forward: {
      kind: 'annotation-comment-save',
      workspaceId: workspace,
      paperId,
      annotationId,
      before,
      after
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

function submitParsed(request: TopicHistoryRequest): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  // 沿传输面校验：请求体与信封都过 schema（IPC 白名单同口径）
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((response) => topicHistoryResponseSchema.parse(response))
}

async function submitCommentSave(
  annotationId: string,
  before: Annotation,
  afterComment: string
): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const unit = commentSaveUnit(annotationId, before, { ...before, comment: afterComment })
  // W7d：W4 comment 保存请求的 originInstance 必填（strict schema 拒绝缺省）；
  // [T6.3-B] 顶层 source=已安装活动夹 C（submit 门核，缺省 source-missing 拒绝）
  const request: TopicHistoryRequest = { requestId: nextRequestId, unit, originInstance: 'tab-w4', source: activeSource() }
  nextRequestId += 1
  return submitParsed(request)
}

async function submitReverse(
  direction: 'undo' | 'redo',
  expectedUnitId: string,
  expectedHistoryVersion: number
): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const request: TopicHistoryRequest = {
    requestId: nextRequestId,
    direction,
    expectedUnitId,
    expectedHistoryVersion,
    originInstance: 'tab-w4',
    source: activeSource()
  }
  nextRequestId += 1
  return submitParsed(request)
}

function rowOf(annotationId: string): Annotation {
  const row = repos.annotations.findById(annotationId)
  if (row === null) throw new Error('标注行缺失')
  return row
}

describe('W4 批注 comment 隔离保存', () => {
  it('A→B 保存恰一条单元：行端态 B、撤销回 A、重做回 B，版本逐步推进', async () => {
    const row = insertAnnotation('A')
    const response = await submitCommentSave(row.id, row, 'B')
    expect(response.status).toBe('committed')
    expect(response.committedVersion).toBe(1)
    expect(rowOf(row.id).comment).toBe('B')
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.past).toHaveLength(1)
    expect(snapshot.past[0]?.command).toBe('annotation-comment-save')
    expect(snapshot.past[0]?.unitId).toBe(`w4-unit-1`)
    // 提交结算：undo/redo 携带严格整行——undo 期望当前=提交后行、写回提交前实读行
    const unitId = snapshot.past[0]!.unitId
    const undo = await submitReverse('undo', unitId, 1)
    expect(undo.status).toBe('committed')
    expect(rowOf(row.id).comment).toBe('A')
    const undone = coordinator.getSnapshot(generation)
    expect(undone.version).toBe(2)
    expect(undone.past).toHaveLength(0)
    expect(undone.future).toHaveLength(1)
    const redo = await submitReverse('redo', unitId, 2)
    expect(redo.status).toBe('committed')
    expect(rowOf(row.id).comment).toBe('B')
    const redone = coordinator.getSnapshot(generation)
    expect(redone.version).toBe(3)
    expect(redone.past).toHaveLength(1)
    expect(redone.future).toHaveLength(0)
  })

  it('补写（旧写成功但落后一修订）：结算 before=事务内实读行，撤销回实读行 B 不回冻结 A', async () => {
    const row = insertAnnotation('A')
    // 旧写已提交 B（模拟在途旧写先落库）
    repos.annotations.update({ ...row, comment: 'B', updatedAt: new Date().toISOString() })
    const staleBefore = { ...row, comment: 'A' }
    const response = await submitCommentSave(row.id, staleBefore, 'C')
    expect(response.status).toBe('committed')
    expect(rowOf(row.id).comment).toBe('C')
    const unit = coordinator.getSnapshot(generation).past[0]!
    expect(unit.unitId).toBe('w4-unit-1')
    const forward = unit.forward as { before: Annotation; after: Annotation }
    // 结算 before 取事务内实读行（B），不是冻结的 A
    expect(forward.before.comment).toBe('B')
    const undo = await submitReverse('undo', unit.unitId, 1)
    expect(undo.status).toBe('committed')
    expect(rowOf(row.id).comment).toBe('B')
  })

  it('comment 等于当前端态：no_change 零写零单元，版本不动', async () => {
    const row = insertAnnotation('A')
    const response = await submitCommentSave(row.id, row, 'A')
    expect(response.status).toBe('no_change')
    const unchanged = coordinator.getSnapshot(generation)
    expect(unchanged.version).toBe(0)
    expect(unchanged.past).toHaveLength(0)
    expect(unchanged.future).toHaveLength(0)
    const after = rowOf(row.id)
    expect(after.comment).toBe('A')
    expect(after.updatedAt).toBe(row.updatedAt)
  })

  it('目标行缺席：拒绝零写（放弃草稿语义下迟到提交不复活目标）', async () => {
    const row = insertAnnotation('A')
    repos.annotations.delete(row.id)
    const response = await submitCommentSave(row.id, row, 'B')
    expect(response.status).toBe('rejected')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(repos.annotations.findById(row.id)).toBeNull()
  })

  it('撤销/重做严格整行 expected：端态被旁路改写后逆写拒绝且栈不动', async () => {
    const row = insertAnnotation('A')
    await submitCommentSave(row.id, row, 'B')
    const unitId = coordinator.getSnapshot(generation).past[0]!.unitId
    // 旁路改写端态（绕过 W1 的直接写）
    repos.annotations.update({ ...rowOf(row.id), comment: '旁路值', updatedAt: new Date().toISOString() })
    const undo = await submitReverse('undo', unitId, 1)
    expect(undo.status).toBe('rejected')
    expect(rowOf(row.id).comment).toBe('旁路值')
    const rejectedSnapshot = coordinator.getSnapshot(generation)
    expect(rejectedSnapshot.version).toBe(1)
    expect(rejectedSnapshot.past).toHaveLength(1)
    expect(rejectedSnapshot.future).toHaveLength(0)
  })

  it('主控裁决：撤销写目标已等于实际端态（重叠端态）→ 零写结算并移栈', async () => {
    const row = insertAnnotation('A')
    await submitCommentSave(row.id, row, 'B')
    // 局部撤销的逆写已落库（A）而和解未及派发：past=[U1]、DB=A
    repos.annotations.update({ ...rowOf(row.id), comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    const before = rowOf(row.id)
    const unitId = coordinator.getSnapshot(generation).past[0]!.unitId
    const undo = await submitReverse('undo', unitId, 1)
    expect(undo.status).toBe('committed')
    // 零 SQL 写：行值与 updatedAt 均不变；单元移栈（可区分已结算项与陈旧项）
    expect(rowOf(row.id).comment).toBe('A')
    expect(rowOf(row.id).updatedAt).toBe(before.updatedAt)
    const undone = coordinator.getSnapshot(generation)
    expect(undone.version).toBe(2)
    expect(undone.past).toHaveLength(0)
    expect(undone.future).toHaveLength(1)
    // 重做从真实顶推进：真实写回 B
    const redo = await submitReverse('redo', unitId, 2)
    expect(redo.status).toBe('committed')
    expect(rowOf(row.id).comment).toBe('B')
    expect(rowOf(row.id).updatedAt).not.toBe(before.updatedAt)
  })

  it('传输 schema 只允许 reader 域 comment 保存命令', () => {
    const row = insertAnnotation('A')
    const lineageDomainUnit = {
      ...commentSaveUnit(row.id, row, { ...row, comment: 'B' }),
      domain: 'lineage' as const
    }
    expect(() =>
      // 负例带合法固定来源背景：toThrow 归因于 lineage 域混入 comment 命令，非缺身份
      topicHistoryRequestSchema.parse({ requestId: 99, unit: lineageDomainUnit, originInstance: 'tab-w4', source: activeSource() })
    ).toThrow()
  })
})
