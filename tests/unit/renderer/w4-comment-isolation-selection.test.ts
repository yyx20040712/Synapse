// @vitest-environment jsdom
/**
 * W4 隔离档批注 comment 写域件——SelectionLayer 选区组（真实 SQLite + 真实 W1
 * 协调器经隔离桥桩，夹具单源=tests/utils/w4-isolation-fixture.ts；由 w4-
 * comment-isolation.test.ts 按测试组拆分而来，用例不删）。
 * 断言：等待期间 Esc 取消选区——未派发的高亮零提交（R4）；异步准备期间 Esc
 * 同样零提交且取消终态经 renderer 观察推进确认水位（RR1 面二）；高亮真实派发
 * 后按 Esc 不丢已提交回显——onSaved 按 W2 既有 tab 实例语义回写（复审 RR4 锚），
 * 迟到回显不清除用户已开展的新选区。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  generation,
  coordinator,
  repos,
  insertAnnotation,
  seedStoreRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { cancelTopicHistoryRequest } from '../../../src/renderer/shared/history/topic-history-client'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubElementRects, stubRangeGBCR } from '../../utils/geometry'
import type { Annotation } from '../../../src/shared/models/annotation'

let submitCalls: number[] = []
let submitCommands: string[] = []
let submitGate: W4SubmitGate | null = null
let failRequestIds: Set<number> = new Set()
const workspaceRef = { current: 'default' }

beforeEach(() => {
  submitCalls = []
  submitCommands = []
  submitGate = null
  failRequestIds = new Set()
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
})

afterEach(() => {
  teardownW4IsolationFixture()
})

interface SelectionHarness {
  host: HTMLDivElement
  root: Root
  highlightButton: HTMLButtonElement
  rangeStub: { restore: () => void }
}

/** 真实 SelectionLayer 划选夹具：建页盒→划选→等工具条出现（R4 既有事件流）。 */
async function renderSelectionWithToolbar(input: {
  onSaved: (annotation: Annotation) => void
}): Promise<SelectionHarness> {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const page = document.createElement('div')
  page.setAttribute('data-page-root', '1')
  page.innerHTML = '<div class="textLayer"><span>W4 esc cancel selection</span></div>'
  document.body.appendChild(page)
  const rects = new Map<Element, { x: number; y: number; width: number; height: number }>()
  rects.set(page, { x: 0, y: 0, width: 600, height: 800 })
  rects.set(page.querySelector('.textLayer')!, { x: 0, y: 0, width: 600, height: 800 })
  stubElementRects(rects)
  const rangeStub = stubRangeGBCR(() => ({ x: 10, y: 60, width: 200, height: 20 }))
  seedRegistry(1, mkText([mkItem('W4 esc cancel selection', 72, 700)]))
  const host: HTMLDivElement = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  await act(async () => {
    root.render(createElement(SelectionLayer, {
      pageRoot: page, paperId, page: 0,
      onSaved: input.onSaved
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
  expect(toolbar).not.toBeNull()
  const highlightButton = Array.from(toolbar!.querySelectorAll('button')).find((item) => item.textContent === '高亮')
  expect(highlightButton).toBeDefined()
  return { host, root, highlightButton: highlightButton!, rangeStub }
}

describe('W4 SelectionLayer 选区组', () => {
  it('返工 R4：等待期间 Esc 取消选区——未派发的高亮零提交（无请求号缺口）', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    // 排队中的文字意图：stub 门保持其任务在途（占据篇链）
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const intentFlight = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    const { host, root, highlightButton, rangeStub } = await renderSelectionWithToolbar({
      onSaved: (annotation: Annotation) => useReaderStore.getState().addAnnotation(paperId, annotation)
    })
    // 点击高亮（等待文字收口中）→ Esc 取消选区 → 放行文字保存
    await act(async () => {
      highlightButton.click()
      await Promise.resolve()
    })
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('[data-testid="selection-toolbar"]')).toBeNull()
    submitGate.release()
    expect((await intentFlight as { ok: boolean }).ok).toBe(true)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    // 高亮零提交：只有文字命令到达协调器
    expect(submitCommands).toEqual(['annotation-comment-save'])
    expect(repos.annotations.countByPaper(paperId)).toBe(1)
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 1 })
    expect(coordinator.getSnapshot(generation).past.map((item) => item.command)).toEqual(['annotation-comment-save'])
    await act(async () => { root.unmount() })
    rangeStub.restore()
    void cancelTopicHistoryRequest
  })

  it('复审 RR4 锚：高亮真实派发后按 Esc——已提交业务按原 tab 实例回显，onSaved 不丢', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const onSaved = vi.fn((annotation: Annotation) => useReaderStore.getState().addAnnotation(paperId, annotation))
    const { root, highlightButton, rangeStub } = await renderSelectionWithToolbar({ onSaved })
    // 派发高亮：请求已进入 bridge（submit 门控住回执）
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    await act(async () => {
      highlightButton.click()
      await Promise.resolve()
    })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    expect(submitCalls).toEqual([1])
    // 派发后按 Esc：选区意图已消费，但业务提交已入桥不可撤回
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(root).toBeDefined()
    const flightGate = submitGate!
    await act(async () => { flightGate.release() })
    // SQLite 与历史已提交：回显按冻结 tab 实例应用（修复前 onSaved 0 次、界面丢回显）
    await vi.waitFor(() => expect(coordinator.getSnapshot(generation).version).toBe(1))
    expect(repos.annotations.countByPaper(paperId)).toBe(2)
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    // 已提交高亮进入 store（真实回显，非仅 SQLite 落库）
    expect(useReaderStore.getState().tabs[paperId]?.annotations.length).toBe(2)
    await act(async () => { root.unmount() })
    rangeStub.restore()
  })

  it('复审 RR1 面二：异步准备期间 Esc——零提交，取消终态经 renderer 观察推进确认水位', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const { root, highlightButton, rangeStub } = await renderSelectionWithToolbar({
      onSaved: (annotation: Annotation) => useReaderStore.getState().addAnnotation(paperId, annotation)
    })
    // gate 住 start（prepare 段冻结前）：Esc 落在异步准备窗口内
    const originalStart = window.apiHistoryIsolation!.start
    let releaseStart!: () => void
    const startGate = new Promise<void>((resolve) => { releaseStart = resolve })
    const start = vi.spyOn(window.apiHistoryIsolation!, 'start').mockImplementation(async () => {
      await startGate
      return originalStart()
    })
    const acknowledge = vi.spyOn(window.apiHistoryIsolation!, 'acknowledge')
    await act(async () => {
      highlightButton.click()
      await Promise.resolve()
    })
    await vi.waitFor(() => expect(start).toHaveBeenCalled())
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await act(async () => { releaseStart() })
    // 准备完成判废：已分配请求 #1 零业务提交、登记已取消终态
    await vi.waitFor(() => expect(acknowledge).toHaveBeenCalledWith({ generation, requestId: 1 }))
    expect(submitCalls).toEqual([])
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 0 })
    expect(coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    await act(async () => { root.unmount() })
    rangeStub.restore()
  })
})
