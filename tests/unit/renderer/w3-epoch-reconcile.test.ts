// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W7 返工 F1] lane 的 epoch 拦截只作用于从未派发的新意图：
 * 已派发回执未知的保留意图（提交在 main 真实 committed、仅回执传输丢失）在同
 * 号同载荷重试时走核账（提交原号查终态并 ack/reclaim），捕获 epoch 只跳过旧
 * UI 上下文回显。审核反例形态：图域 committed 丢回执→真卷导入推进图
 * invalidationEpoch→同号重试必须核账成功且不换新号、不残留阻塞其他意图。
 * [W12-E1②] 正向建栈/复核手势换保留成员 slot-reroute（node-move 专链退役）。
 * [W12-E1 回炉 F1] 判别力修复：种子由 line-type-names 换 slot-reroute（导入
 * 实际改写节点行 x/y——行名不受导入影响时，禁用回显 epoch 门后迟到回显与
 * 「跳过回显」可观察面相同，两例假绿）。迟到回执释放后同时断言 DB 与
 * registry/store 保持导入第三值：回显若被误应用，会把结算时旧服务器行（导入
 * 前 x/y）整行写回 UI——epoch 门禁用变异（lineage-topic-node-echo
 * topicEchoAdmitted 去门）下两例必红，还原后绿。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import {
  MAIN,
  setupInterleavingsFixture,
  teardownInterleavingsFixture,
  VOL_AT,
  WS,
  type InterleavingsHarness
} from './w7-snapshot-interleavings-fixture'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { prepareTopicHistoryUnitReverse } from '../../../src/renderer/shared/history/topic-history-client'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'

let h: InterleavingsHarness | null = null

const NODE_A = 'n-f1-a'
const NODE_B = 'n-f1-b'
/** 月组成员落位手势序（B 居首=A 换到 slot 1）；dragId=手势身份（重试同键） */
const ORDER: [string, string] = [NODE_B, NODE_A]
/** 导入第三值（源侧 VOL_AT 行——晚于本地一切真实写，LWW 判据单源） */
const IMPORTED: Array<readonly [string, number, number]> = [[NODE_A, 50, 60], [NODE_B, 51, 61]]

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  teardownInterleavingsFixture(h)
  h = null
})

function boot(): InterleavingsHarness {
  const harness = setupInterleavingsFixture('p-w3-reconcile')
  harness.seedGraphNode(harness.target, NODE_A, 1, 1)
  harness.seedGraphNode(harness.target, NODE_B, 2, 2)
  for (const [id, x, y] of IMPORTED) harness.seedGraphNode(harness.source, id, x, y, VOL_AT)
  harness.mountGraph()
  h = harness
  return harness
}

function dbNodes(harness: InterleavingsHarness): Map<string, { x: number | null; y: number | null; slot: number | null }> {
  return new Map(harness.repos.lineage.listGraph().nodes.map((n) => [n.id, { x: n.x, y: n.y, slot: n.slot }]))
}

function structureEpoch(_harness: InterleavingsHarness): number {
  return lineageRegistry.entry(MAIN)?.data.invalidationEpoch ?? 0
}

/** 导入触发的自动和解链落定（INV-94 flushing 闸窗关闭——行名重试不再被
 *  和解在途吞掉；逆向（FromTop）无此闸，undo 侧仅为确定性同批等待）。 */
async function waitReconcileSettled(_harness: InterleavingsHarness): Promise<void> {
  await vi.waitFor(() => {
    if (lineageRegistry.entry(MAIN)?.data.needsReload !== false) throw new Error('图和解未落定')
  })
}

/** [批二 T2] runGlobalHistory 图分支三段的真实入口同径封装（lane 版）：未决核账门
 *  →读顶→prepare 冻结身份→lane.isolationHistoryFromTop（identity=现时 registry
 *  会话三键；retained 同号核账=真实入口同门）。 */
async function undoFromTop(): Promise<boolean> {
  const lane = lineageRegistry.lane(MAIN)
  const reconciled = await lane.isolationReconcileUnresolved('undo')
  if (reconciled !== null) return reconciled
  const data = lineageRegistry.entry(MAIN)!.data
  const identity = { folderId: data.folderId, sessionGeneration: data.sessionGeneration, invalidationEpoch: data.invalidationEpoch }
  const top = await readTopicReverseTop('undo')
  if (!top.done) return false
  const prepared = await prepareTopicHistoryUnitReverse({ workspaceId: WS, domain: 'lineage', scopeId: data.folderId, direction: 'undo', originInstance: String(data.sessionGeneration), top: top.top })
  if (!prepared.done) return false
  return lane.isolationHistoryFromTop(prepared.prepared, identity)
}

/** 回执传输丢失注入：main 侧真实提交（协调器/DB 全真）后对 renderer 抛错——
 *  该号回执永不到达（lane 侧结果未知）。派发号序记录在 delivered。 */
function failDeliveryOnce(requestId: number): number[] {
  const bridge = window.apiHistoryIsolation!
  const inner = bridge.submit.bind(bridge)
  const delivered: number[] = []
  let failed = false
  bridge.submit = async (req) => {
    delivered.push(req.request.requestId)
    if (!failed && req.request.requestId === requestId) {
      failed = true
      await inner(req) // main 真实提交（回执被测试丢弃）
      throw new Error('回执传输丢失（F1 注入）')
    }
    return inner(req)
  }
  return delivered
}

/** 保留成员 slot-reroute 生产手势（store.reorderMonthSlots 拖放落位链——冻结→
 *  乐观投影→隔离入链；同 dragId 重入=retained 原冻结请求）。 */
function rerouteForward(harness: InterleavingsHarness, dragId: string): void {
  void harness
  const generation = lineageRegistry.entry(MAIN)!.data.sessionGeneration
  useLineageStore.getState().reorderMonthSlots({ folderId: MAIN, generation, dragId, landing: { width: 528, slot: 0 } }, [...ORDER], ORDER[0])
}

/** 导入第三值三面断言：DB／registry 会话／store 投影的 x/y 全等导入行值。
 *  迟到回显一旦误应用（epoch 门失效），结算时旧行会整行写回 UI——x/y 退出导入
 *  值即红（判别力单源；DB 面另锁核账不重执行）。 */
function expectImportedThirdValue(harness: InterleavingsHarness): void {
  const faces: Array<[string, Map<string, { x: number | null; y: number | null }>]> = [
    ['DB', dbNodes(harness)],
    ['registry', new Map((lineageRegistry.entry(MAIN)?.data.nodes ?? []).map((n) => [n.id, { x: n.x, y: n.y }]))],
    ['store', new Map(useLineageStore.getState().nodes.map((n) => [n.id, { x: n.x, y: n.y }]))]
  ]
  for (const [face, rows] of faces) {
    for (const [id, x, y] of IMPORTED) {
      const row = rows.get(id)
      expect(row, `${face} ${id} 行缺席`).toBeDefined()
      expect(row?.x, `${face} ${id} x 偏离导入第三值`).toBe(x)
      expect(row?.y, `${face} ${id} y 偏离导入第三值`).toBe(y)
    }
    expect(rows.size).toBe(IMPORTED.length)
  }
}

it('F1 逆写 committed 丢回执：真卷推进 epoch 后同号重试核账成功、不换号、迟到回显不覆导入值、unknown 不残留', async () => {
  const harness = boot()
  // 正向建真实顶（请求 1：保留成员 slot-reroute——导入会实际改写其节点行）
  rerouteForward(harness, 'f1-reroute')
  await vi.waitFor(() => {
    if (dbNodes(harness).get(NODE_A)?.slot !== 1) throw new Error('正向未提交')
  })
  // 逆写请求 2：main 真实 committed、回执丢失
  const delivered = failDeliveryOnce(2)
  const firstUndo = undoFromTop()
  await vi.waitFor(() => {
    if (harness.coordinator.queryRequest(harness.generation, 2).status !== 'committed') throw new Error('逆写未提交')
  })
  expect(await firstUndo).toBe(false) // 回执丢失=renderer 侧失败返回
  expect(harness.coordinator.queryRequest(harness.generation, 2)).toMatchObject({ status: 'committed', committedVersion: 2 })

  // 真卷导入推进图 invalidationEpoch（库图→导入值：节点行 x/y 第三值）
  expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
  await vi.waitFor(() => {
    if (structureEpoch(harness) === 0) throw new Error('图结构代未推进')
  })
  await waitReconcileSettled(harness)
  expectImportedThirdValue(harness)

  // 同号重试：核账成功（提交原号 2 查终态）——返工前此处被 epoch 拦截返回 false
  expect(await undoFromTop()).toBe(true)
  expect(delivered).toEqual([2, 2]) // 同号同载荷核账，不分配新号
  // 捕获 epoch 只跳过旧 UI 上下文回显：库与 UI 保持导入第三值（回显若误应用，
  // 结算时旧行 x/y 写回 store——epoch 门禁用变异下此断言红）
  expectImportedThirdValue(harness)
  // 保留 unknown 已核账回收：终态确认水位可连续推进（原意图不再 pending）
  expect(harness.coordinator.queryRequest(harness.generation, 2).reason).toBe('request-reclaimed')
  expect(harness.coordinator.acknowledgeThrough(harness.generation, 2)).toBe(true)
  // 其他意图不再被保留 unknown 阻断：新意图请求号照常派发（新手势=新意图键）
  rerouteForward(harness, 'f1-reroute-2')
  await vi.waitFor(() => {
    if (!delivered.includes(3)) throw new Error('新意图未派发（unknown 残留阻塞）')
  })
})

it('F1 正向建栈 committed 丢回执：epoch 推进后显式原号重试，迟到回显不覆导入值、unknown 不阻塞后续意图', async () => {
  const harness = boot()
  const delivered = failDeliveryOnce(1)
  rerouteForward(harness, 'f1m-reroute') // 请求 1：main committed、回执丢失
  await vi.waitFor(() => {
    if (dbNodes(harness).get(NODE_A)?.slot !== 1) throw new Error('正向未提交')
  })
  expect(harness.coordinator.queryRequest(harness.generation, 1)).toMatchObject({ status: 'committed' })
  expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
  await vi.waitFor(() => {
    if (structureEpoch(harness) === 0) throw new Error('图结构代未推进')
  })
  // 原手势重复到达不能暗中重交。用户重试原操作才按 1 核账，不能拿新图构造载荷。
  await waitReconcileSettled(harness)
  expectImportedThirdValue(harness)
  rerouteForward(harness, 'f1m-reroute')
  expect(useLineageStore.getState().forwardWrite?.kind).toBe('unknown')
  expect(delivered).toEqual([1])
  useLineageStore.getState().retrySave()
  await expect(useLineageStore.getState().awaitForwardWrite()).resolves.toBe(true)
  await vi.waitFor(() => {
    if (delivered.filter((id) => id === 1).length !== 2) throw new Error('同号核账未发生')
  })
  // 迟到回显按捕获 epoch 跳过：库与 UI 保持导入第三值（门禁用变异=旧行写回 UI→红）
  expectImportedThirdValue(harness)
  // 其他意图不被保留 unknown 阻断（返工前保留 unknown 拦截一切异键意图）
  rerouteForward(harness, 'f1m-reroute-2')
  await vi.waitFor(() => {
    if (!delivered.includes(2)) throw new Error('新意图未派发（unknown 残留阻塞）')
  })
})
