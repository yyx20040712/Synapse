// @vitest-environment jsdom
/**
 * [回炉 W-B2·实验① / 设计稿 §2.3 sessionGeneration、§9.3「useCardDrag 的回调必须捕获
 * folderId+sessionGeneration+drag id…兜底写仍只到原会话」] 主图会话就地换代（ghost remap 落库后
 * 存活的主图缓存会话换 sessionGeneration——lineage-session-remap）时进行中的拖拽，落位写不得被丢弃。
 *
 * 判别设计（真实 registry+拖拽桥接）：拖拽激活时桥接态登记捕获代际 gen → 触发 remap 落库使存活会话
 * 就地换代 → 拖拽收尾（包装 finish 第一步 dragEnd，携激活时捕获的 gen）→ 落位写携 {gen, dragId} 进入
 * store.reorderMonthSlots。就地换代前后是同一个 entry（数据/队列/历史连续），落位必须被接纳；
 * 失活重建（[Task 4 T5] 旧 entry 被移除、同键新建代——原输入=恢复替换）/改键=新 entry（桥接态空）仍被拒（对照）。
 * [W12-E2 02c] 落位写唯一路由=课题链 slot-reroute（计划行 321）：真桥世界装配（lineage-drag-topic-world
 * ——真库/真协调器/桥桩，folder='__main__' 与 remap 件图身份一致）；原图有效落位恰一 slot-reroute
 * 并核 SQLite slot；错 dragId/换 entry 零 settle/patch/旧栈；夹具=lineage-remap-test-fixture（先工厂
 * 后被测模块）＋真桥世界。always-active 裸 describe（K3）。
 */
import {
  DOOM, MAIN, cleanupRemapFixture, ghostStubs, node, registry, resetRemapFixture, settle, state, stubApi
} from './lineage-remap-test-fixture'
import {
  forwardSubmits, seedDragNode, setupDragTopicWorld, teardownDragTopicWorld, dragRepos, dbNode
} from './lineage-drag-topic-world'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { getConflictState, resolveGhostFolderDecision } from '../../../src/renderer/features/lineage/conflictResolution'
import { defaultLineTypeNames, type LineageNode } from '@shared/models/lineage'

/** 月组内两卡（slot 0/1）——重排产生真实变化（单卡重排=语义 no-op） */
function monthPair(): LineageNode[] {
  const base = { paperId: null, title: '', year: 2022, x: null, y: null, month: 9, folderId: MAIN, createdAt: 't', updatedAt: 't' } as const
  return [
    { ...base, id: 'A', slot: 0 },
    { ...base, id: 'B', slot: 1 }
  ] as LineageNode[]
}

beforeEach(async () => {
  await setupDragTopicWorld({ folder: MAIN }) // [W12-E2 02c] 真桥世界（folder=图身份 '__main__'；先建——其会话复位先于 remap 件植入）
  seedDragNode('A', 0, null, null)
  seedDragNode('B', 1, null, null) // 真 DB 行=slot-reroute expectedSlots 核对面
  await resetRemapFixture()
  toastStoreSpy.mockClear()
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({ ok: true, data: { ...req, id: req.id ?? 'X', updatedAt: 'server' } as LineageNode }))
})

afterEach(() => {
  teardownDragTopicWorld()
  cleanupRemapFixture()
})

/** 后台死夹会话的 ghost remap 落库（主图为活动会话——存活会话就地换代，不夺活动会话） */
async function landRemapOnMain(): Promise<void> {
  ghostStubs()
  // 主图权威读回显两卡（夹具的 B 卡只在内存——权威图须含它，否则落位重排找不到节点）
  stubApi.lineage.graph.mockImplementation(async (req: { folderId: string }) => ({
    ok: true,
    data: { nodes: req.folderId === MAIN ? monthPair() : [node('A', req.folderId)], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [] }
  }))
  state().setFolder(DOOM)
  await settle()
  state().addFloatingNote(0, 0, '甲')
  state().setFolder(MAIN) // 死夹 flush-first→CONFLICT→询问挂起
  await settle()
  expect(getConflictState().pending).toEqual({ folderId: DOOM })
  resolveGhostFolderDecision('remap-main-graph')
  await settle(40)
  expect(registry.entry(DOOM)).toBeUndefined() // 前提：remap 已落库、被矫正会话离场
}

describe('就地换代的存活会话上的进行中拖拽', () => {
  it('落位写不得因 sessionGeneration 变化被丢弃：同一 entry 收尾的拖拽按 dragId 重锚，恰一 slot-reroute 落库（SQLite slot 对翻、零旧栈零 patch）', async () => {
    const main = registry.entry(MAIN)!
    registry.update(MAIN, { nodes: monthPair() })
    const generationAtDragStart = main.data.sessionGeneration
    registry.dragStart(MAIN, generationAtDragStart, 'drag-live') // 态一登记（useCardDrag 激活沿同型）
    await landRemapOnMain()
    expect(registry.entry(MAIN)).toBe(main) // 存活会话=同一 entry
    expect(main.data.sessionGeneration).toBeGreaterThan(generationAtDragStart) // 前提：就地换代已发生
    registry.dragEnd(MAIN, generationAtDragStart, 'drag-live') // 包装 finish 第一步（携激活时捕获的代际）
    const landed = state().reorderMonthSlots({ folderId: MAIN, generation: generationAtDragStart, dragId: 'drag-live', landing: { width: 528, slot: 0 } }, ['B', 'A'], 'B')
    expect(landed, '就地换代不改变会话身份连续性——落位须被接纳').toBe(true)
    expect(main.data.undoStack).toHaveLength(0) // 零旧栈（落位=课题链 W1 单元，非 B8 项）
    expect(main.data.nodes.map((n) => n.id)).toEqual(['B', 'A']) // 接纳段乐观重排即时
    await registry.lane(MAIN).save()
    await settle()
    expect(forwardSubmits()).toHaveLength(1) // 恰一 slot-reroute
    expect(forwardSubmits()[0]).toMatchObject({ command: 'slot-reroute', originInstance: String(main.data.sessionGeneration) })
    expect(dbNode('B')!.slot).toBe(0) // SQLite slot 对翻
    expect(dbNode('A')!.slot).toBe(1)
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled() // 落位不另写 patch（旧 patch 串退役）
    expect(main.data.saveStatus).toBe('clean')
    expect(toastStoreSpy).not.toHaveBeenCalledWith('拖拽调整的目标图已不在当前会话，本次落位未写入', 'error')
  })

  it('对照：换代后才激活的新拖拽捕获新代际，照常落位（恰一 slot-reroute 落库）', async () => {
    const main = registry.entry(MAIN)!
    registry.update(MAIN, { nodes: monthPair() })
    await landRemapOnMain()
    const generation = main.data.sessionGeneration
    registry.dragStart(MAIN, generation, 'drag-after')
    registry.dragEnd(MAIN, generation, 'drag-after')
    expect(state().reorderMonthSlots({ folderId: MAIN, generation, dragId: 'drag-after', landing: { width: 528, slot: 0 } }, ['B', 'A'], 'B')).toBe(true)
    await registry.lane(MAIN).save()
    await settle()
    expect(forwardSubmits()).toHaveLength(1)
    expect(forwardSubmits()[0]).toMatchObject({ command: 'slot-reroute' })
    expect(dbNode('B')!.slot).toBe(0)
    expect(dbNode('A')!.slot).toBe(1)
    expect(main.data.undoStack).toHaveLength(0)
  })

  it('重锚记录按 dragId 专项匹配：同代际的另一 dragId 不被接纳（不写会话）；捕获代际放行的常规落位照常入链', async () => {
    const main = registry.entry(MAIN)!
    registry.update(MAIN, { nodes: monthPair() })
    const generation = main.data.sessionGeneration
    registry.dragStart(MAIN, generation, 'drag-live')
    registry.update(MAIN, { sessionGeneration: generation + 1 }) // 就地换代
    registry.dragEnd(MAIN, generation, 'drag-live') // 记录={dragId:'drag-live', generation}
    const impostor = state().reorderMonthSlots({ folderId: MAIN, generation, dragId: 'drag-other', landing: { width: 528, slot: 0 } }, ['B', 'A'], 'B')
    expect(impostor, '代际相符但 dragId 不符——不得借用重锚记录').toBe(false)
    expect(main.data.undoStack).toHaveLength(0)
    expect(forwardSubmits()).toHaveLength(0) // 零派发
    const landed = state().reorderMonthSlots({ folderId: MAIN, generation: generation + 1, dragId: 'drag-live', landing: { width: 528, slot: 0 } }, ['B', 'A'], 'B')
    expect(landed, 'dragId 相符但代际不是记录的捕获代际——按代际相等放行（常规路径）').toBe(true)
    await registry.lane(MAIN).save()
    await settle()
    expect(forwardSubmits()).toHaveLength(1) // 常规落位照常入链
    expect(main.data.undoStack).toHaveLength(0)
  })

  it('对照：失活重建（旧 entry 被移除、同键新建代）=新 entry——旧代际的落位仍被拒（不写新会话）', async () => {
    const main = registry.entry(MAIN)!
    registry.update(MAIN, { nodes: monthPair() })
    const generation = main.data.sessionGeneration
    registry.dragStart(MAIN, generation, 'drag-replaced')
    // [Task 4 T5] 原输入=registry.replace（恢复替换）；现=真实移除＋同名新代：桥接态随旧 entry 离场，
    // 新 entry 桥接态空、无重锚记录——与上一族「同 entry 原位换代」结论相反
    const { previous, entry } = rebuildLineageEntry(registry, MAIN, { nodes: monthPair(), edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [], status: 'ready' })
    expect(previous === main, '旧 entry 句柄').toBe(true)
    expect(registry.isAlive(main), '旧 entry 出表成孤儿').toBe(false)
    expect(entry === main, '失活重建=新 entry（非同 entry 原位换代）').toBe(false)
    expect(entry.data.sessionGeneration, '同名新代').toBeGreaterThan(generation)
    registry.dragEnd(MAIN, generation, 'drag-replaced') // 携旧代际寻址——新 entry 无此拖拽：不产生重锚记录
    expect(state().reorderMonthSlots({ folderId: MAIN, generation, dragId: 'drag-replaced', landing: { width: 528, slot: 0 } }, ['B', 'A'], 'B')).toBe(false)
    expect(registry.entry(MAIN)!.data.undoStack).toHaveLength(0) // 未写新会话
    expect(forwardSubmits()).toHaveLength(0)
    expect(toastStoreSpy).toHaveBeenCalledWith('拖拽调整的目标图已不在当前会话，本次落位未写入', 'error')
  })

  it('[W12-E2 02c] 缺成员冻结失败：order≠月组成员集=终止零写（不进 B8 落位写）', async () => {
    const main = registry.entry(MAIN)!
    registry.update(MAIN, { nodes: monthPair() })
    const generation = main.data.sessionGeneration
    registry.dragStart(MAIN, generation, 'drag-partial')
    registry.dragEnd(MAIN, generation, 'drag-partial')
    // 单卡 order≠成员集（2 成员）——冻结形状不成立=store 终止零写
    expect(state().reorderMonthSlots({ folderId: MAIN, generation, dragId: 'drag-partial', landing: { width: 528, slot: 0 } }, ['B'], 'B')).toBe(true)
    expect(main.data.undoStack).toHaveLength(0)
    expect(main.data.queue).toHaveLength(0)
    expect(forwardSubmits()).toHaveLength(0) // 零 slot-reroute
    expect(dragRepos().lineageHistory.getNode('A')!.slot).toBe(0) // 真库字节不动
  })
})
