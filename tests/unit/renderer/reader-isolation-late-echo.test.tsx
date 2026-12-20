// @vitest-environment jsdom
/**
 * W2 隔离迟到回显合约：旧 tab 实例的成功/失败回执不得写入重开的同篇 tab。
 * [W11-T] W2 受控对象退役：逆向宿主改 H（runGlobalHistorySurface——真实钮/键
 * 同一生产入场槽）；夹具=w4-isolation-fixture（真实 SQLite＋真实 W1 协调器经
 * 隔离桥桩）。
 * 回炉（2026-12-11 审查 B1/B2）：
 * - 正向失败格恢复真实 SelectionLayer 高亮保存链（saveSelectionViaTopicHistory
 *   →SelectionLayer 失败 catch 实例守卫）——原回执误用 dispatchCommentSave
 *   替换链；两笔失败传输尝试逐笔断言（不抵 main）、零 toast 锁（守卫回归即
 *   红）、DB/版本零提交、失败面保留（工具条在场=未走成功收尾）、新 tab 零
 *   污染。flight 结果不再被忽略：成功路径会清工具条并落行，任一发生即红。
 * - 逆向失败格改真实传输异常终态（failRequestIds→bridge 抛错→flight reject，
 *   丢回执合约语义），不再把 committed 响应的实例不符早退改称「失败回执」。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// 顺序契约：api-client-mock（Toast spy 注册）先于被测模块 import
import { toastSpy } from '../../utils/api-client-mock'
import { makeTab, mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubElementRects, stubRangeGBCR, type StubBox } from '../../utils/geometry'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  generation,
  coordinator,
  repos,
  insertAnnotation,
  seedStoreRow,
  dbRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'

let submitGate: W4SubmitGate | null = null
let failRequestIds: Set<number> = new Set()
let root: Root | null = null
let host: HTMLDivElement | null = null
let rangeStub: { restore(): void } | null = null

function reopenSamePaper(): void {
  const reopened = makeTab(paperId, { folderId: '__main__', instanceId: 'tab-new' })
  reopened.annotations = [{ ...dbRow(useReaderStore.getState().tabs[paperId]!.annotations[0]!.id), paperId }]
  useReaderStore.setState({
    tabs: { [paperId]: reopened },
    order: [paperId],
    activeId: paperId
  })
}

/** B1 空 tab 重开（无批注可拷——高亮未落库，数组恒空）。 */
function reopenEmpty(instanceId: string): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId }) },
    order: [paperId],
    activeId: paperId
  })
}

/** 桥桩微任务经一个宏任务落定（失败链结算后再继续后续腿次）。 */
async function settleBridgeMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
  })
}

/** 挂载真实 SelectionLayer 并划选（w2-selection-retry 同型夹具），返回高亮点击。 */
async function mountHighlightToolbar(): Promise<() => Promise<void>> {
  const page = document.createElement('div')
  page.setAttribute('data-page-root', '1')
  page.innerHTML = '<div class="textLayer"><span>late echo selection alpha</span></div>'
  document.body.appendChild(page)
  const rects = new Map<Element, StubBox>()
  rects.set(page, { x: 0, y: 0, width: 600, height: 800 })
  rects.set(page.querySelector('.textLayer')!, { x: 0, y: 0, width: 600, height: 800 })
  stubElementRects(rects)
  rangeStub = stubRangeGBCR(() => ({ x: 10, y: 60, width: 200, height: 20 }))
  seedRegistry(1, mkText([mkItem('late echo selection alpha', 72, 700)]))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(SelectionLayer, {
      pageRoot: page,
      paperId,
      page: 0,
      onSaved: (annotation) => useReaderStore.getState().addAnnotation(paperId, annotation)
    }))
  })
  const textNode = page.querySelector('span')!.firstChild!
  const range = document.createRange()
  range.setStart(textNode, 0)
  range.setEnd(textNode, 4)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
  await act(async () => {
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise((resolve) => setTimeout(resolve, 220))
  })
  const toolbar = host.querySelector('[data-testid="selection-toolbar"]')
  if (toolbar === null) throw new Error('selection-toolbar 未挂载')
  const button = Array.from(toolbar.querySelectorAll('button')).find((item) => item.textContent === '高亮')
  if (button === undefined) throw new Error('高亮钮缺失')
  return async () => {
    await act(async () => {
      button.click()
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  submitGate = null
  failRequestIds = new Set()
  setupW4IsolationFixture({
    bindReaderEntry: bindHistoryReader,
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId }) },
    order: [paperId],
    activeId: paperId
  })
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
  rangeStub?.restore()
  rangeStub = null
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownW4IsolationFixture()
})

describe('W2 隔离迟到回显（H 宿主）', () => {
  it('正向高亮保存迟到失败：重开 tab 零灰点零提示，两笔失败尝试零提交', async () => {
    const bridge = window.apiHistoryIsolation!
    const fixtureSubmit = bridge.submit.bind(bridge)
    const attempts: number[] = []
    let holdArmed = false
    let releaseHold: (() => void) | null = null
    bridge.submit = async (req) => {
      const unit = (req.request as { unit?: { command?: string; scopeId?: string[] } }).unit
      if (unit?.command === 'annotation-create' && unit.scopeId?.[0] === paperId) {
        attempts.push(req.request.requestId)
        holdArmed = true
        await new Promise<void>((resolve) => { releaseHold = resolve })
        throw new Error('transport down')
      }
      return fixtureSubmit(req)
    }
    const highlight = await mountHighlightToolbar()
    // 腿 1：原 tab（tab-w4）发起保存，传输失败在重开后迟到
    await highlight()
    await vi.waitFor(() => expect(holdArmed).toBe(true))
    reopenEmpty('tab-new')
    holdArmed = false
    releaseHold!()
    releaseHold = null
    await settleBridgeMicrotasks()
    // 失败已真实结算但被实例守卫扣住：失败面保留（工具条在场=未走成功收尾）、
    // 新 tab 零灰点（成功路径会清工具条并落行——任一发生即红）
    expect(host!.querySelector('[data-testid="selection-toolbar"]')).not.toBeNull()
    expect(useReaderStore.getState().tabs[paperId]!.dirty ?? false).toBe(false)
    // 腿 2：重开 tab 的同链保存，其失败同样在再次重开后迟到
    await highlight()
    await vi.waitFor(() => expect(holdArmed).toBe(true))
    reopenEmpty('tab-new-2')
    holdArmed = false
    releaseHold!()
    releaseHold = null
    await settleBridgeMicrotasks()
    expect(host!.querySelector('[data-testid="selection-toolbar"]')).not.toBeNull()
    // 两笔失败尝试确实发生（两腿各一笔真实传输失败，均未抵 main 零提交）
    expect(attempts).toEqual([1, 2])
    // 零 toast 锁：SelectionLayer 失败 catch 按原 tab 实例决定呈现（守卫回归即红）
    expect(toastSpy).not.toHaveBeenCalled()
    // DB/版本零提交
    expect(repos.annotations.countByPaper(paperId)).toBe(0)
    expect(coordinator.getSnapshot(generation).version).toBe(0)
    // 新 tab 零污染：数组原样、零灰点、零 U、实例为新重开身份
    const tab = useReaderStore.getState().tabs[paperId]!
    expect(tab.instanceId).toBe('tab-new-2')
    expect(tab.dirty ?? false).toBe(false)
    expect(tab.annotations).toHaveLength(0)
    expect(tab.unfinalized ?? false).toBe(false)
  })

  it('隔离逆向成功回执不写重开的同篇 tab', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    // 权威顶已就位（真实正向提交）；H 发起撤销，main 已提交响应扣住
    submitGate = { requestId: 2, release: () => undefined, armed: false }
    let flight!: Promise<boolean>
    act(() => { flight = runGlobalHistorySurface('undo') })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    reopenSamePaper()
    await act(async () => {
      submitGate?.release()
      expect(await flight).toBe(false) // committed 回显无处落：只结算不写重开 tab
    })

    const tab = useReaderStore.getState().tabs[paperId]!
    expect(tab.annotations).toHaveLength(1)
    expect(tab.unfinalized ?? false).toBe(false)
    expect(tab.instanceId).toBe('tab-new')
  })

  it('隔离逆向失败回执不写重开的同篇 tab', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect(await runGlobalHistorySurface('undo')).toBe(true) // future=[U1]
    // H 重做发起，响应扣住；换新实例再放——真实传输异常终态（failRequestIds
    // 使 bridge 抛错，flight 按丢回执合约 reject），拒绝回执零写新 tab
    submitGate = { requestId: 3, release: () => undefined, armed: false }
    failRequestIds.add(3)
    let flight!: Promise<boolean>
    act(() => { flight = runGlobalHistorySurface('redo') })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    reopenSamePaper()
    await act(async () => {
      submitGate?.release()
      await expect(flight).rejects.toThrow('transport down')
    })

    const tab = useReaderStore.getState().tabs[paperId]!
    expect(tab.annotations).toHaveLength(1)
    expect(tab.unfinalized ?? false).toBe(false)
    expect(tab.dirty ?? false).toBe(false)
    expect(tab.instanceId).toBe('tab-new')
    // 零提交：redo 未抵 main，版本停在 undo 后、行数不变
    expect(repos.annotations.countByPaper(paperId)).toBe(1)
    expect(coordinator.getSnapshot(generation).version).toBe(2)
  })
})
