// @vitest-environment jsdom
/**
 * [F-VISFB-65 回炉] R1/R4/W7/W8 —— store·queue·note-draft 行为补强锁。
 * [Task 4／R23] 磁盘恢复副本读写退役：本件不装配恢复调度器，也不带 recovery 域桩。
 * 原 R1 两格（草稿快照 300ms trailing 写副本——副本计时）、R4 两格中的副本 save／
 * release 计数、W1 的恢复后派生合并入口（applyDerivedFields）、F-RECOV-04 的 defer／
 * discardSession／release／chip 格随功能退役。下列行为保留，并改以运行期观察面断言：
 * - R4 undo/redo（flush-then-unit）：撤销／重做后 IO clean、无普通队列待写、
 *   history-unit 恰一次（[B4 L1 翻转] 历史是对 DB 的 history-unit，不重新入队）；
 * - W7 conflictTouched 持久化（needsReload——CONFLICT 丢弃后系统失败→重试成功→
 *   和解读仍被调）；
 * - W1 派生面随权威图读到达：活动会话有乐观待写时整包不落地（乐观图三面引用原样），
 *   排空后同一份读回落地、派生三面进入 store（正控）；
 * - W8 remap 分支当前图矫正主图（收尾重拉不拉死图空面）；
 * - Z4 缺节点的 patch 按冲突丢弃后 remove 续走（不死循环）。
 * always-active。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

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

import { echoHistoryUnit } from '../../utils/lineage-history-stub'

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { lineageFolderReconcile } from '../../../src/renderer/features/lineage/lineage-folder-reconcile'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import type { LineageNode } from '@shared/models/lineage'

function node(id: string): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2022,
    x: null,
    y: null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't'
  }
}

const state = () => useLineageStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  setNoteDraftSnapshot(null)
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
    ({ ok: true, data: { ...node(String(req.id ?? 'X')), ...req } as LineageNode })
  )
  stubApi.lineage.upsertFloatingNote.mockResolvedValue({
    ok: true,
    data: { id: 'n1', folderId: '__main__', x: 0, y: 0, content: '', createdAt: 't', updatedAt: 't' }
  })
  // [B4 L1] undo/redo=async history-unit（回显桩）；flush 尾和解=链尾 keyed graph 读
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [node('A'), node('B')], edges: [] } })
  useLineageStore.setState({
    nodes: [node('A'), node('B')],
    edges: [],
    status: 'ready',
    error: null,
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    inflight: null,
    undoStack: [],
    redoStack: [],
    folderId: '__main__',
    floatingNotes: [],
    needsReload: false,
  })
  useLineageViewStore.setState({ mode: 'edit', focusSet: [], navCollapsed: false, navWidth: 208 })
})

afterEach(() => {
  vi.useRealTimers()
  setNoteDraftSnapshot(null)
})

describe('R4 undo/redo 不产生普通队列待写（flush-then-unit）', () => {
  it('①编辑 A→undo 回基线→IO clean；redo=history-unit 恰一次、IO clean、无普通待写', async () => {
    state().moveNode('A', 1, 2)
    await state().undo() // flush-then-unit：drain→history-unit 回基线→IO clean
    expect(state().saveStatus).toBe('clean')
    stubApi.lineage.historyUnit.mockClear()
    // [B4 L1 翻转] redo=对 DB 的 history-unit（已落库写）——§6.2「已落库动作不会仅因历史项
    // 存在重新入队」：IO clean、无普通待写
    await state().redo()
    expect(stubApi.lineage.historyUnit).toHaveBeenCalledTimes(1)
    expect(state().saveStatus).toBe('clean')
    expect(state().queue).toEqual([])
  })

  it('②编辑 A,B→undo B（预 drain 全部落库→反向写 B→IO clean；节点回编辑前）', async () => {
    state().moveNode('A', 1, 2)
    state().moveNode('B', 3, 4)
    expect(state().queue, '前提：两条普通待写').toHaveLength(2)
    await state().undo() // 撤销 B：drain（A、B 落库）→history-unit 反向写 B
    expect(state().saveStatus).toBe('clean')
    expect(state().queue).toEqual([])
    expect(state().nodes.find((n) => n.id === 'B')).toMatchObject({ x: null }) // B 回编辑前
  })
})

describe('W7 conflictTouched 持久化（needsReload）', () => {
  it('CONFLICT 丢弃后下一动作系统失败→重试成功→链尾和解读仍被调（[B4 L1] void load()→和解任务）', async () => {
    useLineageStore.setState({ folderId: 'f-doom' })
    state().addFloatingNote(0, 0, '弃')
    state().moveNode('A', 5, 6)
    stubApi.lineage.upsertFloatingNote.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '冲突' }
    })
    stubApi.lineage.patchNode.mockResolvedValue({ ok: false, error: { code: 'DB_ERROR', message: '库失败' } })
    await state().save()
    // 首轮：upsert 丢弃（touched）+patch 系统失败→error 态（未重拉）
    expect(state().saveStatus).toBe('error')
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()
    // 重试：patch 复绿→成功收尾——needsReload（上轮 touched 持久化）触发和解读
    stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
      ({ ok: true, data: { ...node(String(req.id ?? 'X')), ...req } as LineageNode })
    )
    await state().save() // retrySave=fire-and-forget——经可等待 save() 同路径收口
    expect(state().saveStatus).toBe('clean')
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
  })
})

describe('W1 派生面随权威图读到达（有乐观待写时不覆盖乐观图三面）', () => {
  it('活动会话有乐观待写时和解读整包不落地——乐观图三面引用原样、派生三面不变、位保留；排空后同一份读回落地、派生三面进入 store', async () => {
    state().moveNode('A', 1, 2) // 乐观待写：Q=1
    const before = useLineageStore.getState()
    expect(before.queue).toHaveLength(1)
    lineageFolderReconcile.onStructureChanged() // 结构事件：位置位、epoch 推进；有 Q→不立即和解
    expect([state().needsReload, state().queue, stubApi.lineage.graph.mock.calls.length]).toEqual([true, before.queue, 0])
    stubApi.lineage.graph.mockResolvedValue({
      ok: true,
      data: {
        nodes: [node('A'), node('B')], edges: [],
        paperMetrics: { p1: { citedByCount: 3, venueTier: null } }, pubNos: { p1: 7 }, tagNames: { p1: ['权威标签'] }
      }
    })
    // 和解读到达：应用判据失败（Q>0）——图与派生面同一包，整包不落地
    expect(await lineageRegistry.loader.reconcile(lineageRegistry.entry('__main__')!)).toBe('dropped')
    const held = useLineageStore.getState()
    for (const key of ['nodes', 'edges', 'floatingNotes', 'paperMetrics', 'pubNos', 'tagNames'] as const) {
      expect(held[key], key).toBe(before[key])
    }
    expect([held.needsReload, held.queue]).toEqual([true, before.queue])
    // 正控：排空后链尾续拉，同一份权威读落地——派生三面进入 store、位清
    await state().save()
    const landed = useLineageStore.getState()
    expect([landed.paperMetrics, landed.pubNos, landed.tagNames])
      .toEqual([{ p1: { citedByCount: 3, venueTier: null } }, { p1: 7 }, { p1: ['权威标签'] }])
    expect([landed.needsReload, landed.queue, landed.saveStatus, stubApi.lineage.graph.mock.calls.length]).toEqual([false, [], 'clean', 2])
  })
})

describe('W8 remap 分支当前图矫正主图', () => {
  it('死图 remap 后 store.folderId=__main__+focus 清（收尾重拉不拉死图空面）', async () => {
    const cr = await import('../../../src/renderer/features/lineage/conflictResolution')
    useLineageViewStore.setState({ focusSet: ['A'], mode: 'edit', navCollapsed: false, navWidth: 208 })
    useLineageStore.setState({ folderId: 'f-doom' })
    state().addFloatingNote(0, 0, '救')
    stubApi.lineage.upsertFloatingNote.mockImplementation(async (req: { folderId: string }) =>
      req.folderId === 'f-doom'
        ? { ok: false as const, error: { code: 'CONFLICT', message: 'x', reason: 'GHOST_FOLDER' } }
        : { ok: true as const, data: { id: 'n1', folderId: req.folderId, x: 0, y: 0, content: '', createdAt: 't', updatedAt: 't' } }
    )
    const p = state().save()
    await vi.advanceTimersByTimeAsync(0)
    expect(cr.getConflictState().pending).toEqual({ folderId: 'f-doom' }) // 挂起中
    cr.resolveGhostFolderDecision('remap-main-graph') // 等效点「保存到主图」
    await p
    expect(useLineageStore.getState().folderId).toBe('__main__') // 图矫正（收尾 load 读主图）
    expect(useLineageViewStore.getState().focusSet).toEqual([]) // 视图域隔离随切
  })
})

describe('Z4 缺节点的 patch 按冲突丢弃后收口（不死循环）', () => {
  it('队列 [patch A, remove A]（A 不在图）→patch 丢弃+remove 正常→clean+链尾和解', async () => {
    // 手工植入普通队列（夹具直构——A 缺席图；节点缺席的 patch 在执行点按冲突丢弃）
    useLineageStore.setState({
      nodes: [],
      queue: [
        { kind: 'patch-node', id: 'A', patch: { x: 1, y: 2 } },
        { kind: 'remove-node', id: 'A' }
      ],
      saveStatus: 'dirty'
    })
    stubApi.lineage.removeNode.mockResolvedValue({ ok: true, data: { ok: true } })
    await state().save()
    // patch 被丢弃（CONFLICT 语义——节点缺席）；remove 正常派发
    expect(stubApi.lineage.removeNode).toHaveBeenCalledWith({ id: 'A' })
    expect(state().queue).toEqual([])
    expect(state().saveStatus).toBe('clean')
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(1) // needsReload 收尾和解（替代 void load()）
  })
})
