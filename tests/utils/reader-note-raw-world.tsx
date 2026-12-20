/**
 * [F-NOTESRAW-01] 总评裸预写三套测试共用真实世界：真实 ReaderNotesPanel＋stores＋
 * lane＋内存库＋生产 service。[W12-E2 02b 迁移] 正向/裸预写唯一路由=topic：世界
 * 加装真桥（createTopicHistoryCoordinator＋createReaderTopicAdapter 套世界自持
 * db/repos＋七方法桥＋业务装配——w4 夹具结构）；事件账新增 topic 相位
 * request/committed/receipt（call='topic.submit(paper-note-save)'、text=contentMd）；
 * notes.save 事件账只承载局部逆写（文本层反向写 strict notes.save）。运输包装只
 * 记事件、计并发、扣门闩——成功行全部来自真实服务；同号核账重发去重（request 相位
 * 与失败注入按 requestId 判首达——模式 22）。事件读数与异步门闩在
 * reader-note-raw-gates（本件只装 service/DB/挂载/桥）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi, type Mock } from 'vitest'
import { makeAnnotation, makeTab } from './factories'
import { seedPaper } from './lineage-history-db'
import { createTestDb } from './fixtures'
import { deferred, releaseLiveBlockers, type Deferred } from './reader-note-raw-gates'
import { createNotesService } from '../../src/main/services/notes.service'
import { createReaderService } from '../../src/main/services/reader.service'
import { createRepos } from '../../src/main/db/repos'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=renderer-fixture-folder——严格四字段比较＋live 仓储）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from './renderer-fixture-folder'
import { createReaderTopicAdapter } from '../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema,
  type TopicHistorySubmitRequest
} from '../../src/shared/history/topic-isolation-surface'
import type { Result } from '../../src/shared/app-error'
import type { TopicHistorySubmitResponseData } from '../../src/renderer/shared/history/topic-history-client'
import { installNoteTopicBridgeFromAssembly, resetNoteTopicBridgeForTests } from '../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { resetTopicHistoryClientForTests } from '../../src/renderer/shared/history/topic-history-client'
import { resetNoteTopicWriteForTests } from '../../src/renderer/features/notes/notes-topic-write'
import { ReaderNotesPanel } from '../../src/renderer/features/reader/panels/ReaderNotesPanel'
import { useReaderStore } from '../../src/renderer/features/reader/state/reader.store'
import { useNotesStore, type NoteDraft } from '../../src/renderer/features/notes/notes.store'
import { clearStack, openReaderOpHistory, pushUndo, toOperationInput } from '../../src/renderer/features/reader/state/annotation-undo'
import { clearAllTextHistory } from '../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../src/renderer/features/reader/state/reader-text-shared-history'
import { resetNoteAuthorityForTests } from '../../src/renderer/features/notes/notes-authority'
import { laneDepth, resetTabLanes } from '../../src/renderer/shared/tab-write-lane'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../src/renderer/shared/history/reader-history-backend'
import type { Annotation } from '../../src/shared/models/annotation'
import type { SqliteDb } from '../../src/main/db/connection'
// act 异步等待依赖该环境标志（op-history-notes-host 先例——缺失时 act 不等回调即返回）
;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

export { blockLane, deferred, evCount, evOrder, until, type Deferred } from './reader-note-raw-gates'

/** [02b] topic 正向写事件账 call 名（evOrder 渲染 `${call}(${text})`） */
export const TOPIC_NOTE_CALL = 'topic.submit(paper-note-save)'

export interface RawWorldOpts {
  mocks: { notesGet: Mock; notesSave: Mock; updateAnnotation: Mock }
  paperId: string
  workspaceId: string
  mode: 'off' | 'reader'
  /** true=种已落库批注并把 comment-edit 压上操作栈顶（默认 false） */
  withAnnoStack?: boolean
  /** [flw-C 先读后写] 附加篇（换篇格用）：各自种库并按 makeTab 入 tabs/order 尾部；
   *  activeId 仍=paperId。只扩容量，既有调用面行为零变化 */
  extraPapers?: string[]
}

/** [02b] topic 正向写请求载荷（request 相位首达记录；同号重发不重复计） */
export interface TopicPayloadReadout {
  requestId: number
  contentMd: string
  expectedRowContent: string | null
}

export interface RawWorld {
  P: string
  repos: ReturnType<typeof createRepos>
  events: Array<{ phase: string; call: string; text: string }>
  peak(): number
  /** kind=commit/receipt 扣笔记物理写（topic 正向或 notes.save 局部逆写，按内容匹配）；
   *  reverse 扣批注逆写回包 */
  hold(kind: 'commit' | 'receipt' | 'reverse', content?: string): Deferred
  dbNote(): string | null
  dbAnno(): string | null
  draft(): NoteDraft | null
  laneDepth(): number
  mount(): void
  unmount(): void
  body(): HTMLTextAreaElement
  typeInto(text: string): void
  press(init: KeyboardEventInit): boolean
  /** 注入下一次笔记物理写真实拒绝（前缀命中；事件账照记；同号重试同败=真失败；
   *  hold=扣住失败回执再放行） */
  failNextNoteSave(prefix: string, hold?: Deferred): void
  /** topic 正向写载荷读数（expectedRow 基线链断言用） */
  topicPayloads(): TopicPayloadReadout[]
  /** 推进假时钟（默认 0=只冲微任务；IDLE_FLUSH_MS=一个空闲周期） */
  tick(ms?: number): Promise<void>
  undoOp(): Promise<boolean>
  dispose(): Promise<void>
}

export async function openRawWorld(o: RawWorldOpts): Promise<RawWorld> {
  const P = o.paperId
  configureReaderHistoryBackend(o.mode)
  setReaderHistoryWorkspaceId(o.workspaceId)
  const db: SqliteDb = createTestDb()
  seedPaper(db, P)
  for (const extraPaper of o.extraPapers ?? []) seedPaper(db, extraPaper)
  const repos = createRepos(db)
  const notes = createNotesService({ repos, currentWorkspaceId: () => o.workspaceId })
  const reader = createReaderService({ repos, currentWorkspaceId: () => o.workspaceId })
  // [02b] 世界自持真桥：coordinator＋reader adapter 同库（正向写落本世界 db）
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => o.workspaceId })
  const coord = createTopicHistoryCoordinator({
    processEpoch: 'note-raw-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(repos)
  })
  const generation = coord.newSession(o.workspaceId).sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（正向/裸预写 prepare 冻结同一现值）
  installFixtureFolder(o.workspaceId, generation)
  let annoAfter: Annotation | null = null
  let annoId = ''
  if (o.withAnnoStack === true) {
    // 条件写（T6.3 A2）：创建声明操作身份缺行（同 renderer create 口径），更新携实行
    const opAnno = makeAnnotation('old')
    const row0 = await reader.saveAnnotation({
      paperId: P,
      annotation: toOperationInput(opAnno),
      expected: { workspaceId: o.workspaceId, paperId: P, annotationId: opAnno.id, row: null }
    })
    annoAfter = await reader.updateAnnotation({
      annotation: { ...row0, comment: 'new' },
      expected: { workspaceId: o.workspaceId, paperId: P, annotationId: row0.id, row: row0 }
    })
    annoId = annoAfter.id
  }

  const events: RawWorld['events'] = []
  const topicPayloads: TopicPayloadReadout[] = []
  const commitHolds = new Map<string, Deferred>(); const receiptHolds = new Map<string, Deferred>()
  const live = new Set<Deferred>(); const reverseBox: { current: Deferred | undefined } = { current: undefined }
  const failBox: { current: { prefix: string; hold?: Deferred } | null } = { current: null }
  const failedRequestIds = new Set<number>(); const seenTopicRequestIds = new Set<number>()
  let inFlight = 0; let peak = 0
  // 局部逆写运输包装（notes.save=文本层反向写；reader.updateAnnotation=操作层逆写）：
  // 只记事件、计并发、扣门闩；成功行全部来自真实服务
  const wrap = (call: string, real: (req: never) => Promise<unknown>, isNote: boolean) =>
    async (request: never): Promise<unknown> => {
      const text = isNote
        ? String((request as { contentMd?: string }).contentMd)
        : String((request as { annotation?: { comment?: unknown } }).annotation?.comment ?? '')
      inFlight += 1
      peak = Math.max(peak, inFlight)
      events.push({ phase: 'request', call, text })
      try {
        if (isNote && failBox.current !== null && text.startsWith(failBox.current.prefix)) {
          const held = failBox.current
          failBox.current = null
          events.push({ phase: 'failed', call, text: `${text}:DB_ERROR/HISTORY_STALE` })
          if (held.hold !== undefined) await held.hold.promise
          return { ok: false as const, error: { code: 'DB_ERROR', reason: 'HISTORY_STALE', message: '条件写冲突，保存失败' } }
        }
        const commitHold = commitHolds.get(text)
        if (commitHold !== undefined) { commitHolds.delete(text); await commitHold.promise }
        const data = await real(request)
        events.push({ phase: 'committed', call, text })
        const receipt = isNote ? receiptHolds.get(text) : reverseBox.current
        if (receipt !== undefined) {
          if (isNote) receiptHolds.delete(text); else reverseBox.current = undefined
          await receipt.promise
        }
        events.push({ phase: 'receipt', call, text })
        return { ok: true as const, data }
      } catch (error) {
        const failure = error as { code?: string; reason?: string; message?: string }
        events.push({ phase: 'failed', call, text: `${text}:${failure.code ?? '?'}/${failure.reason ?? '-'}` })
        return { ok: false as const, error: { code: failure.code ?? 'DB_ERROR', reason: failure.reason, message: failure.message ?? '写失败' } }
      } finally { inFlight -= 1 }
    }

  // [02b] 七方法桥（submit 经事件包装——request 去重/门闩/失败注入与 notes.save 同旋钮）
  const realSubmit = async (req: TopicHistorySubmitRequest) =>
    topicHistoryResponseSchema.parse(await coord.submit(req.generation, req.request))
  const topicSubmit = async (req: TopicHistorySubmitRequest): Promise<Result<TopicHistorySubmitResponseData>> => {
    if (!('unit' in req.request) || req.request.unit.command !== 'paper-note-save') {
      return { ok: true as const, data: await realSubmit(req) }
    }
    const unit = req.request.unit
    const forward = unit.forward as { contentMd?: string; expectedRow?: { contentMd?: string } | null }
    const text = String(forward.contentMd ?? '')
    const requestId = req.request.requestId
    inFlight += 1
    peak = Math.max(peak, inFlight)
    try {
      if (!seenTopicRequestIds.has(requestId)) {
        seenTopicRequestIds.add(requestId)
        events.push({ phase: 'request', call: 'topic.submit(paper-note-save)', text })
        topicPayloads.push({
          requestId,
          contentMd: text,
          expectedRowContent: forward.expectedRow?.contentMd ?? null
        })
      }
      if (failBox.current !== null && text.startsWith(failBox.current.prefix)) {
        const held = failBox.current
        failBox.current = null
        failedRequestIds.add(requestId)
        events.push({ phase: 'failed', call: 'topic.submit(paper-note-save)', text: `${text}:DB_ERROR/HISTORY_STALE` })
        if (held.hold !== undefined) await held.hold.promise
        return { ok: false as const, error: { code: 'DB_ERROR', reason: 'HISTORY_STALE', message: '条件写冲突，保存失败' } }
      }
      if (failedRequestIds.has(requestId)) {
        // 同号核账重发同败（真实失败——零成功回执）
        return { ok: false as const, error: { code: 'DB_ERROR', reason: 'HISTORY_STALE', message: '条件写冲突，保存失败' } }
      }
      const commitHold = commitHolds.get(text)
      if (commitHold !== undefined) { commitHolds.delete(text); await commitHold.promise }
      const data = await realSubmit(req)
      events.push({ phase: 'committed', call: 'topic.submit(paper-note-save)', text })
      const receiptHold = receiptHolds.get(text)
      if (receiptHold !== undefined) { receiptHolds.delete(text); await receiptHold.promise }
      events.push({ phase: 'receipt', call: 'topic.submit(paper-note-save)', text })
      return { ok: true as const, data }
    } finally { inFlight -= 1 }
  }
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: o.workspaceId, acknowledgedRequestId: coord.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coord.getSnapshot(generation)) } }),
    submit: topicSubmit,
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coord.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coord.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async (req: TopicHistorySubmitRequest) => ({ ok: true as const, data: topicHistoryCancelResSchema.parse(coord.cancelRequest(req.generation, req.request)) }),
    scopeBoundary: async () => { throw new Error('note-raw 世界不触 scopeBoundary') },
    onEvicted: () => () => undefined
  }
  installNoteTopicBridgeFromAssembly()

  // 每例重置（stores/lane/双栈/权威账/编辑元数据）
  vi.clearAllMocks()
  resetNoteAuthorityForTests()
  useNotesStore.getState().resetEditStateForTests()
  resetTabLanes(); clearAllTextHistory(); resetReaderTextSharedHistoryForTests(); clearStack(P)
  useReaderStore.setState({
    tabs: {
      [P]: makeTab(P, { annotations: annoAfter === null ? [] : [annoAfter], instanceId: 'tab-note-raw' }),
      ...Object.fromEntries((o.extraPapers ?? []).map((pid) => [pid, makeTab(pid, { instanceId: `tab-note-raw-${pid}` })]))
    },
    order: [P, ...(o.extraPapers ?? [])],
    activeId: P
  })
  if (o.withAnnoStack === true) {
    openReaderOpHistory(P)
    pushUndo(P, { kind: 'comment-edit', before: { ...annoAfter!, comment: 'old' }, after: annoAfter! })
  }
  o.mocks.notesGet.mockImplementation(async (request: { paperId: string }) => ({ ok: true as const, data: await notes.get(request) }))
  o.mocks.notesSave.mockImplementation(wrap('notes.save', (req) => notes.save(req), true))
  o.mocks.updateAnnotation.mockImplementation(wrap('reader.updateAnnotation', (req) => reader.updateAnnotation(req), false))

  let root: Root | null = null; let host: HTMLDivElement | null = null
  const world: RawWorld = {
    P,
    repos,
    events,
    peak: () => peak,
    hold: (kind, content) => {
      const d = deferred()
      if (kind === 'commit') commitHolds.set(content!, d)
      else if (kind === 'receipt') receiptHolds.set(content!, d)
      else reverseBox.current = d
      live.add(d); return d
    },
    dbNote: () => repos.notes.findByPaper(P)?.contentMd ?? null,
    dbAnno: () => (annoId === '' ? null : repos.annotations.findById(annoId)?.comment ?? null),
    draft: () => useNotesStore.getState().noteByPaper[P] ?? null,
    laneDepth: () => laneDepth(P),
    mount: () => {
      host = document.createElement('div'); document.body.appendChild(host)
      root = createRoot(host)
      act(() => { root?.render(<ReaderNotesPanel annotations={annoAfter === null ? [] : [annoAfter]} onLocate={() => undefined} />) })
    },
    unmount: () => {
      const r = root
      root = null
      act(() => { r?.unmount() })
      host?.remove(); host = null
    },
    body: () => host!.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement,
    typeInto: (text) => {
      const el = world.body()
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      act(() => { setter?.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true })) })
    },
    press: (init) => {
      const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
      act(() => { world.body().dispatchEvent(ev) })
      return ev.defaultPrevented
    },
    failNextNoteSave: (prefix, hold) => { failBox.current = { prefix, hold } },
    topicPayloads: () => topicPayloads,
    tick: async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) },
    undoOp: () => useReaderStore.getState().undo(),
    dispose: async () => {
      for (const d of [...live]) d.release()
      live.clear(); releaseLiveBlockers()
      await world.tick(0)
      world.unmount()
      await world.tick(0)
      clearStack(P); resetTabLanes()
      clearAllTextHistory(); resetReaderTextSharedHistoryForTests()
      useNotesStore.getState().resetEditStateForTests()
      useNotesStore.setState({ noteByPaper: {} })
      resetNoteAuthorityForTests()
      useReaderStore.setState({ tabs: {}, order: [], activeId: null })
      // [02b] 桥/客户端/意图账收口（模块级单例按件 reset——跨格泄漏三查）
      resetNoteTopicBridgeForTests()
      delete window.apiHistoryIsolation
      resetTopicHistoryClientForTests()
      resetNoteTopicWriteForTests()
      resetReaderHistoryBackendForTests()
      // [T6.3-B] 已核 C 随世界拆装复位（初始无夹——不跨题保留默认核实）
      resetFixtureFolder()
      db.close()
    }
  }
  return world
}
