// @vitest-environment jsdom
/**
 * W8/S4 图侧成功后定位（计划 S4「先红后绿」④⑤）：notifyLineageHistorySettled
 * 的资格与上下文矩阵（零写标记/no_change/错图/离页/代际/epoch/节点消失→零效果；
 * 可见同图→R13 双置位：focusSet 幂等 add＋selectedNodeId sink、不切模式不清其
 * 他聚焦）＋真键盘链的端到端（可见同图一次逆写一次双置位；已派发后切图仅原会
 * 话回显、显示图与聚焦集不变）＋rAF 布局点再核与宿主查卡的最小滚动接线（假宿
 * 主/假卡几何）。定位为只读 UI 效果：全部断言零业务写。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import {
  FOLDER_A, FOLDER_B, setupW8Scope, teardownW8Scope, forwardMove, show, dbNode,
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
  useLineageViewStore.setState({ focusSet: [], mode: 'browse' })
})

afterEach(() => {
  setLineageHistorySelectSink(null)
  setLineageTimelineHost(null)
  setLineageEnsureVisibleDisabled(false)
  vi.unstubAllGlobals()
  teardownW8Scope()
})

/** W3 node-move 结算单元（settledUnit.forward=实际本次终态）。 */
function settledUnit(folderId: string, nodeId: string): TopicHistoryUnit {
  const change = { kind: 'node-move' as const, workspaceId: 'default', folderId, nodeId, before: { x: 1, y: 2 }, after: { x: 11, y: 22 } }
  return { unitId: 'u1', domain: 'lineage', command: 'node-move', scopeId: [folderId], forward: change, inverse: { undo: change, redo: change } }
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

it('⑤ 可见同图：R13 双置位（focusSet 幂等 add＋sink），不清其他聚焦、不切模式', async () => {
  await setupW8Scope()
  show(FOLDER_A)
  useLineageViewStore.setState({ focusSet: ['n-other'], mode: 'edit' })
  notifyLineageHistorySettled({ status: 'committed', settledUnit: settledUnit(FOLDER_A, 'n-a') }, genA(), epochA())
  expect(useLineageViewStore.getState().focusSet).toEqual(['n-other', 'n-a'])
  expect(selectSink).toHaveBeenCalledTimes(1)
  expect(selectSink).toHaveBeenCalledWith('n-a')
  expect(useLineageViewStore.getState().mode).toBe('edit')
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
  await forwardMove(FOLDER_A, 10, 20)
  show(FOLDER_A)
  holdMain()
  const command = runKeyboardOfScope()
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  show(FOLDER_B)
  releaseMain()
  expect(await command).toBe(true)
  // 回显落原会话（后台 A）；显示图=B；定位（focusSet/sink）零效果
  expect(dbNode('n-a')).toMatchObject({ x: 1, y: 2 })
  expect(useLineageViewStore.getState().focusSet).toEqual([])
  expect(selectSink).not.toHaveBeenCalled()
})

it('④ 可见同图真键盘链：一次逆写一次移栈一次双置位（零额外业务写）', async () => {
  await setupW8Scope()
  await forwardMove(FOLDER_A, 10, 20)
  show(FOLDER_A)
  const submitBefore = submitCount()
  expect(await runKeyboardOfScope()).toBe(true)
  expect(submitDelta(submitBefore)).toBe(1) // 恰一次逆写提交
  expect(dbNode('n-a')).toMatchObject({ x: 1, y: 2 })
  expect(useLineageViewStore.getState().focusSet).toEqual(['n-a'])
  expect(selectSink).toHaveBeenCalledTimes(1)
  expect(useLineageDataStore.getState().nodes.find((n) => n.id === 'n-a')).toMatchObject({ x: 1, y: 2 })
})
