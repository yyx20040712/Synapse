// @vitest-environment jsdom
/**
 * W8/S4 图侧成功后定位（计划 S4「先红后绿」④⑤）：notifyLineageHistorySettled
 * 的资格与上下文矩阵（零写标记/no_change/错图/离页/代际/epoch/节点消失→零效果；
 * 可见同图→R13 双置位：focusSet 幂等 add＋selectedNodeId sink、不改线型不清其
 * 他聚焦）＋真键盘链的端到端（可见同图一次逆写一次双置位；已派发后切图仅原会
 * 话回显、显示图与聚焦集不变）＋rAF 布局点再核与宿主查卡的最小滚动接线（假宿
 * 主/假卡几何）。定位为只读 UI 效果：全部断言零业务写。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import {
  FOLDER_A, FOLDER_B, setupW8Scope, teardownW8Scope, forwardReroute, show, dbNode,
  holdMain, releaseMain, submitCount, submitDelta, reverseSubmits
} from './w8-lineage-scope-fixture'
import { notifyLineageHistorySettled, setLineageHistorySelectSink, setLineageTimelineHost, setLineageEnsureVisibleDisabled } from '../../../src/renderer/features/lineage/lineage-history-locate'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLineageStore as useLineageDataStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { lineagePageUnmounted, lineagePageMounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { runGlobalHistory } from '../../../src/renderer/app/topic-history/global-history-command'
import { TOPIC_HISTORY_COMMITTED_ZERO_WRITE } from '../../../src/shared/history/topic-contract'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
let rafQueue: Array<() => void> = []
const selectSink = vi.fn()
const genA = (): number => lineageRegistry.entry(FOLDER_A)!.data.sessionGeneration
const epochA = (): number => lineageRegistry.entry(FOLDER_A)!.data.invalidationEpoch

beforeEach(() => {
  rafQueue = []
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { rafQueue.push(cb); return rafQueue.length })
  selectSink.mockClear()
  setLineageHistorySelectSink(selectSink)
  useLineageViewStore.setState({ focusSet: [], tool: 'select', paletteFor: null })
})

afterEach(() => {
  setLineageHistorySelectSink(null)
  setLineageTimelineHost(null)
  setLineageEnsureVisibleDisabled(false)
  vi.unstubAllGlobals()
  teardownW8Scope()
})

/** W9⑧ slot-reroute 结算单元（settledUnit.forward=实际本次终态——定位三形状之一；
 *  原例=node-move，随 W3 载荷退役换保留成员形状）。 */
function settledUnit(folderId: string, nodeId: string): TopicHistoryUnit {
  const node = { id: nodeId, paperId: null, title: '卡', year: 2026, month: 1, slot: 0, x: 1, y: 2, folderId, createdAt: 't', updatedAt: 't' }
  const result = { kind: 'slot-reroute-result' as const, workspaceId: 'default', folderId, dragId: 'drag-1', nodeId, nodes: [node], edges: [] }
  return { unitId: 'u1', domain: 'lineage', command: 'slot-reroute', scopeId: [folderId], forward: result, inverse: { undo: result, redo: result } }
}

function runKeyboardOfScope(): Promise<boolean> {
  return runGlobalHistory('undo', {
    reader: {
      captureTabsRef: () => ({}),
      instanceIn: () => undefined,
      currentInstance: () => undefined,
      runFromTop: async () => false,
      reconcileUnresolved: async () => null
    },
    lineage: lineageGlobalHistoryPort
  })
}

/** 假宿主（.timeline 双轴滚容器：可视区 400×200@（40,40）、内容 2000×2000）。 */
function fakeScroller(): HTMLDivElement {
  const el = document.createElement('div')
  el.className = 'timeline'
  stubRect(el, { left: 40, top: 40, width: 400, height: 200 })
  for (const [key, value] of [['clientLeft', 0], ['clientTop', 0], ['clientWidth', 400], ['clientHeight', 200], ['scrollWidth', 2000], ['scrollHeight', 2000]] as const) {
    Object.defineProperty(el, key, { value, configurable: true })
  }
  return el
}

function stubRect(el: HTMLElement, rect: { left: number; top: number; width: number; height: number }): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }),
    configurable: true
  })
}

it('⑤ 可见同图：R13 双置位（focusSet 幂等 add＋sink），不清其他聚焦、不改线型', async () => {
  await setupW8Scope()
  show(FOLDER_A)
  useLineageViewStore.setState({ focusSet: ['n-other'], tool: 'draw-dashed', paletteFor: null })
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(useLineageViewStore.getState().focusSet).toEqual(['n-other', 'n-a'])
  expect(selectSink).toHaveBeenCalledTimes(1)
  expect(selectSink).toHaveBeenCalledWith('n-a')
  expect([useLineageViewStore.getState().tool, useLineageViewStore.getState().paletteFor], '历史定位不改线型').toEqual(['draw-dashed', null])
  // 幂等：重复定位不反选、不去重他人
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(useLineageViewStore.getState().focusSet).toEqual(['n-other', 'n-a'])
  expect(selectSink).toHaveBeenCalledTimes(2)
})

it('④ 零写标记/no_change/rejected：上下文全匹配仍零效果', async () => {
  await setupW8Scope()
  show(FOLDER_A)
  notifyLineageHistorySettled({ status: 'committed', reason: TOPIC_HISTORY_COMMITTED_ZERO_WRITE, settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  notifyLineageHistorySettled({ status: 'no_change', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  notifyLineageHistorySettled({ status: 'rejected', reason: 'history-top-conflict', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(useLineageViewStore.getState().focusSet).toEqual([])
  expect(selectSink).not.toHaveBeenCalled()
  expect(rafQueue).toHaveLength(0)
})

it('④ 错图/代际/epoch/离页/节点消失：不选替代节点、零效果', async () => {
  await setupW8Scope()
  show(FOLDER_A)
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_B, 'n-b') }, genA(), epochA()) // 错图
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA() + 1000, epochA()) // 代际不符
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA() - 1) // epoch 已推进
  expect(useLineageViewStore.getState().focusSet).toEqual([])
  expect(selectSink).not.toHaveBeenCalled()
  expect(rafQueue).toHaveLength(0)
  lineagePageUnmounted() // 离页：无可见本图（R12 口径）
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(selectSink).not.toHaveBeenCalled()
  lineagePageMounted()
  useLineageDataStore.setState({ nodes: [] }) // 节点消失：不选不滚
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(selectSink).not.toHaveBeenCalled()
  expect(rafQueue).toHaveLength(0)
})

it('⑤ rAF 布局点再核：宿主查卡、只写越界轴；切图后的异步点跳过', async () => {
  await setupW8Scope()
  show(FOLDER_A)
  const scroller = fakeScroller()
  const card = document.createElement('article')
  card.className = 'tl-card'
  card.setAttribute('data-node-id', 'n-a')
  stubRect(card, { left: 100, top: 840, width: 80, height: 50 })
  scroller.appendChild(card)
  setLineageTimelineHost(() => scroller)
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(selectSink).toHaveBeenCalledTimes(1)
  expect(rafQueue).toHaveLength(1)
  rafQueue.splice(0).forEach((cb) => cb())
  // 卡纵轴整段在视口下方（840>240）：露最近边=scrollTop+650；横轴完全可见不动
  expect(scroller.scrollTop).toBe(650)
  expect(scroller.scrollLeft).toBe(0)
  // 切图后到达的异步点：再核身份失败，不滚不选替代（第二次通知时点身份仍匹配
  // ——其双置位照常发生；本断言只锁异步滚动跳过）
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  show(FOLDER_B)
  rafQueue.splice(0).forEach((cb) => cb())
  expect(selectSink).toHaveBeenCalledTimes(2)
  expect(scroller.scrollTop).toBe(650) // 异步点再核失败：零滚动
})

it('⑤ 滚动独立可禁用：禁用后仍双置位、零 rAF；宿主缺席静默', async () => {
  await setupW8Scope()
  show(FOLDER_A)
  setLineageEnsureVisibleDisabled(true)
  setLineageTimelineHost(() => null)
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(selectSink).toHaveBeenCalledTimes(1)
  expect(useLineageViewStore.getState().focusSet).toEqual(['n-a'])
  expect(rafQueue).toHaveLength(0)
  setLineageEnsureVisibleDisabled(false)
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  rafQueue.splice(0).forEach((cb) => cb()) // 宿主 null：静默跳过
})

it('④ 已派发后切图（真键盘链）：原会话合法回显、显示图与聚焦集不变、零定位', async () => {
  await setupW8Scope()
  // [W12-E1②] 正向建栈换保留成员 slot-reroute（拖放落位生产链；定位形状=三形状之一）
  await forwardReroute(FOLDER_A)
  show(FOLDER_A)
  holdMain()
  const command = runKeyboardOfScope()
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  show(FOLDER_B)
  releaseMain()
  expect(await command).toBe(true)
  // 回显落原会话（后台 A）：undo 恢复原槽序（n-a=0/n-a2=1 种子值）；显示图=B；定位零效果
  expect(dbNode('n-a')).toMatchObject({ slot: 0 })
  expect(dbNode('n-a2')).toMatchObject({ slot: 1 })
  expect(useLineageViewStore.getState().focusSet).toEqual([])
  expect(selectSink).not.toHaveBeenCalled()
})

it('④ 可见同图真键盘链：一次逆写一次移栈一次双置位（零额外业务写）', async () => {
  await setupW8Scope()
  // [W12-E1②] 同上换 slot-reroute 建栈：undo 定位=实际被拖卡 n-a2（reroute 载荷 nodeId）
  await forwardReroute(FOLDER_A)
  show(FOLDER_A)
  const submitBefore = submitCount()
  expect(await runKeyboardOfScope()).toBe(true)
  expect(submitDelta(submitBefore)).toBe(1) // 恰一次逆写提交
  expect(dbNode('n-a')).toMatchObject({ slot: 0 }) // undo 恢复原槽序
  expect(dbNode('n-a2')).toMatchObject({ slot: 1 })
  expect(useLineageViewStore.getState().focusSet).toEqual(['n-a2'])
  expect(selectSink).toHaveBeenCalledTimes(1)
  expect(selectSink).toHaveBeenCalledWith('n-a2')
  expect(useLineageDataStore.getState().nodes.find((n) => n.id === 'n-a')).toMatchObject({ slot: 0 })
})

// [W11-G] R3 负证（ADR-0034 决策 15/16/17 口径：边族/色行名/悬浮笔记=只结算不导航
// ——「成功后定位对边族=只结算不导航（不发明新视觉反馈）」「定位对两族=只结算不
// 导航」「定位=只结算不导航（无既裁笔记定位面，不选代理不开编辑框）」）。这三族
// 的 settledUnit.forward（边=规范时序三形状、行名=before/after 整组、笔记=create/
// update/delete delta）都不是定位三形状（slot-reroute/remove-node；本件定位正例已
// 随 W3 载荷退役由 node-move 换 slot-reroute——node-move 定位分支删除归批四）：
// 上下文全匹配仍零双置位零 rAF——不发明边/行名/笔记导航面、不选邻居。
it('[W11-G] 边/色行名/悬浮笔记结算单元：只结算不导航（上下文全匹配仍零双置位零 rAF）', async () => {
  await setupW8Scope()
  show(FOLDER_A)
  const folderId = FOLDER_A
  const noteRow = { id: 'fn-x', folderId, x: 1, y: 2, content: '笔记', createdAt: 't', updatedAt: 't' }
  const edgeRow = { id: 'e-x', fromNode: 'n-a', toNode: 'n-b', label: '边名', dashed: false, color: '#c07a2a', via: null, fromAnchor: null, toAnchor: null, createdAt: 't', updatedAt: 't' }
  const shapes: Array<Record<string, unknown>> = [
    { kind: 'edge-create', workspaceId: 'default', folderId, edge: edgeRow }, // 画边结算（撤删边同形状）
    { kind: 'edge-update', workspaceId: 'default', folderId, before: edgeRow, after: { ...edgeRow, label: '改名' } }, // 边 label/via/换端/style 结算
    { kind: 'edge-remove', workspaceId: 'default', folderId, expected: edgeRow }, // 删边结算
    { kind: 'line-type-names', workspaceId: 'default', folderId, before: ['甲', '乙', '丙', '丁', '戊', '己'], after: ['甲2', '乙', '丙', '丁', '戊', '己'] }, // 色行名整组结算
    { kind: 'floating-note-create', workspaceId: 'default', folderId, note: noteRow }, // 建笔记结算（撤删同形状）
    { kind: 'floating-note-update', workspaceId: 'default', folderId, noteId: 'fn-x', before: noteRow, after: { ...noteRow, content: '改后' } }, // 改笔记结算
    { kind: 'floating-note-delete', workspaceId: 'default', folderId, noteId: 'fn-x', expected: noteRow } // 删笔记结算
  ]
  for (const forward of shapes) {
    notifyLineageHistorySettled(
      { status: 'committed', settledUnit: { unitId: 'u-g', domain: 'lineage', command: String(forward.kind), scopeId: [folderId], forward: forward as never, inverse: { undo: forward as never, redo: forward as never } } },
      genA(),
      epochA()
    )
  }
  expect(useLineageViewStore.getState().focusSet).toEqual([]) // 零聚焦（不选邻居/不选代理）
  expect(selectSink).not.toHaveBeenCalled() // 零选中置位（不开详情）
  expect(rafQueue).toHaveLength(0) // 零滚动派发（不导航）
})
