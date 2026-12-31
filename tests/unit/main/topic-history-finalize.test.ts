/**
 * W5a-1 权威历史的条件双侧过期（finalize-folder）。真实 SQLite + 探针适配器：
 * 断言两域清空零业务写、空栈也建成功边界、同号复用/异载荷拒绝/回收后 stale、
 * 前缀缺口与在途请求不误清、版本/代际/publishFault 守卫、W4 重挂资格表在定稿
 * 后失效（清后最新版本+新号送旧 remount 拒绝）而同区间正常移除/重挂仍通过。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'
import {
  makeHarness,
  makeUnit,
  newSession,
  requestOf,
  setTopicHistoryFixtureDb,
  undoRequest
} from './topic-history-coordinator-fixtures'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import {
  PROBE_ORIGIN_INSTANCE,
  REAL_MAIN_FOLDER_ID,
  currentProbeFolder,
  installProbeSession,
  probeFolderPorts
} from './topic-probe-source'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type {
  TopicHistoryDomainAdapter,
  TopicHistoryRequest,
  TopicHistoryUnit
} from '../../../src/shared/history/topic-contract'

let rootDir: string
let db: SqliteDb

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-topic-history-w5-'))
  db = openDatabase(join(rootDir, 'history.db'))
  migrate(db)
  db.exec('CREATE TABLE history_probe (id TEXT PRIMARY KEY, value TEXT)')
  setTopicHistoryFixtureDb(db)
})

afterEach(() => {
  db.close()
  rmSync(rootDir, { recursive: true, force: true })
})

function finalizeRequest(requestId: number, expectedHistoryVersion: number): TopicHistoryRequest {
  return { requestId, source: currentProbeFolder(), finalize: { kind: 'finalize-folder', expectedHistoryVersion } }
}

describe('W5 当前夹定稿（finalize-folder 条件双侧过期）', () => {
  it('两域历史并撤一步后定稿：两侧全空、零业务写、原行不变、后续新操作可撤', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    // reader a 与 lineage b 各一条正向
    const a = await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    const b = await harness.coordinator.submit(generation, requestOf(2, makeUnit('b', 'B', 'lineage')))
    expect(a.status).toBe('committed')
    expect(b.status).toBe('committed')
    // 撤一步（undo b）：past=[a]、future=[b 后值]
    const undoB = await harness.coordinator.submit(generation, undoRequest(3, 'b', 2))
    expect(undoB.status).toBe('committed')
    const before = harness.coordinator.getSnapshot(generation)
    expect(before.past.map((unit) => unit.unitId)).toEqual(['a'])
    expect(before.future.map((unit) => unit.unitId)).toEqual(['b'])
    const rowsBefore = db.prepare('SELECT id, value FROM history_probe ORDER BY id').all()
    expect(rowsBefore).toEqual([
      { id: 'a', value: 'A' },
      { id: 'b', value: null }
    ])

    // renderer 观察 1–3 终态并确认（水位推进到 N−1）后定稿
    expect(harness.coordinator.acknowledgeThrough(generation, 3)).toBe(true)
    const finalize = await harness.coordinator.submit(generation, finalizeRequest(4, before.version))
    expect(finalize.status).toBe('committed')
    const after = harness.coordinator.getSnapshot(generation)
    expect(after.past).toHaveLength(0)
    expect(after.future).toHaveLength(0)
    expect(after.version).toBe(before.version + 1)
    expect(finalize.committedVersion).toBe(after.version)
    // 零业务写：定稿前后探针行完全一致（undo b 已逆写的 null 不被改写）
    expect(db.prepare('SELECT id, value FROM history_probe ORDER BY id').all()).toEqual(rowsBefore)
    expect(harness.control.executions).toEqual(['forward:a', 'forward:b', 'undo:b'])
    // 后续新操作可撤：定稿后新正向进栈并可逆向
    const c = await harness.coordinator.submit(generation, requestOf(5, makeUnit('c', 'C')))
    expect(c.status).toBe('committed')
    const afterC = harness.coordinator.getSnapshot(generation)
    expect(afterC.past.map((unit) => unit.unitId)).toEqual(['c'])
    const undoC = await harness.coordinator.submit(generation, undoRequest(6, 'c', afterC.version))
    expect(undoC.status).toBe('committed')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('零业务写且两侧已空也发布一次成功边界', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    const finalize = await harness.coordinator.submit(generation, finalizeRequest(1, 0))
    expect(finalize.status).toBe('committed')
    expect(finalize.committedVersion).toBe(1)
    const snapshot = harness.coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(1)
    expect(snapshot.past).toHaveLength(0)
    expect(snapshot.future).toHaveLength(0)
    expect(harness.control.executions).toEqual([])
  })

  it('同号同载荷重发复用原结果；异载荷拒绝；回收后重发 stale 不清后来历史', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    expect(harness.coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    const first = await harness.coordinator.submit(generation, finalizeRequest(2, 1))
    expect(first.status).toBe('committed')
    expect(first.committedVersion).toBe(2)
    // 同号同载荷：复用原终态，不再清（版本不再递增）
    const replay = await harness.coordinator.submit(generation, finalizeRequest(2, 1))
    expect(replay.status).toBe('committed')
    expect(replay.committedVersion).toBe(2)
    expect(harness.coordinator.getSnapshot(generation).version).toBe(2)
    // 同号异载荷（版本不同）：拒绝且不登记新终态
    const conflict = await harness.coordinator.submit(generation, finalizeRequest(2, 2))
    expect(conflict.status).toBe('rejected')
    expect(conflict.reason).toBe('request-payload-conflict')
    expect(conflict.unrecorded).toBe(true)
    // 定稿后的新历史不被旧请求号清掉
    const c = await harness.coordinator.submit(generation, requestOf(3, makeUnit('c', 'C')))
    expect(c.status).toBe('committed')
    expect(harness.coordinator.acknowledgeThrough(generation, 3)).toBe(true)
    const reclaimed = await harness.coordinator.submit(generation, finalizeRequest(2, 1))
    expect(reclaimed.status).toBe('stale')
    expect(reclaimed.reason).toBe('request-reclaimed')
    expect(harness.coordinator.getSnapshot(generation).past.map((unit) => unit.unitId)).toEqual(['c'])
  })

  it('前缀缺号（乱序未达）拒绝；取消终态覆盖前缀则放行', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    // 号 2 未分配（乱序未达）——前缀缺口拒绝
    const gap = await harness.coordinator.submit(generation, finalizeRequest(3, 1))
    expect(gap.status).toBe('rejected')
    expect(gap.reason).toBe('finalize-ack-gap')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(1)
    // 号 2 登记已取消终态（零业务写）；renderer 观察全部终态并确认（水位=N−1）
    // 后新号定稿放行（号 3 已按 rejected 终态登记——同号重发复用原结果）
    harness.coordinator.cancelRequest(generation, finalizeRequest(2, 1))
    expect(harness.coordinator.acknowledgeThrough(generation, 3)).toBe(true)
    const finalize = await harness.coordinator.submit(generation, finalizeRequest(4, 1))
    expect(finalize.status).toBe('committed')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('挂起 forward admit（本命令外未终态请求）不误清；其落定后可定稿', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    harness.control.gates.set(1, { resolve: () => undefined })
    const forward = harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    await Promise.resolve()
    expect(harness.coordinator.queryRequest(generation, 1).status).toBe('accepted')
    const finalize = await harness.coordinator.submit(generation, finalizeRequest(2, 0))
    expect(finalize.status).toBe('rejected')
    expect(finalize.reason).toBe('finalize-inflight-request')
    // forward 落定后以新版本+新号定稿
    harness.control.gates.get(1)?.resolve()
    expect((await forward).status).toBe('committed')
    expect(harness.coordinator.acknowledgeThrough(generation, 2)).toBe(true)
    const retry = await harness.coordinator.submit(generation, finalizeRequest(3, 1))
    expect(retry.status).toBe('committed')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('期望版本不匹配拒绝；拒绝按真实终态登记', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    expect(harness.coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    const stale = await harness.coordinator.submit(generation, finalizeRequest(2, 0))
    expect(stale.status).toBe('rejected')
    expect(stale.reason).toBe('history-version-conflict')
    expect(harness.coordinator.queryRequest(generation, 2).status).toBe('rejected')
    expect(harness.coordinator.queryRequest(generation, 2).reason).toBe('history-version-conflict')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(1)
  })

  it('换代后代际 stale；旧代拒绝不清新代', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    const previous = finalizeRequest(2, 1)
    const nextGeneration = newSession(harness)
    const stale = await harness.coordinator.submit(generation, previous)
    expect(stale.status).toBe('stale')
    expect(stale.reason).toBe('generation-stale')
    expect(nextGeneration).not.toBe(generation)
    // 新代不受旧代请求影响
    expect(harness.coordinator.getSnapshot(nextGeneration).version).toBe(0)
  })

  it('publishFault 时拒绝定稿（清史被挡）', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    harness.coordinator.subscribe(generation, () => {
      throw new Error('listener 故障')
    })
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    // 正向提交后 publishFault=true（listener 抛错）
    const finalize = await harness.coordinator.submit(generation, finalizeRequest(2, 1))
    expect(finalize.status).toBe('rejected')
    expect(finalize.reason).toBe('publish-fault')
    // 栈未被清
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(1)
  })
})

// ── W4 重挂资格表与定稿的交互：真实 reader 适配器 + 判定端口（独立探针库） ──

const workspace = 'default'
const paperId = 'p-1'

function annotationInput(comment: string): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'W5 anchor',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    comment
  }
}

interface ReconcileHarness {
  db: Db
  repos: Repos
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  generation: string
  nextRequestId: () => number
}

function makeReconcileHarness(): ReconcileHarness {
  const made = makeLineageDb()
  seedPaper(made.db, paperId)
  const adapter: TopicHistoryDomainAdapter = createReaderTopicAdapter({
    repos: made.repos,
    currentWorkspaceId: () => workspace
  })
  let requestSeq = 0
  // [T6.3-B] 实库来源门接线（requireCurrent 按本协调器独立取安装）
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w5-finalize-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T>(fn: () => T): T => made.repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    ...probeFolderPorts(made.repos, () => coordinator)
  })
  const generation = installProbeSession(coordinator, workspace, REAL_MAIN_FOLDER_ID)
  return {
    db: made.db,
    repos: made.repos,
    coordinator,
    generation,
    nextRequestId: () => {
      requestSeq += 1
      return requestSeq
    }
  }
}

async function saveCommentUnit(
  harness: ReconcileHarness,
  row: Annotation,
  afterComment: string
): Promise<TopicHistoryUnit> {
  const unit: TopicHistoryUnit = {
    unitId: `save-${harness.nextRequestId()}`,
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
  const response = await harness.coordinator.submit(harness.generation, {
    requestId: Number(unit.unitId.split('-')[1]),
    // [T6.3-B] 信封实例与后续和解信封同值——结算盖章与原件实例等值核通过
    originInstance: PROBE_ORIGIN_INSTANCE,
    source: currentProbeFolder(),
    unit
  })
  if (response.status !== 'committed') throw new Error(`comment 保存失败：${response.status}`)
  return unit
}

function reconcileInput(harness: ReconcileHarness, input: {
  annotationId: string
  relatedUnitId: string
  source: 'local-undo' | 'local-redo'
  actualEndRow: Annotation
  expectedHistoryVersion: number
  remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
}): TopicHistoryRequest {
  return {
    requestId: harness.nextRequestId(),
    // [T6.3-B] 和解信封：顶层来源 C＋原件实例（与保存正向的盖章实例同值）
    originInstance: PROBE_ORIGIN_INSTANCE,
    source: currentProbeFolder(),
    reconcile: {
      kind: 'text-local-reconcile',
      workspaceId: workspace,
      paperId,
      annotationId: input.annotationId,
      relatedUnitId: input.relatedUnitId,
      source: input.source,
      actualEndRow: input.actualEndRow,
      expectedHistoryVersion: input.expectedHistoryVersion,
      ...(input.remount === undefined ? {} : { remount: input.remount })
    }
  }
}

describe('W5r1 审核关闭：main 确认前缀', () => {
  it('audit: 已提交但未确认（水位落后）时定稿必须拒绝；补真实确认后放行', async () => {
    const harness = makeHarness()
    const generation = newSession(harness)
    await harness.coordinator.submit(generation, requestOf(1, makeUnit('a', 'A')))
    // 回执尚未被 renderer 观察与确认（acknowledgedRequestId=0 ≠ N−1=1）
    const unconfirmed = await harness.coordinator.submit(generation, finalizeRequest(2, 1))
    expect(unconfirmed.status).toBe('rejected')
    expect(unconfirmed.reason).toBe('finalize-ack-gap')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(1)
    // renderer 完成观察并确认（acknowledge 推进水位到 N−1——被拒的定稿号也是
    // 终态，可入连续确认）后放行
    expect(harness.coordinator.acknowledgeThrough(generation, 2)).toBe(true)
    const confirmed = await harness.coordinator.submit(generation, finalizeRequest(3, 1))
    expect(confirmed.status).toBe('committed')
    expect(harness.coordinator.getSnapshot(generation).past).toHaveLength(0)
  })
})

describe('W5 重挂资格表与定稿边界', () => {
  it('W4 同区间正常移除/重挂仍通过（资格表登记与消费）', async () => {
    const harness = makeReconcileHarness()
    try {
      const row = harness.repos.annotations.insert(paperId, annotationInput('A'))
      const unit = await saveCommentUnit(harness, row, 'B')
      expect(harness.coordinator.getSnapshot(harness.generation).version).toBe(1)
      // 实际逆写后完全抵消：removed 携带锚与原载荷（资格登记）
      harness.repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
      const removed = await harness.coordinator.submit(harness.generation, reconcileInput(harness, {
        annotationId: row.id,
        relatedUnitId: unit.unitId,
        source: 'local-undo',
        actualEndRow: { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' },
        expectedHistoryVersion: 1
      }))
      expect(removed.status).toBe('committed')
      expect(removed.reconcile?.outcome).toBe('removed')
      const anchor = removed.reconcile?.removedAnchor
      const removedUnit = removed.reconcile?.removedUnit
      expect(anchor).toEqual({ side: 'past', predecessorUnitId: null })
      // 定稿前同区间重挂仍通过（资格消费）。局部重做的物理写先于和解落库
      // （和解合约正常路径——端态指纹按实库行核，结算本体零 SQL 写）
      harness.repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
      const remount = await harness.coordinator.submit(harness.generation, reconcileInput(harness, {
        annotationId: row.id,
        relatedUnitId: unit.unitId,
        source: 'local-redo',
        actualEndRow: { ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' },
        expectedHistoryVersion: 2,
        remount: { anchor: anchor!, unit: removedUnit! }
      }))
      expect(remount.status).toBe('committed')
      expect(remount.reconcile?.outcome).toBe('remounted')
      expect(harness.coordinator.getSnapshot(harness.generation).past.map((item) => item.unitId)).toEqual([unit.unitId])
    } finally {
      harness.db.close()
    }
  })

  it('定稿后旧重挂越界拒绝：最新版本+新号送旧 remount 被拒且零写零入栈', async () => {
    const harness = makeReconcileHarness()
    try {
      const row = harness.repos.annotations.insert(paperId, annotationInput('A'))
      const unit = await saveCommentUnit(harness, row, 'B')
      // 完全抵消保留 null 锚（栈空、资格在）
      harness.repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
      const removed = await harness.coordinator.submit(harness.generation, reconcileInput(harness, {
        annotationId: row.id,
        relatedUnitId: unit.unitId,
        source: 'local-undo',
        actualEndRow: { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' },
        expectedHistoryVersion: 1
      }))
      expect(removed.status).toBe('committed')
      const anchor = removed.reconcile?.removedAnchor
      const removedUnit = removed.reconcile?.removedUnit
      // 全局定稿：两侧已空也建边界；资格全表失效
      expect(harness.coordinator.acknowledgeThrough(harness.generation, 2)).toBe(true)
      const finalize = await harness.coordinator.submit(harness.generation, finalizeRequest(harness.nextRequestId(), 2))
      expect(finalize.status).toBe('committed')
      expect(finalize.committedVersion).toBe(3)
      // 清后以最新版本+新号送旧 remount：拒绝（资格已失效）
      const lateRemount = await harness.coordinator.submit(harness.generation, reconcileInput(harness, {
        annotationId: row.id,
        relatedUnitId: unit.unitId,
        source: 'local-redo',
        actualEndRow: { ...row, comment: 'B' },
        expectedHistoryVersion: 3,
        remount: { anchor: anchor!, unit: removedUnit! }
      }))
      expect(lateRemount.status).toBe('rejected')
      expect(lateRemount.reason).toBe('reconcile-remount-grant-missing')
      // 零写零入栈：批注行保持抵消后的 A，栈仍空
      expect(harness.coordinator.getSnapshot(harness.generation).past).toHaveLength(0)
      expect(harness.coordinator.getSnapshot(harness.generation).future).toHaveLength(0)
      expect(harness.repos.annotations.findById(row.id)?.comment).toBe('A')
    } finally {
      harness.db.close()
    }
  })
})
