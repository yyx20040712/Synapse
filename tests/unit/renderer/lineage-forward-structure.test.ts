// @vitest-environment jsdom
/**
 * G1 图结构正向写恢复合约。真桥接客户端、真实 SQLite 与主协调器共同产生
 * rolled-back；不是 renderer 伪造响应。删节点、拖放、行名、边共用以下迁移：
 * pending → rollback → 自动 keyed 读恢复；读失败 → reload，retrySave 只重读，
 * 不得把删除等结构手势作为重试隐式重发。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbNode, dbEdge, dbNamesMeta,
  storeNodes, storeEdges, storeLineTypeNames, seedFramePaper, seedFrameNode,
  seedEdge, bypassSql, snap, forwardSubmits, graphPayload, show, FOLDER
} from './w9-edge-scope-fixture'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { hasOutstandingForward } from '../../../src/renderer/features/lineage/lineage-forward-state'

const NAMES = ['新行名', '待命名', '待命名', '待命名', '待命名', '待命名']

beforeEach(async () => {
  await setupEdgeScope()
  seedFramePaper('pc')
  seedFrameNode('n-c', 'pc', 'C 图卡', 2)
  seedEdge('e-structure', 'n-a', 'n-b')
  show()
})

afterEach(teardownEdgeScope)

const save = (): Promise<void> => useLineageStore.getState().save()
const cases = [
  {
    command: 'remove-node',
    act: () => useLineageStore.getState().removeNode('n-a'),
    dbUnchanged: () => dbNode('n-a') !== null && dbEdge('e-structure') !== null
  },
  {
    command: 'slot-reroute',
    act: () => useLineageStore.getState().reorderMonthSlots(
      { folderId: FOLDER, generation: useLineageStore.getState().sessionGeneration, dragId: 'drag-rollback', landing: { width: 528, slot: 0 } },
      ['n-c', 'n-a', 'n-b'], 'n-c'
    ),
    dbUnchanged: () => dbNode('n-c')?.slot === 2
  },
  {
    command: 'line-type-names',
    act: () => useLineageStore.getState().saveLineTypeNames(NAMES),
    dbUnchanged: () => dbNamesMeta(FOLDER)?.[0] !== '新行名'
  },
  {
    command: 'edge-delete',
    act: () => useLineageStore.getState().removeEdge('e-structure'),
    dbUnchanged: () => dbEdge('e-structure') !== null
  }
] as const

it.each(cases)('$command 主事务回滚：自动 keyed 实读恢复权威投影，历史与 SQLite 零提交', async ({ command, act, dbUnchanged }) => {
  const graphSpy = vi.fn(async () => ({ ok: true as const, data: graphPayload() }))
  api.lineage.graph.mockImplementation(graphSpy)
  const before = {
    nodes: structuredClone(storeNodes()),
    edges: structuredClone(storeEdges()),
    names: structuredClone(storeLineTypeNames())
  }
  bypassSql('PRAGMA query_only = ON')
  let outcome!: Promise<boolean>
  try {
    act()
    outcome = useLineageStore.getState().awaitForwardWrite() // 动作发生时取证，不能用恢复后的空槽代签
    await save()
  } finally {
    bypassSql('PRAGMA query_only = OFF')
  }
  expect(forwardSubmits().map((s) => s.command)).toEqual([command])
  expect(snap()).toMatchObject({ version: 0, past: [] })
  expect(dbUnchanged(), '主协调器回滚后 SQLite 保持原值').toBe(true)
  expect(graphSpy, '回滚后自动发权威 keyed 读').toHaveBeenCalled()
  await vi.waitFor(() => expect(storeNodes()).toEqual(before.nodes))
  expect(storeEdges()).toEqual(before.edges)
  expect(storeLineTypeNames()).toEqual(before.names)
  expect(useLineageStore.getState().needsReload, '权威图已 applied').toBe(false)
  expect(useLineageStore.getState().forwardWrite, '恢复后原失败不再占槽').toBeNull()
  expect(hasOutstandingForward(useLineageStore.getState()), '恢复后不再锁后续定稿').toBe(false)
  expect(forwardSubmits().map((s) => s.requestId), '自动实读不重发结构命令').toEqual([1])
  await expect(outcome, '原结构操作仍必须报告失败').resolves.toBe(false)
})

it('rollback 的自动 keyed 读失败：保留 reload 出口；retrySave 只重新读取，不重发删节点', async () => {
  let reads = 0
  api.lineage.graph.mockImplementation(async () => {
    reads += 1
    if (reads === 1) return { ok: false as const, error: { code: 'DB_ERROR', message: '权威图读取失败' } }
    return { ok: true as const, data: graphPayload() }
  })
  bypassSql('PRAGMA query_only = ON')
  let outcome!: Promise<boolean>
  try {
    useLineageStore.getState().removeNode('n-a')
    outcome = useLineageStore.getState().awaitForwardWrite()
    await save()
  } finally {
    bypassSql('PRAGMA query_only = OFF')
  }
  expect(dbNode('n-a')).not.toBeNull()
  expect(reads, '先尝试一次自动实读').toBe(1)
  expect(useLineageStore.getState().forwardWrite).toMatchObject({ kind: 'reload', action: 'structure' })
  await expect(outcome, '原删除操作失败，与后续重读结果分开').resolves.toBe(false)
  useLineageStore.getState().retrySave() // 「重新读取」出口的 store 动作
  await save()
  expect(reads).toBe(2)
  expect(forwardSubmits().map((s) => s.requestId), '重读不产生第二次 remove-node').toEqual([1])
  await vi.waitFor(() => expect(storeNodes().some((n) => n.id === 'n-a')).toBe(true))
  expect(storeEdges().some((e) => e.id === 'e-structure')).toBe(true)
  expect(useLineageStore.getState().needsReload).toBe(false)
  expect(useLineageStore.getState().forwardWrite).toBeNull()
  expect(hasOutstandingForward(useLineageStore.getState())).toBe(false)
  expect(forwardSubmits().map((s) => s.requestId), '恢复完成后仍无二次提交').toEqual([1])
  expect(useLineageStore.getState().unfinalized).toBe(true)
  expect(snap()).toMatchObject({ version: 0, past: [] })
})
