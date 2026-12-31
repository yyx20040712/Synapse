/**
 * [F-UNDOHIST-02 W7b] 快照×W1 横切格（main 侧，真实迁移 SQLite）。
 * - C 格 main 排队变体：真实 adapter.admit 闸挂起已接受的 undo（main 排队），
 *   导入跨排队窗后放行——最终端态重验零写（端态拒绝、栈不移、SQL 0）。
 *   （F3 口径：物理时点=预写已提交、逆写未执行；与 renderer 变体互为两径。）
 * - F4 跨切片格（裁决书 findings）：W7a 删除→拒绝表登记→导入含该实体行的
 *   快照→防复活（INV-132 skippedRevive）与拒绝表均生效、冻结 redo 仍拒零写。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  exportVol,
  importVol,
  makeSnapshotSide,
  pair,
  type SnapshotSide
} from '../../utils/snapshot-lineage-sides'
import { seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { readerHistoryPorts, readerHistorySource } from './reader-history-scope-fixture'
import { createHistoryDeleteFootprintRepo } from '../../../src/main/db/repos/history-delete-footprint.repo'
import { createHistoryDeletePort } from '../../../src/main/services/history/history-delete-boundary'
import { createPapersService } from '../../../src/main/services/library.service'
import { createImportGate } from '../../../src/main/import-gate'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryDomainAdapter, TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

const OWNER_LOCAL = '8b9a0f15-6e7f-4a2b-8c3d-0f1a2b3c4d5e'
const OWNER_PEER = '7a8f9e04-5c6d-4e1f-9a2b-7c8d9e0f1a2b'
const WS = 'default'
const VOL_AT = '2027-06-01T00:00:00.000Z'

function annotationInput(comment: string): AnnotationInput {
  return {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W7b 横切锚文本',
    prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment
  }
}

function insertAnnotation(side: SnapshotSide, paperId: string, id: string, comment: string, updatedAt?: string): Annotation {
  side.repos.annotations.insert(paperId, annotationInput(comment))
  const sets = updatedAt !== undefined ? ', updated_at = ?' : ''
  side.db.prepare(`UPDATE annotations SET id = ?${sets} WHERE rowid = (SELECT MAX(rowid) FROM annotations)`)
    .run(...(updatedAt !== undefined ? [id, updatedAt] : [id]))
  return side.repos.annotations.findById(id)!
}

let sides: Array<SnapshotSide> = []

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  for (const side of sides) side.db.close()
  sides = []
})

function makePair(paperId: string): { target: SnapshotSide; source: SnapshotSide } {
  const target = makeSnapshotSide(OWNER_LOCAL)
  const source = makeSnapshotSide(OWNER_PEER)
  pair(target, source)
  seedPaper(target.db, paperId)
  seedPaper(source.db, paperId)
  sides.push(target, source)
  return { target, source }
}

describe('W7b 快照×W1 横切格', () => {
  it('C main 排队跨导入：admit 闸挂起的真实 undo 放行后端态拒绝零写、栈不移', async () => {
    const { target, source } = makePair('p-cross-c')
    const row = insertAnnotation(target, 'p-cross-c', 'anno-cc', '原始值')
    insertAnnotation(source, 'p-cross-c', 'anno-cc', '导入第三值', VOL_AT)
    const baseAdapter = createReaderTopicAdapter({ repos: target.repos, currentWorkspaceId: () => WS })
    /** 真实 adapter 的 admit 闸（topic-history-coordinator.test:127 同法）——挂起逆向。
     *  包装层只挂 admit 闸；结算单元（含真实 adapter 事务内重建的可信 deps）原样取自
     *  baseAdapter.execute，不需要也不设夹具豁免。 */
    const heldAdmits: Array<() => void> = []
    const gatedAdapter: TopicHistoryDomainAdapter = {
      admit: async (request) => {
        if (!('unit' in request)) {
          await new Promise<void>((resolve) => { heldAdmits.push(resolve) })
        }
        return baseAdapter.admit(request)
      },
      execute: (input) => baseAdapter.execute(input)
    }
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'w7b-cross-epoch',
      domainAdapters: new Map([['reader', gatedAdapter]]),
      ...readerHistoryPorts(target.repos, () => readerHistorySource(WS, generation)),
      withTransaction: <T>(fn: () => T): T => target.repos.withTransaction(fn),
      reconcileJudge: createReaderTextReconcileJudge()
    })
    const generation = coordinator.newSession(WS).sessionGeneration
    const folder = readerHistorySource(WS, generation)
    // 真实 comment 保存/预写（v1 已提交，undo/redo 严格整行已结算）
    const unit: TopicHistoryUnit = {
      unitId: 'cross-c-unit',
      domain: 'reader',
      scopeId: ['p-cross-c'],
      command: 'annotation-comment-save',
      forward: {
        kind: 'annotation-comment-save', workspaceId: WS, paperId: 'p-cross-c',
        annotationId: row.id, before: row, after: { ...row, comment: '预写值' }
      },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    const forwardRequest: TopicHistoryRequest = { requestId: 1, unit, originInstance: 'tab-cross', source: folder }
    const forwardResponse = await coordinator.submit(generation, forwardRequest)
    expect(forwardResponse.status).toBe('committed')
    expect(target.repos.annotations.findById('anno-cc')?.comment).toBe('预写值')
    // 真实 undo 经 admit 闸排队（请求已接受、未执行）
    const undoPromise = coordinator.submit(generation, {
      requestId: 2, direction: 'undo' as const,
      expectedUnitId: 'cross-c-unit',
      expectedHistoryVersion: 1,
      originInstance: 'tab-cross', source: folder
    })
    await vi.waitFor(() => expect(heldAdmits.length).toBe(1))
    expect(coordinator.queryRequest(generation, 2).status).toBe('accepted')
    // 导入跨排队窗（真实 import-snapshot.service）
    const result = importVol(target, exportVol(source))
    expect(result.outcome).toBe('applied')
    expect(target.repos.annotations.findById('anno-cc')?.comment).toBe('导入第三值')
    // 放行：事务终检按实读端态裁决——零写拒绝
    heldAdmits[0]?.()
    const undoResponse = await undoPromise
    expect(undoResponse.status).toBe('rejected')
    expect(undoResponse.reason).toBe('conditional-write-conflict')
    expect(target.repos.annotations.findById('anno-cc')?.comment).toBe('导入第三值')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 1 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
  })

  it('F4 跨切片：W7a 删除→拒绝表登记→导入含该实体行快照→防复活与拒绝表均生效、redo 仍拒零写', async () => {
    const { target, source } = makePair('p-cross-f4')
    insertAnnotation(target, 'p-cross-f4', 'anno-f4', '将删批注')
    insertAnnotation(source, 'p-cross-f4', 'anno-f4', '卷内同行', VOL_AT)
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'w7b-f4-epoch',
      domainAdapters: new Map([
        ['reader', createReaderTopicAdapter({ repos: target.repos, currentWorkspaceId: () => WS })],
        ['lineage', createLineageTopicAdapter({ repos: target.repos, currentWorkspaceId: () => WS })]
      ]),
      ...readerHistoryPorts(target.repos, () => readerHistorySource(WS, generation)),
      withTransaction: <T>(fn: () => T): T => target.repos.withTransaction(fn),
      reconcileJudge: createReaderTextReconcileJudge()
    })
    const generation = coordinator.newSession(WS).sessionGeneration
    const folder = readerHistorySource(WS, generation)
    // W1 真实正向＋撤销到 future（冻结 redo 信封）
    const unit: TopicHistoryUnit = {
      unitId: 'f4-unit',
      domain: 'reader',
      scopeId: ['p-cross-f4'],
      command: 'annotation-create',
      forward: { kind: 'annotation-create', workspaceId: WS, paperId: 'p-cross-f4', input: annotationInput('将删批注') },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    expect((await coordinator.submit(generation, { requestId: 1, unit, originInstance: 'tab-f4', source: folder })).status).toBe('committed')
    const createdId = target.repos.annotations.listByPaper('p-cross-f4').find((r) => r.id !== 'anno-f4')!.id
    const undoResponse = await coordinator.submit(generation, {
      requestId: 2, direction: 'undo' as const, expectedUnitId: 'f4-unit',
      expectedHistoryVersion: 1, originInstance: 'tab-f4', source: folder
    })
    expect(undoResponse.status).toBe('committed')
    expect(coordinator.getSnapshot(generation).future.map((u) => u.unitId)).toEqual(['f4-unit'])
    // W7a 真实删除（隔离档删除端口）——提交后 evict：双侧清除＋拒绝表登记
    const gate = createImportGate()
    const papers = createPapersService({
      repos: target.repos,
      lineagePending: () => false,
      sendFoldersChanged: vi.fn(),
      sendLineageChanged: vi.fn(),
      importGate: gate,
      historyDelete: createHistoryDeletePort(createHistoryDeleteFootprintRepo(target.db), {
        currentGeneration: () => generation,
        evict: (gen, cause) => coordinator.evict(gen, cause),
        markHistoryFault: () => undefined
      })
    })
    await papers.delete({ paperId: 'p-cross-f4' })
    // create(v1)→undo(v2)→evict 清除 future 顶再推进一次（双侧清除＋拒绝表登记）
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 3, past: [], future: [] })
    // 导入含该实体行的快照：防复活（INV-132）＋拒绝表均生效
    const result = importVol(target, exportVol(source))
    expect(result.outcome).toBe('applied')
    expect(result.stats?.skippedRevive).toBeGreaterThanOrEqual(1)
    expect(target.repos.papers.findById('p-cross-f4')).toBeNull()
    expect(target.repos.annotations.findById('anno-f4')).toBeNull()
    expect(target.repos.annotations.findById(createdId)).toBeNull()
    // 冻结 redo 信封仍拒零写（顶已清——不复活不重建）
    const redoResponse = await coordinator.submit(generation, {
      requestId: 3, direction: 'redo' as const, expectedUnitId: 'f4-unit',
      expectedHistoryVersion: 3, originInstance: 'tab-f4', source: folder
    })
    expect(redoResponse.status).toBe('rejected')
    expect(target.repos.annotations.listByPaper('p-cross-f4')).toHaveLength(0)
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 3 })
    // 拒绝表：声明已删实体键的正向请求 → history-entity-missing（零 SQL）
    const probeResponse = await coordinator.submit(generation, {
      requestId: 4,
      unit: {
        unitId: 'f4-probe', domain: 'reader', scopeId: ['p-cross-f4'], command: 'annotation-create',
        entityDeps: {
          forward: [singleKindKey('paper', 'p-cross-f4'), singleKindKey('annotation', 'anno-f4')],
          inverse: [singleKindKey('paper', 'p-cross-f4'), singleKindKey('annotation', 'anno-f4')]
        },
        forward: { kind: 'annotation-create', workspaceId: WS, paperId: 'p-cross-f4', input: annotationInput('x') },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      } as TopicHistoryUnit,
      originInstance: 'tab-f4', source: folder
    })
    expect(probeResponse.status).toBe('rejected')
    expect(probeResponse.reason).toBe('history-entity-missing')
  })
})

