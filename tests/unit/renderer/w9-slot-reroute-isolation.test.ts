// @vitest-environment jsdom
/**
 * W9⑦ 拖放重排隔离合约（矩阵⑦行·R 件；夹具=w9-edge-scope-fixture 追加导出
 * ——④⑤⑥消费面零改动，追加申报）。逐项核 w9-impl-plan §4 提交⑦的 renderer 面：
 * 1) 落位接纳：dragEnd 前冻结原 entry 值→接纳段乐观投影（slots+受影响的 via）→
 *    恰一条 W1 单元＋B8 零入项（undoStack/queue）＋SQLite slot/via＋回显一次
 *    应用全部 touched（服务器行）且修订不随回执再加一；
 * 2) 同一手势重复 finish 不是第二项：在途共享同一 flight；终态后同 dragId
 *    零派发零写（settled 门闩）；
 * 3) 冻结后改输入数组：数据库必须仍用冻结值（保留意图同载荷落库）、旧队列零融合；
 * 4) A→B→C 连续两个已接纳的不同落位=两项按真实提交顺序分别撤（W8 键盘）；
 * 5) 未接纳手势（落位准入失败）明确零写零投影改动、不假成功；
 * 6) W8 键盘 undo/redo：DB 与 UI 同步、via 恢复/重做、同图定位实际拖卡（focusSet）。
 * e2e 真拖放（真实指针链+真卡题）在 w8-graph-scope-isolation.spec.ts 登记 test。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbNode, dbEdge, storeNodes,
  seedFramePaper, seedFrameNode, seedViaEdge, seedEdgeExact, snap, requestIds, forwardSubmits, reverseSubmits,
  undoStackDepth, holdMain, releaseMain, runKeyboard, show, FOLDER, graphPayload
} from './w9-edge-scope-fixture'
import { ApiClientError } from '../../../src/renderer/api/client'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

const original = [{ x: 114, y: 208 }, { x: 314, y: 208 }]
const shifted = [{ x: 314, y: 208 }, { x: 514, y: 208 }]
const other = [{ x: 5, y: 5 }]

beforeEach(async () => {
  await setupEdgeScope()
  seedFramePaper('pc')
  seedFrameNode('n-c', 'pc', 'C 图卡', 2)
  seedEdgeExact('e-dir', 'n-a', 'n-b', '相邻两卡', original,
    { fromAnchor: { side: 'bottom', slot: 1 }, toAnchor: { side: 'bottom', slot: 1 } })
  seedViaEdge('e-other', 'n-a', 'n-c', other)
  show()
})

afterEach(teardownEdgeScope)

const save = (): Promise<void> => useLineageStore.getState().save()
const dragTarget = (dragId: string) => ({ folderId: FOLDER, generation: useLineageStore.getState().sessionGeneration, dragId })
const frameSlots = (): string[] =>
  storeNodes().filter((n) => ['n-a', 'n-b', 'n-c'].includes(n.id)).map((n) => `${n.id}:${n.slot}`)
const dbSlots = (): Array<[string, number | null]> =>
  (['n-a', 'n-b', 'n-c'] as const).map((id) => [id, dbNode(id)!.slot])
const storeViaOf = (id: string): unknown => useLineageStore.getState().edges.find((e) => e.id === id)?.via
const reorder = (dragId: string, order: string[], nodeId: string, generation?: number): boolean => {
  const cards = storeNodes().map((n, i) => ({ id: n.id, x: 50 + 200 * i, y: 100, w: 128, h: 72 }))
  const landing = { width: 528, slot: order.indexOf(nodeId), scene: { cards, labels: [], yearHeads: [], frames: [{ x: 36, y: 60, w: 560, h: 152 }], contentH: 560 } }
  const target = dragTarget(dragId)
  return useLineageStore.getState().reorderMonthSlots({ ...target, generation: generation ?? target.generation, landing }, order, nodeId)
}

it('落位接纳：冻结→乐观投影→恰一条 W1 单元＋B8 零入项；回显服务器行且修订不随回执再加一', async () => {
  expect(frameSlots()).toEqual(['n-a:0', 'n-b:1', 'n-c:2'])
  expect(storeViaOf('e-dir')).toEqual(original)
  const revBefore = useLineageStore.getState().editRevision
  expect(reorder('drag-1', ['n-c', 'n-a', 'n-b'], 'n-c')).toBe(true)
  expect(frameSlots()).toEqual(['n-c:0', 'n-a:1', 'n-b:2']) // 接纳段乐观投影（同步）
  expect(storeViaOf('e-dir')).toEqual(shifted)
  expect(storeViaOf('e-other')).toEqual(other)
  expect(undoStackDepth()).toBe(0) // B8 pushHistory 被替代
  expect(useLineageStore.getState().queue).toHaveLength(0) // 不排旧 patch/edge 串
  expect(useLineageStore.getState().editRevision).toBe(revBefore + 1) // 修订随接纳段前进
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'slot-reroute', originInstance: String(useLineageStore.getState().sessionGeneration) })
  expect(dbSlots()).toEqual([['n-a', 1], ['n-b', 2], ['n-c', 0]]) // SQLite slot
  expect(dbEdge('e-dir')!.via).toEqual(shifted)
  expect(dbEdge('e-other')!.via).toEqual(other)
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'slot-reroute' }] })
  // 回显一次应用全部 touched（服务器行整行替换）且修订不再加一
  const serverC = dbNode('n-c')!
  const echoed = storeNodes().find((n) => n.id === 'n-c')!
  expect(echoed.updatedAt).toBe(serverC.updatedAt)
  expect(useLineageStore.getState().editRevision).toBe(revBefore + 1)
  expect((api.lineage.patchNode as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0) // 常规 IPC 零调用
})

it('同一手势重复 finish 不是第二项：在途共享同一 flight；终态后同 dragId 零派发', async () => {
  holdMain()
  expect(reorder('drag-2', ['n-b', 'n-a', 'n-c'], 'n-b')).toBe(true)
  expect(frameSlots()).toEqual(['n-b:0', 'n-a:1', 'n-c:2'])
  expect(reorder('drag-2', ['n-b', 'n-a', 'n-c'], 'n-b')).toBe(true) // 同手势重复 finish
  await vi.waitFor(() => expect(requestIds()).toHaveLength(1)) // 首事件已抵派发门（held）
  releaseMain()
  await save()
  expect(forwardSubmits()).toHaveLength(1) // 恰一次派发（共享在途）
  expect(dbSlots()).toEqual([['n-a', 1], ['n-b', 0], ['n-c', 2]])
  // settled 门闩：终态后同 dragId 再 finish=零派发零写（非第二项）
  const base = requestIds().length
  expect(reorder('drag-2', ['n-b', 'n-a', 'n-c'], 'n-b')).toBe(true)
  await save()
  expect(requestIds().length).toBe(base)
  expect(dbSlots()).toEqual([['n-a', 1], ['n-b', 0], ['n-c', 2]])
})

it('冻结后改输入数组：数据库仍用冻结值；旧队列零融合', async () => {
  holdMain()
  expect(reorder('drag-3', ['n-c', 'n-a', 'n-b'], 'n-c')).toBe(true)
  await vi.waitFor(() => expect(requestIds()).toHaveLength(1)) // 首事件已抵派发门（held——载荷已冻结）
  expect(reorder('drag-3', ['n-a', 'n-b', 'n-c'], 'n-c')).toBe(true) // 冻结后换输入
  releaseMain()
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(dbSlots()).toEqual([['n-a', 1], ['n-b', 2], ['n-c', 0]]) // 冻结值落库
  expect(useLineageStore.getState().queue).toHaveLength(0) // 旧 patch/edge 队列零排入
})

it('A→B→C 连续两个已接纳的不同落位=两项按真实提交顺序分别撤（W8 键盘）', async () => {
  expect(reorder('drag-a', ['n-c', 'n-a', 'n-b'], 'n-c')).toBe(true)
  await save()
  const stateA = dbSlots()
  expect(reorder('drag-b', ['n-b', 'n-c', 'n-a'], 'n-b')).toBe(true) // 连拖=独立意图（不同 dragId）
  await save()
  expect(snap().past.map((u) => u.command)).toEqual(['slot-reroute', 'slot-reroute'])
  expect(forwardSubmits().map((f) => f.requestId)).toHaveLength(2)
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbSlots()).toEqual(stateA) // 只撤 C（B 落位保持）
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbSlots()).toEqual([['n-a', 0], ['n-b', 1], ['n-c', 2]])
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbSlots()).toEqual(stateA)
  expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo', 'undo', 'redo'])
})

it('未接纳手势（落位准入失败）明确零写零投影改动、不假成功', async () => {
  const before = storeNodes()
  const revBefore = useLineageStore.getState().editRevision
  expect(reorder('drag-x', ['n-c', 'n-a', 'n-b'], 'n-c', useLineageStore.getState().sessionGeneration + 99)).toBe(false)
  expect(forwardSubmits()).toHaveLength(0)
  expect(storeNodes()).toEqual(before) // 零投影改动（引用级零写）
  expect(useLineageStore.getState().editRevision).toBe(revBefore)
  expect(snap().version).toBe(0)
})

it('B2 冲突待重读门：drain ok 但前序 CONFLICT 丢弃（conflictTouched/needsReload）未和解零提交零移栈', async () => {
  // 前序 B8 写（无语境笔记动作=既有暂存链）在执行体 drain 内被 CONFLICT 拒绝丢弃
  // →drain 返回 ok:true+conflictTouched:true，needsReload 置位——排空不放行
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品') // 无语境=B8 入暂存
  expect(useLineageStore.getState().queue).toHaveLength(1)
  expect(reorder('drag-b2', ['n-c', 'n-a', 'n-b'], 'n-c')).toBe(true)
  await save() // 串行于重排执行体链任务之后——终态判据
  expect(forwardSubmits()).toHaveLength(0) // 未和解零提交（红：现状直接 submit slot-reroute）
  expect(snap()).toMatchObject({ version: 0, past: [] }) // 零移栈
  expect(useLineageStore.getState().needsReload).toBe(true) // 待重读位未被吞（未假和解）
  expect(useLineageStore.getState().lastWriteError).not.toBeNull() // 明确拒绝面（不吞不静默重试）
})

it('B2 冲突待重读经链尾和解 applied 后放行：提交照常且回显取权威值', async () => {
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品')
  const graphSpy = vi.fn(async () => ({ ok: true as const, data: graphPayload() }))
  api.lineage.graph.mockImplementation(graphSpy) // 链尾和解=权威 keyed 读（applyKeyed 清位）
  expect(reorder('drag-b3', ['n-c', 'n-a', 'n-b'], 'n-c')).toBe(true)
  await save()
  expect(graphSpy).toHaveBeenCalled() // 和解发生（待重读门先于提交）
  expect(forwardSubmits()).toHaveLength(1) // 和解 applied→准入/epoch 复核→放行
  expect(forwardSubmits()[0]).toMatchObject({ command: 'slot-reroute' })
  expect(dbSlots()).toEqual([['n-a', 1], ['n-b', 2], ['n-c', 0]]) // 冻结值落库
  expect(dbEdge('e-dir')!.via).toEqual(shifted)
  expect(dbEdge('e-other')!.via).toEqual(other)
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'slot-reroute' }] })
  expect(useLineageStore.getState().needsReload).toBe(false) // 权威应用清位
})

it('W8 键盘 undo/redo：DB 与 UI 同步、via 恢复/重做、同图定位实际拖卡', async () => {
  expect(reorder('drag-6', ['n-c', 'n-a', 'n-b'], 'n-c')).toBe(true)
  await save()
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbSlots()).toEqual([['n-a', 0], ['n-b', 1], ['n-c', 2]]) // 冻结原 slot
  expect(dbEdge('e-dir')!.via).toEqual(original) // 冻结原 via
  expect(frameSlots()).toEqual(['n-a:0', 'n-b:1', 'n-c:2']) // UI 同步
  expect(useLineageViewStore.getState().focusSet).toContain('n-c') // 定位实际拖卡
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbSlots()).toEqual([['n-a', 1], ['n-b', 2], ['n-c', 0]])
  expect(dbEdge('e-dir')!.via).toEqual(shifted)
  expect(dbEdge('e-other')!.via).toEqual(other)
  expect(frameSlots()).toEqual(['n-c:0', 'n-a:1', 'n-b:2'])
})

it('[W11-G 回炉 B2] R4 分支清理：undo 后同族新正向清 future、redo 无顶不可执行', async () => {
  expect(reorder('drag-r4a', ['n-c', 'n-a', 'n-b'], 'n-c')).toBe(true)
  await save()
  expect(await runKeyboard('undo')).toBe(true)
  expect(snap().future).toHaveLength(1) // undo 后 redo 分支在场（future=冻结原槽位）
  expect(frameSlots()).toEqual(['n-a:0', 'n-b:1', 'n-c:2'])
  // 同族新正向（第二落位）：新正向清 redo（R4——非「连续两落位分别撤」的既有 :102-117 面）
  expect(reorder('drag-r4b', ['n-b', 'n-a', 'n-c'], 'n-b')).toBe(true)
  await save()
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'slot-reroute' })
  expect(snap().future).toHaveLength(0) // 分支清理：future 清空
  expect(await runKeyboard('redo')).toBe(false) // redo 无顶不可执行
  expect(dbSlots()).toEqual([['n-a', 1], ['n-b', 0], ['n-c', 2]]) // 库行=新正向端态（未被 redo 复写）
})
