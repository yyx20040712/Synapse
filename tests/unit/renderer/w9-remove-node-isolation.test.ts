// @vitest-environment jsdom
/**
 * W9⑧ 删节点级联隔离合约（矩阵⑧行·R 件；夹具=w9-edge-scope-fixture 追加导出
 * ——④⑤⑥⑦消费面零改动，追加申报）。逐项核 w9-impl-plan §4 提交⑧的 renderer
 * 面：
 * 1) 菜单写入链接纳：同步冻结（三集合=B8 removeNodeCascadeSets 同源）→接纳段
 *    乐观投影（节点+级联边移除、存留边 via 清）→恰一条 W1 单元＋B8 零入项
 *    （undoStack/queue）→SQLite 整组端态＋回显服务器行且修订不随回执再加一；
 * 2) W8 键盘 undo/redo：DB 与 UI 同步（原 id/createdAt 恢复、via 恢复/复清）、
 *    focusSet 定位恢复的原节点、无关节点/边不动；
 * 3) 同图单 owner 槽：在途占用时第二手势 busy 拒（零乐观投影零第二提交）；
 * 4) 冻结后新加相关边→主侧集合重验拒绝零写（拒绝/回滚后自动 keyed 实读恢复，
 *    不把乐观删除留在屏上）；
 * 5) 移夹/永久删 paper（FK 级联后节点缺席）→相应过期命令拒绝、不复活不造行、
 *    文献行删除面原样（papers 删除仅由 bypass 预置）。
 * e2e 真实节点菜单旅程在 w8-graph-scope-isolation.spec.ts（w9-remove-node-journey
 * helper）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbNode, dbEdge, storeNodes, storeEdges,
  seedFramePaper, seedFrameNode, seedEdge, seedViaEdge, bypassSql, snap, requestIds,
  forwardSubmits, reverseSubmits, undoStackDepth, holdMain, releaseMain, runKeyboard,
  show, graphPayload
} from './w9-edge-scope-fixture'
import { ApiClientError } from '../../../src/renderer/api/client'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import type { LineageNode } from '../../../src/shared/models/lineage'

beforeEach(async () => {
  await setupEdgeScope()
  seedFramePaper('pc')
  seedFrameNode('n-c', 'pc', 'C 图卡', 2)
  seedEdge('e-casc', 'n-a', 'n-b') // 删 n-a 的级联边
  seedViaEdge('e-surv', 'n-b', 'n-c', [{ x: 5, y: 5 }]) // 同帧存留 via 边（不触 n-a）
  show()
})

afterEach(teardownEdgeScope)

const save = (): Promise<void> => useLineageStore.getState().save()
const revision = (): number => useLineageStore.getState().editRevision
const storeHas = (id: string): boolean => storeNodes().some((n: LineageNode) => n.id === id)

it('菜单写入链接纳：乐观投影→恰一条 W1 单元＋B8 零入项；SQLite/回显/修订不随回执再加一', async () => {
  expect(storeHas('n-a')).toBe(true)
  expect(storeEdges().find((e) => e.id === 'e-surv')!.via).toEqual([{ x: 5, y: 5 }])
  const revBefore = revision()
  useLineageStore.getState().removeNode('n-a')
  // 接纳段乐观投影（同步——冻结值端态）
  expect(storeHas('n-a')).toBe(false)
  expect(storeEdges().some((e) => e.id === 'e-casc')).toBe(false)
  expect(storeEdges().find((e) => e.id === 'e-surv')!.via).toBeUndefined()
  expect(undoStackDepth()).toBe(0) // B8 pushHistory 被替代
  expect(useLineageStore.getState().queue).toHaveLength(0) // 不排旧 remove-node+upsert 串
  expect(revision()).toBe(revBefore + 1) // 修订随接纳段前进
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(forwardSubmits()[0]).toMatchObject({ command: 'remove-node', originInstance: String(useLineageStore.getState().sessionGeneration) })
  // SQLite 整组端态
  expect(dbNode('n-a')).toBeNull()
  expect(dbEdge('e-casc')).toBeNull()
  expect(dbEdge('e-surv')!.via).toBeUndefined()
  expect(dbNode('n-b')!.slot).toBe(1) // 无关节点不动
  expect(dbNode('n-c')!.slot).toBe(2)
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'remove-node' }] })
  // 回显=存留边服务器行整行替换；修订不再加一
  expect(storeEdges().find((e) => e.id === 'e-surv')!.updatedAt).toBe(dbEdge('e-surv')!.updatedAt)
  expect(revision()).toBe(revBefore + 1)
  expect((api.lineage.removeEdge as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0) // 常规 IPC 零调用
})

it('W8 键盘 undo/redo：DB/UI 同步、定位恢复的原节点、无关节点边不动', async () => {
  const nodeBefore = dbNode('n-a')!
  useLineageStore.getState().removeNode('n-a')
  await save()
  expect(dbNode('n-a')).toBeNull()
  expect(await runKeyboard('undo')).toBe(true)
  const restored = dbNode('n-a')!
  expect(restored).not.toBeNull()
  expect(restored.createdAt).toBe(nodeBefore.createdAt) // 原 id/createdAt 精确恢复
  expect(restored.paperId).toBe('pa')
  expect(dbEdge('e-casc')).not.toBeNull() // 级联边精确恢复
  expect(dbEdge('e-surv')!.via).toEqual([{ x: 5, y: 5 }]) // 存留边原 via
  expect(storeHas('n-a')).toBe(true) // UI 同步
  expect(useLineageViewStore.getState().focusSet).toContain('n-a') // 定位恢复的原节点
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbNode('n-a')).toBeNull()
  expect(dbEdge('e-casc')).toBeNull()
  expect(dbEdge('e-surv')!.via).toBeUndefined()
  expect(storeHas('n-a')).toBe(false)
  expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo', 'redo'])
  expect(dbNode('n-b')!.slot).toBe(1) // 无关节点/边全程不动
  expect(dbNode('n-c')!.slot).toBe(2)
  expect(dbEdge('e-surv')).toMatchObject({ fromNode: 'n-b', toNode: 'n-c' })
})

it('同图单 owner 槽：在途占用时第二手势 busy 零写（不排 B8 不第二提交）', async () => {
  holdMain()
  useLineageStore.getState().removeNode('n-a')
  await vi.waitFor(() => expect(requestIds()).toHaveLength(1)) // 首意图已抵派发门（held）
  const nodesBefore = storeNodes()
  useLineageStore.getState().removeNode('n-b') // 同图第二手势——owner 被占=busy 拒
  expect(storeNodes()).toEqual(nodesBefore) // 零乐观投影（引用级零写）
  expect(undoStackDepth()).toBe(0) // 不落 B8 兜底
  releaseMain()
  await save()
  expect(forwardSubmits()).toHaveLength(1) // 恰一条 W1 单元
  expect(dbNode('n-a')).toBeNull()
  expect(dbNode('n-b')).not.toBeNull()
})

it('冻结后新加相关边→主侧集合重验拒绝零写；自动 keyed 实读恢复整组投影', async () => {
  const previousGraph = api.lineage.graph.getMockImplementation()
  const graphSpy = vi.fn(async () => ({ ok: true as const, data: graphPayload() }))
  api.lineage.graph.mockImplementation(graphSpy)
  try {
    holdMain()
    useLineageStore.getState().removeNode('n-a')
    await vi.waitFor(() => expect(requestIds()).toHaveLength(1))
    seedEdge('e-late', 'n-a', 'n-c') // 冻结后新加相关边（bypass 直写库——触 n-a 入级联集）
    releaseMain()
    await save()
    expect(forwardSubmits()).toHaveLength(1) // 主侧重验拒绝=零移栈零提交项
    // 零删除写：库保持 bypass 后状态（节点/级联边/新边全在）
    expect(dbNode('n-a')).not.toBeNull()
    expect(dbEdge('e-casc')).not.toBeNull()
    expect(dbEdge('e-late')).not.toBeNull()
    expect(snap()).toMatchObject({ version: 0, past: [] }) // 零移栈
    expect(graphSpy).toHaveBeenCalled() // 明确拒绝后自动 keyed 读，不把乐观删除留在屏上
    await vi.waitFor(() => expect(storeHas('n-a')).toBe(true))
    expect(storeEdges().some((e) => e.id === 'e-casc')).toBe(true)
    expect(storeEdges().some((e) => e.id === 'e-late')).toBe(true)
    expect(storeEdges().find((e) => e.id === 'e-surv')!.via).toEqual([{ x: 5, y: 5 }])
  } finally {
    api.lineage.graph.mockReset()
    if (previousGraph !== undefined) api.lineage.graph.mockImplementation(previousGraph)
  }
})

it('主协调器事务回滚后自动 keyed 实读：SQLite 未删，UI 恢复节点与级联边', async () => {
  const previousGraph = api.lineage.graph.getMockImplementation()
  const graphSpy = vi.fn(async () => ({ ok: true as const, data: graphPayload() }))
  api.lineage.graph.mockImplementation(graphSpy)
  try {
    bypassSql('PRAGMA query_only = ON')
    try {
      useLineageStore.getState().removeNode('n-a')
      await save()
    } finally {
      bypassSql('PRAGMA query_only = OFF')
    }
    expect(forwardSubmits()).toHaveLength(1)
    expect(snap()).toMatchObject({ version: 0, past: [] })
    expect(dbNode('n-a')).not.toBeNull()
    expect(dbEdge('e-casc')).not.toBeNull()
    expect(graphSpy).toHaveBeenCalled()
    await vi.waitFor(() => expect(storeHas('n-a')).toBe(true))
    expect(storeEdges().some((e) => e.id === 'e-casc')).toBe(true)
    expect(storeEdges().find((e) => e.id === 'e-surv')!.via).toEqual([{ x: 5, y: 5 }])
  } finally {
    api.lineage.graph.mockReset()
    if (previousGraph !== undefined) api.lineage.graph.mockImplementation(previousGraph)
  }
})

it('移夹/永久删 paper→相应过期命令拒绝：不复活不造行；papers 删除面仅由预置承担', async () => {
  // 两次拒绝都由真实图读恢复；第一次未恢复时不允许第二次手势进入。
  const read = async () => ({ ok: true as const, data: graphPayload() })
  api.lineage.graph.mockImplementationOnce(read).mockImplementationOnce(read)
  // 移夹：pa 归属图改乙图（冻结后 paper→folder 不符）
  holdMain()
  useLineageStore.getState().removeNode('n-a')
  await vi.waitFor(() => expect(requestIds()).toHaveLength(1))
  bypassSql('UPDATE papers SET folder_id = ? WHERE id = ?', ['folder-edge-b', 'pa'])
  releaseMain()
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(dbNode('n-a')).not.toBeNull() // 零删除写
  expect(dbEdge('e-casc')).not.toBeNull()
  // 永久删 paper：FK 级联撤走节点行→目标缺席=拒复活（不造行不造项）。
  expect(useLineageStore.getState().needsReload).toBe(false)
  expect(storeHas('n-a')).toBe(true) // 第一次被拒，未删除的节点已经恢复
  // 第二窗用独立的 n-c 验证级联删除后不复活行。
  holdMain()
  useLineageStore.getState().removeNode('n-c')
  await vi.waitFor(() => expect(requestIds()).toHaveLength(2))
  bypassSql('DELETE FROM papers WHERE id = ?', ['pc'])
  releaseMain()
  await save()
  expect(forwardSubmits()).toHaveLength(2)
  expect(dbNode('n-c')).toBeNull() // FK 已级联（预置面）——命令零复活零造行
  expect(dbNode('n-a')).not.toBeNull() // 首窗零删除写不变
  expect(dbEdge('e-surv')).toBeNull() // FK 级联随 n-c 撤走（预置面——非命令写）
  expect(snap().past).toEqual([])
})

it('B2 冲突待重读门：drain ok 但前序 CONFLICT 丢弃（conflictTouched/needsReload）未和解零提交零移栈', async () => {
  // 前序 B8 写（无语境笔记动作=既有暂存链）在执行体 drain 内被 CONFLICT 拒绝丢弃
  // →drain 返回 ok:true+conflictTouched:true，needsReload 置位——排空不放行
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品') // 无语境=B8 入暂存
  expect(useLineageStore.getState().queue).toHaveLength(1)
  useLineageStore.getState().removeNode('n-a')
  await save() // 串行于删节点执行体链任务之后——终态判据
  expect(forwardSubmits()).toHaveLength(0) // 未和解零提交（红：现状直接 submit remove-node）
  expect(snap()).toMatchObject({ version: 0, past: [] }) // 零移栈
  expect(useLineageStore.getState().needsReload).toBe(true) // 待重读位未被吞
  expect(useLineageStore.getState().lastWriteError).not.toBeNull() // 明确拒绝面
  expect(dbNode('n-a')).not.toBeNull() // 库行不动（提交被拒——零删除写）
})

it('B2 冲突待重读经链尾和解 applied 后放行：整组删除照常且回显取权威值', async () => {
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品')
  const graphSpy = vi.fn(async () => ({ ok: true as const, data: graphPayload() }))
  api.lineage.graph.mockImplementation(graphSpy) // 链尾和解=权威 keyed 读（applyKeyed 清位）
  useLineageStore.getState().removeNode('n-a')
  await save()
  expect(graphSpy).toHaveBeenCalled() // 和解发生（待重读门先于提交）
  expect(forwardSubmits()).toHaveLength(1) // 和解 applied→准入/epoch 复核→放行
  expect(forwardSubmits()[0]).toMatchObject({ command: 'remove-node' })
  expect(dbNode('n-a')).toBeNull() // 整组删除照常
  expect(dbEdge('e-casc')).toBeNull()
  expect(dbEdge('e-surv')!.via).toBeUndefined()
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'remove-node' }] })
  expect(useLineageStore.getState().needsReload).toBe(false) // 权威应用清位
})

it('[W11-G 回炉 B2] R4 分支清理：undo 恢复后同族新正向（删另一卡）清 future、redo 无顶不可执行', async () => {
  useLineageStore.getState().removeNode('n-a')
  await save()
  expect(await runKeyboard('undo')).toBe(true)
  expect(snap().future).toHaveLength(1) // undo 后 redo 分支在场
  expect(dbNode('n-a')).not.toBeNull() // 首删已恢复
  // 同族新正向（删另一卡）：新正向清 redo（R4）
  useLineageStore.getState().removeNode('n-b')
  await save()
  expect(forwardSubmits().at(-1)).toMatchObject({ command: 'remove-node' })
  expect(snap().future).toHaveLength(0) // 分支清理：future 清空
  expect(await runKeyboard('redo')).toBe(false) // redo 无顶不可执行
  expect(dbNode('n-a')).not.toBeNull() // 首删恢复态未被 redo 复删
  expect(dbNode('n-b')).toBeNull() // 库行=新正向端态
})

it('[W12-E2 02c] 缺行真实路径：removeNode 缺行=先 noop——零队列零 IPC 零入栈（不进旧删除队列）', async () => {
  // 测试侧 SQL 直删制造缺行（FK 级联随删相关边——show() 重植后 store 同步缺席）
  bypassSql('DELETE FROM lineage_nodes WHERE id = ?', ['n-b'])
  show()
  expect(storeHas('n-b')).toBe(false)
  useLineageStore.getState().removeNode('n-b') // n=undefined→缺行先 noop（计划行 109：不进旧队列）
  expect(undoStackDepth()).toBe(0) // 零入栈
  expect(useLineageStore.getState().redoStack).toHaveLength(0)
  expect(useLineageStore.getState().queue).toHaveLength(0) // 不进旧删除队列
  expect((api.lineage.removeNode as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0) // 旧 IPC 零调用
  expect(snap().version).toBe(0) // topic 层零接触（零 W1 单元）
  expect(forwardSubmits()).toHaveLength(0)
  expect(useLineageStore.getState().saveStatus).toBe('clean') // noop 零写零错误面
  await save() // 空队列 flush 成功收口
  expect(dbNode('n-b')).toBeNull() // 行仍缺席（零复活零造行）
  expect(storeHas('n-b')).toBe(false)
  expect(undoStackDepth()).toBe(0)
})
