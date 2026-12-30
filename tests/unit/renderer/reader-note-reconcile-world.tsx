/**
 * L3b 总评请求核实与定稿轮次的私有测试世界（reader-note-request-reconcile /
 * reader-note-finalize-round 两件共用；非测试件）。
 *
 * 组成（与仓外 L3a 探针同口径）：
 * - 真实总评面板＋真实工具栏保存钮＋真实 W1 协调器＋迁移后的内存 SQLite
 *   （夹具单源=w4-isolation-fixture）。
 * - 故障注入只在提交桥前/后与取消桥上：到达协调器前断（未达）、协调器执行后
 *   丢回执（已提交丢回执）、取消通信断线、插入后中止事务（明确回滚）、扣住提交
 *   （在途）。每类注入都有命中计数，用例须断言命中，不以「结果像」代替。
 * - 物理写用 TEMP 触发器日志计数：与业务写同事务，回滚即消失（JS 计数只证
 *   命中，不计作已提交写）；业务历史取协调器快照。
 * - notes.save 桩按严格整行条件写实现：局部文本逆写经它落库；总评普通写若降级
 *   到它即被调用计数暴露。
 *
 * 只依赖既有导出面（不引用本轮新增模块），使旧实现上同样可以加载并按业务
 * 断言跑红。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  coordinator, db, generation, repos, setupTopicWorld, teardownW4IsolationFixture
} from '../../utils/w4-isolation-fixture'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'
import { ReaderToolbarCommands } from '../../../src/renderer/features/reader/view/ReaderToolbarCommands'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'
import { resetNoteAssociationsForTests } from '../../../src/renderer/features/notes/notes-topic-reconcile'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { clearStack } from '../../../src/renderer/features/reader/state/annotation-undo'
import { hasPendingAnnotationDrafts, takeAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import {
  hasUnsettledTopicFinalizeIntents, resetTopicFinalizeIntentsForTests
} from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeBoundaryForTests } from '../../../src/renderer/shared/history/topic-finalize-boundary'
import {
  resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize, type TopicFinalizeOutcome
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import type { Note } from '../../../src/shared/models/note'

export const notesSave = vi.fn(async (req: { paperId: string; contentMd: string; expected?: { row: Note | null } }) => {
  // 严格整行条件写（指纹 id/paperId/contentMd/createdAt；updatedAt 不参与）
  const current = repos.notes.findByPaper(req.paperId)
  if (req.expected !== undefined) {
    const expectedRow = req.expected.row
    if ((expectedRow === null) !== (current === null)) throw new Error('HISTORY_STALE')
    if (
      current !== null &&
      expectedRow !== null &&
      (current.id !== expectedRow.id ||
        current.paperId !== expectedRow.paperId ||
        current.contentMd !== expectedRow.contentMd ||
        current.createdAt !== expectedRow.createdAt)
    ) {
      throw new Error('HISTORY_STALE')
    }
  }
  return { ok: true as const, data: repos.notes.upsert({ paperId: req.paperId, contentMd: req.contentMd }) }
})
export const notesGet = vi.fn(async ({ paperId }: { paperId: string }) => ({
  ok: true as const, data: repos.notes.findByPaper(paperId)
}))
makeApiStub({ notes: { get: notesGet, save: notesSave } })

/** 故障旋钮：计数=剩余次数（用例逐次解除；recover 即环境恢复）。 */
export interface NoteFaults {
  /** 到达协调器前断（未达） */
  beforeMain: number
  /** 协调器执行后丢回执（已提交丢回执） */
  afterMain: number
  /** 取消通信断线 */
  cancelDown: number
  /** 故障只作用于这些篇（null=全部篇）；用于「他篇不受本篇故障影响」的对照 */
  papers: string[] | null
}

export interface NoteWorldLog {
  /** 每次 paper-note-save 提交到达桥的请求号（含同号重交与复领） */
  noteSubmits: number[]
  /** 全部提交到达桥的请求号（总评、和解、定稿等——确认水位按它核对） */
  sentIds: number[]
  /** 其余提交的命令名（定稿封口=finalize-folder） */
  otherSubmits: string[]
  /** 到达协调器的请求号 */
  mainReceived: number[]
  /** 协调器回执状态序列 */
  replies: string[]
  /** 取消桥返回的终态序列 */
  cancelStatuses: string[]
  blocked: number
  dropped: number
  cancelsDropped: number
  held: number
}

export interface NoteSample {
  text: string
  display: string
  writeState: string | null
  disabled: boolean
  danger: boolean
  pending: boolean | undefined
  saving: boolean | undefined
  failed: boolean | undefined
  draft: string | undefined
  revision: number | undefined
  unfinalized: boolean | undefined
  dbText: string | null
  /** 物理写次数（TEMP 触发器日志；回滚不计） */
  writes: number
  abortHits: number
  version: number
  past: number
  future: number
  history: string
  rendererUnsettled: boolean
  ack: number
  /** 已发出的最大请求号（全部类型；和解与定稿请求同样占号并被确认） */
  maxSent: number
  /** 总评请求的不同请求号个数 */
  distinctSent: number
  residualDrafts: boolean
}

export interface NoteWorld {
  readonly faults: NoteFaults
  readonly log: NoteWorldLog
  /** 首次调用即挂载面板与工具栏；再次调用只增开 tab 并激活。 */
  open(paperId: string, instanceId: string): void
  /** 增开 tab 但不激活（面板留在原活动篇）：该篇总评只经 store 驱动，无挂载句柄。 */
  openDetached(paperId: string, instanceId: string): void
  activate(paperId: string): void
  closePanel(): void
  remountPanel(): void
  type(text: string): void
  saveClick(): void
  /** 不自带 act 的保存点击（供 interleave 的 start 使用）。 */
  rawSaveClick(): void
  pressKey(key: string, shift?: boolean): void
  pass(ms: number): Promise<void>
  /** 扣住随后 n 次 paper-note-save 提交到达（在途）；releaseHeld 放行。 */
  hold(n: number): void
  releaseHeld(): void
  removeAbort(): void
  /** 环境恢复：全部故障归零、撤回滚中止。 */
  recover(): void
  sample(paperId: string): NoteSample
  finalize(): Promise<TopicFinalizeOutcome>
  /**
   * 交错：start 发起一次操作（如工具栏保存点击），让出到它等待在途写之后执行
   * during（注入/放行），再走完本次操作。
   */
  interleave(start: () => void, during: () => void): Promise<void>
  /** 交错：全局定稿进行到等待在途写之后执行 during，再走完定稿。 */
  finalizeInterleaved(during: () => void): Promise<TopicFinalizeOutcome>
}

/** 物理写日志与插入后中止（明确回滚）：触发器与业务写同事务。 */
function auditSql(abortInsert: boolean): { removeAbort(): void; writes(): number; abortHits(): number } {
  db.prepare('CREATE TEMP TABLE t3b_writes (op TEXT, paper TEXT, body TEXT)').run()
  db.prepare(`CREATE TEMP TRIGGER t3b_i AFTER INSERT ON notes BEGIN
    INSERT INTO t3b_writes VALUES ('insert', NEW.paper_id, NEW.content_md); END`).run()
  db.prepare(`CREATE TEMP TRIGGER t3b_u AFTER UPDATE ON notes BEGIN
    INSERT INTO t3b_writes VALUES ('update', NEW.paper_id, NEW.content_md); END`).run()
  let abortHits = 0
  let abortArmed = abortInsert
  db.function('t3b_hit', () => ++abortHits)
  const createAbort = (): void => {
    db.prepare(`CREATE TEMP TRIGGER t3b_abort AFTER INSERT ON notes BEGIN
      SELECT t3b_hit(); SELECT RAISE(ABORT, 't3b-injected-after-insert'); END`).run()
  }
  if (abortArmed) createAbort()
  return {
    removeAbort: () => {
      if (!abortArmed) return
      abortArmed = false
      db.prepare('DROP TRIGGER temp.t3b_abort').run()
    },
    writes: () => (db.prepare('SELECT COUNT(*) AS n FROM t3b_writes').get() as { n: number }).n,
    abortHits: () => abortHits
  }
}

async function turns(): Promise<void> {
  for (let n = 0; n < 100; n++) await Promise.resolve()
}

let worldTeardown: (() => Promise<void>) | null = null

export function createNoteWorld(
  input: { faults?: Partial<NoteFaults>; abortInsert?: boolean; ui?: boolean } = {}
): NoteWorld {
  const faults: NoteFaults = { beforeMain: 0, afterMain: 0, cancelDown: 0, papers: null, ...input.faults }
  const log: NoteWorldLog = {
    noteSubmits: [], sentIds: [], otherSubmits: [], mainReceived: [], replies: [], cancelStatuses: [],
    blocked: 0, dropped: 0, cancelsDropped: 0, held: 0
  }
  const sql = auditSql(input.abortInsert === true)
  const bridge = window.apiHistoryIsolation!
  const realSubmit = bridge.submit.bind(bridge)
  const realCancel = bridge.cancel.bind(bridge)
  const realMain = coordinator.submit.bind(coordinator)
  let holdRemaining = 0
  let held: Array<() => void> = []
  // 只透传真实协调器（到达与回执留痕）。
  vi.spyOn(coordinator, 'submit').mockImplementation(async (gen, req) => {
    log.mainReceived.push(req.requestId)
    const result = await realMain(gen, req)
    log.replies.push(result.status)
    return result
  })
  bridge.submit = async (req) => {
    const unit = 'unit' in req.request ? req.request.unit : undefined
    const isNote = unit?.command === 'paper-note-save'
    log.sentIds.push(req.request.requestId)
    const faulted = isNote && (faults.papers === null || faults.papers.includes(unit.scopeId[0] ?? ''))
    if (isNote) log.noteSubmits.push(req.request.requestId)
    else log.otherSubmits.push(unit?.command ?? ('finalize' in req.request ? req.request.finalize.kind : 'other'))
    if (isNote && holdRemaining > 0) {
      holdRemaining -= 1
      log.held += 1
      await new Promise<void>((resolve) => { held.push(resolve) })
    }
    if (faulted && faults.beforeMain > 0) {
      faults.beforeMain -= 1
      log.blocked += 1
      throw new Error('t3b-before-main')
    }
    const result = await realSubmit(req)
    if (!result.ok) throw new Error('W4 夹具未返回真实协调器结果')
    if (faulted && faults.afterMain > 0) {
      faults.afterMain -= 1
      log.dropped += 1
      throw new Error('t3b-after-main')
    }
    return result
  }
  bridge.cancel = async (req) => {
    if (faults.cancelDown > 0) {
      faults.cancelDown -= 1
      log.cancelsDropped += 1
      throw new Error('t3b-cancel-down')
    }
    const result = await realCancel(req)
    log.cancelStatuses.push(result.ok ? result.data.status : 'error')
    return result
  }

  let panelRoot: Root | undefined
  let toolbarRoot: Root | undefined
  // 界面查询按宿主限定：工具栏保存钮也带 aria-live（「定稿本篇」），不能与面板状态文字混取
  const panelHost = document.createElement('div')
  const toolbarHost = document.createElement('div')
  const textarea = (): HTMLTextAreaElement => {
    const found = panelHost.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
    if (!found) throw new Error('未挂载 笔记正文')
    return found
  }
  const saveButton = (): HTMLButtonElement => {
    const found = toolbarHost.querySelector<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
    if (!found) throw new Error('未挂载 工具栏保存钮')
    return found
  }
  const opened: string[] = []
  const mountPanel = (): void => {
    document.body.append(panelHost)
    act(() => {
      panelRoot = createRoot(panelHost)
      panelRoot.render(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    })
  }

  const world: NoteWorld = {
    faults,
    log,
    open(paperId, instanceId) {
      opened.push(paperId)
      // 用例可先预置文献与权威行（结构冲突等场景）：已在库则不重复种子
      if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
      const reader = useReaderStore.getState()
      // store 更新包在 act 内：已挂载的面板/工具栏订阅 reader store
      act(() => {
        useReaderStore.setState({
          tabs: { ...reader.tabs, [paperId]: makeTab(paperId, { folderId: '__main__', instanceId, editRevision: 0 }) },
          order: [...reader.order, paperId],
          activeId: paperId
        })
      })
      // ui=false：不挂面板与工具栏（用例直接驱动 notes.store）
      if (input.ui === false || toolbarRoot !== undefined) return
      document.body.append(toolbarHost)
      act(() => {
        toolbarRoot = createRoot(toolbarHost)
        toolbarRoot.render(<ReaderToolbarCommands />)
      })
      mountPanel()
    },
    openDetached(paperId, instanceId) {
      opened.push(paperId)
      if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
      const reader = useReaderStore.getState()
      act(() => {
        useReaderStore.setState({
          tabs: { ...reader.tabs, [paperId]: makeTab(paperId, { folderId: '__main__', instanceId, editRevision: 0 }) },
          order: [...reader.order, paperId]
        })
      })
    },
    activate(paperId) {
      useReaderStore.getState().activateTab(paperId)
    },
    closePanel() {
      act(() => { panelRoot?.unmount() })
      panelRoot = undefined
      panelHost.remove()
    },
    remountPanel: mountPanel,
    type(text) {
      act(() => {
        const field = textarea()
        field.focus()
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    saveClick() {
      act(() => { world.rawSaveClick() })
    },
    rawSaveClick() {
      saveButton().click()
    },
    pressKey(key, shift = false) {
      act(() => {
        textarea().dispatchEvent(
          new KeyboardEvent('keydown', { key, ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true })
        )
      })
    },
    async pass(ms) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
        await turns()
      })
    },
    hold(n) { holdRemaining = n },
    releaseHeld() {
      const pending = held
      held = []
      for (const release of pending) release()
    },
    removeAbort: sql.removeAbort,
    recover() {
      faults.beforeMain = 0
      faults.afterMain = 0
      faults.cancelDown = 0
      sql.removeAbort()
    },
    sample(paperId) {
      const draft = useNotesStore.getState().noteByPaper[paperId]
      const tab = useReaderStore.getState().tabs[paperId]
      const row = repos.notes.findByPaper(paperId)
      const snap = coordinator.getSnapshot(generation)
      // 无界面世界（ui=false）没有面板与工具栏：界面字段取空值
      const text = panelHost.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
      const status = panelHost.querySelector('[aria-live="polite"]')
      const button = toolbarHost.querySelector<HTMLButtonElement>('[data-testid="reader-toolbar-save"]')
      return {
        text: text?.value ?? '',
        display: status?.textContent ?? '',
        writeState: status?.getAttribute('data-save-state') ?? null,
        disabled: button?.disabled ?? false,
        danger: button?.classList.contains('syn-btn-danger') ?? false,
        pending: draft?.pending, saving: draft?.saving, failed: draft?.saveFailed, draft: draft?.contentMd,
        revision: tab?.editRevision, unfinalized: tab?.unfinalized,
        dbText: row?.contentMd ?? null, writes: sql.writes(), abortHits: sql.abortHits(),
        version: snap.version, past: snap.past.length, future: snap.future.length,
        history: snap.past.map((u) => `${u.command}:${u.scopeId[0]}:${u.sourceInstance}:${u.unitId}`).join('|'),
        rendererUnsettled: hasUnsettledTopicFinalizeIntents(),
        ack: coordinator.getAcknowledgedRequestId(generation) ?? 0,
        maxSent: Math.max(0, ...log.sentIds),
        distinctSent: new Set(log.noteSubmits).size,
        residualDrafts: hasPendingAnnotationDrafts()
      }
    },
    async finalize() {
      return world.finalizeInterleaved(() => undefined)
    },
    async interleave(start, during) {
      await act(async () => {
        start()
        await turns()
        during()
        await vi.advanceTimersByTimeAsync(150)
        await turns()
      })
    },
    async finalizeInterleaved(during) {
      let outcome: TopicFinalizeOutcome = { outcome: 'busy' }
      await act(async () => {
        const flight = runTopicGlobalFinalize()
        await turns()
        during()
        await vi.advanceTimersByTimeAsync(150)
        outcome = await flight
        await turns()
      })
      return outcome
    }
  }
  worldTeardown = async () => {
    // 先清故障并放行扣住的提交，再清草稿、卸载（卸载收口不再另起保存）。
    world.recover()
    world.releaseHeld()
    await act(async () => {
      useNotesStore.getState().resetEditStateForTests()
      panelRoot?.unmount()
      toolbarRoot?.unmount()
      await turns()
    })
    panelRoot = undefined
    toolbarRoot = undefined
    panelHost.remove()
    toolbarHost.remove()
    useReaderStore.setState({ tabs: {}, order: [], activeId: null })
    for (const paperId of opened) clearStack(paperId)
    // 卸载残留草稿表（模块级）不跨用例：已卸载总评的「已尝试未落盘」条目按篇消费
    for (const paperId of opened) takeAnnotationDraft(`note:${paperId}`)
    resetNoteState()
    teardownW4IsolationFixture()
    vi.restoreAllMocks()
  }
  return world
}

/** 各 store/登记表/定稿协调器复位（用例间隔离；生产代码不调用）。 */
export function resetNoteState(): void {
  useNotesStore.getState().resetEditStateForTests()
  resetNoteAuthorityForTests()
  resetNoteTopicWriteForTests()
  resetNoteAssociationsForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeBoundaryForTests()
  resetTopicFinalizeViewForTests()
  clearAllTextHistory()
}

/** 用例前：假计时器、干净世界（真实协调器＋迁移 SQLite）。 */
export async function beginNoteWorld(): Promise<void> {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  setQuitClosing(false)
  setupTopicWorld()
  resetNoteState()
}

/** 用例后：先清草稿再卸载（避免卸载收口另起一轮保存），再拆世界。 */
export async function endNoteWorld(): Promise<void> {
  if (worldTeardown !== null) await worldTeardown()
  worldTeardown = null
  toastSpy.mockClear()
  vi.useRealTimers()
}

/** 空闲提交节拍（@shared/constants 单源）。 */
export const IDLE = IDLE_FLUSH_MS
