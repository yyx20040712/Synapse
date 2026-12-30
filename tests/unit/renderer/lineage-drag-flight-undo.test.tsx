// @vitest-environment jsdom
/**
 * [回炉 W-D1·T-B02 / 设计稿 §12.2 B3 行「flight×undo 三交错」、§9.3「settle-flight 数据提交完成后，
 * save/undo/redo 可执行」、§2.5 #13/#14/#16] 拖拽落位写 L（flight finish→store.reorderMonthSlots→
 * 课题链 slot-reroute）与撤销命令 U（W8 全局键盘→课题逆向）在同一图 owner 槽/写链上的三种先后
 * ——互斥且穷尽 L 相对 U 的时序（[W12-E2 02c] 旧 patch→history-unit 序列改扣真实 topic 回执，计划行 322）：
 * ① U 早于 L（态一／态二飞行中）：U 被闸拒（false、零逆向派发、栈不动）；飞行完成→L 提交落库；
 *    此后 U 成功且撤的正是落位单元（原槽序复原——SQLite 直证）；
 * ② U 在途（逆向未回）时 L 到达：L 排在 U 之后串行（owner 槽等前驱重入派发，不被吞）——U 先完成
 *    （future 建立），L 随后提交（新正向清 future）；落位序=真实提交顺序；
 * ③ L 已提交后 U：撤销逆向原槽序复原（SQLite 直证）；无第二次正向派发。
 * 身份断言：dragId／generation／originInstance 专项匹配；观察点=桥 submit 记录（forward/reverse）与
 * repo 实读。真实 LineageTimeline 拖拽链＋真桥世界（lineage-drag-topic-world，先 import 后被测模块）。
 * always-active 裸 describe（K3）。（jsdom 零布局：飞行由 transitionend 事件驱动收口——每例都以
 * fireEnd 终结飞行，600ms 兜底定时器随之清除。）
 */
// [W12-E2 02c] isolation-build 宏 mock（vi.mock 由 vitest 提升至全部 import 之前
// ——w9/w8 夹具同款）。导序契约：api 桩工厂先于世界件/产品模块（api-client 于
// 装载刻捕获 window.api）。
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { stubRowFollowFlow } from '../../utils/live-frame'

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

import {
  dbNode, forwardSubmits, holdMain, releaseMain, reverseSubmits, runDragKeyboard,
  seedDragEdge, seedDragNode, setupDragTopicWorld, teardownDragTopicWorld
} from './lineage-drag-topic-world'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { MAIN_GRAPH_ID, type LineageNode } from '../../../src/shared/models/lineage'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const MAIN = MAIN_GRAPH_ID

/** 月内三卡（起始槽位未赋——落位写把它们透写为 0/1/2） */
function node(id: string): LineageNode {
  return { id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: 1, y: 1, month: 9, slot: null, folderId: MAIN, createdAt: 't', updatedAt: 't' }
}
const state = () => useLineageStore.getState()
const entry = () => lineageRegistry.entry(MAIN)!
/** 图的槽序快照（id 序＋各节点 slot——落位写改变的正是月内槽位） */
const slotOrder = (): Array<{ id: string; slot: number | null }> => state().nodes.map((n) => ({ id: n.id, slot: n.slot }))
const dbSlots = (): Array<[string, number | null]> => (['A', 'B', 'C'] as const).map((id) => [id, dbNode(id)!.slot])

let root: Root | null = null
let hostEl: HTMLDivElement | null = null
let rafs: FrameRequestCallback[] = []
const cardOf = (id: string): HTMLElement => hostEl?.querySelector(`.tl-card[data-node-id="${id}"]`) as HTMLElement
const flushRaf = (): void => {
  act(() => { rafs.splice(0).forEach((cb) => cb(performance.now())) })
}
const pDown = (el: Element, x: number, y: number): void => {
  act(() => { el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y })) })
}
const pMove = (x: number, y: number): void => {
  act(() => { document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y })) })
}
const pUp = (x: number, y: number): void => {
  act(() => { document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: x, clientY: y })) })
}
const fireEnd = (el: Element): void => {
  act(() => { el.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'translate' })) })
}
/** 微任务轮转（写链落定——每轮包 act：已挂载组件随 store 变更提交） */
const turns = async (n = 12): Promise<void> => {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}
function mountTimeline(): void {
  hostEl = document.createElement('div')
  document.body.appendChild(hostEl)
  root = createRoot(hostEl)
  act(() => {
    root?.render(<LineageTimeline nodes={state().nodes} edges={[]} onReorderMonthSlots={(ids, draggedNodeId, target) => state().reorderMonthSlots(target, ids, draggedNodeId)} />)
  })
}
/** 拖卡至态一（激活未松手）：A 由首位移到 B 之后（lastClient 判定链输入） */
function dragIntoStateOne(): void {
  stubRowFollowFlow(hostEl?.querySelector('.month-frame') as HTMLElement)
  pDown(cardOf('A'), 60, 40)
  pMove(66, 44)
  flushRaf()
  pMove(350, 40)
  flushRaf()
  expect(lineageRegistry.dragPending(MAIN), '前提：态一在场').toBe(true)
}

beforeEach(async () => {
  rafs = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    rafs.push(cb)
    return rafs.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  await setupDragTopicWorld({ folder: MAIN }) // [W12-E2 02c] 真桥世界（落位/撤重=课题链）
  seedDragNode('A', null, 1, 1)
  seedDragNode('B', null, 1, 1)
  seedDragNode('C', null, 1, 1)
  seedDragEdge('e-x', 'A', 'B', '边e-x') // 交②独立域撤销对象（slot-reroute 帧外单元）
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [node('B1')], edges: [], floatingNotes: [] } })
  resetLineageSessionsForTests()
  // 投影与会话身份对齐：测试复位清出活动会话后，部分字段的植入不重投影会话身份字段（活动投影的
  // sessionGeneration 仍是上一个会话的值）；拖拽身份由 LineageTimeline 读活动投影捕获——须与 registry
  // 会话一致，否则「激活时捕获的 generation」断言比较的是两个不同的会话
  const generation = lineageRegistry.ensure(MAIN).data.sessionGeneration
  useLineageStore.setState({
    nodes: [node('A'), node('B'), node('C')], edges: [{ id: 'e-x', fromNode: 'A', toNode: 'B', label: '边e-x', dashed: false, color: '#1e3a8a', createdAt: 't', updatedAt: 't' }], floatingNotes: [], status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null,
    queue: [], flushing: false, inflight: null, needsReload: false, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, folderId: MAIN,
    sessionGeneration: generation, invalidationEpoch: 0, staleHistory: null
  })
  useLineageViewStore.setState({ tool: 'select', paletteFor: null, focusSet: [] })
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  hostEl?.remove()
  hostEl = null
  lineageRegistry.cancelAllIdle()
  resetLineageSessionsForTests() // 未落定的落位写先 flush（不随会话清出丢弃）
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  teardownDragTopicWorld()
})

describe('flight×undo 三交错（§9.3、§2.5 #13/#16——[回炉 W-D1]；[W12-E2 02c] 课题链回执观察）', () => {
  it('交错① 撤销早于落位：态一与态二中撤销被闸拒（false、零逆向派发、栈不动）；飞行完成落位提交落库后撤销成功且撤的正是落位单元（原槽序 SQLite 复原）', async () => {
    const before = slotOrder()
    mountTimeline()
    dragIntoStateOne()
    const dragId = entry().drag.dragId
    const generation = entry().data.sessionGeneration
    expect(dragId, '前提：拖拽激活已捕获身份').toEqual(expect.any(String))

    // 态一：撤销请求被拒（零逆向派发）
    await act(async () => { expect(await runDragKeyboard('undo')).toBe(false) })
    expect(reverseSubmits()).toHaveLength(0)
    expect({ undo: state().undoStack.length, unfinalized: state().unfinalized, inflight: entry().data.inflight }).toEqual({ undo: 0, unfinalized: false, inflight: null })

    // 态二：松手建 FlightJob——撤销请求仍被拒
    pUp(350, 40)
    expect(lineageRegistry.dragPending(MAIN), '前提：态二在场（飞行未完成）').toBe(true)
    expect(entry().drag.dragId, '态二沿用激活时捕获的 dragId').toBe(dragId)
    await act(async () => { expect(await runDragKeyboard('undo')).toBe(false) })
    expect(reverseSubmits()).toHaveLength(0)
    expect({ undo: state().undoStack.length, unfinalized: state().unfinalized, inflight: entry().data.inflight }).toEqual({ undo: 0, unfinalized: false, inflight: null })

    // 飞行完成→落位提交落库：两态清；收尾记录=激活时捕获的身份
    fireEnd(cardOf('A'))
    await turns()
    expect(lineageRegistry.dragPending(MAIN)).toBe(false)
    expect(entry().drag.settled, '落位准入的重锚记录=激活时捕获的 dragId＋generation').toEqual({ dragId, generation })
    expect(slotOrder(), '落位后的槽序=B、A、C').toEqual([{ id: 'B', slot: 0 }, { id: 'A', slot: 1 }, { id: 'C', slot: 2 }])
    expect(forwardSubmits(), '恰一 slot-reroute 提交').toHaveLength(1)
    expect(forwardSubmits()[0]).toMatchObject({ command: 'slot-reroute', originInstance: String(generation) })
    expect(dbSlots(), 'SQLite slot 落库').toEqual([['A', 1], ['B', 0], ['C', 2]])

    // 此后撤销成功：撤的正是落位单元——原槽序 SQLite 复原（预 drain 面=队列恒空，无普通写序）
    await act(async () => { expect(await runDragKeyboard('undo')).toBe(true) })
    expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo'])
    expect(dbSlots(), '撤销落位后回到落位前的槽序（SQLite 复原）').toEqual([['A', null], ['B', null], ['C', null]])
    expect(slotOrder(), '撤销后 UI 同步回原槽序').toEqual(before)
    expect(forwardSubmits()).toHaveLength(1) // 无第二次正向派发
  })

  it('交错② 撤销在途（逆向未回）时新落位到达：落位排在撤销之后串行（owner 槽等前驱重入派发）——撤销先完成（独立域单元原值复原、future 建立），新落位随后提交（新正向清 future）', async ({ onTestFinished }) => {
    // [W12-E2 02c] 撤销对象=slot-reroute 帧外的已提交单元（边标签——B8 交② E1 独立
    // 单元的课题链同位）：同帧撤销在途时冻结的新落位会被 main 严格核账拒绝（冻结
    // expected 与撤后基线错位——真实语义），故本例撤销对象独立于落位帧，串行与
    // 清 future 面不变。
    mountTimeline()
    // 前提：落位提交（A→B 后）＋独立域单元（边标签）提交——撤销对象=顶
    dragIntoStateOne()
    pUp(350, 40)
    fireEnd(cardOf('A'))
    await turns()
    expect(forwardSubmits()).toHaveLength(1)
    const landingOrder = dbSlots()
    expect(landingOrder).toEqual([['A', 1], ['B', 0], ['C', 2]])
    act(() => { state().editManualEdgeLabel('e-x', '交错乙标') }) // 独立域正向（顶=边标签）
    await turns()
    expect(forwardSubmits().map((f) => f.command)).toEqual(['slot-reroute', 'edge-label'])

    let undoing: Promise<boolean> = Promise.resolve(false)
    holdMain() // 扣住逆向回执（撤销在途）
    // 断言先红时不留悬挂在途：收尾放行并等撤销链收束（重复放行无副作用）
    onTestFinished(async () => {
      releaseMain()
      await act(async () => {
        await undoing.catch(() => undefined)
        await turns()
      })
    })
    act(() => { undoing = runDragKeyboard('undo') }) // 撤销边标签：已派发、回执被扣
    await turns()
    expect(reverseSubmits(), '前提：撤销已派发在途').toHaveLength(1)

    // 撤销在途时：新落位到达（直呼 store 落位口——拖拽链覆盖见交①③；owner 槽被占→等前驱）
    const generation = entry().data.sessionGeneration
    act(() => {
      expect(state().reorderMonthSlots({ folderId: MAIN, generation, dragId: 'd2', landing: { width: 528, slot: 2 } }, ['A', 'C', 'B'], 'B')).toBe(true)
    })
    await turns()
    expect(forwardSubmits(), '新落位排在在途撤销之后（owner 槽等前驱——尚未派发）').toHaveLength(2)

    // 撤销回执→独立域原值复原（future 建立）→新落位随后提交（真实变化）
    await act(async () => {
      releaseMain()
      expect(await undoing).toBe(true)
      await turns()
    })
    expect(state().edges.find((e) => e.id === 'e-x')!.label, '撤销先完成：独立域原值复原').toBe('边e-x')
    expect(forwardSubmits(), '前驱结算后新落位重入派发恰一次').toHaveLength(3)
    expect(forwardSubmits()[2]).toMatchObject({ command: 'slot-reroute' })
    expect(dbSlots(), '新落位槽序落库（真实变化——future 被新正向清）').toEqual([['A', 0], ['B', 2], ['C', 1]])
    expect(slotOrder(), '落位后的槽序').toEqual([{ id: 'A', slot: 0 }, { id: 'C', slot: 1 }, { id: 'B', slot: 2 }])
    expect(reverseSubmits().map((r) => r.direction), '撤销先完成（恰一次）').toEqual(['undo'])
    // 新正向清 future：redo 无顶不可执行（R4 分支清理）
    await act(async () => { expect(await runDragKeyboard('redo')).toBe(false) })
    expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo']) // redo 零派发
    expect(dbSlots()).toEqual([['A', 0], ['B', 2], ['C', 1]]) // 库行=新落位端态（未被 redo 复写）
  })

  it('交错③ 落位已提交后撤销：撤销逆向原槽序复原（SQLite 直证）；无第二次正向派发', async () => {
    mountTimeline()
    const before = slotOrder()
    dragIntoStateOne()
    pUp(350, 40)
    fireEnd(cardOf('A'))
    await turns()
    expect(lineageRegistry.dragPending(MAIN)).toBe(false)
    expect(slotOrder(), '前提：落位已改变槽序').toEqual([{ id: 'B', slot: 0 }, { id: 'A', slot: 1 }, { id: 'C', slot: 2 }])
    expect(forwardSubmits(), '前提：恰一落位提交').toHaveLength(1)
    expect(dbSlots()).toEqual([['A', 1], ['B', 0], ['C', 2]])

    await act(async () => { expect(await runDragKeyboard('undo')).toBe(true) })
    expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo'])
    expect(dbSlots(), '撤销后回到落位前的槽序（SQLite 直证）').toEqual([['A', null], ['B', null], ['C', null]])
    expect(slotOrder(), '撤销后 UI 同步').toEqual(before)
    expect({ undo: state().undoStack.length, queue: state().queue, phase: state().saveStatus }).toEqual({ undo: 0, queue: [], phase: 'clean' })
    expect(forwardSubmits()).toHaveLength(1) // 无第二次正向派发
    // redo 重放落位端态
    await act(async () => { expect(await runDragKeyboard('redo')).toBe(true) })
    expect(dbSlots()).toEqual([['A', 1], ['B', 0], ['C', 2]])
    expect(reverseSubmits().map((r) => r.direction)).toEqual(['undo', 'redo'])
  })
})
