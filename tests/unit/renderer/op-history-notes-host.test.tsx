// @vitest-environment jsdom
/**
 * [B4-A 回炉三 A → 回归] 操作层 history 命令的预 flush × 总评宿主（ReaderNotesPanel）
 * ——批注+总评两宿主覆盖（同一注册点 useTextDraftRegistryBinding；总评的裸写体=
 * notes.store.persistNowRaw）。
 *
 * 覆盖用例，非红绿判别：旧实现经「普通写入链+等 laneDrain」在本序列得到相同写序，
 * 对改动前树与 cut1-no-guard 均绿（仓外 b4a-rework3/22-final-red-vs-prechange.log、
 * 23-final-red-vs-cut1-no-guard.log）。锁定行为：
 * - 起步时待写的总评经裸写体在操作层反向写之前落库（不在反向写之后重写）。
 * [W12-E2 02b 迁移] 总评裸预写唯一路由=topic：世界直连真桥（真实 db＋reader
 * adapter＋七方法桥＋业务装配，workspace=ws-02b-unpin）——裸写观察=桥 submit
 * 包装 push `note:` 标签、操作层反向写仍 strict updateAnnotation 桩 push `anno:`
 * 标签（混合写序单数组）；notes.save 桩=旧口零调用哨兵；库值断言读真实库行。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'
import type { Annotation } from '../../../src/shared/models/annotation'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { installNoteTopicBridgeFromAssembly, resetNoteTopicBridgeForTests } from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=tests/utils/renderer-fixture-folder）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { createTestDb } from '../../utils/fixtures'
import { seedPaper } from '../../utils/lineage-history-db'
import type { SqliteDb } from '../../../src/main/db/connection'

const mocks = vi.hoisted(() => ({ updateAnnotation: vi.fn(), notesGet: vi.fn(), notesSave: vi.fn() }))
makeApiStub({
  reader: { updateAnnotation: mocks.updateAnnotation },
  notes: { get: mocks.notesGet, save: mocks.notesSave }
})

import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { clearStack, pushUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { enqueueTabTask, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { setReaderHistoryWorkspaceId, configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-02b-unpin') // [W12-E1②] 过渡期缺省已改 lineage；本件显式钉住原合约 workspace

const WS = 'ws-02b-unpin'
const P = 'p-op-notes-host'
const A: Annotation = { ...makeAnnotation('a'), id: 'a-op-notes', paperId: P }

let root: Root | null = null
let host: HTMLDivElement | null = null
let realDb: SqliteDb
let worldRepos: Repos

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.updateAnnotation.mockReset()
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  resetTabLanes()
  clearAllTextHistory()
  clearStack(P)
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  // [02b] 世界直连真桥（裸预写/总评正向写落此库；操作层反向写仍 strict 桩）
  realDb = createTestDb()
  seedPaper(realDb, P)
  worldRepos = createRepos(realDb)
  const adapter = createReaderTopicAdapter({ repos: worldRepos, currentWorkspaceId: () => WS })
  const coord = createTopicHistoryCoordinator({
    processEpoch: 'op-notes-host-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T,>(fn: () => T): T => worldRepos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(worldRepos)
  })
  const generation = coord.newSession(WS).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（裸预写/总评正向 prepare 冻结同一现值）
  installFixtureFolder(WS, generation)
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: WS, acknowledgedRequestId: coord.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coord.getSnapshot(generation)) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      const data = topicHistoryResponseSchema.parse(await coord.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coord.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coord.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({ ok: true as const, data: topicHistoryCancelResSchema.parse(coord.cancelRequest(req.generation, req.request)) }),
    scopeBoundary: async () => { throw new Error('op-notes-host 世界不触 scopeBoundary') },
    onEvicted: () => () => undefined
  }
  installNoteTopicBridgeFromAssembly()
  useReaderStore.setState({
    tabs: { [P]: makeTab(P, { annotations: [A], instanceId: 'tab-notes-host' }) },
    order: [P],
    activeId: P
  })
  useNotesStore.setState({ noteByPaper: {} })
  // [02b 模式 26] 权威基线/编辑元数据按格清（跨格泄漏会使裸写 expected 冲突）
  useNotesStore.getState().resetEditStateForTests()
  resetNoteAuthorityForTests()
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
  vi.clearAllTimers()
  vi.useRealTimers()
  resetNoteTopicBridgeForTests()
  delete window.apiHistoryIsolation
  resetTopicHistoryClientForTests()
  resetTabLanes()
  clearAllTextHistory()
  clearStack(P)
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  // [T6.3-B] 已核 C 随世界拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  realDb.close()
})

function body(): HTMLTextAreaElement {
  return host!.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
}

function typeInto(text: string): void {
  const el = body()
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

async function idle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
  })
}

/** 在 act 内等待命令兑现并冲完其后的微任务续体（store apply 等状态更新不落到 act 外） */
async function awaitAct<T>(p: Promise<T>): Promise<T> {
  let out!: T
  await act(async () => {
    out = await p
    for (let i = 0; i < 30; i++) await Promise.resolve()
  })
  return out
}

/** 总评面板世界：库值=真实库（note）＋反向写闭包（anno）；栈顶 E1=comment-edit{before:'old', after:'a'}。
 *  [02b] 正向/裸写观察=桥 submit 包装 push `note:` 标签；notes.save=旧口零调用哨兵。 */
async function mountWorld(): Promise<{ order: string[]; note: () => string; anno: () => string }> {
  const order: string[] = []
  let anno = 'a'
  mocks.notesGet.mockImplementation(async (request: { paperId: string }) => ({
    ok: true as const,
    data: await notesServiceGet(request)
  }))
  const bridge = window.apiHistoryIsolation!
  const realSubmit = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string } } }).unit
    if (unit?.command === 'paper-note-save') order.push(`note:${unit.forward?.contentMd ?? ''}`)
    return realSubmit(req)
  }
  mocks.updateAnnotation.mockImplementation((arg: { annotation: Annotation }) => {
    order.push(`anno:${arg.annotation.comment}`)
    anno = arg.annotation.comment
    return Promise.resolve({ ok: true, data: arg.annotation })
  })
  act(() => {
    root!.render(<ReaderNotesPanel annotations={[A]} onLocate={() => undefined} />)
  })
  await settle()
  expect(body().value).toBe('')
  pushUndo(P, { kind: 'comment-edit', before: { ...A, comment: 'old' }, after: A })
  return { order, note: () => worldRepos.notes.findByPaper(P)?.contentMd ?? '', anno: () => anno }
}

/** notesGet 读面（真实 service 直连——面板载入与 no_change 校验同源） */
async function notesServiceGet(request: { paperId: string }): Promise<unknown> {
  const row = worldRepos.notes.findByPaper(request.paperId)
  return row ?? null
}

function blockLane(): () => void {
  let releaseBlocker!: () => void
  void enqueueTabTask(
    P,
    () =>
      new Promise<void>((r) => {
        releaseBlocker = r
      })
  )
  return () => releaseBlocker()
}

describe('操作层 history 命令的预 flush × 总评宿主（批注+总评两宿主覆盖）', () => {
  it('起步时待写的总评经裸写体先于操作层反向写落库；总评未保存标记随之清除', async () => {
    const w = await mountWorld()
    typeInto('总评-1') // 起步时的待写值（未落库）
    const release = blockLane()
    const undoing = useReaderStore.getState().undo()
    await settle()
    expect(w.order).toEqual([]) // 预 flush 在复合任务体内——尚未轮到
    release()
    expect(await awaitAct(undoing)).toBe(true)
    await settle()
    // 写序=总评裸预 flush → 操作层反向写（总评不在反向写之后重写）
    expect(w.order).toEqual(['note:总评-1', 'anno:old'])
    expect({ note: w.note(), anno: w.anno() }).toEqual({ note: '总评-1', anno: 'old' })
    expect(useNotesStore.getState().noteByPaper[P]).toMatchObject({ contentMd: '总评-1', pending: false })
    await idle()
    expect(w.order).toEqual(['note:总评-1', 'anno:old']) // 空闲信号到达时总评已在库——零补写
  })
})
