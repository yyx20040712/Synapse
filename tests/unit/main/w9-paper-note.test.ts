/**
 * W9① 总评全局历史接入（paper-note-save）：真实迁移 SQLite＋生产 adapter＋W1
 * 协调器。断言：缺行/在场空行起步首写各一单元且撤销=更新同 ID 空行（不是
 * notes.remove）、redo 以该空物理行作 expected；两次自动保存 A→B/B→C 相邻也
 * 两项；中插图节点 X 后撤 C→B、X、B→A 重做对称；同值/缺行空文 no_change 零项
 * 零造行；expected 旁路改写/外部真删拒绝零写；局部逆写一次后和解完全抵消
 * （移栈＋重挂锚）、局部 redo 原位重挂、部分抵消（after 与两方向 expected 同
 * 改指）、重叠端态零写移栈；同号重发共享终态零第二项；deps=paper+实际 noteId；
 * 传输 schema 只允许 reader 域总评命令与单目标 note 和解。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema, topicHistoryResponseSchema, topicHistorySubmitReqSchema } from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import type { Note } from '../../../src/shared/models/note'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let db: Db
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const workspace = 'default'
const paperId = 'p-1'

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedPaper(db, paperId)
  const adapters = new Map([
    ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })],
    ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => workspace })]
  ] as const)
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w9-note-epoch',
    domainAdapters: adapters,
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge()
  })
  generation = coordinator.newSession(workspace).sessionGeneration
  nextRequestId = 1
})

afterEach(() => {
  db.close()
})

const noteOf = (): Note | null => repos.notes.findByPaper(paperId)

function submitParsed(request: TopicHistoryRequest): Promise<ReturnType<typeof topicHistoryResponseSchema.parse>> {
  const parsed = topicHistoryRequestSchema.parse(request)
  topicHistorySubmitReqSchema.parse({ generation, request: parsed })
  return coordinator.submit(generation, parsed).then((response) => topicHistoryResponseSchema.parse(response))
}

/** 冻结正向请求提交（载荷与 renderer notes-topic-write 同构：contentMd+expectedRow）。 */
async function submitNoteSave(content: string, expectedRow: Note | null, unitId?: string, forceRequestId?: number) {
  const requestId = forceRequestId ?? nextRequestId
  if (forceRequestId === undefined) nextRequestId += 1
  return submitParsed({
    requestId, originInstance: 'tab-w9',
    unit: {
      unitId: unitId ?? `note-${requestId}`, domain: 'reader', scopeId: [paperId], command: 'paper-note-save',
      forward: { kind: 'paper-note-save', workspaceId: workspace, paperId, contentMd: content, expectedRow },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    } satisfies TopicHistoryUnit
  })
}

async function submitReverse(direction: 'undo' | 'redo', expectedUnitId: string, expectedHistoryVersion: number) {
  const request: TopicHistoryRequest = {
    requestId: nextRequestId++, direction, expectedUnitId, expectedHistoryVersion, originInstance: 'tab-w9'
  }
  return submitParsed(request)
}

function noteReconcile(input: {
  relatedUnitId: string
  source: 'local-undo' | 'local-redo'
  actualEndRow: Note
  expectedHistoryVersion: number
  remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
}): TopicHistoryRequest {
  return {
    requestId: nextRequestId++,
    reconcile: {
      kind: 'text-local-reconcile', workspaceId: workspace, paperId, noteId: input.actualEndRow.id,
      relatedUnitId: input.relatedUnitId, source: input.source, actualEndRow: input.actualEndRow,
      expectedHistoryVersion: input.expectedHistoryVersion,
      ...(input.remount === undefined ? {} : { remount: input.remount })
    }
  }
}

/** 局部逆写的恰一次 SQLite 写（W4 和解测试同口径——updatedAt 独立刷新）。 */
const writeDirect = (_from: Note, content: string): Note => repos.notes.upsert({ paperId, contentMd: content })

/** [批二 C9] 图域正向样本换保留成员 edge-label（真协调器件——两节点+实边行备种）。 */
async function pushEdgeLabel(edgeId: string, label: string): Promise<string> {
  repos.lineage.upsertNode({ id: `${edgeId}-a`, paperId, title: `图卡${edgeId}A`, year: 2026, month: 1, slot: 0, x: null, y: null })
  repos.lineage.upsertNode({ id: `${edgeId}-b`, paperId: null, title: `图卡${edgeId}B`, year: 2026, month: 1, slot: 1, x: null, y: null })
  const edge = repos.lineage.upsertEdge({ id: edgeId, fromNode: `${edgeId}-a`, toNode: `${edgeId}-b`, label: '初始名' })
  const moved = await submitParsed({
    requestId: nextRequestId++, originInstance: 'graph-w9',
    unit: {
      unitId: `label-${edgeId}`, domain: 'lineage', scopeId: ['__main__'], command: 'edge-label',
      forward: { kind: 'edge-label', workspaceId: workspace, folderId: '__main__', edgeId, expected: lineageEdgeStateOf(edge), label },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  })
  expect(moved.status).toBe('committed')
  return `label-${edgeId}`
}

const pastIds = (): string[] => coordinator.getSnapshot(generation).past.map((item) => item.unitId)

describe('W9① 总评 paper-note-save', () => {
  it('缺行起步首写：一单元、undo 更新同 ID 为空行（不删行）、redo 以空物理行作 expected 重写', async () => {
    expect(noteOf()).toBeNull()
    const response = await submitNoteSave('A', null, 'n1')
    expect(response.status).toBe('committed')
    const after = noteOf()
    expect(after?.contentMd).toBe('A')
    const settled = coordinator.getSnapshot(generation).past[0]!
    expect(settled.command).toBe('paper-note-save')
    // deps=paper+实际 noteId（事务内实读身份重建）
    const depIds = [...settled.entityDeps!.forward, ...settled.entityDeps!.inverse].map((key) => `${key.kind}:${(key as { id: string }).id}`)
    expect(depIds).toContain(`paper:${paperId}`)
    expect(depIds).toContain(`note:${after!.id}`)
    expect((settled.forward as { before: Note | null }).before).toBeNull()
    const undo = await submitReverse('undo', 'n1', 1)
    expect(undo.status).toBe('committed')
    const undoneRow = noteOf()
    expect(undoneRow).not.toBeNull()
    expect(undoneRow!.id).toBe(after!.id)
    expect(undoneRow!.contentMd).toBe('')
    expect(coordinator.getSnapshot(generation).future.map((item) => item.unitId)).toEqual(['n1'])
    const redo = await submitReverse('redo', 'n1', 2)
    expect(redo.status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('A')
    expect(noteOf()?.id).toBe(after!.id)
  })

  it('在场空行起步：before=空行整行，undo 恢复空行、redo 重写值，端态对称', async () => {
    const empty = repos.notes.upsert({ paperId, contentMd: '' })
    const response = await submitNoteSave('A', empty, 'n1')
    expect(response.status).toBe('committed')
    const forward = (coordinator.getSnapshot(generation).past[0]!.forward) as { before: Note | null; after: Note }
    expect(forward.before).not.toBeNull()
    expect(forward.before!.id).toBe(empty.id)
    expect(forward.before!.contentMd).toBe('')
    const undo = await submitReverse('undo', 'n1', 1)
    expect(undo.status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('')
    expect(noteOf()?.id).toBe(empty.id)
    const redo = await submitReverse('redo', 'n1', 2)
    expect(redo.status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('A')
  })

  it('两次自动保存 A→B/B→C 相邻也两项；中插图节点 X 后撤 C→B、X、B→A，重做对称', async () => {
    await submitNoteSave('A', null, 'nA')
    await submitNoteSave('B', noteOf(), 'nB')
    expect(pastIds()).toEqual(['nA', 'nB'])
    const moveX = await pushEdgeLabel('edge-x', '改X名')
    await submitNoteSave('C', noteOf(), 'nC')
    expect(pastIds()).toEqual(['nA', 'nB', moveX, 'nC'])
    expect((await submitReverse('undo', 'nC', 4)).status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('B')
    expect((await submitReverse('undo', moveX, 5)).status).toBe('committed')
    expect(repos.lineageHistory.getEdge('edge-x')!.label).toBe('初始名')
    expect((await submitReverse('undo', 'nB', 6)).status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('A')
    expect(pastIds()).toEqual(['nA'])
    expect((await submitReverse('redo', 'nB', 7)).status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('B')
    expect((await submitReverse('redo', moveX, 8)).status).toBe('committed')
    expect(repos.lineageHistory.getEdge('edge-x')!.label).toBe('改X名')
    expect((await submitReverse('redo', 'nC', 9)).status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('C')
    expect(pastIds()).toEqual(['nA', 'nB', moveX, 'nC'])
  })

  it('同值保存与缺行空文均 no_change：零项零造行（空定稿不造行）', async () => {
    // 缺行且目标空文先验（行未存在时）：零造行零单元
    expect((await submitNoteSave('', null, 'n0')).status).toBe('no_change')
    expect(noteOf()).toBeNull()
    expect((await submitNoteSave('A', null, 'n1')).status).toBe('committed')
    expect((await submitNoteSave('A', noteOf(), 'n2')).status).toBe('no_change')
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual(['n1'])
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    expect(noteOf()?.contentMd).toBe('A')
  })

  it('expected 旁路改写与外部真删：拒绝零写零单元，不放过多', async () => {
    await submitNoteSave('A', null, 'n1')
    repos.notes.upsert({ paperId, contentMd: '旁路值' })
    expect((await submitReverse('undo', 'n1', 1)).status).toBe('rejected')
    expect(noteOf()?.contentMd).toBe('旁路值')
    expect(pastIds()).toEqual(['n1'])
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    // 外部真删后逆写拒绝（不复活、不降级普通写）
    db.prepare('DELETE FROM notes WHERE paper_id = ?').run(paperId)
    expect((await submitReverse('undo', 'n1', 1)).status).toBe('rejected')
    expect(noteOf()).toBeNull()
    expect(pastIds()).toEqual(['n1'])
  })

  it('局部逆写一次＋完全抵消：移栈、锚=前驱；局部 redo 原位重挂、无关项不动', async () => {
    await submitNoteSave('A', null, 'nA')
    await submitNoteSave('B', noteOf(), 'nB')
    const moveX = await pushEdgeLabel('edge-x', '改X名')
    expect(pastIds()).toEqual(['nA', 'nB', moveX])
    // 局部撤销恰一次逆写落库 A（nB 前值）→ 完全抵消 nB
    const removed = await submitParsed(noteReconcile({
      relatedUnitId: 'nB', source: 'local-undo', actualEndRow: writeDirect(noteOf()!, 'A'), expectedHistoryVersion: 3
    }))
    expect(removed.status).toBe('committed')
    expect(removed.reconcile?.removedUnit?.unitId).toBe('nB')
    expect(removed.reconcile?.removedAnchor).toEqual({ side: 'past', predecessorUnitId: 'nA' })
    expect(pastIds()).toEqual(['nA', moveX])
    // 局部重做（逆写落库后值 B）→ 原位重挂，无关项/future 不动
    const remount = await submitParsed(noteReconcile({
      relatedUnitId: 'nB', source: 'local-redo', actualEndRow: writeDirect(noteOf()!, 'B'), expectedHistoryVersion: 4,
      remount: { anchor: { side: 'past', predecessorUnitId: 'nA' }, unit: removed.reconcile!.removedUnit! }
    }))
    expect(remount.status).toBe('committed')
    expect(remount.reconcile?.outcome).toBe('remounted')
    expect(pastIds()).toEqual(['nA', 'nB', moveX])
    expect(noteOf()?.contentMd).toBe('B')
  })

  it('部分抵消：after 与两方向 expected 同改指实际端态，全局撤销回前值、重做写实际端态', async () => {
    await submitNoteSave('A', null, 'nA')
    await submitNoteSave('C', noteOf(), 'nC')
    // 局部撤销只回到中间值 M（未落库合并单元）
    const repointed = await submitParsed(noteReconcile({
      relatedUnitId: 'nC', source: 'local-undo', actualEndRow: writeDirect(noteOf()!, 'M'), expectedHistoryVersion: 2
    }))
    expect(repointed.status).toBe('committed')
    expect(repointed.reconcile?.repointedUnit?.forward).toMatchObject({ after: { contentMd: 'M' } })
    const unit = coordinator.getSnapshot(generation).past.find((item) => item.unitId === 'nC')!
    expect(unit.inverse.redo).toMatchObject({ row: { contentMd: 'M' } })
    expect(unit.inverse.undo).toMatchObject({ expected: { contentMd: 'M' }, row: { contentMd: 'A' } })
    expect((await submitReverse('undo', 'nC', 3)).status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('A')
    expect((await submitReverse('redo', 'nC', 4)).status).toBe('committed')
    expect(noteOf()?.contentMd).toBe('M')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(2)
  })

  it('重叠端态：撤销目标已等于实际端态 → 零写移栈（零 SQL、updatedAt 不变）', async () => {
    await submitNoteSave('A', null, 'nA')
    await submitNoteSave('B', noteOf(), 'nB')
    // 局部逆写已落库 A 而和解未及派发：全局撤销遇重叠端态零写移栈
    const reverted = writeDirect(noteOf()!, 'A')
    const undo = await submitReverse('undo', 'nB', 2)
    expect(undo.status).toBe('committed')
    expect(undo.reason).toBe('zero-write-settled')
    expect(noteOf()?.contentMd).toBe('A')
    expect(noteOf()?.updatedAt).toBe(reverted.updatedAt)
    expect(pastIds()).toEqual(['nA'])
    expect(coordinator.getSnapshot(generation).future.map((item) => item.unitId)).toEqual(['nB'])
  })

  it('同号同载荷重发共享终态：零第二项零第二次写', async () => {
    const first = await submitNoteSave('A', null, 'n1')
    expect(first.status).toBe('committed')
    const firstRow = noteOf()
    // 同号同载荷重发（丢回执核账同口径）：共享一次执行与终态，零第二单元零第二次写
    const replay = await submitNoteSave('A', null, 'n1', first.requestId!)
    expect(replay.status).toBe('committed')
    expect(replay.committedVersion).toBe(first.committedVersion)
    expect(noteOf()?.updatedAt).toBe(firstRow?.updatedAt)
    expect(pastIds()).toEqual(['n1'])
  })

  it('传输 schema 只允许 reader 域总评命令与单目标 note 和解（混填/缺填拒绝）', () => {
    const lineageUnit = {
      unitId: 'bad', domain: 'lineage' as const, scopeId: [paperId], command: 'paper-note-save',
      forward: { kind: 'paper-note-save', workspaceId: workspace, paperId, contentMd: 'A', expectedRow: null },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    expect(() => topicHistoryRequestSchema.parse({ requestId: 99, unit: lineageUnit })).toThrow()
    // noteId 与 annotationId 双填/缺填：两个和解成员都 strict 拒绝
    const dual = (target: Record<string, unknown>): TopicHistoryRequest => ({
      requestId: nextRequestId++,
      reconcile: {
        kind: 'text-local-reconcile', workspaceId: workspace, paperId, relatedUnitId: 'n1',
        source: 'local-undo', actualEndRow: noteOf(), expectedHistoryVersion: 0, ...target
      }
    })
    expect(() => topicHistoryRequestSchema.parse(dual({ noteId: 'x', annotationId: 'y' }))).toThrow()
    expect(() => topicHistoryRequestSchema.parse(dual({}))).toThrow()
  })
})
