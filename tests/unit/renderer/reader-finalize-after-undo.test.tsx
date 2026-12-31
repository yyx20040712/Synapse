// @vitest-environment jsdom
/**
 * [F-UNDOTEST-01 ②] U2 保存→undo→再次定稿闭环（finalizeTab 复用路径）。
 * tab-dirty.test 锁了半程（末步 redo 不等价）；本件锁「undo 后第二次 finalizeTab
 * 仍干净收口」：U 清、对应层 redo 清而 undo 保留（u1 身份/可撤仍在）、真实 DB/UI=
 * 撤销值、零重复写（写序 B,C,B）。文本/操作两层清 redo 分格——被验方向在第二次
 * 定稿前确实非空，不以「两侧从头就空」过关。reader 档（交付默认档）真实接线，
 * 写端=createReaderUndoWorld 生产 service 直连（成功失败由真实条件写守卫裁决），
 * 实库终值经 repos 回读断言。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { createReaderUndoWorld, type ReaderUndoWorld } from '../../utils/reader-undo-real-world'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn()
}))
const apiStub = makeApiStub({
  reader: {},
  notes: { get: mocks.notesGet, save: mocks.notesSave }
})

import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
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

// [W12-E2 02b] comment 普通写唯一路由=topic 正向：world 库直连真桥（w4 夹具同构
// ——真实 W1 协调器＋reader adapter 挂 world.repos；七方法桥）；undo/redo 反向写
// 仍=strict update（world.updateAnnotation 运输层承载，写序由 committed 记录）
let worldBridgeUp = false
function installWorldTopicBridge(workspaceId: string): number[] {
  const adapter = createReaderTopicAdapter({ repos: world.repos, currentWorkspaceId: () => workspaceId })
  const coord = createTopicHistoryCoordinator({
    processEpoch: 'u2-closure-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T,>(fn: () => T): T => world.repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(world.repos)
  })
  const gen = coord.newSession(workspaceId).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（正向写 prepare 冻结同一现值）
  installFixtureFolder(workspaceId, gen)
  const submitIds: number[] = []
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId, acknowledgedRequestId: coord.getAcknowledgedRequestId(gen)!, snapshot: topicHistorySnapshotSchema.parse(coord.getSnapshot(gen)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      submitIds.push(req.request.requestId)
      const data = topicHistoryResponseSchema.parse(await coord.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coord.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coord.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({ ok: true as const, data: topicHistoryCancelResSchema.parse(coord.cancelRequest(req.generation, req.request)) }),
    scopeBoundary: async () => { throw new Error('u2-closure 桥不触 scopeBoundary') },
    onEvicted: () => () => undefined
  }
  installNoteTopicBridgeFromAssembly()
  worldBridgeUp = true
  return submitIds
}
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import {
  clearReaderOpHistory,
  openReaderOpHistory
} from '../../../src/renderer/features/reader/state/annotation-undo'
import { canRedoText, canUndoText, clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const P = 'p-u2-closure'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const TARGET: { paperId: string; kind: 'annotation-comment'; annotationId: string } = {
  paperId: P, kind: 'annotation-comment', annotationId: ''
}

let world: ReaderUndoWorld
let A: Annotation // 实库预置行（服务端 id/时间戳；store/弹层/操作项同源 spread）
let forwardSubmits: number[] = [] // topic 正向写到达表（普通写唯一路由观察点）

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-u2')
  world = createReaderUndoWorld(P, 'ws-u2')
  A = world.seedAnnotation({
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'U2 引文',
    prefixText: '前',
    suffixText: '后',
    startOffset: 1,
    endOffset: 10,
    rects: [RECT],
    comment: 'A'
  })
  TARGET.annotationId = A.id
  ;(apiStub.reader as { updateAnnotation: unknown }).updateAnnotation = (req: Parameters<ReaderUndoWorld['updateAnnotation']>[0]) =>
    world.updateAnnotation(req)
  forwardSubmits = installWorldTopicBridge('ws-u2')
  openReaderOpHistory(P)
  useReaderStore.setState({
    tabs: { [P]: makeTab(P, { annotations: [A], instanceId: 'tab-u2-closure' }) },
    order: [P],
    activeId: P
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <AnnotationPopups
        menu={null}
        editing={{ annotation: A, rect: RECT }}
        busy={false}
        setMenu={vi.fn()}
        setEditing={vi.fn()}
        setBusy={vi.fn()}
        onChanged={vi.fn()}
      />
    )
  })
})

let root: Root | null = null
let host: HTMLDivElement | null = null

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
  clearReaderOpHistory(P)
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

/** textarea 输入（native setter + input 事件） */
function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function textarea(): HTMLTextAreaElement {
  return host!.querySelector('textarea') as HTMLTextAreaElement
}

async function idle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
  })
}

const revision = (): number => useReaderStore.getState().tabs[P]?.editRevision ?? 0

// ── U2 主例（W12-E2 02b：U4 操作栈退役——批注编辑不入操作栈，可撤面=文本层；
// 深链撤重与二次定稿收口经文本层等强迁移）──
it('保存→undo→再次定稿：U 清、文本 redo 清而可撤仍在、实库写序 B→C→B→A 零重复写', async () => {
  // 写 B（空闲落库=topic 正向）→显式保存干净收口→输入 C 落库→undo C→B（strict
  // update 反向写）→二次定稿清 redo→三次 undo 走通 B→A（深链身份不串）
  typeInto(textarea(), 'B')
  await idle()
  // [W12-E2 02b] 正向写=topic（真实库行落值）；committed 只记 strict update 面
  // （undo/redo 反向写）——写序断言=DB 实值＋到达计数，旧普通写零调用
  expect(forwardSubmits).toHaveLength(1)
  expect(world.rowComment(A.id)).toBe('B')
  expect(world.committed).toEqual([])
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(world.committed).toEqual([])
  typeInto(textarea(), 'C')
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(forwardSubmits).toHaveLength(2)
  expect(world.rowComment(A.id)).toBe('C')
  expect(world.committed).toEqual([])
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  expect(canRedoText(TARGET)).toBe(false)
  // 成功 undo C→B（编辑器撤销钮=textarea Ctrl+Z 同一控制器入口）：U=1、修订增加、
  // 文本 redo 出现（二次定稿清的对象确实非空）
  const revAfterFinalize = revision()
  const undoBtn = host!.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-undo"]')!
  await act(async () => {
    undoBtn.click()
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })
  expect(world.committed).toEqual(['B']) // 反向写序（undo C→B 经 strict update）
  expect(world.rowComment(A.id)).toBe('B') // 实库终值（真实条件写守卫裁决）
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)
  expect(revision()).toBe(revAfterFinalize + 1)
  expect(canRedoText(TARGET)).toBe(true)
  expect(canUndoText(TARGET)).toBe(true)
  // 二次 finalizeTab：U=0、文本 redo 清、可撤仍在；真实 DB=B、UI=B、零重复写
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(world.committed).toEqual(['B'])
  expect(world.rowComment(A.id)).toBe('B')
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  expect(canRedoText(TARGET)).toBe(false)
  expect(canUndoText(TARGET)).toBe(true)
  expect(textarea().value).toBe('B')
  // 可撤仍在：第三次 undo 走通（B→A）
  await act(async () => {
    undoBtn.click()
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })
  expect(world.committed).toEqual(['B', 'A']) // 反向写序 B（undo C）→A（undo B）
  expect(world.rowComment(A.id)).toBe('A')
  expect(canUndoText(TARGET)).toBe(false)
})

// ── U2 文本层分格：undo 后文本 redo 非空，二次定稿清文本 redo、保留文本 undo ──
it('文本层分格：undo 后文本 redo 非空，再次定稿清文本 redo、保留文本 undo 且零重复写', async () => {
  typeInto(textarea(), 'B')
  await idle()
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  typeInto(textarea(), 'C')
  await idle()
  expect(forwardSubmits).toHaveLength(2)
  expect(world.rowComment(A.id)).toBe('C')
  expect(world.committed).toEqual([])
  expect(canRedoText(TARGET)).toBe(false)
  // 文本 undo（编辑器撤销钮=textarea Ctrl+Z 同一控制器入口）
  const undoBtn = host!.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-undo"]')!
  await act(async () => {
    undoBtn.click()
    await vi.advanceTimersByTimeAsync(0)
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })
  expect(world.committed).toEqual(['B']) // 反向写序（undo C→B 经 strict update）
  expect(world.rowComment(A.id)).toBe('B')
  expect(canRedoText(TARGET)).toBe(true) // 二次定稿前文本 redo 确实非空
  expect(canUndoText(TARGET)).toBe(true)
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(true)
  // 二次定稿：文本 redo 清、文本 undo 保留、U 清、零重复写、UI=DB=B
  await act(async () => {
    await expect(finalizeTab(P)).resolves.toBe(true)
  })
  expect(canRedoText(TARGET)).toBe(false)
  expect(canUndoText(TARGET)).toBe(true)
  expect(world.committed).toEqual(['B'])
  expect(world.rowComment(A.id)).toBe('B')
  expect(useReaderStore.getState().tabs[P]?.unfinalized).toBe(false)
  expect(textarea().value).toBe('B')
})
