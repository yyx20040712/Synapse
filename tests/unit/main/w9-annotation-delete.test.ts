/**
 * W9③ 独立批注删除合约（矩阵③行·正向与改指面）。真实迁移 SQLite＋生产 reader
 * adapter＋W1 协调器，逐项核 w9-impl-plan §4 提交③：
 * 1) 正向独立删除在 W1 内严格比对非空实读行——删除前冻全行、删后核缺席，不可用
 *    裸幂等 ack 冒充实删；结算 forward=实读删前行、inverse.undo=重建载荷（input+
 *    无回显）、deps 两向=paper+annotation+comment；
 * 2) 冻结后旁路改行拒绝零写零残留；畸形同名载荷 strict 拒；错 ID 拒绝；
 * 3) 撤删重建从冻结业务行 insert 得新 UUID（业务值保留、createdAt 新）、结算改指
 *    selected 三侧＋deps、dependencyUnits 同提交改指两侧既有 create/comment 单元
 *    （含嵌套实读行）；旧 UUID 在新可执行载荷中消失；
 * 4) 同篇无关与他篇同文字零触碰；重做再删严格期望最新重建行（旁路改行拒绝、复原
 *    放行）；重建核读失败→整事务回滚零残留。
 * 全旅程/同号重发/W7a 拒绝键见同目录 w9-annotation-delete-journey.test.ts（分件
 * ——测试件 ≤300 行预算，拆件不挪松断言）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'
import { multiInput } from '../../utils/annotation-parts'
import { columnInput } from '../../utils/annotation-column'
import { createSubmitParsed } from './reader-history-scope-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import { annotationInputSchema } from '../../../src/shared/models/annotation'

let db: Db
let realRepos: Repos
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number
/** 重建核读注入（verifyVoid 时 insert 后的 findById 恒 null——W1 事务内失败→回滚） */
let verifyVoid: boolean
let insertArmed: boolean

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
  realRepos = made.repos
  seedPaper(db, paperId)
  verifyVoid = false
  insertArmed = false
  repos = {
    ...realRepos,
    annotations: {
      ...realRepos.annotations,
      insert(paperIdArg: string, input: AnnotationInput) {
        insertArmed = true
        return realRepos.annotations.insert(paperIdArg, input)
      },
      findById(id: string) {
        if (verifyVoid && insertArmed) return null
        return realRepos.annotations.findById(id)
      }
    }
  } as Repos
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w9-del-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // 实库读口走 realRepos（绕开本件 verifyVoid 注入——门只读真实行）
    ...fixtureFolderPorts(realRepos, activeSource)
  })
  generation = coordinator.newSession(workspace).sessionGeneration
  nextRequestId = 1
})

afterEach(() => db.close())

// [T6.3-B] 传输面提交信封迁 reader-history-scope-fixture（沿传输面校验：请求体与
// 信封都过 schema——IPC 白名单同口径）
const submitParsed = createSubmitParsed(() => coordinator, () => generation)

async function submitCreate(comment: string): Promise<Annotation> {
  const response = await submitParsed({
    requestId: nextRequestId++,
    originInstance: 'tab-w9d',
    source: activeSource(),
    unit: {
      unitId: `w9d-create-${nextRequestId}`,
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

async function submitCommentSave(annotationId: string, before: Annotation, afterComment: string): Promise<void> {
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
}

async function submitDelete(row: Annotation): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  return submitParsed({
    requestId: nextRequestId++,
    originInstance: 'tab-w9d',
    source: activeSource(),
    unit: {
      unitId: `w9d-delete-${nextRequestId - 1}`,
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

function requireRow(annotationId: string): Annotation {
  const row = realRepos.annotations.findById(annotationId)
  if (row === null) throw new Error('标注行缺失')
  return row
}

function keyText(keys: readonly unknown[]): string[] {
  return keys.map((key) => `${(key as { kind: string }).kind}:${(key as { id: string }).id}`)
}

describe('W9③ 独立批注删除合约（正向与改指）', () => {
  it('交错选文一次撤删恢复全部原段及已提交批注，重做只删新实例', async () => {
    const input = { ...multiInput(), comment: '已提交的批注' }
    const row = realRepos.annotations.insert(paperId, input)
    expect((await submitDelete(row)).status).toBe('committed')
    const units = coordinator.getSnapshot(generation).past
    expect(units).toHaveLength(1)
    expect(units[0]!.inverse.undo).toMatchObject({ input })
    expect((await submitReverse('undo', units[0]!.unitId)).status).toBe('committed')
    const restored = realRepos.annotations.listByPaper(paperId)
    expect(restored).toHaveLength(1)
    expect(restored[0]!.id).not.toBe(row.id)
    expect(restored[0]).toMatchObject(input)
    expect((await submitReverse('redo', units[0]!.unitId)).status).toBe('committed')
    expect(realRepos.annotations.countByPaper(paperId)).toBe(0)
  })

  it('跨栏锚一次撤删恢复全部原段及已提交批注并更换 ID，重做整条删除', async () => {
    const input = annotationInputSchema.parse(columnInput())
    const row = realRepos.annotations.insert(paperId, input)
    expect(row.multiAnchor).toEqual(input.multiAnchor)
    expect((await submitDelete(row)).status).toBe('committed')
    const units = coordinator.getSnapshot(generation).past
    expect(units).toHaveLength(1)
    expect(units[0]!.inverse.undo).toMatchObject({ input })
    expect((await submitReverse('undo', units[0]!.unitId)).status).toBe('committed')
    const restored = realRepos.annotations.listByPaper(paperId)
    expect(restored).toHaveLength(1)
    expect(restored[0]!.id, '撤销重建换新 ID').not.toBe(row.id)
    expect(restored[0]).toMatchObject(input)
    expect(restored[0]!.multiAnchor).toEqual(input.multiAnchor)
    expect(restored[0]!.comment).toBe('已提交的跨栏批注')
    expect((await submitReverse('redo', units[0]!.unitId)).status).toBe('committed')
    expect(realRepos.annotations.countByPaper(paperId)).toBe(0)
  })

  it('正向严格实读行：删后缺席、deps 两向三键、结算 forward=实读行 undo=重建载荷', async () => {
    const row = await submitCreate('A')
    await submitCommentSave(row.id, row, 'B')
    const frozen = requireRow(row.id)
    expect((await submitDelete(frozen)).status).toBe('committed')
    expect(realRepos.annotations.findById(row.id)).toBeNull()
    const unit = coordinator.getSnapshot(generation).past.find((item) => item.command === 'annotation-delete')!
    const forward = unit.forward as { annotationId: string; annotation: Annotation }
    expect(forward.annotationId).toBe(row.id)
    expect(forward.annotation).toMatchObject({ comment: 'B', quoteText: '删除探针引文' })
    const undo = unit.inverse.undo as { kind: string; input: AnnotationInput; annotation: Annotation | null }
    expect(undo.kind).toBe('annotation-create')
    expect(undo.annotation).toBeNull()
    expect(undo.input).toEqual(anchorInput('B'))
    expect(unit.inverse.redo).toEqual(forward)
    expect(keyText(unit.entityDeps!.forward)).toEqual(keyText(unit.entityDeps!.inverse))
    expect(keyText(unit.entityDeps!.forward)).toEqual([`paper:${paperId}`, `annotation:${row.id}`, `comment:${row.id}`])
  })

  it('拒绝面：冻结后旁路改行零写；畸形同名 strict 拒；错 ID 拒绝', async () => {
    const row = await submitCreate('A')
    const frozen = requireRow(row.id)
    realRepos.annotations.update({ ...frozen, comment: '旁路值' })
    const bypassed = requireRow(row.id)
    const rejected = await submitDelete(frozen)
    expect(rejected.status).toBe('rejected')
    expect(requireRow(row.id)).toEqual(bypassed)
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    expect(() =>
      // 负例带合法固定来源背景：toThrow 归因于 delete 载荷缺 annotation 实读行（strict），非缺身份
      topicHistoryRequestSchema.parse({
        requestId: nextRequestId++,
        originInstance: 'tab-w9d',
        source: activeSource(),
        unit: {
          unitId: 'w9d-del-malformed',
          domain: 'reader',
          scopeId: [paperId],
          command: 'annotation-delete',
          forward: { kind: 'annotation-delete', workspaceId: workspace, paperId, annotationId: row.id },
          inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
        }
      })
    ).toThrow()
    const other = await submitCreate('C')
    // 错 ID 负例带真实来源：拒绝仍发生在 adapter 的错 ID 核（不被 source 门提前拦截）
    const mismatch = await submitParsed({
      requestId: nextRequestId++,
      originInstance: 'tab-w9d',
      source: activeSource(),
      unit: {
        unitId: 'w9d-del-mismatch',
        domain: 'reader',
        scopeId: [paperId],
        command: 'annotation-delete',
        forward: { kind: 'annotation-delete', workspaceId: workspace, paperId, annotationId: other.id, annotation: frozen },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    })
    expect(mismatch.status).toBe('rejected')
    expect(realRepos.annotations.findById(other.id)).not.toBeNull()
    expect(realRepos.annotations.findById(row.id)).not.toBeNull()
  })

  it('撤删重建：新 UUID＋业务值保留＋createdAt 新；selected 三侧与 deps 改指；两侧既有单元同提交改指', async () => {
    const row = await submitCreate('A')
    await submitCommentSave(row.id, row, 'B')
    const frozen = requireRow(row.id)
    expect((await submitDelete(frozen)).status).toBe('committed')
    const deleteUnitId = coordinator.getSnapshot(generation).past.at(-1)!.unitId
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('committed')
    const rows = realRepos.annotations.listByPaper(paperId)
    expect(rows).toHaveLength(1)
    const rebuilt = rows[0]!
    expect(rebuilt.id).not.toBe(row.id)
    expect(rebuilt.createdAt).not.toBe(frozen.createdAt)
    expect(rebuilt).toMatchObject({ comment: 'B', quoteText: '删除探针引文', page: 0, startOffset: 0, endOffset: 1 })
    const unit = coordinator.getSnapshot(generation).future.find((item) => item.command === 'annotation-delete')!
    const forward = unit.forward as { annotationId: string; annotation: Annotation }
    expect(forward.annotationId).toBe(rebuilt.id)
    expect(forward.annotation.id).toBe(rebuilt.id)
    expect((unit.inverse.undo as { annotation: Annotation | null }).annotation?.id).toBe(rebuilt.id)
    expect(unit.inverse.redo).toEqual(forward)
    expect(keyText(unit.entityDeps!.forward)).toContain(`annotation:${rebuilt.id}`)
    expect(keyText(unit.entityDeps!.inverse)).not.toContain(`annotation:${row.id}`)
    const past = coordinator.getSnapshot(generation).past
    const createUnit = past.find((item) => item.command === 'annotation-create')!
    expect((createUnit.forward as { annotation: Annotation }).annotation.id).toBe(rebuilt.id)
    const commentUnit = past.find((item) => item.command === 'annotation-comment-save')!
    const commentForward = commentUnit.forward as { annotationId: string; after: Annotation }
    expect(commentForward.annotationId).toBe(rebuilt.id)
    expect(commentForward.after.id).toBe(rebuilt.id)
    expect(commentForward.after.comment).toBe('B')
    expect(commentUnit.inverse.undo).toMatchObject({ annotationId: rebuilt.id })
    expect(keyText(createUnit.entityDeps!.forward)).toContain(`annotation:${rebuilt.id}`)
    // 旧 UUID 在两侧新可执行载荷中消失
    expect(JSON.stringify(coordinator.getSnapshot(generation)).includes(`"${row.id}"`)).toBe(false)
  })

  it('同篇无关与他篇同文字零触碰；重做再删严格期望最新重建行', async () => {
    seedPaper(db, 'p-2')
    const row = await submitCreate('A')
    const unrelated = realRepos.annotations.insert(paperId, anchorInput('无关'))
    const otherPaper = realRepos.annotations.insert('p-2', { ...anchorInput('他篇'), quoteText: '删除探针引文' })
    const frozen = requireRow(row.id)
    expect((await submitDelete(frozen)).status).toBe('committed')
    const deleteUnitId = coordinator.getSnapshot(generation).past.at(-1)!.unitId
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('committed')
    const rebuilt = realRepos.annotations.listByPaper(paperId).find((item) => item.comment === 'A')!
    expect((await submitReverse('redo', deleteUnitId)).status).toBe('committed')
    expect(realRepos.annotations.findById(rebuilt.id)).toBeNull()
    expect(requireRow(unrelated.id)).toMatchObject({ comment: '无关' })
    expect(requireRow(otherPaper.id)).toMatchObject({ quoteText: '删除探针引文' })
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('committed')
    const rebuilt2 = realRepos.annotations.listByPaper(paperId).find((item) => item.comment === 'A')!
    realRepos.annotations.update({ ...rebuilt2, comment: '旁路改值' })
    const bypassed = requireRow(rebuilt2.id)
    expect((await submitReverse('redo', deleteUnitId)).status).toBe('rejected')
    expect(requireRow(rebuilt2.id)).toEqual(bypassed)
    realRepos.annotations.update({ ...bypassed, comment: 'A' })
    expect((await submitReverse('redo', deleteUnitId)).status).toBe('committed')
    expect(realRepos.annotations.findById(rebuilt2.id)).toBeNull()
  })

  it('重建核读失败：insert 后结算核真实行不一致→整事务回滚零残留、栈版本不动', async () => {
    const row = await submitCreate('A')
    const frozen = requireRow(row.id)
    expect((await submitDelete(frozen)).status).toBe('committed')
    const deleteUnitId = coordinator.getSnapshot(generation).past.at(-1)!.unitId
    verifyVoid = true
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('rejected')
    expect(realRepos.annotations.listByPaper(paperId)).toHaveLength(0)
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(2)
    expect(snapshot.past).toHaveLength(2)
    expect(snapshot.future).toHaveLength(0)
    verifyVoid = false
    expect((await submitReverse('undo', deleteUnitId)).status).toBe('committed')
    expect(realRepos.annotations.listByPaper(paperId)).toHaveLength(1)
  })
})
