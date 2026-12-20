// @vitest-environment jsdom
/**
 * [W11 片 U] 隔离档 reader 工具栏撤销/重做与 W8 键面同头（课题级方向可执行态）。
 * 契约面：按钮点击走 runGlobalHistory 同一入场槽（不另造 per-control flight、
 * 不触 B8 undoActiveTab/redoActiveTab）；disabled=课题级方向可执行态（同代只读
 * 投影派生——同向 unknown 核账不双禁、反向在途不静默失联〔锁定口径=有反向顶则
 * 保持可点，点击命中入场槽安全拒绝零写〕、冻结禁用、无顶禁用）；边界清史（撤
 * 销落账→投影刷新）后按钮态立即更新；正向零 B8 栈入项。[W12-E2 02d] 无桥（唯
 * 一路由）下 B8 旧栈不再引回钮态、点击零旧命令零课题接触（负锚）。装配沿 w8-key-
 * routing-fixture（真 SQLite+真协调器+隔离桥计数；先 import 本件依赖的夹具、
 * 后 import 被测模块——vi.mock 注册顺序契约）。
 */
const coordinatorMocks = vi.hoisted(() => ({
  finalizeActiveTab: vi.fn(() => Promise.resolve(true)),
  undoActiveTab: vi.fn(() => Promise.resolve(true)),
  redoActiveTab: vi.fn(() => Promise.resolve(true))
}))
vi.mock('../../../src/renderer/features/reader/state/reader-save-coordinator', async (importOriginal) => ({
  ...await importOriginal(),
  ...coordinatorMocks
}))

import { makeApiStub } from '../../utils/api-client-mock'
makeApiStub({ reader: {}, notes: { get: vi.fn(), save: vi.fn() } })

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  leaveLineagePage, mountHooks, pressKey, reverseSubmits, seedReaderTab, setupW8Keys,
  submitCount, teardownW8Keys
} from './w8-key-routing-fixture'
import { counters } from './w8-key-routing-steps'
import { ReaderToolbar } from '../../../src/renderer/features/reader/view/ReaderToolbar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { stackDepth, clearStack } from '../../../src/renderer/features/reader/state/annotation-undo'
import { resetTopicHistoryClientForTests, syncSnapshot, prepareTopicAnnotationCreate, submitPreparedTopicAnnotationCreate } from '../../../src/renderer/shared/history/topic-history-client'
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { makeAnnotation } from '../../utils/factories'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const ANNOTATION = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W11 片 U 工具栏同头用例引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
const PAPER = 'q'

let root: Root | null = null
let host: HTMLDivElement | null = null
/** 已落 main 但扣住响应的请求号（回执在途）；提交后丢回执的请求号（unknown）。 */
let heldIds: number[] = []
let lostIds: number[] = []
let holdRelease: (() => void) | null = null

beforeEach(async () => {
  heldIds = []; lostIds = []; holdRelease = null
  await setupW8Keys()
  const bridge = window.apiHistoryIsolation!
  const fixtureSubmit = bridge.submit.bind(bridge)
  bridge.submit = async (req: Parameters<typeof fixtureSubmit>[0]) => {
    if (heldIds.includes(req.request.requestId)) {
      heldIds = heldIds.filter((id) => id !== req.request.requestId)
      await new Promise<void>((resolve) => { holdRelease = resolve })
    }
    const res = await fixtureSubmit(req)
    if (lostIds.includes(req.request.requestId)) {
      lostIds = lostIds.filter((id) => id !== req.request.requestId)
      throw new Error('receipt lost after commit')
    }
    return res
  }
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  clearStack(PAPER)
  setQuitClosing(false)
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownW8Keys()
})

function mountReaderToolbar(): void {
  act(() => {
    root = createRoot(host!)
    root.render(
      <ReaderToolbar
        page={0}
        totalPages={1}
        zoom={1}
        color="yellow"
        onNavigate={() => undefined}
        onZoom={() => undefined}
        onColor={() => undefined}
        outlineOpen
        onToggleOutline={() => undefined}
        researchOpen
        onToggleResearch={() => undefined}
      />
    )
  })
}

function button(testId: string): HTMLButtonElement {
  const b = host!.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)
  if (b === null) throw new Error(`${testId} 不在场`)
  return b
}

const settle = async (): Promise<void> => {
  await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })
}

/** 隔离正向建注并回显进 tab（课题顶=annotation-create；submitCalls 经夹具桥计数）。 */
async function createOn(target: string, originInstance: string): Promise<void> {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: target, originInstance, annotation: ANNOTATION })
  if (!prepared.done) throw new Error('create 准备失败')
  const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
  if (!created.done || created.annotation === null) throw new Error('create 提交失败')
  const tab = useReaderStore.getState().tabs[target]
  if (tab !== undefined) {
    useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [target]: { ...tab, annotations: [...tab.annotations, created.annotation] } } })
  }
}

const submitIds = (): number[] => reverseSubmits().map((entry) => entry.requestId)

it('边界清史纯投影沿立即更新：main 已撤而渲染层零 store 写，投影刷新沿钮态即翻', async () => {
  // [W11-T] W2 指名 prepare 退役：预置改「一次真实读顶＋FromTop」（读顶一次/
  // 对称版本不改；原业务提交直发面原样——仍绕过 renderer 共享执行体）。
  const { prepareTopicHistoryReverseFromTop, api } = await import('../../../src/renderer/shared/history/topic-history-client')
  const { readTopicReverseTop } = await import('../../../src/renderer/shared/history/topic-reverse-top')
  seedReaderTab(PAPER, 'inst-q')
  await createOn(PAPER, 'inst-q') // past=[A]
  mountReaderToolbar()
  expect(button('reader-toolbar-undo').disabled).toBe(false)
  const annotationsBefore = useReaderStore.getState().tabs[PAPER]!.annotations.length
  // main 侧直发撤销（绕过 renderer 共享执行体——零回显、零 store 写、零观察）：
  const top = await readTopicReverseTop('undo')
  if (!top.done) throw new Error('读顶失败')
  expect(top.top.selected.scopeId[0]).toBe(PAPER)
  const prepared = await prepareTopicHistoryReverseFromTop({ workspaceId: 'default', top: top.top, originInstance: 'inst-q' })
  if (!prepared.done) throw new Error('undo 准备失败')
  const response = await api().submit(prepared.prepared.request) as { ok: boolean }
  expect(response.ok).toBe(true)
  expect(useReaderStore.getState().tabs[PAPER]!.annotations).toHaveLength(annotationsBefore) // 无回显（直发绕过 echo）
  await syncSnapshot() // 权威拉取=唯一投影变更沿（无域 store 变更）
  await vi.waitFor(() => { // 钮态沿纯投影通知立即更新
    expect(button('reader-toolbar-undo').disabled).toBe(true)
    expect(button('reader-toolbar-redo').disabled).toBe(false)
  })
})

it('投影快照变更通知：applied 改写同同步段通知，未改写/退订后零通知', async () => {
  const { TopicHistoryProjection, subscribeTopicHistoryProjectionChanges } = await import('../../../src/renderer/shared/history/topic-history-projection')
  // [批二 C13] 快照样本单元换保留成员 edge-label（投影通知面与命令字面量无关）
  const unit = { unitId: 'u1', domain: 'lineage', command: 'edge-label', scopeId: ['f1'], forward: {}, inverse: {} }
  const snapshotOf = (version: number, past: unknown[]): never =>
    ({
      status: 'active', generation: 'g1', version, past, future: [], currentGeneration: 'g1', currentVersion: version
    }) as never
  let fires = 0
  const off = subscribeTopicHistoryProjectionChanges(() => { fires += 1 })
  const projection = new TopicHistoryProjection()
  projection.rebind(snapshotOf(1, [unit]))
  expect(fires).toBe(1) // 首绑=applied 改写→通知
  projection.refresh(snapshotOf(1, [unit]))
  expect(fires).toBe(1) // 同版本未改写→零通知
  projection.refresh(snapshotOf(2, []))
  expect(fires).toBe(2) // 版本推进=applied 改写→通知（边界清史沿）
  off()
  projection.refresh(snapshotOf(3, []))
  expect(fires).toBe(2) // 退订后零通知
})

it('隔离档 reader 撤销/重做钮与键面同头：有顶可点、点击走唯一课题头恰好一逆写、零 B8 栈入项', async () => {
  seedReaderTab(PAPER, 'inst-q')
  await createOn(PAPER, 'inst-q') // #1：课题顶=annotation-create
  expect(stackDepth(PAPER)).toBe(0) // 隔离正向零 B8 栈入项（负锚等价保有）
  mountReaderToolbar()
  expect(button('reader-toolbar-undo').disabled).toBe(false) // 有顶可点
  expect(button('reader-toolbar-redo').disabled).toBe(true) // 无反向顶禁用
  expect(coordinatorMocks.undoActiveTab).not.toHaveBeenCalled()
  expect(coordinatorMocks.redoActiveTab).not.toHaveBeenCalled()

  const c = counters()
  await act(async () => { button('reader-toolbar-undo').click() })
  await settle()
  expect(c.submitDelta()).toBe(1) // 同一入场槽恰好一逆写
  expect(c.reverse()).toMatchObject({ direction: 'undo' })
  expect(submitIds()).toHaveLength(1)
  expect(coordinatorMocks.undoActiveTab).not.toHaveBeenCalled() // 不触 B8 域
  expect(useReaderStore.getState().tabs[PAPER]!.annotations).toHaveLength(0) // 回显真实生效

  // 边界清史（撤销落账→投影刷新）后按钮态立即更新：撤销无顶禁、重做有顶可点
  await vi.waitFor(() => {
    expect(button('reader-toolbar-undo').disabled).toBe(true)
    expect(button('reader-toolbar-redo').disabled).toBe(false)
  })

  const c2 = counters()
  await act(async () => { button('reader-toolbar-redo').click() })
  await settle()
  expect(c2.submitDelta()).toBe(1)
  expect(c2.reverse()).toMatchObject({ direction: 'redo' })
  expect(useReaderStore.getState().tabs[PAPER]!.annotations).toHaveLength(1)
  await vi.waitFor(() => {
    expect(button('reader-toolbar-redo').disabled).toBe(true)
    expect(button('reader-toolbar-undo').disabled).toBe(false)
  })
})

it('空顶/未绑定会话：两方向钮如实禁用（不静默可点）', async () => {
  leaveLineagePage()
  mountReaderToolbar() // 会话已绑定但空顶（setupW8Keys start 空快照）
  expect(button('reader-toolbar-undo').disabled).toBe(true)
  expect(button('reader-toolbar-redo').disabled).toBe(true)
  act(() => { root?.unmount() })
  resetTopicHistoryClientForTests() // 未绑定
  mountReaderToolbar()
  expect(button('reader-toolbar-undo').disabled).toBe(true)
  expect(button('reader-toolbar-redo').disabled).toBe(true)
})

it.each(['undo', 'redo'] as const)('R15：夹定稿时有真实 %s 顶仍禁用按钮和全局键，结束后仅手动重选生效', async (direction) => {
  const coordinator = await import('../../../src/renderer/app/topic-finalize/finalize-coordinator')
  const { setTopicFinalizeView } = await import('../../../src/renderer/app/topic-finalize/result-store')
  seedReaderTab(PAPER, 'inst-q')
  await createOn(PAPER, 'inst-q')
  if (direction === 'redo') await runGlobalHistorySurface('undo')
  mountReaderToolbar()
  const unbind = mountHooks(['app'])
  const action = button(`reader-toolbar-${direction}`)
  const before = submitCount()
  expect(action.disabled).toBe(false)
  const busy = vi.spyOn(coordinator, 'topicFinalizeBusy').mockReturnValue(true)
  try {
    act(() => setTopicFinalizeView({ kind: 'busy' }))
    const disabled = action.disabled
    act(() => { pressKey(document.body, { key: direction === 'undo' ? 'z' : 'y', ctrlKey: true }) })
    await settle()
    expect([disabled, submitCount() - before]).toEqual([true, 0])
  } finally {
    busy.mockRestore()
    act(() => setTopicFinalizeView({ kind: 'idle' }))
    unbind()
  }
  await settle()
  expect(submitCount()).toBe(before)
  expect(action.disabled).toBe(false)
  act(() => action.click())
  await settle()
  expect(submitCount()).toBe(before + 1)
})

it('冻结（quit closing）：两方向钮禁用；解除后按课题态恢复', async () => {
  seedReaderTab(PAPER, 'inst-q')
  await createOn(PAPER, 'inst-q')
  mountReaderToolbar()
  expect(button('reader-toolbar-undo').disabled).toBe(false)
  act(() => { setQuitClosing(true) })
  expect(button('reader-toolbar-undo').disabled).toBe(true)
  expect(button('reader-toolbar-redo').disabled).toBe(true)
  act(() => { setQuitClosing(false) })
  expect(button('reader-toolbar-undo').disabled).toBe(false)
})

it('同向 unknown 核账不双禁：回执丢后投影转权威仍可点，点击原号核账不占新号', async () => {
  seedReaderTab(PAPER, 'inst-q')
  await createOn(PAPER, 'inst-q') // #1
  lostIds = [2]
  await expect(runGlobalHistorySurface('undo')).rejects.toThrow('receipt lost after commit') // #2 已落 main 回执丢
  await syncSnapshot() // 投影转权威（past 空）——若只看顶则撤销钮应禁；核账路径在场不得双禁
  mountReaderToolbar()
  expect(button('reader-toolbar-undo').disabled).toBe(false) // 同向核账不双禁
  const c = counters()
  await act(async () => { button('reader-toolbar-undo').click() })
  await settle()
  expect(c.submitDelta()).toBe(1)
  expect(submitIds()).toEqual([2, 2]) // 原号核账（不占新号）
  await vi.waitFor(() => expect(button('reader-toolbar-undo').disabled).toBe(true)) // 核账落定后如实禁用
})

it('反向在途不静默失联：有反向顶保持可点，点击命中入场槽安全拒绝零写', async () => {
  seedReaderTab(PAPER, 'inst-q')
  await createOn(PAPER, 'inst-q') // #1 past=[A]
  await createOn(PAPER, 'inst-q') // #2 past=[A,B]
  await runGlobalHistorySurface('undo') // #3 past=[A] future=[B]（两侧同时非空）
  heldIds = [4]
  const running = runGlobalHistorySurface('redo') // #4（重做 B）响应扣住=反向（redo）在途
  await vi.waitFor(() => expect(holdRelease).not.toBeNull())
  mountReaderToolbar()
  expect(button('reader-toolbar-redo').disabled).toBe(false) // 同向在途可并入
  expect(button('reader-toolbar-undo').disabled).toBe(false) // 反向有顶保持可点（不静默失联）
  const c = counters()
  await act(async () => { button('reader-toolbar-undo').click() })
  await settle()
  expect(c.submitDelta()).toBe(0) // 安全拒绝零写零占号
  await act(async () => { holdRelease!() }) // 放行在途重做回执
  expect(await running).toBe(true) // 在途重做照常落定
  await vi.waitFor(() => expect(useReaderStore.getState().tabs[PAPER]!.annotations).toHaveLength(2))
  await vi.waitFor(() => { // 重做落定后钮态沿新顶更新：重做无顶禁、撤销有顶可点
    expect(button('reader-toolbar-redo').disabled).toBe(true)
    expect(button('reader-toolbar-undo').disabled).toBe(false)
  })
})

it('无桥（唯一路由）：B8 栈有项钮仍禁用、点击零旧命令、课题零接触', async () => {
  const { dropBridge } = await import('./w8-key-routing-fixture')
  dropBridge()
  seedReaderTab(PAPER, 'inst-q')
  mountReaderToolbar()
  const c = counters()
  expect(button('reader-toolbar-undo').disabled).toBe(true) // 课题空→禁用
  const { pushUndo } = await import('../../../src/renderer/features/reader/state/annotation-undo')
  act(() => { pushUndo(PAPER, { kind: 'create', annotation: makeAnnotation('无桥旧栈值') }) })
  expect(button('reader-toolbar-undo').disabled).toBe(true) // 旧栈不再引回钮态
  await act(async () => { button('reader-toolbar-undo').click() })
  await settle()
  expect(coordinatorMocks.undoActiveTab).toHaveBeenCalledTimes(0) // 旧命令零
  expect(coordinatorMocks.redoActiveTab).toHaveBeenCalledTimes(0)
  expect(c.submitDelta()).toBe(0) // 课题零接触（缺传输零写）
  expect(c.snapshotDelta()).toBe(0)
  expect(submitCount()).toBeGreaterThanOrEqual(0)
})
