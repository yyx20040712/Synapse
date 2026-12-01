// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W7 返工 F1] W3 lane 的 epoch 拦截只作用于从未派发的新意图：
 * 已派发回执未知的保留意图（提交在 main 真实 committed、仅回执传输丢失）在同
 * 号同载荷重试时走核账（提交原号查终态并 ack/reclaim），捕获 epoch 只跳过旧
 * UI 上下文回显。审核反例形态：W3 逆写 committed 丢回执→真卷导入推进图
 * invalidationEpoch→同号重试必须核账成功且不换新号、不残留阻塞其他意图。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import {
  MAIN,
  setupInterleavingsFixture,
  teardownInterleavingsFixture,
  VOL_AT,
  type InterleavingsHarness
} from './w7-snapshot-interleavings-fixture'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'

let h: InterleavingsHarness | null = null

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  teardownInterleavingsFixture(h)
  h = null
})

function boot(nodeId: string): InterleavingsHarness {
  const harness = setupInterleavingsFixture(`p-w3-reconcile-${nodeId}`)
  harness.seedGraphNode(harness.target, nodeId, 1, 1)
  harness.seedGraphNode(harness.source, nodeId, 50, 60, VOL_AT)
  harness.mountGraph()
  h = harness
  return harness
}

function dbX(harness: InterleavingsHarness, nodeId: string): number | null | undefined {
  return harness.repos.lineage.listGraph().nodes.find((n) => n.id === nodeId)?.x
}

function structureEpoch(_harness: InterleavingsHarness): number {
  return lineageRegistry.entry(MAIN)?.data.invalidationEpoch ?? 0
}

/** 导入触发的自动和解链落定（INV-94 flushing 闸窗关闭——moveNode 重试不再被
 *  和解在途吞掉；isolationHistory 无此闸，undo 侧仅为确定性同批等待）。 */
async function waitReconcileSettled(_harness: InterleavingsHarness): Promise<void> {
  await vi.waitFor(() => {
    if (lineageRegistry.entry(MAIN)?.data.needsReload !== false) throw new Error('图和解未落定')
  })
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

it('F1 逆写 committed 丢回执：真卷推进 epoch 后同号重试核账成功、不换号、旧回显跳过、unknown 不残留', async () => {
  const harness = boot('n-f1r')
  // 正向建真实顶（请求 1）
  lineageRegistry.lane(MAIN).commands.moveNode('n-f1r', 2, 2)
  await vi.waitFor(() => {
    if (dbX(harness, 'n-f1r') !== 2) throw new Error('正向未提交')
  })
  // 逆写请求 2：main 真实 committed、回执丢失
  const delivered = failDeliveryOnce(2)
  const firstUndo = lineageRegistry.lane(MAIN).isolationHistory('undo')
  await vi.waitFor(() => {
    if (dbX(harness, 'n-f1r') !== 1) throw new Error('逆写未提交')
  })
  expect(await firstUndo).toBe(false) // 回执丢失=renderer 侧失败返回
  expect(harness.coordinator.queryRequest(harness.generation, 2)).toMatchObject({ status: 'committed', committedVersion: 2 })

  // 真卷导入推进图 invalidationEpoch（库坐标→第三值）
  expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
  await vi.waitFor(() => {
    if (structureEpoch(harness) === 0) throw new Error('图结构代未推进')
  })

  // 同号重试：核账成功（提交原号 2 查终态）——返工前此处被 epoch 拦截返回 false
  expect(await lineageRegistry.lane(MAIN).isolationHistory('undo')).toBe(true)
  expect(delivered).toEqual([2, 2]) // 同号同载荷核账，不分配新号
  // 捕获 epoch 只跳过旧 UI 上下文：库实字保持导入值，不回写旧坐标
  expect(dbX(harness, 'n-f1r')).toBe(50)
  // 保留 unknown 已核账回收：终态确认水位可连续推进（原意图不再 pending）
  expect(harness.coordinator.queryRequest(harness.generation, 2).reason).toBe('request-reclaimed')
  expect(harness.coordinator.acknowledgeThrough(harness.generation, 2)).toBe(true)
  // 其他意图不再被保留 unknown 阻断：新意图请求号照常派发
  lineageRegistry.lane(MAIN).commands.moveNode('n-f1r', 9, 9)
  await vi.waitFor(() => {
    if (!delivered.includes(3)) throw new Error('新意图未派发（unknown 残留阻塞）')
  })
})

it('F1 正向位移 committed 丢回执：epoch 推进后同目标重试同号核账，unknown 不阻塞后续意图', async () => {
  const harness = boot('n-f1m')
  const delivered = failDeliveryOnce(1)
  lineageRegistry.lane(MAIN).commands.moveNode('n-f1m', 2, 2) // 请求 1：main committed、回执丢失
  await vi.waitFor(() => {
    if (dbX(harness, 'n-f1m') !== 2) throw new Error('正向未提交')
  })
  expect(harness.coordinator.queryRequest(harness.generation, 1)).toMatchObject({ status: 'committed' })
  expect(harness.importWithBroadcast(harness.buildVolume()).outcome).toBe('applied')
  await vi.waitFor(() => {
    if (structureEpoch(harness) === 0) throw new Error('图结构代未推进')
  })
  // 同目标重试（同意图键）：同号 1 核账；库实字保持导入值（回显按捕获 epoch 跳过）
  await waitReconcileSettled(harness)
  lineageRegistry.lane(MAIN).commands.moveNode('n-f1m', 2, 2)
  await vi.waitFor(() => {
    if (delivered.filter((id) => id === 1).length !== 2) throw new Error('同号核账未发生')
  })
  expect(dbX(harness, 'n-f1m')).toBe(50)
  // 其他意图不被保留 unknown 阻断（返工前保留 move unknown 拦截一切异键意图）
  lineageRegistry.lane(MAIN).commands.moveNode('n-f1m', 7, 7)
  await vi.waitFor(() => {
    if (!delivered.includes(2)) throw new Error('新意图未派发（unknown 残留阻塞）')
  })
})
