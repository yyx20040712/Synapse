// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W7b] 快照×W1 竞态四格（F3 口径：物理时点=命令前触及/未触及
 * ＋预写后逆写前＋逆写提交后回显前＋noop 对照格）。真实 SQLite 真实写（不
 * mock「已预写」）、真实双播与按篇重读、真实隔离桥（回执扣留=先调真实
 * coordinator 捕获已提交响应再挂住交付）。
 *
 * - A 命令前触及（W4 comment＋W3 坐标两例）：导入改保护字段到第三值→双播与
 *   按篇重读完成→权威顶逆写→main 端态拒绝、SQL 0、两侧/版本不动、DB/DOM
 *   实字=导入值。
 * - B 命令前未触及：导入改另一篇→零增减 W1 单元、不换课题代、未触及顶可撤
 *   一次、库值与新顶匹配（不越过既有拒绝下层试撤）。
 * - C 预写已提交逆写未执行：篇链闸前冻结的意图在结构代推进后取消原号（R6
 *   薄补丁承载）、未派发零逆写、栈不移（main 排队跨导入变体在
 *   w7-topic-snapshot-crosscut.test.ts）。
 * - D 逆写已提交回显未应用：F7=断言结构 epoch 推进先于旧回执交付；W4
 *   comment／W2 重做／W3 node 三旁路分别检，DB/DOM 仍导入值、无二次 SQL、
 *   版本只计逆写一次、原号同号取已提交、ackThrough 连续水位成功。
 * - 对照格：applied 双播序 folders→lineage；同卷二次 noop 零双播零代际；
 *   未配对密钥拒收零副作用。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import {
  annotationInput,
  eventStubs,
  MAIN,
  setupInterleavingsFixture,
  teardownInterleavingsFixture,
  VOL_AT,
  WS,
  type InterleavingsHarness
} from './w7-snapshot-interleavings-fixture'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
// [W11-T] W2 受控对象退役：reader 逆向经 H=runGlobalHistorySurface（真实钮/键
// 同一生产入场槽）；W3 格的图域入口原样保留。
import { runGlobalHistorySurface } from '../../../src/renderer/app/topic-history/global-history-surface'
import { normalizeTextRawWriteResult } from '../../../src/renderer/shared/history/text-history-command-context'
import { enqueueTabTask } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import { exportVol, makeSnapshotSide } from '../../utils/snapshot-lineage-sides'
import {
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'
import type { Annotation } from '../../../src/shared/models/annotation'

let h: InterleavingsHarness | null = null

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  teardownInterleavingsFixture(h)
  h = null
})

function boot(paperId: string): InterleavingsHarness {
  h = setupInterleavingsFixture(paperId)
  return h
}

function seedTab(harness: InterleavingsHarness, rows: Annotation[]): void {
  useReaderStore.setState({
    tabs: { [harness.paperId]: makeTab(harness.paperId, { instanceId: 'tab-w7b', annotations: rows }) },
    order: [harness.paperId],
    activeId: harness.paperId
  })
}

async function saveComment(harness: InterleavingsHarness, row: Annotation, comment: string): Promise<void> {
  const result = normalizeTextRawWriteResult(await dispatchCommentSave({ annotation: row, comment, isGenerationCurrent: () => true }))
  expect(result.ok).toBe(true)
}

function storeComment(harness: InterleavingsHarness, annotationId: string): string | undefined {
  return useReaderStore.getState().tabs[harness.paperId]?.annotations.find((row) => row.id === annotationId)?.comment
}

async function waitReaderComment(harness: InterleavingsHarness, annotationId: string, comment: string): Promise<void> {
  await vi.waitFor(() => {
    if (storeComment(harness, annotationId) !== comment) throw new Error('权威重读未完成')
  })
}

describe('W7b 快照×W1 四格', () => {
  it('A 命令前触及（W4 comment）：导入第三值后权威顶逆写 main 端态拒绝、SQL 0、DB/DOM=导入值', async () => {
    const harness = boot('p-cell-a1')
    const row = harness.seedAnnotation(harness.target, 'anno-a1', '原始值')
    harness.seedAnnotation(harness.source, 'anno-a1', '导入第三值', VOL_AT)
    seedTab(harness, [row])
    await saveComment(harness, row, '本地新值')
    expect(harness.repos.annotations.findById('anno-a1')?.comment).toBe('本地新值')
    const before = harness.coordinator.getSnapshot(harness.generation)
    const updateSpy = vi.spyOn(harness.repos.annotations, 'update')
    const result = harness.importWithBroadcast(harness.buildVolume())
    expect(result.outcome).toBe('applied')
    expect(result.noop).not.toBe(true)
    // 真实双播与按篇重读完成
    await waitReaderComment(harness, 'anno-a1', '导入第三值')
    expect(harness.readerEpoch()).toBeGreaterThan(0)
    // 权威顶逆写（H 入口——触及单元 main 端态拒绝）
    expect(await runGlobalHistorySurface('undo')).toBe(false)
    expect(updateSpy).not.toHaveBeenCalled()
    expect(harness.repos.annotations.findById('anno-a1')?.comment).toBe('导入第三值')
    expect(storeComment(harness, 'anno-a1')).toBe('导入第三值')
    const after = harness.coordinator.getSnapshot(harness.generation)
    expect(after.version).toBe(before.version)
    expect(after.past.map((unit) => unit.unitId)).toEqual(before.past.map((unit) => unit.unitId))
    // 终态已确认回收（W5 设计语义：确认回收后查询返 request-reclaimed=该号已执行且 ack）
    expect(harness.coordinator.queryRequest(harness.generation, 2).reason).toBe('request-reclaimed')
  })

  it('A 命令前触及（W3 坐标）：导入第三坐标后图顶逆写端态拒绝零 SQL', async () => {
    const harness = boot('p-cell-a2')
    harness.seedGraphNode(harness.target, 'n-a2', 1, 1)
    harness.seedGraphNode(harness.source, 'n-a2', 50, 60, VOL_AT)
    harness.mountGraph()
    lineageRegistry.lane(MAIN).commands.moveNode('n-a2', 2, 2)
    await vi.waitFor(() => {
      const node = harness.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-a2')
      if (node?.x !== 2) throw new Error('正向未提交')
    })
    const before = harness.coordinator.getSnapshot(harness.generation)
    expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
    await vi.waitFor(() => {
      const node = lineageRegistry.entry(MAIN)?.data.nodes.find((n) => n.id === 'n-a2')
      if (node?.x !== 50) throw new Error('图权威和解未完成')
    })
    expect(await lineageRegistry.lane(MAIN).isolationHistory('undo')).toBe(false)
    expect(harness.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-a2')?.x).toBe(50)
    expect(lineageRegistry.entry(MAIN)?.data.nodes.find((n) => n.id === 'n-a2')?.x).toBe(50)
    const after = harness.coordinator.getSnapshot(harness.generation)
    expect(after.version).toBe(before.version)
    expect(harness.coordinator.queryRequest(harness.generation, 2).reason).toBe('request-reclaimed')
  })

  it('B 命令前未触及：导入改另一篇零增减单元不换代；未触及顶可撤一次库值匹配', async () => {
    const harness = boot('p-cell-b')
    const keep = harness.seedAnnotation(harness.target, 'anno-keep', '保留旧值')
    harness.seedAnnotation(harness.source, 'anno-keep', '保留旧值')
    seedPaper(harness.target.db, 'p-cell-b2')
    seedPaper(harness.source.db, 'p-cell-b2')
    harness.seedAnnotation(harness.target, 'anno-b2', '当前值', undefined, 'p-cell-b2')
    harness.seedAnnotation(harness.source, 'anno-b2', '导入值', VOL_AT, 'p-cell-b2')
    seedTab(harness, [keep])
    await saveComment(harness, keep, 'KEEP本地值')
    const before = harness.coordinator.getSnapshot(harness.generation)
    expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
    const after = harness.coordinator.getSnapshot(harness.generation)
    // 导入零增减 W1 单元、不换课题代、版本不动
    expect(after.generation).toBe(before.generation)
    expect(after.version).toBe(before.version)
    expect(after.past.map((unit) => unit.unitId)).toEqual(before.past.map((unit) => unit.unitId))
    // 未触及顶可撤一次（严格整行 expected 通过）
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(harness.repos.annotations.findById('anno-keep')?.comment).toBe('保留旧值')
    expect(storeComment(harness, 'anno-keep')).toBe('保留旧值')
    // 库值与新顶匹配；不越过下层试撤（future 空）
    expect(harness.coordinator.getSnapshot(harness.generation).future).toHaveLength(1)
    expect(await runGlobalHistorySurface('undo')).toBe(false)
  })

  it('C 预写已提交逆写未执行：结构代推进后过期冻结意图取消原号、未派发零逆写、栈不移', async () => {
    const harness = boot('p-cell-c')
    const row = harness.seedAnnotation(harness.target, 'anno-c', '原始值')
    harness.seedAnnotation(harness.source, 'anno-c', '导入第三值', VOL_AT)
    seedTab(harness, [row])
    // 真实 comment 保存/预写（v1 已提交）
    await saveComment(harness, row, '预写值')
    // 篇链闸：占位任务先入链，冻结逆向在闸前等待（请求号已分配未派发）
    let releaseGate!: () => void
    void enqueueTabTask(harness.paperId, () => new Promise<boolean>((resolve) => { releaseGate = () => resolve(true) }))
    const snapshotBaseline = harness.snapshotCalls
    const undoPromise = runGlobalHistorySurface('undo')
    await vi.waitFor(() => expect(harness.snapshotCalls).toBeGreaterThan(snapshotBaseline))
    // 确认 SQLite 已有预写值（不 mock「已预写」）
    expect(harness.repos.annotations.findById('anno-c')?.comment).toBe('预写值')
    // 应用卷并等结构和解
    expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
    await waitReaderComment(harness, 'anno-c', '导入第三值')
    expect(harness.readerEpoch()).toBeGreaterThan(0)
    // 放行：过期未派发→取消原冻结请求
    releaseGate()
    expect(await undoPromise).toBe(false)
    expect(harness.submitCalls).not.toContain(2)
    expect(harness.cancelCalls).toEqual([2])
    expect(harness.coordinator.getSnapshot(harness.generation)).toMatchObject({ version: 1 })
    expect(harness.repos.annotations.findById('anno-c')?.comment).toBe('导入第三值')
    expect(storeComment(harness, 'anno-c')).toBe('导入第三值')
  })

  it('D 逆写已提交回显未应用（W4 comment）：F7 结构 epoch 推进先于旧回执交付；DB/DOM 仍新值', async () => {
    const harness = boot('p-cell-d1')
    const row = harness.seedAnnotation(harness.target, 'anno-d1', '原始值')
    harness.seedAnnotation(harness.source, 'anno-d1', '导入第三值', VOL_AT)
    seedTab(harness, [row])
    await saveComment(harness, row, '本地新值')
    const updateSpy = vi.spyOn(harness.repos.annotations, 'update')
    // 挂住响应交付：先调真实 coordinator（DB=逆写值、栈已移、版本登记）
    harness.holdDeliveryIds.add(2)
    const undoPromise = runGlobalHistorySurface('undo')
    await vi.waitFor(() => expect(harness.repos.annotations.findById('anno-d1')?.comment).toBe('原始值'))
    expect(harness.coordinator.getSnapshot(harness.generation).version).toBe(2)
    expect(harness.coordinator.queryRequest(harness.generation, 2)).toMatchObject({ status: 'committed', committedVersion: 2 })
    expect(harness.coordinator.queryRequest(harness.generation, 2)).toMatchObject({ status: 'committed', committedVersion: 2 })
    // 应用合法晚卷→真实双播/读库更新
    expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
    await waitReaderComment(harness, 'anno-d1', '导入第三值')
    // F7：结构 epoch 推进先于旧回执交付（释放前断言）
    expect(harness.readerEpoch()).toBeGreaterThan(0)
    harness.releaseDelivery(2)
    expect(await undoPromise).toBe(true)
    expect(harness.repos.annotations.findById('anno-d1')?.comment).toBe('导入第三值')
    expect(storeComment(harness, 'anno-d1')).toBe('导入第三值')
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(harness.coordinator.getSnapshot(harness.generation).version).toBe(2)
    expect(harness.coordinator.queryRequest(harness.generation, 2).reason).toBe('request-reclaimed')
    expect(harness.coordinator.acknowledgeThrough(harness.generation, 2)).toBe(true)
  })

  it('D 逆写已提交回显未应用（W2 重做）：迟到重建回执不再覆盖导入值', async () => {
    const harness = boot('p-cell-d2')
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: WS, paperId: harness.paperId, originInstance: 'tab-w7b',
      annotation: annotationInput('新建批注')
    })
    if (!prepared.done) throw new Error('create 准备失败')
    const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
    expect(created.done).toBe(true)
    const createdRow = harness.repos.annotations.listByPaper(harness.paperId)[0]!
    seedTab(harness, [createdRow])
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    harness.holdDeliveryIds.add(3)
    const redoPromise = runGlobalHistorySurface('redo')
    let rebuiltId = ''
    await vi.waitFor(() => {
      const rows = harness.repos.annotations.listByPaper(harness.paperId)
      if (rows.length !== 1) throw new Error('重建未提交')
      rebuiltId = rows[0]!.id
    })
    harness.seedAnnotation(harness.source, rebuiltId, '导入值', VOL_AT)
    expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
    await waitReaderComment(harness, rebuiltId, '导入值')
    expect(harness.readerEpoch()).toBeGreaterThan(0)
    harness.releaseDelivery(3)
    expect(await redoPromise).toBe(true)
    expect(harness.repos.annotations.findById(rebuiltId)?.comment).toBe('导入值')
    expect(storeComment(harness, rebuiltId)).toBe('导入值')
    expect(harness.coordinator.getSnapshot(harness.generation).version).toBe(3)
    expect(harness.coordinator.queryRequest(harness.generation, 3).reason).toBe('request-reclaimed')
    expect(harness.coordinator.acknowledgeThrough(harness.generation, 3)).toBe(true)
  })

  it('D 逆写已提交回显未应用（W3 node）：迟到图回执跳过旧坐标', async () => {
    const harness = boot('p-cell-d3')
    harness.seedGraphNode(harness.target, 'n-d3', 1, 1)
    harness.seedGraphNode(harness.source, 'n-d3', 50, 60, VOL_AT)
    harness.mountGraph()
    lineageRegistry.lane(MAIN).commands.moveNode('n-d3', 2, 2)
    await vi.waitFor(() => {
      if (harness.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-d3')?.x !== 2) throw new Error('正向未提交')
    })
    harness.holdDeliveryIds.add(2)
    const undoPromise = lineageRegistry.lane(MAIN).isolationHistory('undo')
    await vi.waitFor(() => {
      if (harness.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-d3')?.x !== 1) throw new Error('逆写未提交')
    })
    expect(harness.coordinator.getSnapshot(harness.generation).version).toBe(2)
    expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
    // 回执挂起期会话写未落定（非 ioClean）——导入的重读挂起为 needsReload 位（真实行为）；
    // 库已更新（真实双播已驱动 reader 权威轴）＋F7：结构（invalidationEpoch＋reader 权威代）
    // 推进先于旧回执交付
    expect(harness.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-d3')?.x).toBe(50)
    expect(harness.readerEpoch()).toBeGreaterThan(0)
    expect((lineageRegistry.entry(MAIN)?.data.invalidationEpoch ?? 0)).toBeGreaterThan(0)
    harness.releaseDelivery(2)
    expect(await undoPromise).toBe(true)
    expect(harness.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-d3')?.x).toBe(50)
    // 鉴别断言：迟到图回执不得写旧坐标（未补丁形态=回显 x=1 即刻覆盖会话，本断言转红）
    expect(lineageRegistry.entry(MAIN)?.data.nodes.find((n) => n.id === 'n-d3')?.x).not.toBe(1)
    // 写落定后重放真实结构事件→活动会话和解收敛到导入值（导入期挂起的 needsReload 位）
    const structureCb = eventStubs.folders.mock.calls.at(-1)?.[0] as (() => void) | undefined
    structureCb?.()
    await vi.waitFor(() => {
      const node = lineageRegistry.entry(MAIN)?.data.nodes.find((n) => n.id === 'n-d3')
      if (node?.x !== 50) throw new Error('图权威和解未完成')
    })
    expect(harness.coordinator.getSnapshot(harness.generation).version).toBe(2)
    expect(harness.coordinator.queryRequest(harness.generation, 2).reason).toBe('request-reclaimed')
    expect(harness.coordinator.acknowledgeThrough(harness.generation, 2)).toBe(true)
  })

  it('对照格：applied 双播 folders→lineage；同卷二次 noop 零双播零代际；拒收零副作用', async () => {
    const harness = boot('p-cell-ctrl')
    harness.seedAnnotation(harness.target, 'anno-ctrl', '当前值')
    harness.seedAnnotation(harness.source, 'anno-ctrl', '导入值', VOL_AT)
    const volume = harness.buildVolume()
    expect(harness.importWithBroadcast(volume).outcome).toBe('applied')
    // 双播序：folders 先于 lineage（真实单源=structure-events 先 reader 和解再 registry 失效）
    expect(harness.broadcastOrder).toEqual(['folders', 'lineage'])
    const epochAfterFirst = harness.readerEpoch()
    expect(epochAfterFirst).toBeGreaterThan(0)
    // 同卷二次 noop：零双播、零代际推进
    const second = harness.importWithBroadcast(volume)
    expect(second.outcome).toBe('applied')
    expect(second.noop).toBe(true)
    expect(harness.broadcastOrder).toEqual(['folders', 'lineage'])
    expect(harness.readerEpoch()).toBe(epochAfterFirst)
    // 拒收（未配对密钥）：零副作用
    const stranger = makeSnapshotSide('5e4d7c26-7f8a-4b3c-9d4e-1a2b3c4d5e6f')
    seedPaper(stranger.db, harness.paperId)
    stranger.repos.annotations.insert(harness.paperId, annotationInput('陌生卷值'))
    const rejected = harness.importWithBroadcast(exportVol(stranger))
    expect(rejected.outcome).toBe('rejected')
    expect(rejected.reason).toBe('hmac_fail')
    expect(harness.repos.annotations.findById('anno-ctrl')?.comment).toBe('导入值')
    expect(harness.readerEpoch()).toBe(epochAfterFirst)
    stranger.db.close()
  })
})
