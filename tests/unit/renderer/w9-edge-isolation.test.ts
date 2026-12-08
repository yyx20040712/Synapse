// @vitest-environment jsdom
/**
 * W9④ 独立边编辑隔离合约（矩阵④行·R 件；夹具=w9-edge-scope-fixture 单源）。
 * 逐项核 w9-impl-plan §4 提交④的 renderer 面：
 * 1) 真实 store 画边手势→恰一条 W1 单元＋B8 零入项＋常规 IPC 零调用；提交回显
 *    应用边投影（服务器行）＋unfinalized/editRevision 推进；
 * 2) 一次手势多事件只接纳一次（同载荷共享在途/保留意图——无新请求号）；异载荷
 *    阻塞拒绝零派发且不尝试 B8 兜底；
 * 3) main 拒绝（幽灵端点）＝错误面＋UI/库零残留（不冒称落库成功）；
 * 4) W8 键盘双向（边顶 undo/redo 经全局命令＋图端口）：DB 与 UI 同步、删除端态
 *    后边缺席不选替代物；
 * 5) 改标签与独立删边往返：正向→undo 恢复；冻结行随手势捕获（同值 no_change）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbEdge, dbNoteRows, snap, requestIds, storeEdges,
  undoStackDepth, holdMain, releaseMain, failSubmitPreMain, forwardSubmits, reverseSubmits, runKeyboard, show
} from './w9-edge-scope-fixture'
import { ApiClientError } from '../../../src/renderer/api/client'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

beforeEach(async () => {
  await setupEdgeScope()
  show()
})

afterEach(teardownEdgeScope)

const save = (): Promise<void> => useLineageStore.getState().save()

const DRAW = [
  { dashed: false, color: '#c07a2a', label: '初始名', fromAnchor: { side: 'left', slot: 0 }, toAnchor: { side: 'right', slot: 1 } }
] as const

it('画边接纳：恰一条 W1 单元＋B8 零入项＋常规 IPC 零调用；提交回显服务器行', async () => {
  const result = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  expect(result).toMatchObject({ ok: true })
  expect(undoStackDepth()).toBe(0) // B8 pushHistory 被替代
  expect((api.lineage.upsertEdge as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0) // 常规 IPC 零调用
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'edge-draw', originInstance: String(useLineageStore.getState().sessionGeneration) })
  const row = dbEdge(result.ok ? result.id : '')
  expect(row).not.toBeNull()
  expect(row).toMatchObject({ fromNode: 'n-a', toNode: 'n-b', label: '初始名', dashed: false, color: '#c07a2a' })
  const echoed = storeEdges().find((e) => e.id === (result.ok ? result.id : ''))
  expect(echoed).toMatchObject({ label: '初始名', createdAt: row!.createdAt, updatedAt: row!.updatedAt }) // 回显=服务器行再锚
  expect(useLineageStore.getState().unfinalized).toBe(true)
  expect(useLineageStore.getState().editRevision).toBe(1)
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'edge-draw' }] })
})

it('一次手势多事件只接纳一次：同载荷共享在途；异载荷阻塞拒绝且零兜底', async () => {
  holdMain()
  const first = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  expect(first).toMatchObject({ ok: true })
  const repeat = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0]) // 同手势重复 UI 事件
  expect(repeat).toMatchObject({ ok: false, reason: 'busy' }) // 链在途=只接纳一次（第二事件零写零派发）
  const other = useLineageStore.getState().drawEdge('n-b', 'n-a', DRAW[0]) // 异载荷
  expect(other).toMatchObject({ ok: false, reason: 'busy' })
  expect(undoStackDepth()).toBe(0)
  expect(useLineageStore.getState().queue).toHaveLength(0) // 不尝试 B8 兜底
  await vi.waitFor(() => expect(requestIds()).toHaveLength(1)) // 仅首个手势派发
  releaseMain()
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(dbEdge(first.ok ? first.id : '')).not.toBeNull()
})

it('main 拒绝（幽灵端点）：错误面＋UI/库零残留——接纳反馈不冒称落库成功', async () => {
  const result = useLineageStore.getState().drawEdge('n-a', 'n-ghost', DRAW[0])
  expect(result).toMatchObject({ ok: true }) // renderer 前置查重不拦幽灵端点——已接纳入链
  await vi.waitFor(() => expect(useLineageStore.getState().saveStatus).toBe('error')) // 链尾错误面如实（拒绝不冒称成功）
  expect(forwardSubmits()).toHaveLength(1)
  expect(snap().version).toBe(0) // 拒绝零写
  expect(dbEdge(result.ok ? result.id : '')).toBeNull()
  expect(storeEdges().some((e) => e.id === (result.ok ? result.id : ''))).toBe(false) // 无回显残留
  await save() // 空队列 flush 成功收口 clean（错误面瞬时语义同 W3 move 失败径）
  expect(useLineageStore.getState().saveStatus).toBe('clean')
})

it('W8 键盘双向：边顶 undo/redo DB 与 UI 同步；删除端态不选替代物', async () => {
  const result = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  await save()
  const edgeId = result.ok ? result.id : ''
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbEdge(edgeId)).toBeNull() // 撤画边=删除端态
  expect(storeEdges().some((e) => e.id === edgeId)).toBe(false)
  expect(snap()).toMatchObject({ version: 2, future: [{ command: 'edge-draw' }] })
  expect(reverseSubmits()).toHaveLength(1)
  expect(await runKeyboard('redo')).toBe(true)
  const restored = dbEdge(edgeId)
  expect(restored).toMatchObject({ fromNode: 'n-a', toNode: 'n-b', label: '初始名' })
  expect(storeEdges().some((e) => e.id === edgeId && e.updatedAt === restored!.updatedAt)).toBe(true)
  expect(snap()).toMatchObject({ version: 3 })
  expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo', 'redo'])
})

it('改标签与独立删边往返：冻结行随手势捕获；B8 持续零入项', async () => {
  const drawn = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  await save()
  const edgeId = drawn.ok ? drawn.id : ''
  const revBefore = useLineageStore.getState().editRevision
  useLineageStore.getState().editManualEdgeLabel(edgeId, '改名后')
  await save()
  expect(dbEdge(edgeId)).toMatchObject({ label: '改名后' })
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'edge-label' })
  expect(undoStackDepth()).toBe(0)
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbEdge(edgeId)).toMatchObject({ label: '初始名' })
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbEdge(edgeId)).toMatchObject({ label: '改名后' })
  useLineageStore.getState().removeEdge(edgeId)
  await save()
  expect(dbEdge(edgeId)).toBeNull()
  expect(storeEdges().some((e) => e.id === edgeId)).toBe(false) // 删除后不选替代物
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'edge-delete' })
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbEdge(edgeId)).toMatchObject({ label: '改名后' })
  expect(useLineageStore.getState().editRevision).toBeGreaterThan(revBefore)
  expect(undoStackDepth()).toBe(0)
})

it('via 设置经 commitEdgeVia 同口拒绝零残留（同值 no_change 不入账）', async () => {
  const drawn = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  await save()
  const edgeId = drawn.ok ? drawn.id : ''
  const base = requestIds().length
  useLineageStore.getState().setEdgeVia(edgeId, [{ x: 5, y: 5 }])
  await save()
  expect(dbEdge(edgeId)).toMatchObject({ via: [{ x: 5, y: 5 }] })
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'edge-via' })
  expect(requestIds().length).toBe(base + 1)
  useLineageStore.getState().setEdgeVia(edgeId, [{ x: 5, y: 5 }]) // 同值
  await save()
  expect(requestIds().length).toBe(base + 2) // 仍派发一次（no_change 终态）
  expect(snap().version).toBe(2)
})

it('传输失败未抵 main：保留意图同号核账重试恰一次成功', async () => {
  failSubmitPreMain([1])
  const drawn = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  await save()
  expect(dbEdge(drawn.ok ? drawn.id : '')).toBeNull()
  expect(forwardSubmits()).toHaveLength(1) // 已派发记录在案
  // 重试=用户重画同线（新 UUID）——身份键命中保留意图→同号同载荷核账
  const retry = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  expect(retry).toMatchObject({ ok: true })
  await save()
  expect(forwardSubmits().map((r) => r.requestId)).toEqual([1, 1])
  const row = dbEdge(drawn.ok ? drawn.id : '')
  expect(row).not.toBeNull() // 原冻结载荷 edgeId 落库（保留意图复用）
  expect(dbEdge(retry.ok ? retry.id : '')).toBeNull()
})

it('B2 扩面：drain ok 但前序 CONFLICT 丢弃（conflictTouched/needsReload）未和解零提交（edge-draw）', async () => {
  // 前序 B8 写（无语境笔记动作=既有暂存链）在执行体 drain 内被 CONFLICT 拒绝丢弃
  // →drain 返回 ok:true+conflictTouched:true，needsReload 置位——排空不放行
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品') // 无语境=B8 入暂存
  expect(useLineageStore.getState().queue).toHaveLength(1)
  const drawn = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  expect(drawn).toMatchObject({ ok: true }) // 接纳照常（门在派发段，不在薄壳）
  await save() // 串行于画边执行体链任务之后——终态判据
  expect(forwardSubmits()).toHaveLength(0) // 未和解零提交（红：现状直接 submit edge-draw）
  expect(snap()).toMatchObject({ version: 0, past: [] }) // 零移栈
  expect(useLineageStore.getState().needsReload).toBe(true) // 待重读位未被吞（未假和解）
  expect(useLineageStore.getState().lastWriteError).not.toBeNull() // 明确拒绝面（不吞不静默重试）
  expect(dbEdge(drawn.ok ? drawn.id : '')).toBeNull() // 边行零写
  expect(dbNoteRows().some((n) => n.content === '冲突牺牲品')).toBe(false) // 牺牲品零 B8 落库（CONFLICT 拒绝未成行）
})
