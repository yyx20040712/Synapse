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
 * [W11-G] 6) 换端（reconnect）隔离：store 手势（use-edge-edit reconnect 拖拽同径
 *    终点）→恰一条 edge-reconnect＋B8 零入项＋SQLite 双锚/via/label 端态；W8 键
 *    盘双向恢复被抓端旧锚与原 via；undo 后新正向清 redo（R4）。
 * [W11-G] 7) via 设/清双方向（既有例只测 forward）：设→undo 恢复拐点→redo 复写；
 *    显式 null 清除→undo 恢复→redo 复清。
 * [W11-G 回炉 B5] 8) 缺行真实路径（隔离档）：removeEdge 缺行走旧 IPC 无条件 ok、
 *    changes=0 零半写、B8 本地项语义如实锁定（行为锁定——在案设计决策 W9④/
 *    ADR-0034；获准与否归 P 片裁决面）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbEdge, dbNoteRows, snap, requestIds, storeEdges,
  undoStackDepth, holdMain, releaseMain, failSubmitPreMain, forwardSubmits, reverseSubmits, runKeyboard, show,
  seedFramePaper, seedFrameNode, seedViaEdge, bypassSql, graphPayload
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
  api.lineage.graph.mockResolvedValueOnce({ ok: false, error: { code: 'DB_ERROR', message: '图重读失败' } })
  const result = useLineageStore.getState().drawEdge('n-a', 'n-ghost', DRAW[0])
  expect(result).toMatchObject({ ok: true }) // renderer 前置查重不拦幽灵端点——已接纳入链
  await vi.waitFor(() => expect(useLineageStore.getState().saveStatus).toBe('error')) // 链尾错误面如实（拒绝不冒称成功）
  expect(forwardSubmits()).toHaveLength(1)
  expect(snap().version).toBe(0) // 拒绝零写
  expect(dbEdge(result.ok ? result.id : '')).toBeNull()
  expect(storeEdges().some((e) => e.id === (result.ok ? result.id : ''))).toBe(false) // 无回显残留
  await save() // 排空不代替失败后的权威重读
  expect(useLineageStore.getState().saveStatus).toBe('error')
  expect(useLineageStore.getState().forwardWrite?.kind).toBe('reload')
  api.lineage.graph.mockResolvedValueOnce({ ok: true, data: graphPayload() })
  useLineageStore.getState().retrySave()
  expect(await useLineageStore.getState().awaitForwardWrite()).toBe(true)
  expect(useLineageStore.getState().saveStatus).toBe('clean')
  expect(forwardSubmits()).toHaveLength(1)
  expect(snap().version).toBe(0)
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

it('传输失败未抵 main：retrySave 显式重试保留原号与冻结载荷', async () => {
  failSubmitPreMain([1])
  const drawn = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  await save()
  expect(dbEdge(drawn.ok ? drawn.id : '')).toBeNull()
  expect(forwardSubmits()).toHaveLength(1) // 已派发记录在案
  const original = forwardSubmits()[0]!
  useLineageStore.getState().retrySave() // 唯一重试口；不得要求用户重演画边手势
  await save()
  expect(forwardSubmits().map((r) => r.requestId)).toEqual([1, 1])
  expect(forwardSubmits()[1]).toMatchObject({ command: 'edge-draw', forward: original.forward })
  await expect(useLineageStore.getState().awaitForwardWrite()).resolves.toBe(true)
  const row = dbEdge(drawn.ok ? drawn.id : '')
  expect(row).not.toBeNull() // 原冻结载荷 edgeId 落库（保留意图复用）
  expect(useLineageStore.getState().unfinalized).toBe(true) // 重试只落库，不定稿
})

it('[W11-G] 换端（reconnect）隔离：store 手势→恰一条 edge-reconnect＋B8 零入项；键盘双向恢复双锚与 via；新正向清 redo', async () => {
  seedFramePaper('pc')
  seedFrameNode('n-c', 'pc', 'C 图卡', 2)
  seedViaEdge('e-r', 'n-a', 'n-b', [{ x: 5, y: 5 }]) // 换端被清的原 via（undo 恢复面）
  show()
  expect(dbEdge('e-r')).toMatchObject({ fromNode: 'n-a', toNode: 'n-b' })
  const before = dbEdge('e-r')!
  const r = useLineageStore.getState().reconnectEdge('e-r', { end: 'to', from: 'n-a', to: 'n-c', anchor: { side: 'top', slot: 1 } })
  expect(r).toMatchObject({ ok: true })
  expect(undoStackDepth()).toBe(0) // B8 pushHistory 被替代
  expect(useLineageStore.getState().queue).toHaveLength(0) // 常规写队列零入项（不 B8 兜底）
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'edge-reconnect', originInstance: String(useLineageStore.getState().sessionGeneration) })
  const after = dbEdge('e-r')!
  expect(after).toMatchObject({ fromNode: 'n-a', toNode: 'n-c', toAnchor: { side: 'top', slot: 1 } }) // 被抓端新锚
  expect(after.fromAnchor ?? null).toEqual(before.fromAnchor ?? null) // 固定端从实际行保持（未钉定=null 归一）
  expect(after.via).toBeUndefined() // 换端清 via（重算自动路径）
  expect(after.label).toBe('边e-r') // label 从实际行保持
  expect(storeEdges().find((e) => e.id === 'e-r')).toMatchObject({ toNode: 'n-c' }) // 回显=服务器行
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'edge-reconnect' }] })
  // W8 键盘双向：undo 恢复被抓端旧锚与原 via；redo 复换端复清
  expect(await runKeyboard('undo')).toBe(true)
  const undone = dbEdge('e-r')!
  expect(undone).toMatchObject({ toNode: 'n-b' }) // 端点恢复
  expect(undone.toAnchor ?? null).toEqual(before.toAnchor ?? null) // 冻结旧端锚精确恢复（未钉定=null 归一）
  expect(undone.via).toEqual([{ x: 5, y: 5 }]) // 原 via 恢复
  expect(storeEdges().find((e) => e.id === 'e-r')).toMatchObject({ toNode: 'n-b' }) // UI 同步
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbEdge('e-r')).toMatchObject({ toNode: 'n-c', toAnchor: { side: 'top', slot: 1 } })
  expect(dbEdge('e-r')!.via).toBeUndefined()
  expect(reverseSubmits().map((r2) => r2.direction)).toEqual(['undo', 'redo'])
  expect(undoStackDepth()).toBe(0)
  // R4 分支清理：undo 后 future 在场 → 新正向（改标签）清 redo，redo 无顶不可执行
  expect(await runKeyboard('undo')).toBe(true)
  expect(snap().future).toHaveLength(1)
  useLineageStore.getState().editManualEdgeLabel('e-r', '换端后新名')
  await save()
  expect(snap().future).toHaveLength(0) // 新正向清 redo（分支清理）
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'edge-label' })
  expect(await runKeyboard('redo')).toBe(false) // redo 无顶
  expect(dbEdge('e-r')).toMatchObject({ label: '换端后新名', toNode: 'n-b' }) // 库行=新正向端态（未被 redo 复写）
})

it('[W11-G] via 设/清双方向（W8 键盘）：设→undo 恢复拐点→redo 复写；显式 null 清→undo 恢复→redo 复清', async () => {
  seedViaEdge('e-v', 'n-a', 'n-b', [{ x: 3, y: 3 }])
  show()
  // 设 via：空→新拐点
  useLineageStore.getState().setEdgeVia('e-v', [{ x: 9, y: 9 }])
  await save()
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'edge-via' })
  expect(dbEdge('e-v')!.via).toEqual([{ x: 9, y: 9 }])
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbEdge('e-v')!.via).toEqual([{ x: 3, y: 3 }]) // undo 恢复冻结原拐点
  expect(storeEdges().find((e) => e.id === 'e-v')!.via).toEqual([{ x: 3, y: 3 }]) // UI 同步
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbEdge('e-v')!.via).toEqual([{ x: 9, y: 9 }])
  // 清 via：显式 null=清除回自动（既有例只测 forward——本例补双方向）
  useLineageStore.getState().setEdgeVia('e-v', null)
  await save()
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'edge-via' })
  expect(dbEdge('e-v')!.via).toBeUndefined()
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbEdge('e-v')!.via).toEqual([{ x: 9, y: 9 }]) // undo 恢复清除前拐点
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbEdge('e-v')!.via).toBeUndefined() // redo 复清
  expect(reverseSubmits().map((r2) => r2.direction)).toEqual(['undo', 'redo', 'undo', 'redo'])
  expect(undoStackDepth()).toBe(0) // B8 全程零入项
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

it('[W12-E2 02c] 缺行真实路径：removeEdge 缺行=先 noop——零队列零 IPC 零入栈（不进旧删除队列）', async () => {
  const drawn = useLineageStore.getState().drawEdge('n-a', 'n-b', DRAW[0])
  await save()
  const edgeId = drawn.ok ? drawn.id : ''
  expect(dbEdge(edgeId)).not.toBeNull()
  const versionBefore = snap().version // 基线：先导 drawEdge 本身是课题链 W1 单元
  const submitsBefore = forwardSubmits().length
  // 测试侧 SQL 直删制造缺行（非运行时写点）；show() 重植后 store 边同步缺席
  bypassSql('DELETE FROM lineage_edges WHERE id = ?', [edgeId])
  show()
  expect(storeEdges().some((e) => e.id === edgeId)).toBe(false)
  useLineageStore.getState().removeEdge(edgeId) // e=undefined→缺行先 noop（计划行 109：不进旧队列）
  expect(undoStackDepth()).toBe(0) // 零入栈
  expect(useLineageStore.getState().queue).toHaveLength(0) // 不进旧删除队列
  expect((api.lineage.removeEdge as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0) // 旧 IPC 零调用
  expect(snap().version).toBe(versionBefore) // topic 层零接触（零新 W1 单元）
  expect(forwardSubmits()).toHaveLength(submitsBefore)
  expect(useLineageStore.getState().saveStatus).toBe('clean') // noop 零写零错误面
  await save() // 空队列 flush 成功收口
  expect(dbEdge(edgeId)).toBeNull() // 行仍缺席（零复活零造行）
  expect(storeEdges().some((e) => e.id === edgeId)).toBe(false)
  expect(undoStackDepth()).toBe(0) // flush 不产生本地项
})
