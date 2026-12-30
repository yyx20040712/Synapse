/**
 * W9② 批注更新实读合约验证（矩阵②行：验证优先，非重造——正向写路 W4 已交付）。
 * 真实迁移 SQLite＋生产 reader adapter＋W1 协调器，逐项核 w9-impl-plan §4 提交②：
 * 1) 冻结载荷携带陈旧锚（freeze 后锚已被合法写入改变）时，正向补写从事务实读行
 *    只改 comment——库行锚保持实读值、结算 before/after 均实读行、undo/redo 对称；
 * 2) 逆写对「comment 相同但锚变化」按严格整行指纹拒绝且零 SQL（updatedAt 独立
 *    刷新除外——仅刷 updatedAt 的端态仍可逆写）；
 * 3) 同号同载荷重发共享终态：零第二项零第二次写（重复回执零新项）；
 * 4) 结算 deps=paper+annotation+comment，身份取事务内实读行。
 * 判别力自证走仓外探针（20261208-w9/reader-row-remap）：MUT 冻结整行写、MUT 指纹
 * 仅 comment 各取红后还原绿——变异红证测试有判别力，还原绿证现状无缺口。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { replaceStoredAnchor } from '../../utils/annotation-parts'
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

/** 冻结段锚（X0）：与后文「真库改锚」字段逐项可区分 */
function anchorInput(comment: string): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: '冻结段引文',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    comment
  }
}

/** 真库改锚（X1）：page/quote/rects 全部异于 X0——锚变化可逐项断言 */
function reanchor(row: Annotation): Annotation {
  return {
    ...row,
    page: 3,
    quoteText: '真库改锚引文',
    startOffset: 4,
    endOffset: 9,
    rects: [{ page: 3, x: 0.5, y: 0.6, w: 0.2, h: 0.01 }],
    updatedAt: new Date().toISOString()
  }
}

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedPaper(db, paperId)
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w9-anno-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    ...fixtureFolderPorts(repos, activeSource)
  })
  generation = coordinator.newSession(workspace).sessionGeneration
  nextRequestId = 1
})

afterEach(() => {
  db.close()
})

function insertAnnotation(comment: string): Annotation {
  return repos.annotations.insert(paperId, anchorInput(comment))
}

function commentSaveUnit(annotationId: string, before: Annotation, after: Annotation, unitId: string): TopicHistoryUnit {
  return {
    unitId,
    domain: 'reader',
    scopeId: [paperId],
    command: 'annotation-comment-save',
    forward: { kind: 'annotation-comment-save', workspaceId: workspace, paperId, annotationId, before, after },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

function submitParsed(request: TopicHistoryRequest): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((response) => topicHistoryResponseSchema.parse(response))
}

/** 提交 comment 保存（可指定请求号/单元号——同号重发用） */
async function submitCommentSave(
  annotationId: string,
  before: Annotation,
  afterComment: string,
  forceRequestId?: number,
  unitId?: string
): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const requestId = forceRequestId ?? nextRequestId
  if (forceRequestId === undefined) nextRequestId += 1
  const unit = commentSaveUnit(annotationId, before, { ...before, comment: afterComment }, unitId ?? `w9b-${requestId}`)
  return submitParsed({ requestId, unit, originInstance: 'tab-w9b', source: activeSource() })
}

async function submitReverse(
  direction: 'undo' | 'redo',
  expectedUnitId: string,
  expectedHistoryVersion: number
): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  return submitParsed({
    requestId: nextRequestId++,
    direction,
    expectedUnitId,
    expectedHistoryVersion,
    originInstance: 'tab-w9b',
    source: activeSource()
  })
}

function rowOf(annotationId: string): Annotation {
  const row = repos.annotations.findById(annotationId)
  if (row === null) throw new Error('标注行缺失')
  return row
}

describe('W9② 批注更新实读合约', () => {
  it('矩阵① 冻结陈旧锚不覆盖：正向补写只改 comment，库行锚保持实读值且两端结算均实读行', async () => {
    const row = insertAnnotation('A')
    // freeze 后锚被合法写入改变（真库现值=X1，冻结载荷仍持 X0）
    replaceStoredAnchor(db, reanchor(row))
    const current = rowOf(row.id)
    // 冻结载荷由 submitCommentSave 从 X0 旧行构造：before/after 均携带陈旧锚
    //（页面/引文/偏移/矩形全部过期），仅 comment=冻结目标值
    const response = await submitCommentSave(row.id, row, 'C')
    expect(response.status).toBe('committed')
    // 库行：锚=实读值 X1 逐项保持，仅 comment 更新为冻结目标值
    const written = rowOf(row.id)
    expect(written.page).toBe(3)
    expect(written.quoteText).toBe('真库改锚引文')
    expect(written.startOffset).toBe(4)
    expect(written.rects).toEqual(current.rects)
    expect(written.comment).toBe('C')
    expect(written.createdAt).toBe(row.createdAt)
    // 结算两端均事务内实读行（before=X1 旧正文、after=X1 新正文），无冻结锚
    const unit = coordinator.getSnapshot(generation).past[0]!
    const forward = unit.forward as { before: Annotation; after: Annotation }
    expect(forward.before).toMatchObject({ quoteText: '真库改锚引文', page: 3, comment: 'A' })
    expect(forward.after).toMatchObject({ quoteText: '真库改锚引文', page: 3, comment: 'C' })
    // 撤销/重做对称：锚全程 X1，仅 comment 端态往返
    expect((await submitReverse('undo', unit.unitId, 1)).status).toBe('committed')
    expect(rowOf(row.id)).toMatchObject({ quoteText: '真库改锚引文', page: 3, comment: 'A' })
    expect((await submitReverse('redo', unit.unitId, 2)).status).toBe('committed')
    expect(rowOf(row.id)).toMatchObject({ quoteText: '真库改锚引文', page: 3, comment: 'C' })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
  })

  it('矩阵② 逆写拒「comment 相同但锚变化」：严格整行指纹零 SQL，锚复原后放行', async () => {
    const row = insertAnnotation('A')
    expect((await submitCommentSave(row.id, row, 'B')).status).toBe('committed')
    const beforeBypass = rowOf(row.id)
    const unitId = coordinator.getSnapshot(generation).past[0]!.unitId
    // 仅旁路改锚（comment 保持 B、updatedAt 不动）→ 撤销必须按整行指纹拒绝
    replaceStoredAnchor(db, { ...beforeBypass, quoteText: '旁路锚引文', page: 7, rects: [{ page: 7, x: 0.9, y: 0.9, w: 0.05, h: 0.01 }] })
    const bypassed = rowOf(row.id)
    const undo = await submitReverse('undo', unitId, 1)
    expect(undo.status).toBe('rejected')
    // 零 SQL：行值含 updatedAt 均不变；栈/版本不动
    expect(rowOf(row.id)).toEqual(bypassed)
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 1 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    expect(coordinator.getSnapshot(generation).future).toHaveLength(0)
    // 旁路锚复原（updatedAt 保持旁路值）→ 同一撤销放行：拒因=锚变化而非正文
    replaceStoredAnchor(db, {
      ...bypassed, quoteText: beforeBypass.quoteText, page: beforeBypass.page,
      rects: beforeBypass.rects
    })
    expect((await submitReverse('undo', unitId, 1)).status).toBe('committed')
    expect(rowOf(row.id).comment).toBe('A')
    expect(rowOf(row.id).quoteText).toBe('冻结段引文')
  })

  it('矩阵② 补编：updatedAt 独立刷新不参与指纹——仅刷时戳的端态仍可逆写', async () => {
    const row = insertAnnotation('A')
    expect((await submitCommentSave(row.id, row, 'B')).status).toBe('committed')
    const unitId = coordinator.getSnapshot(generation).past[0]!.unitId
    repos.annotations.update({ ...rowOf(row.id), updatedAt: '2026-02-03T04:05:06.000Z' })
    expect((await submitReverse('undo', unitId, 1)).status).toBe('committed')
    expect(rowOf(row.id).comment).toBe('A')
    expect(coordinator.getSnapshot(generation).future).toHaveLength(1)
  })

  it('矩阵③ 主侧面 同号同载荷重发共享终态：零第二项零第二次写', async () => {
    const row = insertAnnotation('A')
    const first = await submitCommentSave(row.id, row, 'B', 7, 'w9b-replay')
    expect(first.status).toBe('committed')
    expect(first.committedVersion).toBe(1)
    const firstRow = rowOf(row.id)
    // 丢回执核账同口径：同号同载荷重发，只共享一次执行与终态
    const replay = await submitCommentSave(row.id, row, 'B', 7, 'w9b-replay')
    expect(replay.status).toBe('committed')
    expect(replay.committedVersion).toBe(first.committedVersion)
    expect(rowOf(row.id).updatedAt).toBe(firstRow.updatedAt)
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual(['w9b-replay'])
    expect(coordinator.getSnapshot(generation).version).toBe(1)
  })

  it('矩阵④ 结算 deps=paper+annotation+comment：身份取事务内实读行', async () => {
    const row = insertAnnotation('A')
    expect((await submitCommentSave(row.id, row, 'B')).status).toBe('committed')
    const unit = coordinator.getSnapshot(generation).past[0]!
    const keyText = (keys: readonly unknown[]): string[] =>
      keys.map((key) => `${(key as { kind: string }).kind}:${(key as { id: string }).id}`)
    expect(keyText(unit.entityDeps!.forward)).toEqual([
      `paper:${paperId}`, `annotation:${row.id}`, `comment:${row.id}`
    ])
    expect(keyText(unit.entityDeps!.inverse)).toEqual([
      `paper:${paperId}`, `annotation:${row.id}`, `comment:${row.id}`
    ])
  })
})
