// @vitest-environment jsdom
/**
 * [Task 4 C3／D#151 C3] 同一已删夹内两笔普通待写：真实组件＋普通队列＋SQLite 联验。
 * C3 无无槽双笔真窗证据，仅组件＋普通队列＋SQLite 联验。两笔同夹 upsert 由 recovery-replay
 * 语境下的真实 addFloatingNote 排入普通队列，其后的旁夹 upsert 与 remove 经同一会话的真实
 * lane.enqueue 排入。四笔都是组件试验输入，不是界面来源（用户建／改／删笔记走课题链）。
 *
 * 合同（实施计划 §3「Q 业务拒绝、询问中、改存、放弃」行与 §5.3）：只有 upsert-floating-note＋
 * CONFLICT＋GHOST_FOLDER 弹询问；等待时动作仍在、编辑受限、退出仍脏；改存＝同死夹全部笔记
 * upsert 与乐观行改指主图，放弃＝只丢同死夹 upsert；异夹与 remove 不随之变动；发生冲突的
 * 本轮不能清 U、不签定稿，下一次显式成功才可。
 *
 * 层级（被测件全部真实，只有 Electron 传输被直达调用取代）：
 * - window.api.lineage.*：api-client-mock 的桩对象。三个方法按 preload 同式直达 main 侧
 *   makeChannelHandler；通道名取自 API_SURFACE（lineage/graph、lineage/upsert-floating-note、
 *   lineage/remove-floating-note）。被调一侧＝zod 校验 → createLineageIpc → 真实服务 →
 *   迁移后的内存 SQLite，回包由真实服务产生。
 * - window.apiHistoryIsolation：生产装配 assembleTopicHistoryCapability 建协调器并注册 IPC；
 *   ipcMain.handle 由记录桩接管，桥按通道名 topic-history/{start,submit,snapshot,acknowledge,
 *   cancel} 直达已注册的 main 侧 handler。定稿入口＝runTopicGlobalFinalize。用例另经同一桥
 *   只读调用 topic-history/start（取课题代）与 topic-history/snapshot（取版本与两栈标量），
 *   这两个 handler 在 main 侧不写任何状态。
 * - 删夹＝真实 folders.service.delete。它的 S1 闸在渲染层有待写时拒绝，本件注入
 *   lineagePending=false 并把广播出口置空：删除来自夹外路径，渲染层收不到结构事件
 *   （与真窗 kill-folder 一致）。
 *
 * 首次询问只由真实 ConflictDialog 的真实按钮决出。之后的询问是错误实现的表现：看门狗
 * 记数并以 discard 自动应答，到上限停答，用例在「询问恰一次」断言上明确失败，不靠超时。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { createTestDb } from '../../utils/fixtures'
import { assembleTopicHistoryCapability } from '../../../src/main/composition/topic-history-assembly'
import type { DataLayerContainer } from '../../../src/main/data-layer.container'
import type { SqliteDb } from '../../../src/main/db/connection'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import type { IpcDeps } from '../../../src/main/ipc/ipc-deps'
import { createLineageIpc } from '../../../src/main/ipc/lineage'
import { makeChannelHandler } from '../../../src/main/ipc/register'
import { createFoldersService } from '../../../src/main/services/folders.service'
import { createFloatingNotesService } from '../../../src/main/services/lineage/floating-notes.service'
import { createLineageService } from '../../../src/main/services/lineage/lineage.service'
import { API_SURFACE } from '../../../src/shared/ipc/api-surface'
import type { TopicHistoryIsolationApi } from '../../../src/shared/history/topic-isolation-surface'
import { MAIN_GRAPH_ID } from '@shared/models/lineage'
import {
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize,
  topicFinalizeBusy,
  topicFinalizeCredential,
  topicFinalizePhase,
  type TopicFinalizeOutcome
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { getTopicFinalizeView, resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import { ConflictDialog } from '../../../src/renderer/features/lineage/ConflictDialog'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import {
  conflictWaitBlocked,
  getConflictState,
  resetConflictResolution,
  resolveGhostFolderDecision,
  subscribeConflictState
} from '../../../src/renderer/features/lineage/conflictResolution'
import { noteDraftPending, setNoteDraftSnapshot, unregisterNoteDraftFlush, unregisterNoteDraftIdleCommit } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { lineageRegistry as registry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicFinalizeBoundaryForTests } from '../../../src/renderer/shared/history/topic-finalize-boundary'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

/** electron 记录桩：ipcMain.handle 收下「通道名、handler」，课题历史桥按通道名直达。 */
const electronStub = vi.hoisted(() => ({
  handle: vi.fn<(_channel: string, _listener: (_event: unknown, ..._args: unknown[]) => unknown) => void>()
}))
vi.mock('electron', () => ({ ipcMain: electronStub, BrowserWindow: { getAllWindows: () => [] } }))

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const MAIN = MAIN_GRAPH_ID
const WORKSPACE = 'ws-c3'
const TEXT_A = '同夹笔记一'
const TEXT_B = '同夹笔记二'
const TEXT_C = '旁夹笔记三'
const REMOVED_ID = 'fn-c3-removed'
const REMOVED_TEXT = '夹内原笔记'
const SIDE_NOTE_ID = 'fn-c3-side'
const CH_GRAPH = API_SURFACE.lineage.graph.channel
const CH_UPSERT = API_SURFACE.lineage.upsertFloatingNote.channel
const CH_REMOVE = API_SURFACE.lineage.removeFloatingNote.channel
/** 首次询问之后看门狗最多自动应答的次数（正常实现恒为 0）；超出即停答，排空停在等待点。 */
const AUTO_ANSWER_LIMIT = 2
const bridge = makeApiStub({ lineage: { graph: vi.fn(), upsertFloatingNote: vi.fn(), removeFloatingNote: vi.fn() } })

/**
 * lineage 三通道的一次委托（到达序）。记录分两段：到达通道句柄前即记一条（委托）；
 * handler 返回后补 done 与真实 Result 的 ok／code／reason（完成）。
 * upsert 的委托另冻结当时的死夹会话标量（Frozen）：新建数组，不持有会变的引用，不以末态替代。
 */
interface IpcCall { method: string; id: string | null; folderId: string | null; done: boolean; ok: boolean; code: string | null; reason: string | null; frozen?: Frozen }
/** queued＝队列里同夹待写的 id，首笔者即两笔同时待写的直接证据；notes＝乐观笔记行 [id, content, folderId]，按 id 排序。 */
interface Frozen { queued: string[]; notes: string[][] }
/** 一次 topic-history/submit 到达及其真实回执。 */
interface SubmitCall { finalize: boolean; requestId: number; status: string | null; committedVersion: number | null }
interface DbRow { id: string; content: string; folderId: string }
type HistoryMethod = 'start' | 'submit' | 'snapshot' | 'acknowledge' | 'cancel'
type HistoryInvoke = <M extends HistoryMethod>(method: M, request?: unknown) => ReturnType<TopicHistoryIsolationApi[M]>
/** 课题历史的只读标量面，返回 [version, past, future, currentVersion]。 */
interface History {
  /** 经 topic-history/start 记下课题代并返回初始标量。 */
  open(): Promise<number[]>
  /** 经 topic-history/snapshot 返回当前标量。 */
  scalars(): Promise<number[]>
}
interface World {
  db: SqliteDb
  repos: Repos
  doom: string
  side: string
  ipc: IpcCall[]
  submits: SubmitCall[]
  history: History
}

const byId = (a: string[], b: string[]): number => a[0]!.localeCompare(b[0]!)
const turns = async (count: number): Promise<void> => { for (let i = 0; i < count; i += 1) await Promise.resolve() }
/** 真实定时器句柄：模块求值期取得，早于用例内的假钟。有界等待每轮靠它让出一次事件循环。 */
const realSetTimeout = globalThis.setTimeout
const macrotask = (): Promise<void> => new Promise<void>((resolve) => { realSetTimeout(() => resolve(), 0) })
/** 有界等待：谓词为真即返回 true；让满 maxTicks 轮事件循环仍不为真返回 false。不裸等、不靠超时。 */
async function until(predicate: () => boolean, maxTicks = 40): Promise<boolean> {
  for (let tick = 0; tick < maxTicks; tick += 1) {
    if (predicate()) return true
    await turns(25)
    await macrotask()
  }
  return predicate()
}
type SettleState = 'settled' | 'pending'
/** 有界等待 Promise 收尾。收不回来返回 pending，由调用方明确判失败，不把用例拖成超时。 */
async function settledWithin(target: Promise<unknown>): Promise<SettleState> {
  const flag = { done: false }
  void target.then(() => { flag.done = true }, () => { flag.done = true })
  await until(() => flag.done)
  return flag.done ? 'settled' : 'pending'
}

const state = () => useLineageStore.getState()

function makeWorld(): World {
  const db = createTestDb()
  const repos = createRepos(db)
  const doom = repos.folders.create('C3将删夹').id
  const side = repos.folders.create('C3旁夹').id
  repos.floatingNotes.upsert({ id: REMOVED_ID, folderId: doom, x: 240, y: 240, content: REMOVED_TEXT })
  const ipc: IpcCall[] = []
  const submits: SubmitCall[] = []
  // 课题历史：生产装配（两域 adapter、和解判定、关页边界服务齐全），IPC 注册进记录桩。
  const capability = assembleTopicHistoryCapability({ currentWorkspaceId: () => WORKSPACE, container: { repos } as unknown as DataLayerContainer })
  capability.attachCoordinator()
  capability.registerIpc()
  const registered = new Map(electronStub.handle.mock.calls)
  const invoke: HistoryInvoke = <M extends HistoryMethod>(method: M, request?: unknown): ReturnType<TopicHistoryIsolationApi[M]> => {
    const listener = registered.get(`topic-history/${method}`)
    if (listener === undefined) throw new Error(`课题历史 IPC 未注册：topic-history/${method}`)
    return listener({}, request) as unknown as ReturnType<TopicHistoryIsolationApi[M]>
  }
  let generation = ''
  const scalarsOf = (snapshot: { version: number; past: unknown[]; future: unknown[]; currentVersion: number }): number[] =>
    [snapshot.version, snapshot.past.length, snapshot.future.length, snapshot.currentVersion]
  const history: History = {
    async open(): Promise<number[]> {
      const started = await invoke('start')
      if (!started.ok) throw new Error(`课题历史 start 失败：${started.error.code}`)
      generation = started.data.snapshot.generation
      return scalarsOf(started.data.snapshot)
    },
    async scalars(): Promise<number[]> {
      const snapshot = await invoke('snapshot', { generation })
      if (!snapshot.ok) throw new Error(`课题历史 snapshot 失败：${snapshot.error.code}`)
      return scalarsOf(snapshot.data)
    }
  }
  window.apiHistoryIsolation = {
    start: () => invoke('start'),
    submit: (request) => {
      const record: SubmitCall = { finalize: 'finalize' in request.request, requestId: request.request.requestId, status: null, committedVersion: null }
      submits.push(record)
      const flight = invoke('submit', request)
      void flight.then((result) => {
        record.status = result.ok ? result.data.status : `error:${result.error.code}`
        record.committedVersion = result.ok ? result.data.committedVersion ?? null : null
      }, () => { record.status = 'rejected' })
      return flight
    },
    snapshot: (request) => invoke('snapshot', request),
    acknowledge: (request) => invoke('acknowledge', request),
    cancel: (request) => invoke('cancel', request)
  }
  // 脉络域：派生读面与 services/index.ts 的装配同式；createLineageIpc 只消费这两个服务。
  const floatingNotes = createFloatingNotesService({ repo: repos.floatingNotes, folderExists: (id) => repos.folders.findById(id) !== null })
  const handlers = createLineageIpc({
    services: {
      lineage: createLineageService({
        repo: repos.lineage,
        paperMetrics: (ids) => repos.papers.listMetricsByIds(ids),
        pubNos: (ids) => repos.papers.pubNoByIds(ids),
        tagNames: (ids) => repos.tags.tagNamesByIds(ids),
        starred: (ids) => repos.papers.starredByIds(ids),
        floatingNotes: floatingNotes.notesForGraph
      }),
      floatingNotes
    }
  } as unknown as IpcDeps)
  // 通道句柄与 registerIpc 的每通道闭包同式：makeChannelHandler(该通道的 Req, 装配出的 handler)。
  const handles = {
    graph: makeChannelHandler(API_SURFACE.lineage.graph.Req, handlers.graph),
    upsertFloatingNote: makeChannelHandler(API_SURFACE.lineage.upsertFloatingNote.Req, handlers.upsertFloatingNote),
    removeFloatingNote: makeChannelHandler(API_SURFACE.lineage.removeFloatingNote.Req, handlers.removeFloatingNote)
  }
  for (const method of ['graph', 'upsertFloatingNote', 'removeFloatingNote'] as const) {
    const channel = API_SURFACE.lineage[method].channel
    const handle = handles[method]
    bridge.lineage[method].mockImplementation(async (req: { folderId?: string; id?: string }) => {
      const entry = channel === CH_UPSERT ? registry.entry(doom)?.data : undefined
      const call: IpcCall = { method: channel, id: req.id ?? null, folderId: req.folderId ?? null, done: false, ok: false, code: null, reason: null,
        ...(entry === undefined ? {} : { frozen: {
          queued: entry.queue.flatMap((a) => (a.kind === 'upsert-floating-note' && a.input.folderId === doom && a.input.id !== undefined ? [a.input.id] : [])),
          notes: entry.floatingNotes.map((n) => [n.id, n.content, n.folderId]).sort(byId)
        } }) }
      ipc.push(call)
      const result = (await handle(req)) as { ok: boolean; error?: { code: string; reason?: string } }
      Object.assign(call, { done: true, ok: result.ok, code: result.error?.code ?? null, reason: result.error?.reason ?? null })
      return result
    })
  }
  return { db, repos, doom, side, ipc, submits, history }
}

let notesRoot: Root | null = null
let dialogRoot: Root | null = null
let dialogObserver: MutationObserver | null = null
let stopConflictWatch = (): void => undefined
let stopQueueWatch = (): void => undefined
/** 真实 ConflictDialog 挂载过的 alertdialog 元素（按元素身份计——开启次数，不是最终是否在场）。 */
const dialogMounts = new Set<Element>()
const conflictWatch = { asks: 0, autoAnswered: 0 }
let world: World

const noteElOf = (id: string): HTMLElement | null => document.querySelector(`.tl-note[data-note-id="${id}"]`)
const noteText = (id: string): string | null => noteElOf(id)?.querySelector('.tl-note-text')?.textContent ?? null
const editorPresent = (): boolean => document.querySelector('.tl-note-input') !== null
const pressNote = (id: string): void => {
  noteElOf(id)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 150 }))
}
/** 让 store 动作起步并等到该图会话就绪（有界）。 */
async function settleGraph(start: () => void, folderId: string): Promise<void> {
  await act(async () => {
    start()
    expect(await until(() => registry.entry(folderId)?.data.status === 'ready'), `图未在有界轮次内就绪：${folderId}`).toBe(true)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  electronStub.handle.mockClear()
  dialogMounts.clear()
  conflictWatch.asks = conflictWatch.autoAnswered = 0
  resetLineageSessionsForTests()
  registry.resetWorkspace(WORKSPACE)
  resetConflictResolution()
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  resetTopicFinalizeBoundaryForTests()
  setReaderHistoryWorkspaceId(WORKSPACE)
  world = makeWorld()
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
  lineagePageMounted()
  const notesHost = document.createElement('div')
  const contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  notesHost.appendChild(contentEl)
  const dialogHost = document.createElement('div')
  document.body.append(notesHost, dialogHost)
  notesRoot = createRoot(notesHost)
  dialogRoot = createRoot(dialogHost)
  act(() => {
    notesRoot?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />)
    dialogRoot?.render(<ConflictDialog />)
  })
  dialogObserver = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        const dialog = node.matches('[data-testid="conflict-dialog"]') ? node : node.querySelector('[data-testid="conflict-dialog"]')
        if (dialog !== null) dialogMounts.add(dialog)
      }
    }
  })
  dialogObserver.observe(document.body, { childList: true, subtree: true })
  let wasPending = false
  stopConflictWatch = subscribeConflictState(() => {
    const pending = getConflictState().pending !== null
    if (pending && !wasPending) {
      conflictWatch.asks += 1
      if (conflictWatch.asks > 1 && conflictWatch.autoAnswered < AUTO_ANSWER_LIMIT) {
        conflictWatch.autoAnswered += 1
        resolveGhostFolderDecision('discard')
      }
    }
    wasPending = getConflictState().pending !== null
  })
})

afterEach(async () => {
  stopConflictWatch()
  stopQueueWatch()
  dialogObserver?.disconnect()
  await act(async () => {
    notesRoot?.unmount()
    dialogRoot?.unmount()
  })
  notesRoot = dialogRoot = null
  resetConflictResolution()
  unregisterNoteDraftFlush()
  unregisterNoteDraftIdleCommit()
  setNoteDraftSnapshot(null)
  registry.cancelAllIdle()
  resetLineageSessionsForTests()
  resetTopicFinalizeCoordinatorForTests()
  lineagePageUnmounted()
  delete window.apiHistoryIsolation
  document.body.replaceChildren()
  world.db.close()
  vi.useRealTimers()
})

describe('C3 同一已删夹两笔普通待写：真实组件＋普通队列＋SQLite 联验', () => {
  it.each([
    { name: '改存', button: 'conflict-remap', firstOutcome: 'changed' },
    { name: '放弃', button: 'conflict-discard', firstOutcome: 'failed' }
  ] as const)('$name：一次询问同批处理两笔，异夹与 remove 不受影响；首轮不定稿，二次显式定稿才封口', async (row) => {
    const { db, repos, doom, side, ipc, submits, history } = world
    const remap = row.button === 'conflict-remap'
    const dead = (): ReturnType<typeof registry.entry> => registry.entry(doom)
    const rows = (): string[][] => (db.prepare('SELECT id, content, folder_id AS folderId FROM floating_notes').all() as DbRow[])
      .map((r) => [r.id, r.content, r.folderId]).sort(byId)
    /** 委托＝到达通道句柄的次数；完成＝handler 已返回的次数及其真实结果；firstUpsertTo＝首个派往该图的 upsert 委托记录。 */
    const firstUpsertTo = (folderId: string): IpcCall | undefined => ipc.find((c) => c.method === CH_UPSERT && c.folderId === folderId)
    const delegated = (method: string): string[][] => ipc.filter((c) => c.method === method).map((c) => [c.id ?? '', c.folderId ?? ''])
    const completed = (method: string): string[][] => ipc.filter((c) => c.method === method && c.done).map((c) => [c.id ?? '', c.folderId ?? '', c.ok ? 'ok' : `${c.code}/${c.reason}`])
    const successes = (id: string): number => ipc.filter((c) => c.method === CH_UPSERT && c.done && c.ok && c.id === id).length
    const writes = (): IpcCall[] => ipc.filter((c) => c.method !== CH_GRAPH)
    /** 会话摘要标量：缺席＝['absent']。 */
    const sessionOf = (key: string): (string | number | boolean)[] => {
      const data = registry.entry(key)?.data
      return data === undefined ? ['absent'] : [key, data.queue.length, data.inflight === null, data.needsReload, data.saveStatus, data.unfinalized]
    }
    const b8StacksEmpty = (): boolean => registry.sessions().every((e) => e.data.undoStack.length === 0 && e.data.redoStack.length === 0)
    const everQueued = new Set<string>()
    const expectedScreen = remap ? [TEXT_A, TEXT_B, null, 2] : [null, null, null, 0]

    // ── 历史（真实通道只读标量）：初始版本 0、两栈空 ──
    expect(await history.open(), '初始：版本 0、两栈空').toEqual([0, 0, 0, 0])
    // ── 主图暖载后切到将删夹：原夹当时真在 ──
    await settleGraph(() => { void state().load() }, MAIN)
    await settleGraph(() => state().setFolder(doom), doom)
    expect([state().folderId, state().status, delegated(CH_GRAPH), noteText(REMOVED_ID)]).toEqual([doom, 'ready', [['', MAIN], ['', doom]], REMOVED_TEXT])
    expect(sessionOf(MAIN)).toEqual([MAIN, 0, true, false, 'clean', false])
    // 对照：IO 空闲时真实按下能开编辑器；同文失焦不产生写
    await act(async () => { pressNote(REMOVED_ID); await turns(4) })
    expect(editorPresent(), '对照：IO 空闲时真实按下能开编辑器').toBe(true)
    await act(async () => { document.querySelector('.tl-note-input')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); await turns(4) })
    expect([editorPresent(), dead()?.data.queue.length, noteDraftPending()]).toEqual([false, 0, false])

    // ── 组件试验输入：两笔同夹不同 id 经真实 addFloatingNote 排入普通队列 ──
    stopQueueWatch = registry.subscribe(() => {
      for (const a of dead()?.data.queue ?? []) {
        if (a.kind === 'upsert-floating-note' && a.input.folderId === doom && a.input.id !== undefined) everQueued.add(a.input.id)
      }
    })
    await act(async () => {
      runWithNoteWriteSource({ source: 'recovery-replay' }, () => state().addFloatingNote(10, 10, TEXT_A))
      runWithNoteWriteSource({ source: 'recovery-replay' }, () => state().addFloatingNote(120, 10, TEXT_B))
      await turns(4)
    })
    const idA = state().floatingNotes.find((n) => n.content === TEXT_A)?.id ?? ''
    const idB = state().floatingNotes.find((n) => n.content === TEXT_B)?.id ?? ''
    const screen = (): (string | number | null)[] => [noteText(idA), noteText(idB), noteText(SIDE_NOTE_ID), document.querySelectorAll('.tl-note').length]
    // 追加：存活旁夹的一条 upsert（真实 lane.enqueue）与本夹一条笔记的 remove（真实 removeFloatingNote）
    await act(async () => {
      registry.lane(doom).enqueue({ kind: 'upsert-floating-note', input: { id: SIDE_NOTE_ID, folderId: side, x: 60, y: 200, content: TEXT_C } })
      runWithNoteWriteSource({ source: 'recovery-replay' }, () => state().removeFloatingNote(REMOVED_ID))
      await turns(4)
    })
    // 两笔同时在队列、尚未派发；乐观正文可见；库零行；不入用户历史；U 置位
    expect([idA === '' || idB === '' || idA === idB, dead()?.data.queue.length, dead()?.data.flushing, dead()?.data.inflight ?? null, dead()?.data.undoStack.length, dead()?.data.unfinalized]).toEqual([false, 4, false, null, 0, true])
    expect(dead()?.data.queue.map((a) => [a.kind, a.kind === 'upsert-floating-note' ? `${a.input.id}:${a.input.folderId}` : a.kind === 'remove-floating-note' ? a.id : ''])).toEqual([
      ['upsert-floating-note', `${idA}:${doom}`], ['upsert-floating-note', `${idB}:${doom}`],
      ['upsert-floating-note', `${SIDE_NOTE_ID}:${side}`], ['remove-floating-note', REMOVED_ID]
    ])
    expect([noteText(idA), noteText(idB), noteText(SIDE_NOTE_ID), noteText(REMOVED_ID)]).toEqual([TEXT_A, TEXT_B, TEXT_C, null])
    expect(rows()).toEqual([[REMOVED_ID, REMOVED_TEXT, doom]])
    expect(writes()).toEqual([])

    // ── 真实删夹（首次服务前） ──
    const folders = createFoldersService({ repos, lineagePending: () => false, sendFoldersChanged: () => undefined, sendLineageChanged: () => undefined })
    expect([repos.folders.findById(doom)?.id ?? null, dead()?.data.needsReload]).toEqual([doom, false])
    await act(async () => { expect(await folders.delete({ id: doom })).toEqual({ ok: true }); await turns(4) })
    expect([repos.folders.findById(doom) === null, repos.folders.findById(MAIN)?.id, repos.folders.findById(side)?.id, rows().length, writes().length]).toEqual([true, MAIN, side, 0, 0])

    // ── 首轮：真实定稿入口排空 → 首笔触达真实服务 → 三联判据 → 询问挂起 ──
    let first!: Promise<TopicFinalizeOutcome>
    await act(async () => {
      first = runTopicGlobalFinalize()
      await until(() => getConflictState().pending !== null)
    })
    expect([getConflictState().pending?.folderId ?? null, conflictWatch.asks, dialogMounts.size]).toEqual([doom, 1, 1])
    expect(document.querySelector('[data-testid="conflict-dialog"]')?.textContent ?? '').toContain('原文件夹已删除')
    // 首笔委托前两笔同夹都在队列；此刻只委托过首笔，它的真实结果是 CONFLICT／GHOST_FOLDER
    expect([firstUpsertTo(doom)?.frozen?.queued, delegated(CH_UPSERT), completed(CH_UPSERT), delegated(CH_REMOVE)]).toEqual([[idA, idB], [[idA, doom]], [[idA, doom, 'CONFLICT/GHOST_FOLDER']], []])
    // 等待期间：动作仍在、未封口、库零写、编辑受限、仍脏
    expect([dead()?.data.queue.length, dead()?.data.flushing, dead()?.data.needsReload, registry.ioDirty(), conflictWaitBlocked()]).toEqual([4, true, true, true, true])
    expect([topicFinalizeBusy(), topicFinalizePhase(), topicFinalizeCredential() === null, submits.length, getTopicFinalizeView().kind]).toEqual([true, 'settling', true, 0, 'busy'])
    expect([noteText(idA), noteText(idB), rows().length]).toEqual([TEXT_A, TEXT_B, 0])
    await act(async () => { pressNote(idB); await turns(4) })
    runWithNoteWriteSource({ source: 'user' }, () => state().updateFloatingNote(idB, { content: '等待期改写' }))
    expect([editorPresent(), dead()?.data.queue.length, noteText(idB), noteDraftPending()]).toEqual([false, 4, TEXT_B, false])

    // ── 真实选择：只点真实对话框上的真实按钮 ──
    let firstState: SettleState = 'pending'
    await act(async () => {
      document.querySelector<HTMLElement>(`[data-testid="${row.button}"]`)!.click()
      firstState = await settledWithin(first)
    })
    expect([conflictWatch.asks, dialogMounts.size, conflictWatch.autoAnswered], '死夹级分组须一次询问覆盖同夹全部待写；后续询问只应来自错误实现（看门狗已自动应答）').toEqual([1, 1, 0])
    expect(firstState, '首轮定稿未在有界轮次内收尾').toBe('settled')
    const firstOutcome = await first
    expect([getConflictState().pending === null, document.querySelector('[data-testid="conflict-dialog"]') !== null]).toEqual([true, false])
    // 首轮无封口：零条定稿请求到达协调器、无凭证；结果按分支呈现（改存换代致重枚举 changed，放弃为保存冲突）
    expect(firstOutcome).toMatchObject({ outcome: row.firstOutcome, message: remap ? '保存期间有新修改，课题未定稿' : `课题未定稿：${doom} 保存冲突` })
    expect(getTopicFinalizeView()).toMatchObject({ kind: row.firstOutcome })
    expect([submits.length, topicFinalizeCredential() === null]).toEqual([0, true])
    // 同批：两笔同夹各只成功一次（第二笔只在改存分支改指主图后派发），旁夹与 remove 原样续走
    expect(delegated(CH_UPSERT)).toEqual(remap
      ? [[idA, doom], [idA, MAIN], [idB, MAIN], [SIDE_NOTE_ID, side]]
      : [[idA, doom], [SIDE_NOTE_ID, side]])
    expect(completed(CH_UPSERT)).toEqual(remap
      ? [[idA, doom, 'CONFLICT/GHOST_FOLDER'], [idA, MAIN, 'ok'], [idB, MAIN, 'ok'], [SIDE_NOTE_ID, side, 'ok']]
      : [[idA, doom, 'CONFLICT/GHOST_FOLDER'], [SIDE_NOTE_ID, side, 'ok']])
    expect([successes(idA), successes(idB), successes(SIDE_NOTE_ID)]).toEqual(remap ? [1, 1, 1] : [0, 0, 1])
    // remove：委托恰一次、完成且成功恰一次；图读取：暖载各一次，其后只有链尾和解的一次
    expect([delegated(CH_REMOVE), completed(CH_REMOVE)]).toEqual([[[REMOVED_ID, '']], [[REMOVED_ID, '', 'ok']]])
    expect(delegated(CH_GRAPH)).toEqual(remap
      ? [['', MAIN], ['', doom], ['', MAIN]]
      : [['', MAIN], ['', doom], ['', doom]])
    const expectedRows = (remap ? [[idA, TEXT_A, MAIN], [idB, TEXT_B, MAIN], [SIDE_NOTE_ID, TEXT_C, side]] : [[SIDE_NOTE_ID, TEXT_C, side]]).sort(byId)
    expect(rows()).toEqual(expectedRows)
    expect(screen()).toEqual(expectedScreen)
    // 改存窗口（计划 §3、INV-165）：首笔主图 upsert 委托前冻结的乐观行须非空且已等于该分支库行——A、B 改指主图，旁夹行仍指旁夹；放弃无此窗口
    expect(firstUpsertTo(MAIN)?.frozen?.notes ?? null).toEqual(remap ? expectedRows : null)
    // 普通（非课题链）写不补记历史：行已落库而历史版本未进、两栈空；图会话的撤销／重做栈也空
    expect(await history.scalars(), '普通写不补记历史：首轮后版本仍为 0、两栈空').toEqual([0, 0, 0, 0])
    expect(b8StacksEmpty()).toBe(true)
    // 终态：主图唯一；队列排空；尾和解已应用；U 保留
    expect(registry.sessions().filter((e) => e.key === MAIN || e.data.folderId === MAIN).length).toBe(1)
    expect(sessionOf(MAIN)).toEqual([MAIN, 0, true, false, 'clean', remap])
    expect(sessionOf(doom)).toEqual(remap ? ['absent'] : [doom, 0, true, false, 'clean', true])
    expect([state().folderId, registry.ioDirty()]).toEqual([remap ? MAIN : doom, false])

    // ── 次轮：再次显式定稿才封口；不重发普通写、不重读、不再询问 ──
    const ipcCount = ipc.length
    let second!: Promise<TopicFinalizeOutcome>
    let secondState: SettleState = 'pending'
    await act(async () => {
      second = runTopicGlobalFinalize()
      secondState = await settledWithin(second)
    })
    expect(secondState, '次轮定稿未在有界轮次内收尾').toBe('settled')
    const secondOutcome = await second
    expect(secondOutcome).toMatchObject({ outcome: 'success', sealedHistoryVersion: 1 })
    expect(submits.map((s) => [s.finalize, s.status, s.committedVersion])).toEqual([[true, 'committed', 1]])
    expect([topicFinalizeCredential()?.sealedHistoryVersion ?? null, getTopicFinalizeView().kind]).toEqual([1, 'success'])
    // 封口＝历史版本 0→1、两栈仍空；图会话 U 清、两栈空；库与界面原样
    expect([ipc.length === ipcCount, conflictWatch.asks]).toEqual([true, 1])
    expect(rows()).toEqual(expectedRows)
    expect(screen()).toEqual(expectedScreen)
    expect(registry.sessions().map((e) => e.data.unfinalized)).toEqual(remap ? [false] : [false, false])
    expect([await history.scalars(), b8StacksEmpty()]).toEqual([[1, 0, 0, 1], true])
    expect([...everQueued].sort()).toEqual([idA, idB].sort())
    stopQueueWatch()
  })
})
