/**
 * [F-NOTESRAW-01] 总评裸预写三套测试共用真实世界：真实 ReaderNotesPanel＋stores＋
 * lane＋内存库＋生产 service。运输包装只记事件、计并发、扣门闩——成功行全部来自
 * 真实服务；事件读数与异步门闩在 reader-note-raw-gates（本件只装 service/DB/挂载）。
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

export interface RawWorldOpts {
  mocks: { notesGet: Mock; notesSave: Mock; updateAnnotation: Mock }
  paperId: string
  workspaceId: string
  mode: 'off' | 'reader'
  /** true=种已落库批注并把 comment-edit 压上操作栈顶（默认 false） */
  withAnnoStack?: boolean
}

export interface RawWorld {
  P: string
  repos: ReturnType<typeof createRepos>
  events: Array<{ phase: string; call: string; text: string }>
  peak(): number
  /** kind=commit/receipt 扣 notes.save 的提交/回包；reverse 扣批注逆写回包 */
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
  /** 注入下一次 notes.save 真实拒绝（前缀命中；事件账照记；hold=扣住失败回执再放行） */
  failNextNoteSave(prefix: string, hold?: Deferred): void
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
  const repos = createRepos(db)
  const notes = createNotesService({ repos, currentWorkspaceId: () => o.workspaceId })
  const reader = createReaderService({ repos, currentWorkspaceId: () => o.workspaceId })
  let annoAfter: Annotation | null = null
  let annoId = ''
  if (o.withAnnoStack === true) {
    const row0 = await reader.saveAnnotation({ paperId: P, annotation: toOperationInput(makeAnnotation('old')) })
    annoAfter = await reader.updateAnnotation({ annotation: { ...row0, comment: 'new' } })
    annoId = annoAfter.id
  }

  const events: RawWorld['events'] = []
  const commitHolds = new Map<string, Deferred>(); const receiptHolds = new Map<string, Deferred>()
  const live = new Set<Deferred>(); const reverseBox: { current: Deferred | undefined } = { current: undefined }
  const failBox: { current: { prefix: string; hold?: Deferred } | null } = { current: null }
  let inFlight = 0; let peak = 0
  // 运输包装：只记事件、计并发、扣门闩；成功行全部来自真实服务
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

  // 每例重置（stores/lane/双栈/权威账/编辑元数据）
  vi.clearAllMocks()
  resetNoteAuthorityForTests()
  useNotesStore.getState().resetEditStateForTests()
  resetTabLanes(); clearAllTextHistory(); resetReaderTextSharedHistoryForTests(); clearStack(P)
  useReaderStore.setState({
    tabs: { [P]: makeTab(P, { annotations: annoAfter === null ? [] : [annoAfter] }) },
    order: [P],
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
      resetReaderHistoryBackendForTests()
      db.close()
    }
  }
  return world
}
