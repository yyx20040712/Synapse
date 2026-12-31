// @vitest-environment jsdom
/**
 * [B4-A R1 §4.3/§11.1] SelectionLayer 创建标注写经 per-tab lane（新建，always-active；
 * §11.1 SelectionLayer 行「创建标注写与 undo 记录改经 tab lane」的合约）。
 *
 * 真实划选驱动（夹具同 quit-gate-realchain「SelectionLayer 保存（create 链）」）：
 * - 同 tab 在途写未落定前创建零派发（与批注文本写/操作层 undo-redo 反向写
 *   互斥不并发——同一标注的增删与历史命令不同时在途）；落定后派发、store 落账、
 *   create 项入操作栈；
 * - 创建失败：tab 灰点置位+toast、不入栈、选区工具条保持（既有失败面沿承）；
 * - [B4-A R2 审查 3] 目标 tab 关闭在途：创建命令被冻结门拒绝（§2.5 #2「命令
 *   通过 gate」——零 api、不入栈、工具条保持）；「否」留下后恢复；
 * - [B4-A R2 §2.5 #2] 创建成功=操作单元提交（新编辑事件）：U=1、revision 递增。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { makeTab, mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubElementRects, stubRangeGBCR, type StubBox } from '../../utils/geometry'

const mocks = vi.hoisted(() => ({ annoCreate: vi.fn() }))
makeApiStub({ reader: { saveAnnotation: mocks.annoCreate } })

import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { clearStack } from '../../../src/renderer/features/reader/state/annotation-undo'
import { enqueueTabTask, laneDepth, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  repos,
  generation,
  coordinator,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'

// [W12-E2 02b] 真桥世界旋钮：创建唯一路由=topic 正向（annotation-create）——
// saveAnnotation 作旧正向零调用哨兵；在途=门扣，失败=release 后执行刻 workspace 陈旧；
// 「入操作栈」锚随 W4 退役改锁 topic past 单元（快照命令面）
const laneWorkspaceRef = { current: 'default' }
const laneSubmitIds: number[] = []
const laneCommands: string[] = []
let laneHoldGate: W4SubmitGate | null = null
let laneGateArmed = false
let laneWorldUp = false
const laneArmGate = (): void => { laneGateArmed = true }
const laneReleaseGateStale = (): void => {
  laneHoldGate?.release(); laneHoldGate = null; laneGateArmed = false
  laneWorkspaceRef.current = 'stale'
}
const lanePastCommands = (): string[] => coordinator.getSnapshot(generation).past.map((item) => item.command)
function setupLaneWorld(): void {
  laneSubmitIds.length = 0; laneCommands.length = 0
  laneHoldGate = null; laneGateArmed = false
  laneWorkspaceRef.current = 'default'
  setupW4IsolationFixture({
    workspaceRef: laneWorkspaceRef,
    submitCalls: () => laneSubmitIds,
    submitCommands: () => laneCommands,
    submitGate: () => {
      if (laneHoldGate !== null) return laneHoldGate
      if (laneGateArmed && laneSubmitIds.length > 0) {
        laneHoldGate = { requestId: laneSubmitIds[laneSubmitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return laneHoldGate
    },
    failRequestIds: () => new Set<number>()
  })
  laneWorldUp = true
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let rangeStub: { restore(): void } | null = null

/** 划选并点击工具条「高亮」（返回点击函数） */
async function mountSelection(): Promise<() => Promise<void>> {
  const page1 = document.createElement('div')
  page1.setAttribute('data-page-root', '1')
  page1.innerHTML = '<div class="textLayer"><span>page one alpha beta</span></div>'
  document.body.appendChild(page1)
  const rects = new Map<Element, StubBox>()
  rects.set(page1, { x: 0, y: 0, width: 600, height: 800 })
  rects.set(page1.querySelector('.textLayer')!, { x: 0, y: 0, width: 600, height: 800 })
  stubElementRects(rects)
  rangeStub = stubRangeGBCR(() => ({ x: 10, y: 60, width: 200, height: 20 }))
  seedRegistry(1, mkText([mkItem('page one alpha beta', 72, 700)]))
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(SelectionLayer, { pageRoot: page1, paperId: 'p-1', page: 0, onSaved: (a) => {
      useReaderStore.getState().addAnnotation('p-1', a)
    } }))
  })
  const span = page1.querySelector('span')!.firstChild!
  const sel = window.getSelection()
  const range = document.createRange()
  range.setStart(span, 0)
  range.setEnd(span, 4)
  sel?.removeAllRanges()
  sel?.addRange(range)
  act(() => {
    document.dispatchEvent(new MouseEvent('mouseup'))
  })
  const bar = host.querySelector<HTMLElement>('[data-testid="selection-toolbar"]')
  if (bar === null) throw new Error('selection-toolbar 未挂载（划选驱动失败）')
  return async () => {
    const button = Array.from(bar.querySelectorAll<HTMLButtonElement>('button')).find((x) => x.textContent === '高亮')
    if (button === undefined) throw new Error('高亮钮未找到')
    await act(async () => {
      button.click()
      await vi.advanceTimersByTimeAsync(0)
    })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  resetTabLanes()
  clearStack('p-1')
  useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1', { instanceId: 'tab-lane' }) }, order: ['p-1'], activeId: 'p-1' })
  setupLaneWorld()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
  rangeStub?.restore()
  rangeStub = null
  vi.useRealTimers()
  resetTabLanes()
  if (laneHoldGate !== null) {
    laneHoldGate.release()
    laneHoldGate = null
  }
  laneGateArmed = false
  laneWorkspaceRef.current = 'default'
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (laneWorldUp) {
    laneWorldUp = false
    teardownW4IsolationFixture()
  }
})

describe('B4-A R1 SelectionLayer 创建标注写经 per-tab lane', () => {
  it('[B4-A R2 §2.5 #2] 创建成功=操作单元提交：U=1、editRevision 递增', async () => {
    // [W12-E2 02b] 创建唯一路由=topic 正向：提交恰一 annotation-create 且真实库行落账
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized ?? false).toBe(false)
    const highlight = await mountSelection()
    await highlight()
    expect(laneSubmitIds).toHaveLength(1)
    expect(laneCommands).toEqual(['annotation-create'])
    expect(lanePastCommands()).toEqual(['annotation-create'])
    expect(mocks.annoCreate).not.toHaveBeenCalled()
    expect(useReaderStore.getState().tabs['p-1']?.unfinalized).toBe(true)
    expect(useReaderStore.getState().tabs['p-1']?.editRevision).toBe(1)
    // 正常未换选区：保存落地清选区至 0（W4-RR4 身份判定通过——收尾全量执行）
    expect(window.getSelection()?.rangeCount).toBe(0)
  })

  it('同 tab 在途写未落定前创建零派发；落定后派发+store 落账+create 项入 topic past', async () => {
    let release!: () => void
    void enqueueTabTask('p-1', () => new Promise<void>((res) => { release = res }))
    const highlight = await mountSelection()
    await highlight()
    // 排在在途写之后（不并发）：提交零到达、链深=在途+排队
    expect(laneSubmitIds).toHaveLength(0)
    expect(laneDepth('p-1')).toBe(2)
    expect(lanePastCommands()).toEqual([])
    release()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(laneSubmitIds).toHaveLength(1)
    expect(lanePastCommands()).toEqual(['annotation-create'])
    expect(repos.annotations.listByPaper('p-1').map((a) => a.id)).toHaveLength(1)
    expect(useReaderStore.getState().tabs['p-1']?.annotations).toHaveLength(1)
    expect(host!.querySelector('[data-testid="selection-toolbar"]')).toBeNull()
  })

  it.each(['点击前', '排队中', '派发后'])('P5③ %s换选区，下一帧前仍按本笔判定能否提交和清理', async phase => {
    let release: (() => void) | undefined
    if (phase === '排队中') void enqueueTabTask('p-1', () => new Promise<void>(done => { release = done }))
    if (phase === '派发后') laneArmGate()
    const highlight = await mountSelection()
    const sel = window.getSelection()!
    const replace = () => {
      const node = sel.anchorNode!
      sel.setBaseAndExtent(node, 5, node, 8)
      document.dispatchEvent(new Event('selectionchange'))
    }
    if (phase === '点击前') replace()
    await highlight()
    if (phase === '排队中') expect(laneDepth('p-1')).toBe(2)
    if (phase === '派发后') expect(laneSubmitIds.length).toBe(1)
    if (phase !== '点击前') replace()
    await act(async () => {
      release?.()
      laneHoldGate?.release()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(laneDepth('p-1')).toBe(0)
    expect(laneCommands).toEqual(phase === '派发后' ? ['annotation-create'] : [])
    expect(repos.annotations.listByPaper('p-1').map(row => row.quoteText)).toEqual(phase === '派发后' ? ['page'] : [])
    expect(sel.toString()).toBe('one')
  })

  it('创建失败：tab 灰点置位+toast、不入项（失败面沿承——lane 不改结果归因）', async () => {
    // [W12-E2 02b] 失败注入=release 后执行刻 workspace 陈旧（严格条件写拒绝）
    laneArmGate()
    const highlight = await mountSelection()
    await highlight()
    expect(laneSubmitIds).toHaveLength(1)
    await act(async () => {
      laneReleaseGateStale()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(mocks.annoCreate).not.toHaveBeenCalled()
    expect(useReaderStore.getState().tabs['p-1']?.dirty).toBe(true)
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(lanePastCommands()).toEqual([])
    expect(useReaderStore.getState().tabs['p-1']?.annotations).toHaveLength(0)
    expect(laneDepth('p-1')).toBe(0)
  })
  it('[B4-A R2 §2.5 #2] 目标 tab 关闭在途：创建命令被拒（零提交、不入项、工具条保持）；「否」留下后恢复', async () => {
    // U=1：关闭预 flush 成功后进 confirm 相（冻结持续到用户决策）
    useReaderStore.getState().markTabUnfinalized('p-1')
    const highlight = await mountSelection()
    let closing: Promise<boolean> | null = null
    await act(async () => {
      closing = requestCloseTab('p-1')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(useReaderStore.getState().tabs['p-1']?.closing?.phase).toBe('confirm')
    await highlight()
    expect(laneSubmitIds).toHaveLength(0)
    expect(lanePastCommands()).toEqual([])
    expect(host!.querySelector('[data-testid="selection-toolbar"]')).not.toBeNull()
    await act(async () => {
      chooseCloseTabDecision('p-1', false)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(await closing).toBe(false)
    await highlight()
    expect(laneSubmitIds).toHaveLength(1)
    expect(lanePastCommands()).toEqual(['annotation-create'])
  })
})

// [W4-REV6-2 回归锚] 常规 B8 档：高亮已派发后按 Esc，保存成功仍沿原语义清 DOM
// 选区（选区身份守卫仅限隔离档——「派发后 Esc 不清除选区」是隔离档回显语义，
// 不进常规档；修复前常规档共用身份判断跳过 removeAllRanges，Range 残留 1）。
it('W4 REV6-2 锚（02b 语义）：派发后 Esc——提交照落、迟到回显不清当前选区（身份守卫）', async () => {
  // [W12-E2 02b] 唯一路由=隔离保存流：收尾清选区按选区身份判定（W4-RR4 主控
  // 裁决——「派发后 Esc 不清除选区」的隔离档回显语义成为唯一语义）。已派发提交
  // 不因 Esc 丢弃：回显恰一落账；Esc 已清 pending 意图 → 身份判定不通过 → 不强清
  // 当前选区（Range 身份守卫——新选区不被迟到回显吞）。「正常未换选区清至 0」
  // 锚在创建成功格（身份判定通过路径）。
  laneArmGate()
  const highlight = await mountSelection()
  await highlight()
  expect(laneSubmitIds).toHaveLength(1)
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
  expect(host!.querySelector('[data-testid="selection-toolbar"]')).toBeNull()
  expect(window.getSelection()?.rangeCount).toBe(1)
  await act(async () => {
    laneHoldGate?.release()
    laneHoldGate = null
    laneGateArmed = false
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 40; i++) await Promise.resolve()
  })
  // 恰一回显：真实库行落账＋store 恰一＋topic past 恰一（提交不丢弃）
  expect(repos.annotations.listByPaper('p-1')).toHaveLength(1)
  expect(useReaderStore.getState().tabs['p-1']?.annotations).toHaveLength(1)
  expect(lanePastCommands()).toEqual(['annotation-create'])
  // 迟到回显不清当前选区（Range 身份守卫——选区保持在场不被吞）
  expect(window.getSelection()?.rangeCount).toBe(1)
})
