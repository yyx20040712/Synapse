// @vitest-environment jsdom
/**
 * W8/S4 reader 成功后定位（计划 S4「先红后绿」①②③）：①扣住 submit/终态定位=0、
 * 释放一次已写 committed 得原篇目标（1 提交/1 定位）、丢回执原号重试不双跳、结构
 * 代推进只结算不导航；②Q4 各行（W2 撤新增删前锚不传死 id、重做重建新 UUID 行、
 * 短引文照传降级不增写、无锚篇级 anchor:null）、off-reader ready 跨页走总线落地
 * （闩锁领取一次、实时消费后闩锁清）、已挂直达零闩锁；③cancelled/failed/零写
 * committed（W4 两方向）定位=0。定位计数经 vi.mock anchor-locate（INV-20 单入口
 * 的消费断言面）；真 SQLite+真 W1 协调器沿 w4 夹具。
 * [T6.2] 未挂页的定位落地沿统一进入判定核准链（签自身 folderId 作目标提示，缺
 * 端口/缺身份不放行）——总线落地用例为原夹具显式装配同步核准端口
 * （reader-entry-fixture：签=篇实库归属，核准前按 papers.folder_id 实属核验）；
 * 真实异步核准由 folder-reader-* 专测。
 */
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
const locateAnchorMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => 'exact' as const))
vi.mock('../../../src/renderer/features/reader/anchors/anchor-locate', () => ({ locateAnchor: locateAnchorMock }))
import {
  setupW4IsolationFixture, teardownW4IsolationFixture, paperId, tabInstanceId,
  repos, insertAnnotation, seedStoreRow, dbRow, generation, coordinator, db, type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { makeTab } from '../../utils/factories'
import { bindReaderEntryFixture, paperFolderId } from './reader-entry-fixture'
import { runGlobalHistory, resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { runReaderReverseFromTop, resetReaderReverseForTests, reconcileUnresolvedReaderDispatches } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { prepareTopicAnnotationCreate, submitPreparedTopicAnnotationCreate, syncSnapshot } from '../../../src/renderer/shared/history/topic-history-client'
import { recordTopicFinalizeBoundary, resetTopicFinalizeBoundaryForTests } from '../../../src/renderer/shared/history/topic-finalize-boundary'
import { topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import { bumpReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { enqueueTabTask } from '../../../src/renderer/shared/tab-write-lane'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { readerPageMounted, readerPageUnmounted } from '../../../src/renderer/features/reader/view/reader-page-presence'
import { OPEN_PAPER_EVENT, takePendingOpenPaper, consumePendingOpenPaper, type OpenPaperRequest } from '../../../src/renderer/shared/open-paper-bus'
import { openFromBus } from '../../../src/renderer/features/reader/anchors/open-paper-anchor'
import { readerHistoryLocateTarget } from '../../../src/renderer/features/reader/anchors/topic-history-locate'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

const ANNOTATION = { page: 2, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W8 定位引文', prefixText: '前', suffixText: '后', startOffset: 7, endOffset: 9, rects: [], comment: '' }
let submitGate: W4SubmitGate | null = null
const failOnce = new Set<number>()
const reverseSubmits: number[] = []

beforeEach(() => {
  submitGate = null; failOnce.clear(); reverseSubmits.length = 0
  locateAnchorMock.mockClear()
  resetTopicFinalizeBoundaryForTests()
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => submitGate,
    failRequestIds: () => failOnce
  })
  const bridge = window.apiHistoryIsolation!
  const fixtureSubmit = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    if ('direction' in req.request) reverseSubmits.push(req.request.requestId)
    return fixtureSubmit(req)
  }
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  takePendingOpenPaper()
})

afterEach(() => {
  readerPageUnmounted()
  teardownW4IsolationFixture()
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  resetTopicFinalizeBoundaryForTests()
})

function seedTabs(...entries: Array<{ paper: string; instanceId: string }>): void {
  const tabs: Record<string, ReturnType<typeof makeTab>> = {}
  for (const entry of entries) tabs[entry.paper] = makeTab(entry.paper, { instanceId: entry.instanceId, annotations: [] })
  useReaderStore.setState({ tabs, order: entries.map((entry) => entry.paper), activeId: entries[0]?.paper ?? null })
}

const readerPort = {
  captureTabsRef: () => useReaderStore.getState().tabs,
  instanceIn: (tabs: ReturnType<typeof useReaderStore.getState>['tabs'], target: string) => tabs[target]?.instanceId,
  currentInstance: (target: string) => useReaderStore.getState().tabs[target]?.instanceId,
  runFromTop: (top: Parameters<typeof runReaderReverseFromTop>[0]) => runReaderReverseFromTop(top),
  reconcileUnresolved: (direction: 'undo' | 'redo') => reconcileUnresolvedReaderDispatches(direction)
}
const runKeyboard = (direction: 'undo' | 'redo') => runGlobalHistory(direction, { reader: readerPort })

async function createOn(target: string, originInstance: string): Promise<Annotation> {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: target, originInstance, annotation: ANNOTATION })
  if (!prepared.done) throw new Error('create 准备失败')
  const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
  if (!created.done || created.annotation === null) throw new Error('create 提交失败')
  const tab = useReaderStore.getState().tabs[target]
  if (tab !== undefined) useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [target]: { ...tab, annotations: [...tab.annotations, created.annotation] } } })
  return created.annotation
}

/** W4 建栈：DB+store 注文=B，past=[U1] 版本 1；返回库中行（comment=B）。 */
async function forwardSave(comment: string): Promise<Annotation> {
  const row = insertAnnotation('A')
  seedStoreRow(row)
  await dispatchCommentSave({ annotation: row, comment, isGenerationCurrent: () => true })
  return dbRow(row.id)
}

const locateCalls = (): Array<{ paperId: string; anchor: Record<string, unknown> | null }> =>
  locateAnchorMock.mock.calls.map((call) => call[0] as { paperId: string; anchor: Record<string, unknown> | null })

it('① 扣住 submit 零定位；释放已写 committed 得原篇目标，1 提交/1 定位', async () => {
  const rowB = await forwardSave('B')
  readerPageMounted()
  submitGate = { requestId: 2, release: () => {}, armed: false }
  const pending = runKeyboard('undo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(submitGate.armed).toBe(true)
  expect(locateAnchorMock).not.toHaveBeenCalled()
  submitGate.release()
  expect(await pending).toBe(true)
  expect(reverseSubmits).toEqual([2])
  expect(locateCalls()).toEqual([
    { paperId, anchor: { quoteText: rowB.quoteText, prefixText: rowB.prefixText, suffixText: rowB.suffixText, anchorPage: rowB.page, startOffset: rowB.startOffset, annotationId: rowB.id }, annotationId: rowB.id }
  ])
})

it('① reader 已挂直达定位：零闩锁（不落总线请求）', async () => {
  await forwardSave('B')
  readerPageMounted()
  expect(await runKeyboard('undo')).toBe(true)
  expect(locateAnchorMock).toHaveBeenCalledTimes(1)
  expect(takePendingOpenPaper()).toBeNull()
})

it('① off-reader ready 跨页：总线落地、闩锁按同一请求领取一次、消费后清', async () => {
  const rowB = await forwardSave('B')
  // [T6.2] 签身份：w4 夹具种子篇实属 '__main__'（未挂页定位沿签自身夹作目标提示，
  // 缺失不放行）；原夹具显式补核准端口，用例后还原
  const seeded = useReaderStore.getState().tabs[paperId]
  if (seeded === undefined) throw new Error('w4 夹具签缺席')
  useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [paperId]: { ...seeded, folderId: '__main__' } } })
  const unbindNav = bindReaderEntryFixture({
    activeFolderId: '__main__',
    owns: (target, targetFolderId) => paperFolderId(db, target) === targetFolderId
  })
  const events: OpenPaperRequest[] = []
  const listener = (e: Event): void => { const d = (e as CustomEvent<OpenPaperRequest>).detail; if (typeof d?.paperId === 'string') events.push(d) }
  window.addEventListener(OPEN_PAPER_EVENT, listener)
  try {
    expect(await runKeyboard('undo')).toBe(true)
    expect(locateAnchorMock).not.toHaveBeenCalled() // 未挂：不自行 locate
    const expected = { paperId, anchor: { quoteText: rowB.quoteText, prefixText: rowB.prefixText, suffixText: rowB.suffixText, anchorPage: rowB.page, startOffset: rowB.startOffset, annotationId: rowB.id } }
    expect(takePendingOpenPaper()).toEqual(expected)
    expect(events).toEqual([expected])
    // 落地消费（ReaderPage openFromBus 同路径）→ 恰一次 locate；闩锁不残留重放
    openFromBus(events[0]!)
    consumePendingOpenPaper(events[0]!)
    expect(locateAnchorMock).toHaveBeenCalledTimes(1)
    expect(takePendingOpenPaper()).toBeNull()
  } finally {
    unbindNav()
    window.removeEventListener(OPEN_PAPER_EVENT, listener)
  }
})

it('② W2 撤新增：删前锚、不传已删 id', async () => {
  seedTabs({ paper: paperId, instanceId: tabInstanceId })
  readerPageMounted()
  await createOn(paperId, tabInstanceId)
  expect(await runKeyboard('undo')).toBe(true)
  expect(locateCalls()).toEqual([
    { paperId, anchor: { quoteText: ANNOTATION.quoteText, prefixText: ANNOTATION.prefixText, suffixText: ANNOTATION.suffixText, anchorPage: ANNOTATION.page, startOffset: ANNOTATION.startOffset } }
  ])
})

it('② 重做重建：传新 UUID 行与行锚', async () => {
  seedTabs({ paper: paperId, instanceId: tabInstanceId })
  readerPageMounted()
  const original = await createOn(paperId, tabInstanceId)
  await runKeyboard('undo')
  locateAnchorMock.mockClear()
  expect(await runKeyboard('redo')).toBe(true)
  const rebuilt = useReaderStore.getState().tabs[paperId]!.annotations[0]!
  expect(rebuilt.id).not.toBe(original.id)
  expect(locateCalls()).toEqual([
    { paperId, anchor: { quoteText: ANNOTATION.quoteText, prefixText: ANNOTATION.prefixText, suffixText: ANNOTATION.suffixText, anchorPage: ANNOTATION.page, startOffset: ANNOTATION.startOffset, annotationId: rebuilt.id }, annotationId: rebuilt.id }
  ])
})

it('② 短引文：目标照传、写与栈不因降级变化', async () => {
  readerPageMounted()
  const row = repos.annotations.insert(paperId, { ...ANNOTATION, quoteText: '', comment: 'A' })
  seedStoreRow(row)
  await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
  expect(await runKeyboard('undo')).toBe(true)
  expect(repos.annotations.countByPaper(paperId)).toBe(1) // 写照常一次（撤销=值回前值）
  expect(locateCalls()).toEqual([
    { paperId, anchor: { quoteText: '', prefixText: ANNOTATION.prefixText, suffixText: ANNOTATION.suffixText, anchorPage: ANNOTATION.page, startOffset: ANNOTATION.startOffset, annotationId: row.id }, annotationId: row.id }
  ])
})

it('② 判读件：无锚行（篇可信）传 anchor:null；scope 非单项/none 零目标', () => {
  const synthetic = { unitId: 'u', domain: 'reader', command: 'annotation-create', scopeId: [paperId], forward: {}, inverse: { undo: { kind: 'pending' }, redo: {} } } as unknown as TopicHistoryUnit
  expect(readerHistoryLocateTarget({ type: 'remove', id: 'x' }, synthetic)).toEqual({ paperId, anchor: null })
  const badScope = { ...synthetic, scopeId: [paperId, 'extra'] } as unknown as TopicHistoryUnit
  expect(readerHistoryLocateTarget({ type: 'remove', id: 'x' }, badScope)).toBeNull()
  expect(readerHistoryLocateTarget({ type: 'none' }, synthetic)).toBeNull()
})

it('③ 结构代推进：只结算不导航（回显抑制连带零定位）', async () => {
  const rowB = await forwardSave('B')
  submitGate = { requestId: 2, release: () => {}, armed: false }
  const pending = runKeyboard('undo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  bumpReaderAuthorityEpoch()
  submitGate.release()
  expect(await pending).toBe(true)
  expect(locateAnchorMock).not.toHaveBeenCalled()
  expect(takePendingOpenPaper()).toBeNull() // 只结算不导航：零闩锁
  expect(dbRow(rowB.id).comment).toBe('A')
})

it('③ 未派发取消：零定位零闩锁', async () => {
  await forwardSave('B')
  let releaseBlocker!: () => void
  const blocker = enqueueTabTask(paperId, () => new Promise<boolean>((resolve) => { releaseBlocker = () => resolve(false) }))
  const pending = runKeyboard('undo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  bumpReaderAuthorityEpoch()
  releaseBlocker()
  expect(await blocker).toBe(false)
  expect(await pending).toBe(false)
  expect(locateAnchorMock).not.toHaveBeenCalled()
  expect(takePendingOpenPaper()).toBeNull()
})

it('③ 传输失败：零定位零闩锁', async () => {
  await forwardSave('B')
  failOnce.add(2) // forward 占 #1、本次逆写 #2
  await expect(runKeyboard('undo')).rejects.toThrow('transport down')
  expect(locateAnchorMock).not.toHaveBeenCalled()
  expect(takePendingOpenPaper()).toBeNull()
})

it('③ W4 零写 committed（撤销方向）：移栈/回显照常、定位=0', async () => {
  const rowB = await forwardSave('B')
  readerPageMounted()
  // 局部撤销已落库（A）而单元未和解——全局撤销目标端态已达：零写移栈（R11）
  repos.annotations.update({ ...rowB, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
  const updatedAtBefore = dbRow(rowB.id).updatedAt
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits).toEqual([2])
  expect(dbRow(rowB.id).updatedAt).toBe(updatedAtBefore) // 零写：DB 不动
  expect(locateAnchorMock).not.toHaveBeenCalled()
})

it('③ W4 零写 committed（重做方向）：定位=0', async () => {
  const rowB = await forwardSave('B')
  readerPageMounted()
  expect(await runKeyboard('undo')).toBe(true)
  locateAnchorMock.mockClear()
  expect(dbRow(rowB.id).comment).toBe('A')
  // 局部重做已落库（B）——全局重做目标端态已达：零写移栈（R11）
  repos.annotations.update({ ...rowB, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
  const updatedAtBefore = dbRow(rowB.id).updatedAt
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbRow(rowB.id).updatedAt).toBe(updatedAtBefore)
  expect(locateAnchorMock).not.toHaveBeenCalled()
})

it('③ 丢回执原号重试：完成定位恰一次（不双跳）', async () => {
  const rowB = await forwardSave('B')
  readerPageMounted()
  failOnce.add(2) // forward 占 #1、本次逆写 #2
  await expect(runKeyboard('undo')).rejects.toThrow('transport down')
  expect(locateAnchorMock).not.toHaveBeenCalled()
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits).toEqual([2, 2])
  expect(locateAnchorMock).toHaveBeenCalledTimes(1)
  expect(dbRow(rowB.id).comment).toBe('A')
})

it('审核探针（W8 返工 F2）：逆写回执晚于定稿封口——有回显但零导航（只结算不定位）', async () => {
  const rowB = await forwardSave('B') // v1：comment 保存单元上顶（undo 顶）
  // 桥桩控制回执交付：真实 W4 逆写在协调器落账后扣住响应（renderer 未获终态）
  let releaseReceipt!: () => void
  const receiptGate = new Promise<void>((resolve) => { releaseReceipt = resolve })
  const bridge = window.apiHistoryIsolation!
  const fixtureSubmit = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const res = await fixtureSubmit(req)
    if (req.request.requestId === 2) await receiptGate
    return res
  }
  const pending = runKeyboard('undo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  // 真实协调器定稿：主侧确认水位推进至 2 → finalize #3 清双侧（v3）
  expect(coordinator.acknowledgeThrough(generation, 2)).toBe(true)
  const finalized = topicHistoryResponseSchema.parse(
    await coordinator.submit(generation, { requestId: 3, finalize: { kind: 'finalize-topic', expectedHistoryVersion: 2 } })
  )
  expect(finalized.status).toBe('committed')
  // renderer 观察同代快照并登记定稿边界（定稿协调器同款读面——W5r1 边界件单源）
  await syncSnapshot()
  recordTopicFinalizeBoundary({ generation, sealedVersion: 3, finalizeRequestId: 3 })
  // 迟到回执放行：数据面正确（回显照常）＋零 open-paper 闩锁/零定位（只结算不导航）
  releaseReceipt()
  expect(await pending).toBe(true)
  expect(reverseSubmits).toEqual([2])
  expect(dbRow(rowB.id).comment).toBe('A')
  expect(useReaderStore.getState().tabs[paperId]!.annotations[0]!.comment).toBe('A')
  expect(takePendingOpenPaper()).toBeNull()
  expect(locateAnchorMock).not.toHaveBeenCalled()
})
