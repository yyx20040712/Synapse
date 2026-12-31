/**
 * [T6-A] 重挂资格与图命令判属共存回归（同一 coordinator 双域真实夹具——reader
 * 局部文本和解 + lineage 图命令；夹具做法同 topic-history-reconcile /
 * topic-history-finalize W4 格：真实 reader adapter + reconcile judge + 真实
 * lineage adapter，非合成探针，不改内部表）。契约：真实建立可重挂资格
 * （annotation-comment-save 真写→旁路逆写→reconcile removed 登记锚与原单元）
 * 后，跨夹图写被新增保护层拒绝且零写、不动版本——既有资格不消费不移位；以
 * 原资格、原锚实际重挂成功，核对 unitId、双侧顺序与版本。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLineageDb, seedFolder, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryRequestSchema, topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

import { fixtureFolderPorts, fixtureSource } from '../../utils/history-folder-fixture'

const source = () => fixtureSource(WS, generation, A)
let db: Db
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId: number

const WS = 'default'
const A = 'f-a' // 声明夹
const B = 'f-b' // 实际归属夹
const PAPER = 'p-rem'

function annotationInput(comment: string): AnnotationInput {
  return {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'T6-A anchor',
    prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment
  }
}

beforeEach(() => {
  const made = makeLineageDb()
  db = made.db
  repos = made.repos
  seedFolder(db, A, '甲图')
  seedFolder(db, B, '乙图')
  seedPaper(db, PAPER, A)
  seedPaper(db, 'p1', B)
  seedPaper(db, 'p2', B)
  for (const [id, paperId] of [['n1', 'p1'], ['n2', 'p2']] as const) {
    repos.lineage.upsertNode({ id, paperId, title: `乙文${id}`, year: 2026, month: 1, slot: 0, folderId: B, x: null, y: null })
  }
  coordinator = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, source),
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => WS })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => WS })]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge()
  })
  generation = coordinator.newSession(WS).sessionGeneration
  nextRequestId = 1
})

afterEach(() => db.close())

async function submitParsed(request: TopicHistoryRequest) {
  const parsed = topicHistoryRequestSchema.parse(request)
  return topicHistoryResponseSchema.parse(await coordinator.submit(generation, parsed))
}

async function saveComment(row: Annotation, afterComment: string): Promise<TopicHistoryUnit> {
  const requestId = nextRequestId++
  const unit: TopicHistoryUnit = {
    unitId: `save-${requestId}`, domain: 'reader', scopeId: [PAPER], command: 'annotation-comment-save',
    forward: { kind: 'annotation-comment-save', workspaceId: WS, paperId: PAPER, annotationId: row.id, before: row, after: { ...row, comment: afterComment } },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
  const response = await submitParsed({ requestId, unit, originInstance: 'tab-rem', source: source() })
  if (response.status !== 'committed') throw new Error(`comment 保存失败：${response.status}`)
  const settled = coordinator.getSnapshot(generation).past.find((c) => c.unitId === unit.unitId)
  if (settled === undefined) throw new Error('结算单元缺失')
  return settled
}

function reconcileRequest(input: {
  annotationId: string; relatedUnitId: string; source: 'local-undo' | 'local-redo'
  actualEndRow: Annotation; expectedHistoryVersion: number
  remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
}): TopicHistoryRequest {
  return {
    requestId: nextRequestId++, originInstance: 'tab-rem', source: source(),
    reconcile: {
      kind: 'text-local-reconcile', workspaceId: WS, paperId: PAPER,
      annotationId: input.annotationId, relatedUnitId: input.relatedUnitId, source: input.source,
      actualEndRow: input.actualEndRow, expectedHistoryVersion: input.expectedHistoryVersion,
      ...(input.remount === undefined ? {} : { remount: input.remount })
    }
  }
}

const rowOfComment = (id: string): string => (db.prepare('SELECT comment FROM annotations WHERE id = ?').get(id) as { comment: string }).comment
const changes = (): number => (db.prepare('SELECT total_changes() AS c').get() as { c: number }).c

describe('T6-A 重挂资格与判属共存', () => {
  it('跨夹图写拒绝零写不消费资格；原资格原锚重挂成功（unitId/双侧序/版本核对）', async () => {
    // ① 真实建立资格：reader 真写 A→B→旁路逆写回 A→reconcile removed 登记
    const row = repos.annotations.insert(PAPER, annotationInput('A'))
    const unit = await saveComment(row, 'B')
    expect(rowOfComment(row.id)).toBe('B')
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    const removed = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit.unitId, source: 'local-undo',
      actualEndRow: { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }, expectedHistoryVersion: 1
    }))
    expect(removed.status).toBe('committed')
    expect(removed.reconcile?.outcome).toBe('removed')
    const anchor = removed.reconcile?.removedAnchor
    const grantUnit = removed.reconcile?.removedUnit
    expect(anchor).toEqual({ side: 'past', predecessorUnitId: null })
    expect(grantUnit?.unitId).toBe(unit.unitId)
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(coordinator.getSnapshot(generation).version).toBe(2)
    // ② 跨夹图写：声明甲实际乙（新增保护层拒绝零写——旧实现写穿=红证）
    repos.lineage.upsertEdge({ id: 'e', fromNode: 'n1', toNode: 'n2', label: '原文' })
    const frozen = lineageEdgeStateOf(repos.lineageHistory.getEdge('e')!)
    const c0 = changes()
    const cross = await submitParsed({
      requestId: nextRequestId++, originInstance: String(generation), source: source(),
      unit: { unitId: 'u-cross', domain: 'lineage', command: 'edge-label', scopeId: [A], forward: { kind: 'edge-label', workspaceId: WS, folderId: A, edgeId: 'e', expected: frozen, label: '改于乙' }, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } } }
    })
    expect(cross.status).toBe('rejected')
    expect(cross.reason).toBe('conditional-write-conflict')
    expect(changes()).toBe(c0)
    expect(coordinator.getSnapshot(generation).version).toBe(2) // 拒绝不动版本——资格不受累
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    // ③ 原资格原锚重挂：旁路正写落 B（local-redo 语义）后原位插回
    repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
    const remount = await submitParsed(reconcileRequest({
      annotationId: row.id, relatedUnitId: unit.unitId, source: 'local-redo',
      actualEndRow: { ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' }, expectedHistoryVersion: 2,
      remount: { anchor: anchor!, unit: grantUnit! }
    }))
    expect(remount.status).toBe('committed')
    expect(remount.reconcile?.remountedUnit?.unitId).toBe(unit.unitId)
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(3) // 重挂恰推进一次（拒绝未动版本 2→重挂 3）
    expect(snapshot.past.map((u) => u.unitId)).toEqual([unit.unitId])
    expect(snapshot.future).toHaveLength(0)
    expect(rowOfComment(row.id)).toBe('B')
  })
})
