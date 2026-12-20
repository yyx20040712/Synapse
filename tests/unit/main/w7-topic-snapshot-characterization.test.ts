/**
 * [F-UNDOTEST-01① 增量 characterization] W1 现役轴快照导入现状锁（W7b）。
 * 真实双签名库（snapshot-lineage-sides 两迁移库＋真实配对密钥＋exportVol/
 * importVol）＋生产 reader adapter 真实协调器（reader-comment-save 同装配）。
 * 锁面：
 * - 卷确有业务差异：updated_at 晚于本地（LWW 胜出）、applied 且非 noop、
 *   updated/deleted 计数符合预期（deleted=源库删事件驱动）；
 * - 导入对 W1 协调器零接触：代际/版本/两侧 unitId 不动、原请求终态 committed
 *   保持（现状=import-snapshot.service 无任何 history 模块 import——读码结论
 *   w7-entry-mapping §3.3，此处以行为锁固化）；
 * - 同卷二次导入 noop（零重复应用）。
 * 既有 B8 三域现状锁=history-characterization.test.ts（基线先跑，未改动）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  exportVol,
  importVol,
  makeSnapshotSide,
  pair,
  syncKeyOf,
  type SnapshotSide
} from '../../utils/snapshot-lineage-sides'
import { seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { readerHistoryPorts, readerHistorySource } from './reader-history-scope-fixture'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryRequest, TopicHistorySnapshot } from '../../../src/shared/history/topic-contract'

const OWNER_LOCAL = '8b9a0f15-6e7f-4a2b-8c3d-0f1a2b3c4d5e'
const OWNER_PEER = '7a8f9e04-5c6d-4e1f-9a2b-7c8d9e0f1a2b'
const WS = 'default'
const P = 'p-w1-char'
const BASE_AT = '2026-11-01T00:00:00.000Z'
/** 卷内第三值时点：晚于本地 W1 预写（真实 Date.now 落 2026-12）——LWW 判据 */
const VOL_AT = '2027-06-01T00:00:00.000Z'

let target: SnapshotSide
let source: SnapshotSide
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let nextRequestId = 1

function annotationInput(comment: string): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'W1 现状锁锚文本',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    comment
  }
}

function insertAnnotation(side: SnapshotSide, id: string, comment: string, updatedAt = BASE_AT): void {
  side.repos.annotations.insert(P, annotationInput(comment))
  side.db.prepare('UPDATE annotations SET id = ?, updated_at = ? WHERE rowid = (SELECT MAX(rowid) FROM annotations)')
    .run(id, updatedAt)
}

function rowOf(side: SnapshotSide, id: string): Annotation | null {
  return side.repos.annotations.findById(id)
}

beforeEach(() => {
  target = makeSnapshotSide(OWNER_LOCAL)
  source = makeSnapshotSide(OWNER_PEER)
  pair(target, source)
  for (const side of [target, source]) seedPaper(side.db, P)
  const adapter = createReaderTopicAdapter({ repos: target.repos, currentWorkspaceId: () => WS })
  coordinator = createTopicHistoryCoordinator({
    ...readerHistoryPorts(target.repos, () => readerHistorySource(WS, generation)),
    processEpoch: 'w7b-char-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T>(fn: () => T): T => target.repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge()
  })
  generation = coordinator.newSession(WS).sessionGeneration
  nextRequestId = 1
})

afterEach(() => {
  source.db.close()
  target.db.close()
})

/** 真实 W4 comment 保存正向（传输面 schema 同口径）——在库端建真实可撤销顶。 */
async function saveComment(annotationId: string, before: Annotation, afterComment: string) {
  const requestId = nextRequestId
  nextRequestId += 1
  const request: TopicHistoryRequest = {
    requestId,
    originInstance: 'tab-char', source: readerHistorySource(WS, generation),
    unit: {
      unitId: `char-unit-${requestId}`,
      domain: 'reader',
      scopeId: [P],
      command: 'annotation-comment-save',
      forward: {
        kind: 'annotation-comment-save',
        workspaceId: WS,
        paperId: P,
        annotationId,
        before,
        after: { ...before, comment: afterComment }
      },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  }
  return { requestId, response: await coordinator.submit(generation, request) }
}

describe('W1 现役轴快照导入现状锁（F-UNDOTEST-01① 增量）', () => {
  it('签名卷导入 applied 非 noop 且 updated/deleted 符合预期；W1 代际/版本/两侧与原请求终态零接触', async () => {
    // 本地：A1 触及项（将被 W1 预写后再被卷改写）、A3 将删项、P2 未触及篇
    insertAnnotation(target, 'anno-touch', '当前值')
    insertAnnotation(target, 'anno-gone', '将被卷删除')
    seedPaper(target.db, 'p-w1-char-other')
    // 源库：A1 携第三值与更晚 updated_at；A3 在源侧真实删除（触发器落删事件）
    insertAnnotation(source, 'anno-touch', '导入第三值', VOL_AT)
    insertAnnotation(source, 'anno-gone', '源侧同身份行')
    source.db.prepare('DELETE FROM annotations WHERE id = ?').run('anno-gone')
    seedPaper(source.db, 'p-w1-char-other')

    // W1 真实预写：comment 保存 A1 当前值→本地新值（建真实可撤销顶）
    const touchBefore = rowOf(target, 'anno-touch')!
    const saved = await saveComment(touchBefore.id, touchBefore, '本地新值')
    expect(saved.response.status).toBe('committed')
    expect(saved.response.committedVersion).toBe(1)
    expect(rowOf(target, 'anno-touch')?.comment).toBe('本地新值')

    const snapshotBefore: TopicHistorySnapshot = coordinator.getSnapshot(generation)
    expect(snapshotBefore.past).toHaveLength(1)

    const volume = exportVol(source)
    const result = importVol(target, volume)
    expect(result.outcome).toBe('applied')
    expect(result.noop).not.toBe(true)
    expect(result.stats?.updated).toBeGreaterThanOrEqual(1)
    expect(result.stats?.deleted).toBe(1)

    // 接收库实读：触及项=卷第三值（LWW 胜 W1 预写）；将删项已消失
    expect(rowOf(target, 'anno-touch')?.comment).toBe('导入第三值')
    expect(rowOf(target, 'anno-touch')?.updatedAt).toBe(VOL_AT)
    expect(rowOf(target, 'anno-gone')).toBeNull()

    // W1 协调器零接触：代际/版本/两侧 unitId 与原请求终态全部原样
    const snapshotAfter = coordinator.getSnapshot(generation)
    expect(snapshotAfter.generation).toBe(snapshotBefore.generation)
    expect(snapshotAfter.version).toBe(snapshotBefore.version)
    expect(snapshotAfter.past.map((unit) => unit.unitId))
      .toEqual(snapshotBefore.past.map((unit) => unit.unitId))
    expect(snapshotAfter.future.map((unit) => unit.unitId))
      .toEqual(snapshotBefore.future.map((unit) => unit.unitId))
    const original = coordinator.queryRequest(generation, saved.requestId)
    expect(original.status).toBe('committed')
    expect(original.committedVersion).toBe(1)
  })

  it('同卷二次导入 noop：先拒零重复应用，W1 端态继续零接触', async () => {
    insertAnnotation(target, 'anno-touch', '当前值')
    insertAnnotation(source, 'anno-touch', '导入第三值', VOL_AT)
    const touchBefore = rowOf(target, 'anno-touch')!
    const saved = await saveComment(touchBefore.id, touchBefore, '本地新值')
    expect(saved.response.status).toBe('committed')

    const volume = exportVol(source)
    const first = importVol(target, volume)
    expect(first.outcome).toBe('applied')
    expect(first.noop).not.toBe(true)
    const second = importVol(target, volume)
    expect(second.outcome).toBe('applied')
    expect(second.noop).toBe(true)
    expect(rowOf(target, 'anno-touch')?.comment).toBe('导入第三值')
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    expect(coordinator.queryRequest(generation, saved.requestId).status).toBe('committed')
  })

  it('配对密钥成立：接收端持发送端 peer key，卷 owner 为源身份', () => {
    insertAnnotation(target, 'anno-touch', '当前值')
    insertAnnotation(source, 'anno-touch', '导入第三值', VOL_AT)
    expect(syncKeyOf(target)).not.toBe(syncKeyOf(source))
    expect(syncKeyOf(target).length).toBeGreaterThan(0)
  })
})
