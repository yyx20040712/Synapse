/**
 * Task 5 / B 私有测试世界（非测试件）：同篇离体批注失败与主动保存。
 *
 * 真实组件/链路：真实 AnnotationPopups（编辑器挂载、卸载收口、局部 undo）、真实
 * ReaderToolbarCommands（工具栏保存钮）、真实 W1 协调器 + reader 适配器 + 内存
 * SQLite（夹具单源=w4-isolation-fixture）。故障由实库标注行缺席造成的真实条件写拒绝
 * （conditional-write-conflict，原身份回插恢复）与提交桥丢断旋钮（隔离诊断）控制；
 * api.reader.updateAnnotation 挂真实 createReaderService（局部文本逆写经严格条件写）。
 * 提交桥观测记录每个请求的到达、真实终态与原因字段。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import type { ReaderUpdateRequest } from '../../utils/reader-undo-real-world'
import { coordinator, db, generation, repos, setupW4IsolationFixture, teardownW4IsolationFixture } from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import { createReaderService } from '../../../src/main/services/reader.service'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { ReaderToolbarCommands } from '../../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { finalizeInFlight } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { canRedoText, canUndoText, clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { clearStack } from '../../../src/renderer/features/reader/state/annotation-undo'
import { hasAnnotationDraft, hasPendingAnnotationDrafts, peekAnnotationDraft, takeAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { detachedDraftFailures, releaseAnnotationDraftRetries } from '../../../src/renderer/features/reader/interact/annotation-draft-retry'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { resetWriteRoundsForTests } from '../../../src/renderer/shared/history/write-round'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { hasUnsettledTopicFinalizeIntents, resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'

export const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

const workspaceRef = { current: 'default' }
const readerUpdate = vi.fn(async (req: ReaderUpdateRequest) => {
  const service = createReaderService({ repos, currentWorkspaceId: () => workspaceRef.current })
  try {
    const data = await service.updateAnnotation(req)
    return { ok: true as const, data }
  } catch (error) {
    const failure = error as { code?: string; reason?: string; message?: string }
    return {
      ok: false as const,
      error: {
        code: failure.code ?? 'DB_ERROR',
        ...(failure.reason === undefined ? {} : { reason: failure.reason }),
        message: failure.message ?? '写失败'
      }
    }
  }
})
const notesGet = vi.fn(async () => ({ ok: true as const, data: null }))
const notesSave = vi.fn(async () => ({ ok: true as const, data: { ok: true as const } }))
makeApiStub({
  reader: { updateAnnotation: readerUpdate },
  notes: { get: notesGet, save: notesSave }
})

export interface CommentSaveHit {
  requestId: number
  annotationId: string
  comment: string
  unitId: string
}

export interface SubmitCall {
  requestId: number
  command: string
  annotationId: string
  comment: string
  transport: 'delivered' | 'before-main-drop' | 'after-main-drop'
  reply: string
  reason: string | null
}

export interface DetachedFailureView {
  annotationId: string
  comment: string
  reason: string | null
}

export interface HistoryView {
  version: number
  pastIds: string[]
  futureIds: string[]
  pastCommands: string[]
  futureCommands: string[]
  acknowledged: number
}

export interface DetachedSaveWorld {
  readonly log: {
    submitIds: number[]
    commands: string[]
    commentSaves: CommentSaveHit[]
    sent: SubmitCall[]
    settled: number
  }
  insertAnnotation(paperId: string, comment?: string): Annotation
  seedTabs(entries: Array<{ paperId: string; annotations: Annotation[]; instanceId: string }>, activeId: string): void
  activate(paperId: string): void
  edit(annotation: Annotation | null): void
  type(text: string): void
  idle(): Promise<void>
  drain(turns?: number): Promise<void>
  until(check: () => boolean, maxTurns?: number): Promise<void>
  clickUndo(): Promise<void>
  saveClick(): Promise<void>
  pressCtrlS(): Promise<void>
  setFaults(next: { beforeMain?: number; afterMain?: number; annotationId?: string | null }): void
  rowComment(id: string): string | null
  removeRow(id: string): boolean
  restoreRow(row: Annotation): void
  storeComment(paperId: string, annotationId: string): string | null
  tab(paperId: string): { dirty: boolean | undefined; unfinalized: boolean | undefined; editRevision: number }
  draft(annotationId: string): { comment: string; failed: boolean } | null
  hasDraft(annotationId: string): boolean
  hasPendingDrafts(): boolean
  failures(paperId: string): DetachedFailureView[]
  canRedo(paperId: string, annotationId: string): boolean
  canUndo(paperId: string, annotationId: string): boolean
  history(): HistoryView
  unsettledIntents(): boolean
  rendererVersion(): number
  sqlWrites(annotationId?: string): number
  toastMessages(): string[]
  clearToast(): void
  textareaValue(): string
  savedFlagText(): string
  dispose(): Promise<void>
}

function responseField(result: unknown, field: 'status' | 'reason'): string | null {
  if (typeof result !== 'object' || result === null) return null
  const data = (result as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return null
  const value = (data as { status?: unknown; reason?: unknown })[field]
  return typeof value === 'string' ? value : null
}

export function beginDetachedSaveWorld(): DetachedSaveWorld {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  workspaceRef.current = 'default'
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  toastSpy.mockClear()

  const submitIds: number[] = []
  const commands: string[] = []
  const commentSaves: CommentSaveHit[] = []
  const sent: SubmitCall[] = []
  const log = { submitIds, commands, commentSaves, sent, settled: 0 }
  const faults: { beforeMain: number; afterMain: number; annotationId: string | null } = {
    beforeMain: 0,
    afterMain: 0,
    annotationId: null
  }
  setupW4IsolationFixture({
    bindReaderEntry: bindHistoryReader,
    workspaceRef,
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => null,
    failRequestIds: () => new Set<number>()
  })
  db.exec('CREATE TEMP TABLE t5_comment_writes (annotation_id TEXT, comment TEXT)')
  db.exec(`CREATE TEMP TRIGGER t5_comment_write AFTER UPDATE OF comment ON annotations
    BEGIN INSERT INTO t5_comment_writes VALUES (NEW.id, NEW.comment); END`)

  const bridge = window.apiHistoryIsolation!
  const realSubmit = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const body = req.request as {
      requestId: number
      unit?: {
        command?: string
        unitId?: string
        forward?: { annotationId?: unknown; after?: { comment?: unknown } }
      }
      direction?: unknown
      reconcile?: unknown
    }
    const unit = body.unit
    const command = typeof unit?.command === 'string'
      ? unit.command
      : body.direction !== undefined ? 'reverse' : body.reconcile !== undefined ? 'reconcile' : 'other'
    const annotationId = typeof unit?.forward?.annotationId === 'string' ? unit.forward.annotationId : ''
    const comment = typeof unit?.forward?.after?.comment === 'string' ? unit.forward.after.comment : ''
    const isComment = command === 'annotation-comment-save'
    submitIds.push(body.requestId)
    commands.push(command)
    if (isComment) {
      commentSaves.push({ requestId: body.requestId, annotationId, comment, unitId: unit?.unitId ?? '' })
    }
    const call: SubmitCall = {
      requestId: body.requestId,
      command,
      annotationId,
      comment,
      transport: 'delivered',
      reply: 'unknown',
      reason: null
    }
    sent.push(call)
    const faulted = isComment && (faults.annotationId === null || faults.annotationId === annotationId)
    if (faulted && faults.beforeMain > 0) {
      faults.beforeMain -= 1
      call.transport = 'before-main-drop'
      call.reply = 'not-delivered'
      log.settled += 1
      throw new Error('t5-before-main-drop')
    }
    let result: Awaited<ReturnType<typeof realSubmit>>
    try {
      result = await realSubmit(req)
    } catch (error) {
      log.settled += 1
      throw error
    }
    call.reply = responseField(result, 'status') ?? 'unknown'
    call.reason = responseField(result, 'reason')
    if (faulted && faults.afterMain > 0) {
      faults.afterMain -= 1
      call.transport = 'after-main-drop'
      log.settled += 1
      throw new Error('t5-after-main-drop')
    }
    log.settled += 1
    return result
  }
  readerUpdate.mockClear()

  const toolbarHost = document.createElement('div')
  const popupHost = document.createElement('div')
  document.body.append(toolbarHost, popupHost)
  const toolbarRoot: Root = createRoot(toolbarHost)
  const popupRoot: Root = createRoot(popupHost)
  const noop = (): void => undefined
  act(() => {
    toolbarRoot.render(<ReaderToolbarCommands />)
  })
  const renderPopup = (annotation: Annotation | null): void => {
    act(() => {
      popupRoot.render(
        <AnnotationPopups
          menu={null}
          editing={annotation === null ? null : { annotation, rect: RECT }}
          busy={false}
          setMenu={noop}
          setEditing={noop}
          setBusy={noop}
          onChanged={noop}
        />
      )
    })
  }
  renderPopup(null)

  const createdAnnotationIds: string[] = []
  const textarea = (): HTMLTextAreaElement => {
    const el = popupHost.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注内容"]')
    if (el === null) throw new Error('批注编辑器不在场')
    return el
  }
  const drain = async (turns = 200): Promise<void> => {
    await act(async () => {
      for (let i = 0; i < turns; i += 1) await Promise.resolve()
    })
  }
  const until = async (check: () => boolean, maxTurns = 5000): Promise<void> => {
    if (check()) return
    await act(async () => {
      for (let i = 0; i < maxTurns && !check(); i += 1) await Promise.resolve()
    })
    if (!check()) throw new Error('world.until 超时')
  }
  const targetKey = (paperId: string, annotationId: string) =>
    ({ paperId, kind: 'annotation-comment', annotationId } as const)
  const sqlWrites = (annotationId?: string): number => {
    const row = annotationId === undefined
      ? db.prepare('SELECT COUNT(*) AS n FROM t5_comment_writes').get()
      : db.prepare('SELECT COUNT(*) AS n FROM t5_comment_writes WHERE annotation_id = ?').get(annotationId)
    return (row as { n: number }).n
  }
  const toastMessages = (): string[] => {
    const messages: string[] = []
    for (const call of toastSpy.mock.calls) {
      const first: unknown = call[0]
      if (typeof first === 'string') messages.push(first)
    }
    return messages
  }

  const world: DetachedSaveWorld = {
    log,
    insertAnnotation(paperId, comment = '') {
      if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
      const row = repos.annotations.insert(paperId, {
        page: 0,
        kind: 'highlight',
        color: 'yellow',
        quoteText: '被标注的引文内容',
        prefixText: '',
        suffixText: '',
        startOffset: 0,
        endOffset: 1,
        rects: [RECT],
        comment
      })
      createdAnnotationIds.push(row.id)
      return row
    },
    seedTabs(entries, activeId) {
      const tabs: Record<string, ReturnType<typeof makeTab>> = {}
      for (const entry of entries) {
        tabs[entry.paperId] = makeTab(entry.paperId, {
          folderId: '__main__',
          annotations: entry.annotations,
          instanceId: entry.instanceId
        })
      }
      act(() => {
        useReaderStore.setState({ tabs, order: entries.map((entry) => entry.paperId), activeId })
      })
    },
    activate(paperId) {
      act(() => {
        useReaderStore.getState().activateTab(paperId)
      })
    },
    edit(annotation) {
      renderPopup(annotation)
    },
    type(text) {
      const el = textarea()
      act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
        setter?.call(el, text)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    async idle() {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
        for (let i = 0; i < 240; i += 1) await Promise.resolve()
      })
    },
    drain,
    until,
    async clickUndo() {
      const button = popupHost.querySelector<HTMLButtonElement>('[data-testid="annotation-editor-undo"]')
      if (button === null || button.disabled) throw new Error('批注编辑器撤销钮不可用')
      act(() => {
        button.click()
      })
      await drain(160)
    },
    async saveClick() {
      const button = toolbarHost.querySelector<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
      if (button === null) throw new Error('工具栏保存钮不在场')
      if (button.disabled) throw new Error('工具栏保存钮禁用')
      const active = useReaderStore.getState().activeId
      if (active === null) throw new Error('无活动 tab')
      act(() => {
        button.click()
      })
      await until(() => !finalizeInFlight(active))
      await drain(160)
    },
    async pressCtrlS() {
      const el = textarea()
      const active = useReaderStore.getState().activeId
      if (active === null) throw new Error('无活动 tab')
      act(() => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
      })
      await until(() => !finalizeInFlight(active))
      await drain(160)
    },
    setFaults(next) {
      if (next.beforeMain !== undefined) faults.beforeMain = next.beforeMain
      if (next.afterMain !== undefined) faults.afterMain = next.afterMain
      if (next.annotationId !== undefined) faults.annotationId = next.annotationId
    },
    rowComment(id) {
      return repos.annotations.findById(id)?.comment ?? null
    },
    removeRow(id) {
      return repos.annotations.delete(id)
    },
    restoreRow(row) {
      db.prepare(
        'INSERT INTO annotations (id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text, start_offset, end_offset, rects_json, sort_key, comment, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        row.id, row.paperId, row.page, row.kind, row.color, row.quoteText, row.prefixText,
        row.suffixText, row.startOffset, row.endOffset, JSON.stringify(row.rects),
        `${row.page}:${String(row.startOffset).padStart(8, '0')}`, row.comment, row.createdAt, row.updatedAt
      )
    },
    storeComment(paperId, annotationId) {
      return useReaderStore.getState().tabs[paperId]?.annotations.find((item) => item.id === annotationId)?.comment ?? null
    },
    tab(paperId) {
      const tab = useReaderStore.getState().tabs[paperId]
      return {
        dirty: tab?.dirty,
        unfinalized: tab?.unfinalized,
        editRevision: tab?.editRevision ?? 0
      }
    },
    draft(annotationId) {
      return peekAnnotationDraft(annotationId)
    },
    hasDraft(annotationId) {
      return hasAnnotationDraft(annotationId)
    },
    hasPendingDrafts() {
      return hasPendingAnnotationDrafts()
    },
    failures(paperId) {
      return detachedDraftFailures(paperId, () => null).map((failure) => ({
        annotationId: failure.key.annotationId,
        comment: failure.comment,
        reason: failure.reason
      }))
    },
    canRedo(paperId, annotationId) {
      return canRedoText(targetKey(paperId, annotationId))
    },
    canUndo(paperId, annotationId) {
      return canUndoText(targetKey(paperId, annotationId))
    },
    history() {
      const snapshot = coordinator.getSnapshot(generation)
      return {
        version: snapshot.version,
        pastIds: snapshot.past.map((unit) => unit.unitId),
        futureIds: snapshot.future.map((unit) => unit.unitId),
        pastCommands: snapshot.past.map((unit) => unit.command),
        futureCommands: snapshot.future.map((unit) => unit.command),
        acknowledged: coordinator.getAcknowledgedRequestId(generation) ?? 0
      }
    },
    unsettledIntents() {
      return hasUnsettledTopicFinalizeIntents()
    },
    rendererVersion() {
      return peekTopicHistorySession()?.projection.snapshot?.version ?? -1
    },
    sqlWrites,
    toastMessages,
    clearToast() {
      toastSpy.mockClear()
    },
    textareaValue() {
      return popupHost.querySelector<HTMLTextAreaElement>('textarea[aria-label="批注内容"]')?.value ?? ''
    },
    savedFlagText() {
      return popupHost.querySelector('[data-testid="annotation-saved-flag"]')?.textContent ?? ''
    },
    async dispose() {
      act(() => {
        popupRoot.unmount()
        toolbarRoot.unmount()
      })
      toolbarHost.remove()
      popupHost.remove()
      await drain(160)
      for (const id of createdAnnotationIds) takeAnnotationDraft(id)
      releaseAnnotationDraftRetries()
      resetReaderReverseForTests()
      resetGlobalHistorySurfaceForTests()
      resetGlobalHistoryCommandForTests()
      resetWriteRoundsForTests()
      resetTopicFinalizeIntentsForTests()
      setQuitClosing(false)
      clearAllTextHistory()
      for (const id of useReaderStore.getState().order) clearStack(id)
      resetTabLanes()
      useNotesStore.getState().resetEditStateForTests()
      useReaderStore.setState({ tabs: {}, order: [], activeId: null })
      vi.clearAllTimers()
      vi.useRealTimers()
      teardownW4IsolationFixture()
    }
  }
  return world
}
