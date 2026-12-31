// @vitest-environment jsdom
/**
 * [W12-E2 02c] R7 唯一路由对照（计划 §5.4 行 314）：图手势唯一课题链——桥状态只
 * 决定能执行还是失败（唯一业务路由不依赖桥状态）。三格：
 * - 缺桥（桥缺席）：drawEdge 接纳入链但传输拒——错误面如实、零行变零提交、无假成功；
 * - 完整桥：真实 drawEdge 手势→恰一条 edge-draw 提交；真实键（app 全局 Ctrl+Z/
 *   Ctrl+Y）撤/重——同 ID/标签 store 与 DB 对翻、版本/两侧正确；
 * - 坏桥（submit 成员缺失）：同手势按所用方法确认传输——拒、零行变、无假成功。
 * 全格负锚：W3 非自有（__synapseW3TopicHistory 缺席）、旧 recorder 零入栈
 * （undoStack=0）、旧写队列零入项、旧 historyUnit/upsertEdge IPC=0。
 * 装配沿 w8-key-routing-fixture（setup/show 不预种边——n-b 由 seedSecondNode
 * 惰性种入，避免查重撞车；先 import 夹具、后 import 被测模块）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  dbEdge, dropBridge, FOLDER_A, mountHooks, pressKey, seedSecondNode, settle, setupW8Keys, show,
  snap, startCount, stubApi, submitCount, teardownW8Keys, unitSubmits, reverseSubmits
} from './w8-key-routing-fixture'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

beforeEach(async () => {
  await setupW8Keys()
  vi.mocked(stubApi().lineage.historyUnit).mockClear() // 桩为模块级——清跨格残留计数
  vi.mocked(stubApi().lineage.upsertEdge).mockClear()
  seedSecondNode() // 画边 FK 端点面（n-b 行；show() 投影仍恒单卡零扰动）
  show(FOLDER_A)
})

afterEach(teardownW8Keys)

const DRAW = { dashed: false, color: '#c07a2a', label: 'R7 边', fromAnchor: { side: 'left', slot: 0 }, toAnchor: { side: 'right', slot: 1 } } as const
const state = () => useLineageStore.getState()
const undoDepth = (): number => state().undoStack.length
const legacyHistoryUnitCalls = (): number =>
  (stubApi().lineage.historyUnit as ReturnType<typeof vi.fn>).mock.calls.length
const legacyUpsertEdgeCalls = (): number =>
  (stubApi().lineage.upsertEdge as ReturnType<typeof vi.fn>).mock.calls.length

it('缺桥：drawEdge 接纳入链但传输拒——错误面如实、零行变零提交、无假成功', async () => {
  dropBridge()
  expect(window.apiHistoryIsolation).toBeUndefined()
  const r = state().drawEdge('n-a', 'n-b', DRAW)
  expect(r).toMatchObject({ ok: true }) // 接纳=入链语义（不冒称落库成功）
  await settle()
  expect(state().saveStatus).toBe('error') // 传输拒=错误面如实
  expect(state().lastWriteError).not.toBeNull()
  expect(state().edges.some((e) => e.label === DRAW.label)).toBe(false) // 无行变（无假成功）
  expect(dbEdge(r.ok ? r.id : '')).toBeNull() // DB 零写
  expect(submitCount()).toBe(0) // 桥缺席零提交
  expect(startCount()).toBe(1) // setup 装配唯一 start；手势零追加
  expect((window as unknown as Record<string, unknown>).__synapseW3TopicHistory).toBeUndefined()
  expect(undoDepth()).toBe(0)
  expect(state().queue).toHaveLength(0)
  expect(legacyHistoryUnitCalls()).toBe(0)
  expect(legacyUpsertEdgeCalls()).toBe(0)
})

it('完整桥：真实画边恰一 edge-draw 提交；真实键撤/重同 ID/标签 store 与 DB 对翻、版本/两侧正确', async () => {
  const unmount = mountHooks(['app', 'lineage'])
  try {
    const r = state().drawEdge('n-a', 'n-b', DRAW)
    expect(r).toMatchObject({ ok: true })
    const edgeId = r.ok ? r.id : ''
    await vi.waitFor(() => expect(unitSubmits()).toHaveLength(1)) // 恰一条正向提交
    await settle()
    expect(unitSubmits()[0]).toMatchObject({
      command: 'edge-draw',
      originInstance: String(state().sessionGeneration)
    })
    const row = dbEdge(edgeId)
    expect(row).not.toBeNull()
    expect(row).toMatchObject({ fromNode: 'n-a', toNode: 'n-b', label: DRAW.label })
    const echoed = state().edges.find((e) => e.id === edgeId) // 同 ID store 对翻
    expect(echoed).toMatchObject({ label: DRAW.label, updatedAt: row!.updatedAt })
    expect(snap()).toMatchObject({ version: 1, past: [{ command: 'edge-draw' }] })

    // 真实键撤销：同 ID/标签 DB 与 store 同步翻出；redo 顶在场（两侧正确）
    await pressKey(document.body, { key: 'z', ctrlKey: true })
    await settle()
    expect(reverseSubmits().map((c) => c.direction)).toEqual(['undo'])
    expect(dbEdge(edgeId)).toBeNull() // DB 翻出
    expect(state().edges.some((e) => e.id === edgeId)).toBe(false) // store 同步
    expect(snap()).toMatchObject({ version: 2, future: [{ command: 'edge-draw' }] })
    // 真实键重做：同 ID/标签翻回
    await pressKey(document.body, { key: 'y', ctrlKey: true })
    await settle()
    expect(reverseSubmits().map((c) => c.direction)).toEqual(['undo', 'redo'])
    const restored = dbEdge(edgeId)
    expect(restored).not.toBeNull()
    expect(restored).toMatchObject({ id: edgeId, label: DRAW.label, fromNode: 'n-a', toNode: 'n-b' })
    expect(state().edges.find((e) => e.id === edgeId)).toMatchObject({ id: edgeId, label: DRAW.label })
    expect(snap()).toMatchObject({ version: 3 })
    expect(unitSubmits()).toHaveLength(1) // 撤/重走逆向面——正向仍恰一

    // 全格负锚
    expect((window as unknown as Record<string, unknown>).__synapseW3TopicHistory).toBeUndefined()
    expect(undoDepth()).toBe(0) // 旧 recorder 零入栈
    expect(state().queue).toHaveLength(0) // 旧写队列零入项
    expect(legacyHistoryUnitCalls()).toBe(0)
  expect(legacyUpsertEdgeCalls()).toBe(0)
  } finally {
    unmount()
  }
})

it('坏桥（submit 成员缺失）：按所用方法确认传输——拒、零行变、无假成功', async () => {
  const bridge = window.apiHistoryIsolation as unknown as Record<string, unknown>
  expect(typeof bridge.submit).toBe('function')
  delete bridge.submit // 坏桥：所用方法缺失（运行期确认——不把未绑定当缺桥）
  const r = state().drawEdge('n-a', 'n-b', DRAW)
  expect(r).toMatchObject({ ok: true }) // 接纳语义同缺桥格
  await settle()
  expect(state().saveStatus).toBe('error')
  expect(state().lastWriteError).not.toBeNull()
  expect(state().edges.some((e) => e.label === DRAW.label)).toBe(false) // 无行变
  expect(dbEdge(r.ok ? r.id : '')).toBeNull()
  expect(submitCount()).toBe(0) // 坏桥零提交
  expect((window as unknown as Record<string, unknown>).__synapseW3TopicHistory).toBeUndefined()
  expect(undoDepth()).toBe(0)
  expect(state().queue).toHaveLength(0)
  expect(legacyHistoryUnitCalls()).toBe(0)
  expect(legacyUpsertEdgeCalls()).toBe(0)
})
