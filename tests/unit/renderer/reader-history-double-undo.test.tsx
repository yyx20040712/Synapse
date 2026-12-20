// @vitest-environment jsdom
/**
 * [F-UNDOTEST-01 ③] U3 连按两次 history 命令的排队（reader 常规档主例＋文本层
 * Ctrl+Z＋off 回退对照）。reader-op-history-run.test:137-164 原是分别 await——
 * 本件锁「不 await 命令①即发 undo②」的排队语义：回执扣住时只有首笔请求、
 * 首笔未移栈；放行后②携前笔落库值为确证端态（reader 档必发 expected，无条件断
 * 言；off 档按档位分列允许无 expected）、目标前一项；两笔各成功、写序 B,A、
 * 实库终值 A、不是同一项执行两遍；R 顶序 u1→u2（逐项 redo 验身份＋实库终值 C）。
 * 场景前提经真实写建立（A→B→C 两次实写、blur 结束会话得两个独立操作项、DB 真实
 * 到 C）；文本层另格验 controller historyTail 非并发与 opposite 端态（按该层实际
 * 映射，不硬套操作项 id）。写端=createReaderUndoWorld 生产 service 直连（真实条
 * 件写守卫裁决），实库终值经 repos 回读断言。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import {
  advanceIdle, blurComment, createReaderUndoWorld, flushMicrotasks, queryTextarea, textUndoKey,
  typeComment, type ReaderUndoWorld
} from '../../utils/reader-undo-real-world'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
const apiStub = makeApiStub({ reader: {} })

import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=tests/utils/renderer-fixture-folder）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { installNoteTopicBridgeFromAssembly, resetNoteTopicBridgeForTests } from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { clearStack, openReaderOpHistory } from '../../../src/renderer/features/reader/state/annotation-undo'
import { canRedoText, canUndoText, clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const P = 'p-u3-double'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const TARGET: { paperId: string; kind: 'annotation-comment'; annotationId: string } = {
  paperId: P, kind: 'annotation-comment', annotationId: ''
}

let world: ReaderUndoWorld
let dbRow: Annotation // 实库预置行（服务端 id/时间戳；操作项 before/after 由真实写回显建链）
let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  world.close()
  if (worldBridgeUp) {
    worldBridgeUp = false
    resetNoteTopicBridgeForTests()
    delete window.apiHistoryIsolation
  }
  clearStack(P)
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  // [T6.3-B] 已核 C 随世界拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  vi.useRealTimers()
  vi.clearAllMocks()
})

/** [W12-E2 02b] world 库直连真桥（w4 夹具同构）：comment 正向写唯一路由=topic；
 * undo/redo 反向写仍=strict update（world.updateAnnotation 运输层承载） */
let worldBridgeUp = false
let forwardSubmits: number[] = []
function installWorldTopicBridge(workspaceId: string): void {
  const adapter = createReaderTopicAdapter({ repos: world.repos, currentWorkspaceId: () => workspaceId })
  const coord = createTopicHistoryCoordinator({
    processEpoch: 'u3-double-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T,>(fn: () => T): T => world.repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(world.repos)
  })
  const gen = coord.newSession(workspaceId).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（正向写 prepare 冻结同一现值）
  installFixtureFolder(workspaceId, gen)
  forwardSubmits = []
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId, acknowledgedRequestId: coord.getAcknowledgedRequestId(gen)!, snapshot: topicHistorySnapshotSchema.parse(coord.getSnapshot(gen)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      forwardSubmits.push(req.request.requestId)
      const data = topicHistoryResponseSchema.parse(await coord.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coord.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coord.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({ ok: true as const, data: topicHistoryCancelResSchema.parse(coord.cancelRequest(req.generation, req.request)) }),
    scopeBoundary: async () => { throw new Error('u3-double 桥不触 scopeBoundary') },
    onEvicted: () => () => undefined
  }
  installNoteTopicBridgeFromAssembly()
  worldBridgeUp = true
}

/** [W12-E2 02b] 档位装配：建真实链 world＋预置实库行＋挂运输层＋真桥（off 档随
 * 02b 退役——对照格改显式异 workspace，排队语义与 workspace 值无关） */
function setupMode(workspaceId: string): void {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(workspaceId)
  resetTopicHistoryClientForTests() // 会话绑定不跨 mode 泄漏（workspace 不同的同件多 mode）
  world = createReaderUndoWorld(P, workspaceId)
  dbRow = world.seedAnnotation({
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'U3 连按引文', prefixText: '前',
    suffixText: '后', startOffset: 1, endOffset: 10, rects: [RECT], comment: 'A'
  })
  TARGET.annotationId = dbRow.id
  ;(apiStub.reader as { updateAnnotation: unknown }).updateAnnotation = (req: Parameters<ReaderUndoWorld['updateAnnotation']>[0]) =>
    world.updateAnnotation(req)
  installWorldTopicBridge(workspaceId)
  openReaderOpHistory(P)
}

/** 挂真实编辑器（A 已就绪 tab）；返回后 textarea 可输入 */
function mountEditor(): void {
  useReaderStore.setState({ tabs: { [P]: makeTab(P, { annotations: [dbRow], instanceId: 'tab-u3' }) }, order: [P], activeId: P })
  act(() => {
    root?.render(
      <AnnotationPopups
        menu={null} editing={{ annotation: dbRow, rect: RECT }} busy={false}
        setMenu={vi.fn()} setEditing={vi.fn()} setBusy={vi.fn()} onChanged={vi.fn()}
      />
    )
  })
}

/** 前提经真实写建立＋回执扣住的连按两键全流程（[W12-E2 02b] 文本层等强迁移：
 *  U4 操作栈退役——批注编辑不入操作栈，可撤面=文本层；排队/串行/确证端态/逐项
 *  redo 语义原样保留） */
async function doubleUndoHeldReceipt(strictExpected: boolean): Promise<void> {
  mountEditor()
  typeComment(host!, 'B')
  await advanceIdle(IDLE_FLUSH_MS)
  expect(forwardSubmits).toHaveLength(1)
  expect(world.committed).toEqual([]) // 正向写经 topic——committed 只记 strict update 面
  expect(world.rowComment(dbRow.id)).toBe('B')
  blurComment(host!) // 两次独立编辑的真实会话边界（同值折叠 no_change——到达但零单元）
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  expect(forwardSubmits).toHaveLength(3) // B 空闲落库＋blur 同值折叠＋C 空闲落库（均到达）
  expect(world.committed).toEqual([])
  expect(world.rowComment(dbRow.id)).toBe('C') // 前提：两项均已真实落库
  world.holdFrom = world.calls.length + 2 // 扣住接下来两笔（undo①②）回执（已提交、回执在途）
  await act(async () => {
    textUndoKey(host!, false) // 命令①（文本层 Ctrl+Z——historyTail 队列起步）
  })
  await vi.waitFor(() => expect(world.calls.map((c) => c.comment)).toEqual(['B'])) // ①已派发且回执扣住
  await act(async () => {
    textUndoKey(host!, false) // 不等命令①结算即发 undo②
  })
  await flushMicrotasks()
  expect(world.calls.map((c) => c.comment)).toEqual(['B']) // 此时只有 B 请求、没有 A（排队非并发）
  expect(canUndoText(TARGET)).toBe(true) // 首笔未移栈（可撤面仍在）
  world.release(0) // 放①（gates 按扣住顺序：恰只扣住两笔，0=①、1=②）
  await flushMicrotasks()
  await vi.waitFor(() => expect(world.calls.map((c) => c.comment)).toEqual(['B', 'A'])) // ②排队派发
  const secondCall = world.calls[1]!
  if (strictExpected) {
    // reader 生产路径（文本反向写）本就必发 expected——无条件断言
    expect(secondCall.expectedComment).toBe('B') // ②携 B 确证端态（缺席=null 即红）
  }
  expect(secondCall.comment).toBe('A') // ②目标 A
  world.release(1) // 再放②
  await flushMicrotasks()
  expect(world.committed).toEqual(['B', 'A']) // 实库写序 B,A、各成功一笔
  expect(world.rowComment(dbRow.id)).toBe('A') // 实库终值 A
  expect(canUndoText(TARGET)).toBe(false) // 文本层两笔各撤一笔
  expect(canRedoText(TARGET)).toBe(true)
}

it('U3 主例：undo① 扣回执时发 undo②——排队不并发，写序 B,A，端态回 A', async () => {
  setupMode('ws-u3')
  await doubleUndoHeldReceipt(true)
  // 逐项 redo 映射回 C（不是同一项执行两遍）
  await act(async () => {
    textUndoKey(host!, true)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'A', 'B']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('B')
  await act(async () => {
    textUndoKey(host!, true)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'A', 'B', 'C']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('C')
  expect(world.rowComment(dbRow.id)).toBe('C') // 实库终值 C（两次 redo 各落一笔）
  expect(canRedoText(TARGET)).toBe(false)
  expect(canUndoText(TARGET)).toBe(true)
})

it('U3 文本层：两次 Ctrl+Z 连按——historyTail 排队非并发，端态回 A；redo 按该层映射回 C', async () => {
  setupMode('ws-u3-text')
  mountEditor()
  typeComment(host!, 'B')
  await advanceIdle(IDLE_FLUSH_MS)
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  // [W12-E2 02b] 前提经 topic 正向落库（committed 只记 strict update 反向写面）
  expect(forwardSubmits).toHaveLength(2)
  expect(world.committed).toEqual([])
  expect(world.rowComment(dbRow.id)).toBe('C')
  // 两次 textarea Ctrl+Z 连按（matchTextLayerKey 识别路径；不等首笔回执）
  await act(async () => {
    textUndoKey(host!, false)
    textUndoKey(host!, false)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'A']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('A')
  expect(world.rowComment(dbRow.id)).toBe('A')
  expect(canUndoText(TARGET)).toBe(false) // 文本层两笔各撤一笔（非并发同顶）
  expect(canRedoText(TARGET)).toBe(true)
  // opposite 身份按文本层实际映射：Ctrl+Shift+Z 正向重放（首格回 B、再格回 C），不硬套操作项 id
  await act(async () => {
    textUndoKey(host!, true)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'A', 'B']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('B')
  expect(canUndoText(TARGET)).toBe(true)
  expect(canRedoText(TARGET)).toBe(true)
  await act(async () => {
    textUndoKey(host!, true)
    await vi.advanceTimersByTimeAsync(0)
  })
  await vi.waitFor(() => expect(world.committed).toEqual(['B', 'A', 'B', 'C']))
  await flushMicrotasks()
  expect(queryTextarea(host!).value).toBe('C')
  expect(world.rowComment(dbRow.id)).toBe('C')
  expect(canRedoText(TARGET)).toBe(false)
})

it('U3 显式异 workspace 对照：同场景排队仍成立（02b off 回退档退役，排队语义与 workspace 值无关）', async () => {
  setupMode('ws-u3-explicit-alt')
  await doubleUndoHeldReceipt(true)
})
