// @vitest-environment jsdom
/**
 * [回炉 W-D1·T-B02 / 设计稿 §2.3 会话身份「sessionGeneration：移除后同键重建递增」「两栈：会话
 * 移除清」；lineage-session-fresh「旧会话的内存态不迁入新会话」] 同键新代的作用域。
 * [Task 4／R23] 磁盘恢复副本读写退役：原被测入口=恢复替换（applyRecoverySession／
 * registry.replace／projection.replaceData）随功能撤出，改为对目标会话做同键重建
 * （rebuildLineageEntry——测试侧复用 registry 的移除与重建，见 lineage-entry-rebuild），
 * 断言同一作用域：重建只作用于目标会话——另一会话的历史两栈/U/待写队列/代际/聚焦集/
 * 图原样，目标的后续写也不触达它。恢复载荷特有的「Q=payload.queue、U=1、needsReload=1」
 * 与「载入后路由到目标」无运行期等价面，随恢复退役。
 * 口径（不以「活动会话面」为前提）：①目标=活动会话；②目标≠活动会话且各有历史。前置：
 * 目标 folder 当前写已落定（Q=0）。always-active 裸 describe（K3）。
 */
import { makeApiStub } from '../../utils/api-client-mock'
import { echoHistoryUnit } from '../../utils/lineage-history-stub'

const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn(),
    historyUnit: vi.fn()
  }
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry, type LineageSession } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'

const MAIN = '__main__'
const OTHER = 'f-b'

function node(id: string, folderId: string = MAIN, patch: Partial<LineageNode> = {}): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: 0, folderId, createdAt: 't', updatedAt: 't', ...patch }
}
/** 重建所携数据：图=该图节点的重建后位置＋新增一枚（重建后目标图=它）；状态 ready */
function rebuiltData(folderId: string, nodeId: string): Partial<LineageSession> {
  return {
    nodes: [node(nodeId, folderId, { x: 99, y: 99 }), node(`${nodeId}-restored`, folderId)], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [],
    status: 'ready'
  }
}
/** 会话的身份与内容快照（「其他 folder 不动」的对照面——按内容比较） */
const snapshotOf = (folderId: string): unknown => {
  const d = lineageRegistry.entry(folderId)!.data
  return {
    generation: d.sessionGeneration,
    undo: d.undoStack.map((e) => e.id),
    redo: d.redoStack.map((e) => e.id),
    unfinalized: d.unfinalized,
    queue: d.queue.map((a) => (a as { id?: string }).id ?? a.kind),
    phase: d.saveStatus,
    needsReload: d.needsReload,
    focusSet: [...d.focusSet],
    nodes: d.nodes.map((n) => `${n.id}@${n.x},${n.y}`)
  }
}
const state = () => useLineageStore.getState()
const patchIds = (): Array<string | undefined> => stubApi.lineage.patchNode.mock.calls.map((c) => (c[0] as { id?: string }).id)
/** 权威图读：按图返回含该图既有节点的一枚（任一图被重读后，其节点仍在场） */
const graphOf = async (req: { folderId: string }): Promise<{ ok: true; data: LineageGraphRes }> =>
  ({ ok: true, data: { nodes: [node(req.folderId === MAIN ? 'A1' : 'B1', req.folderId)], edges: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(), floatingNotes: [] } })
const turns = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  resetLineageSessionsForTests()
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [node('B1', OTHER)], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [] } })
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true as const, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } }))
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
  useLineageStore.setState({
    nodes: [node('A1')], edges: [], floatingNotes: [], status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null,
    queue: [], flushing: false, inflight: null, needsReload: false, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, folderId: MAIN
  })
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], tool: 'select', paletteFor: null })
  lineageRegistry.ensure(OTHER)
  lineageRegistry.update(OTHER, { nodes: [node('B1', OTHER)], status: 'ready' })
})

afterEach(() => {
  lineageRegistry.cancelAllIdle()
  resetLineageSessionsForTests()
})

describe('同键新代只作用于目标会话，其他 folder 不动（[Task 4／R23] 恢复替换作用域锁的等强迁移）', () => {
  it('目标=活动会话：目标换新 entry、换代、两栈清；挂起会话的历史/U/待写队列（引用原样）/代际/图原样；目标的后续写不触达它', async () => {
    stubApi.lineage.graph.mockImplementation(graphOf)
    state().moveNode('A1', 10, 10)
    await state().save() // 目标会话：undo 1、U=1、IO clean（前置：当前写已落定）
    lineageRegistry.lane(OTHER).commands.moveNode('B1', 5, 5)
    await lineageRegistry.lane(OTHER).save() // 挂起会话：undo 1
    lineageRegistry.lane(OTHER).commands.moveNode('B1', 6, 6) // 挂起会话：另一条待写（Q=1，未落定）
    const otherQueue = lineageRegistry.entry(OTHER)!.data.queue
    const otherUndoIds = lineageRegistry.entry(OTHER)!.data.undoStack.map((e) => e.id)
    const otherBefore = snapshotOf(OTHER)
    expect(otherUndoIds, '前提：挂起会话有两条历史').toHaveLength(2)
    expect(otherBefore).toEqual({
      generation: lineageRegistry.entry(OTHER)!.data.sessionGeneration, undo: otherUndoIds, redo: [], unfinalized: true,
      queue: ['B1'], phase: 'dirty', needsReload: false, focusSet: [], nodes: ['B1@6,6']
    })
    const mainGeneration = lineageRegistry.entry(MAIN)!.data.sessionGeneration

    const { previous, entry } = rebuildLineageEntry(lineageRegistry, MAIN, rebuiltData(MAIN, 'A1'))

    // 目标会话：同键新代
    expect(lineageRegistry.activeFolder(), '目标=活动会话：路由不变').toBe(MAIN)
    expect(previous).not.toBeNull()
    expect(lineageRegistry.isAlive(previous!), '旧 entry 离场（迟到写不落新会话）').toBe(false)
    const target = entry.data
    expect(target.sessionGeneration, '同键重建=新代际（注册表计数器单调——不等于旧代际）').toBeGreaterThan(mainGeneration)
    // 两栈清；旧会话的 U 与待写不迁入新会话（新会话初值——恢复载荷的 Q／U 随恢复退役）
    expect({ undo: target.undoStack, redo: target.redoStack, unfinalized: target.unfinalized, queue: target.queue })
      .toEqual({ undo: [], redo: [], unfinalized: false, queue: [] })
    expect(target.nodes.map((n) => `${n.id}@${n.x},${n.y}`), '目标图=重建所携图').toEqual(['A1@99,99', 'A1-restored@1,1'])
    // 其他 folder 不动：身份与内容逐项原样
    expect(snapshotOf(OTHER), '挂起会话不被目标的重建波及').toEqual(otherBefore)
    expect(lineageRegistry.entry(OTHER)!.data.queue, '待写队列引用原样').toBe(otherQueue)
    // 目标的后续写（用户新编辑）只发目标的动作——挂起会话的待写不被顺带派发
    stubApi.lineage.patchNode.mockClear()
    state().moveNode('A1', 11, 12)
    await state().save()
    expect(patchIds(), '后续写只发目标的动作').toEqual(['A1'])
    expect(stubApi.lineage.patchNode).toHaveBeenLastCalledWith({ id: 'A1', title: '节点A1', year: 2022, month: 9, slot: 0, x: 11, y: 12 })
    expect(lineageRegistry.entry(OTHER)!.data.queue, '写后挂起会话的待写仍原样').toBe(otherQueue)
    expect(snapshotOf(OTHER), '写后挂起会话不被波及').toEqual(otherBefore)
  })

  it('目标≠活动会话（各有历史）：目标换新 entry、换代、两栈清；另一会话的 undo/redo/U/代际/聚焦集原样，返回恢复', async () => {
    stubApi.lineage.graph.mockImplementation(graphOf)
    state().moveNode('A1', 10, 10)
    expect(await state().undo(), '原活动会话取得 redo').toBe(true) // MAIN：undo 0、redo 1、U=1、IO clean
    useLineageViewStore.setState({ mode: 'focus' })
    useLineageViewStore.getState().toggleFocus('A1') // MAIN 聚焦集 [A1]
    state().setFolder(OTHER)
    await turns()
    lineageRegistry.lane(OTHER).commands.moveNode('B1', 5, 5)
    await lineageRegistry.lane(OTHER).save() // 目标会话：undo 1、IO clean
    useLineageViewStore.getState().toggleFocus('B1') // OTHER 聚焦集 [B1]
    state().setFolder(MAIN)
    await turns()
    expect(state().folderId).toBe(MAIN) // 活动会话=MAIN（非目标）
    const mainBefore = snapshotOf(MAIN)
    const mainRedoIds = lineageRegistry.entry(MAIN)!.data.redoStack.map((e) => e.id)
    expect(mainRedoIds).toHaveLength(1)
    expect(mainBefore).toEqual({
      generation: lineageRegistry.entry(MAIN)!.data.sessionGeneration, undo: [], redo: mainRedoIds, unfinalized: true,
      queue: [], phase: 'clean', needsReload: false, focusSet: ['A1'], nodes: ['A1@1,1']
    })
    const targetGeneration = lineageRegistry.entry(OTHER)!.data.sessionGeneration

    const { previous, entry } = rebuildLineageEntry(lineageRegistry, OTHER, rebuiltData(OTHER, 'B1'))

    expect(previous).not.toBeNull()
    expect(lineageRegistry.isAlive(previous!), '旧 entry 离场').toBe(false)
    const target = entry.data
    expect(target.sessionGeneration, '同键重建=新代际（不等于旧代际）').toBeGreaterThan(targetGeneration)
    expect({ undo: target.undoStack, redo: target.redoStack }, '目标会话：两栈清').toEqual({ undo: [], redo: [] })
    expect(target.nodes.map((n) => `${n.id}@${n.x},${n.y}`), '目标图=重建所携图').toEqual(['B1@99,99', 'B1-restored@1,1'])
    expect(snapshotOf(MAIN), '非目标会话不被波及（历史/U/代际/聚焦集/图原样）').toEqual(mainBefore)
    state().setFolder(MAIN)
    await turns()
    expect(state().redoStack.map((e) => e.id), '返回：redo 历史恢复').toEqual(mainRedoIds)
    expect(state().unfinalized).toBe(true)
    expect(useLineageViewStore.getState().focusSet).toEqual(['A1'])
  })
})
