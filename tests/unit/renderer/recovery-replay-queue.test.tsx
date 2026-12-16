// @vitest-environment jsdom
/**
 * [Task 4 T6 / 原回炉 W-D1·T-B02 迁移] 进程内残稿再挂＋普通写队列：真实
 * LineageFloatingNotes 组件＋真 SQLite（内存库＋真 service；桩只承载传输）。
 * 原 [设计稿 §12.2 recovery-integration 行「恢复 queue 不重复、其他 folder 不动」；
 * §6.3、§2.5 #39] 的磁盘恢复重放输入随 [Task 4／R24] 退役：旧磁盘恢复载荷与
 * 确认条宿主只退输入，不保留兼容壳。保留的独立义务：
 * - 原行缺席、非空内存残稿经 useNoteDraftRestoreCtl.createNewNote →
 *   recovery-replay → replayUnit 进入普通队列：新 ID、乐观行、修订、U 保留；
 *   不记用户历史、不清重做、不补发创建焦点；
 * - 再挂（载入）不写库；显式 save 后每个动作恰一次写 IPC/落库，DB 回读=乐观终态；
 *   history-unit 事务零执行；再次收口零重发；
 * - 旁图已落内容/历史/U/代/焦点不动（跨图写不污染）。
 * 计数口径：真实 DB 行读写＋真实 service 桩调用次数；不依赖旧恢复域。
 * always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn(),
    historyUnit: vi.fn()
  }
})

import { DomainError } from '../../../src/main/services/shared/domain-error'
import { createLineageService } from '../../../src/main/services/lineage/lineage.service'
import { createFloatingNotesService } from '../../../src/main/services/lineage/floating-notes.service'
import { createLineageHistoryUnitService } from '../../../src/main/services/lineage/lineage-history-unit.service'
import { toAppError, type AppError } from '../../../src/shared/app-error'
import { addMs, makeLineageDb, seedFolder, type Db } from '../../utils/lineage-history-db'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import {
  setNoteDraftSnapshot,
  unregisterNoteDraftFlush,
  unregisterNoteDraftIdleCommit
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const MAIN = '__main__'
const OTHER = 'f-b'
/** 远未来时间戳：写点单调守卫下每次写恒=旧行＋1ms（同库写点守卫序列同一技术） */
const BASE = '2100-01-01T00:00:00.000Z'
const RESIDUE_ID = 'fn-main-missing'
const RESIDUE_TEXT = '进程内残稿正文'
const OTHER_NOTE_ID = 'fn-other'
const OTHER_NOTE_TEXT = '旁图正文'

function node(id: string, folderId: string, x: number, y: number): LineageNode {
  return { id, paperId: null, title: `节点${id}`, year: 2022, x, y, month: 9, slot: 0, folderId, createdAt: 't', updatedAt: 't' }
}

interface Rig {
  db: Db
  write: ReturnType<typeof createLineageService>
  notes: ReturnType<typeof createFloatingNotesService>
}
let rig: Rig
let root: Root | null = null
let host: HTMLDivElement | null = null

/** 真库（A/A2 主图、B 与 fn-other 旁图——均预置远未来 updated_at）＋真 service 接 api 桩位 */
function seedRig(): void {
  const made = makeLineageDb()
  const db = made.db
  seedFolder(db, OTHER, '夹乙')
  const insert = db.prepare(
    `INSERT INTO lineage_nodes (id, paper_id, title, core_idea, year, x, y, month, slot, created_at, updated_at, folder_id)
     VALUES (?, NULL, ?, '', 2022, 0, 0, 9, 0, 't', ?, ?)`
  )
  insert.run('A', '节点A', BASE, MAIN)
  insert.run('A2', '节点A2', BASE, MAIN)
  insert.run('B', '节点B', BASE, OTHER)
  db.prepare(
    `INSERT INTO floating_notes (id, folder_id, x, y, content, created_at, updated_at)
     VALUES (?, ?, 30, 40, ?, 't', ?)`
  ).run(OTHER_NOTE_ID, OTHER, OTHER_NOTE_TEXT, BASE)
  const write = createLineageService({ repo: made.repos.lineage })
  const notes = createFloatingNotesService({
    repo: made.repos.floatingNotes,
    folderExists: (id) => made.repos.folders.findById(id) !== null
  })
  rig = { db, write, notes }
  // 与生产装配同一依赖面（lineage-history-unit.service.test 的 makeRig 同形）
  const unit = createLineageHistoryUnitService({
    historyRepo: made.repos.lineageHistory,
    meta: made.repos.lineage,
    listGraph: () => made.repos.lineage.listGraph(),
    folderExists: (id) => made.repos.folders.findById(id) !== null,
    paperExists: (id) => made.repos.papers.findById(id) !== null,
    paperFolderIdOf: (id) => made.repos.papers.folderIdOf(id),
    withTransaction: made.repos.withTransaction
  })
  /** service 同步调用→Result 信封（错误经 toAppError 折叠——与 main ipc/register 出口同一函数） */
  const fold = <T,>(fn: () => T): Promise<{ ok: true; data: T } | { ok: false; error: AppError }> => {
    try {
      return Promise.resolve({ ok: true as const, data: fn() })
    } catch (e) {
      if (e instanceof DomainError) return Promise.resolve({ ok: false as const, error: toAppError(e) })
      return Promise.reject(e) // 系统型失败原样上抛（真库失联同形）
    }
  }
  stubApi.lineage.graph.mockImplementation(async (req: { folderId?: string }) => fold(() => rig.write.graph(req.folderId)))
  stubApi.lineage.patchNode.mockImplementation(async (req: { id: string } & Record<string, unknown>) => {
    const { id, ...patch } = req
    return fold(() => rig.write.patchNode(id, patch as Parameters<Rig['write']['patchNode']>[1]))
  })
  stubApi.lineage.upsertFloatingNote.mockImplementation(async (req: Parameters<Rig['notes']['upsertNote']>[0]) =>
    fold(() => rig.notes.upsertNote(req))
  )
  stubApi.lineage.removeFloatingNote.mockImplementation(async (req: { id: string }) =>
    fold(() => {
      rig.notes.removeNote(req.id)
      return { ok: true }
    })
  )
  stubApi.lineage.historyUnit.mockImplementation(async (req) => fold(() => unit.unit(req)))
}

const flush = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}
async function mountNotes(): Promise<void> {
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<LineageFloatingNotes contentRef={{ current: host }} />)
  })
  await flush(12)
}

const state = () => useLineageStore.getState()
const mainNoteRows = (): Array<{ id: string; folder_id: string; x: number; y: number; content: string; updated_at: string }> =>
  rig.db.prepare('SELECT id, folder_id, x, y, content, updated_at FROM floating_notes WHERE folder_id = ?').all(MAIN) as Array<{
    id: string; folder_id: string; x: number; y: number; content: string; updated_at: string
  }>
const nodeRow = (id: string): { x: number | null; y: number | null; updatedAt: string } => {
  const row = rig.db.prepare('SELECT x, y, updated_at FROM lineage_nodes WHERE id = ?').get(id) as { x: number | null; y: number | null; updated_at: string }
  return { x: row.x, y: row.y, updatedAt: row.updated_at }
}
const noteRow = (id: string): { folderId: string; x: number; y: number; content: string; updatedAt: string } | undefined => {
  const row = rig.db.prepare('SELECT folder_id, x, y, content, updated_at FROM floating_notes WHERE id = ?').get(id) as
    | { folder_id: string; x: number; y: number; content: string; updated_at: string }
    | undefined
  return row === undefined ? undefined : { folderId: row.folder_id, x: row.x, y: row.y, content: row.content, updatedAt: row.updated_at }
}
/** 会话中不随主图残稿重放改变的面（「旁图不动」的对照） */
const identityOf = (folderId: string): unknown => {
  const d = lineageRegistry.entry(folderId)!.data
  return { generation: d.sessionGeneration, undo: d.undoStack.map((e) => e.id), redo: d.redoStack.map((e) => e.id), unfinalized: d.unfinalized, focusSet: [...d.focusSet] }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  setNoteDraftSnapshot(null)
  unregisterNoteDraftFlush()
  unregisterNoteDraftIdleCommit()
  resetLineageSessionsForTests()
  seedRig()
  lineageRegistry.activate(MAIN)
  useLineageStore.setState({
    nodes: [node('A', MAIN, 0, 0), node('A2', MAIN, 0, 0)], edges: [], floatingNotes: [],
    lineTypeNames: defaultLineTypeNames(), status: 'ready', error: null, saveStatus: 'clean',
    lastWriteError: null, queue: [], flushing: false, inflight: null, needsReload: false,
    undoStack: [], redoStack: [], unfinalized: false, folderId: MAIN
  })
  useLineageViewStore.setState({ mode: 'edit', tool: 'select', focusSet: [], paletteFor: null })
})

afterEach(async () => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  unregisterNoteDraftFlush()
  unregisterNoteDraftIdleCommit()
  setNoteDraftSnapshot(null)
  lineageRegistry.cancelAllIdle()
  // 清出会话（未落定写先 flush）并等其写链落定——再关库（迟到回执不撞已关的库）
  await act(async () => {
    resetLineageSessionsForTests()
    await flush(12)
  })
  rig.db.close()
  vi.useRealTimers()
})

describe('内存残稿再挂＋普通 Q＋SQLite（[Task 4 T6] 原恢复重放完整链义务迁移）', () => {
  it('同夹残稿再挂：入普通 Q 不改用户历史；每个动作恰一次落库、DB=乐观终态、history-unit 零执行、二次保存零重发', async () => {
    setNoteDraftSnapshot({ noteId: RESIDUE_ID, text: RESIDUE_TEXT })
    await mountNotes()
    // 再挂：新 ID 入普通队列（旧磁盘 payload 不在输入面）；尚未 save 前零写库
    expect(state().queue).toHaveLength(1)
    const action = state().queue[0]!
    expect(action.kind).toBe('upsert-floating-note')
    if (action.kind !== 'upsert-floating-note') throw new Error('前提：残稿再挂应入笔记 upsert 动作')
    const created = state().floatingNotes.find((n) => n.content === RESIDUE_TEXT)
    expect(created).toBeDefined()
    expect(created!.id).not.toBe(RESIDUE_ID)
    expect(action.input).toEqual({ id: created!.id, folderId: MAIN, x: created!.x, y: created!.y, content: RESIDUE_TEXT })
    expect(action.isNew).toBe(true)
    expect(stubApi.lineage.upsertFloatingNote).not.toHaveBeenCalled()
    expect(mainNoteRows()).toEqual([])
    // 无新用户历史、不清重做；replay 必要修订/U 保留
    expect([state().undoStack.length, state().redoStack.length, state().unfinalized]).toEqual([0, 0, true])
    expect(lineageRegistry.entry(MAIN)!.data.editRevision).toBeGreaterThan(0)
    expect(stubApi.lineage.historyUnit).not.toHaveBeenCalled()
    // 显式 save：每个动作恰一次写 IPC、恰一次落库；DB 回读=乐观终态
    await act(async () => {
      await state().save()
    })
    await flush()
    expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledWith(action.input)
    const rows = mainNoteRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: created!.id, folder_id: MAIN, x: created!.x, y: created!.y, content: RESIDUE_TEXT })
    expect([state().queue.length, state().saveStatus, state().unfinalized]).toEqual([0, 'clean', true])
    expect(stubApi.lineage.historyUnit, '已落库历史不因残稿再挂再执行').not.toHaveBeenCalled()
    // 节点行未被写入（每动作恰一次；无无关写）
    expect([nodeRow('A'), nodeRow('A2')]).toEqual([{ x: 0, y: 0, updatedAt: BASE }, { x: 0, y: 0, updatedAt: BASE }])
    // 再收口：零重发、库行不再被写
    const afterFirst = rows[0]!.updated_at
    await act(async () => {
      await state().save()
    })
    await flush()
    expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledTimes(1)
    expect(mainNoteRows()[0]!.updated_at).toBe(afterFirst)
  })

  it('旁图已落内容/历史/U/代/焦点不动：主图残稿重放只经自身普通 Q 落库，不触碰挂起图', async () => {
    // 挂起会话 f-b：已落内容（B、fn-other）＋一条已落库历史＋U 真＋焦点集 ['B']＋固定代际
    lineageRegistry.ensure(OTHER)
    lineageRegistry.update(OTHER, {
      nodes: [node('B', OTHER, 0, 0)],
      floatingNotes: [{ id: OTHER_NOTE_ID, folderId: OTHER, x: 30, y: 40, content: OTHER_NOTE_TEXT, createdAt: 't', updatedAt: BASE }],
      status: 'ready'
    })
    useLineageViewStore.setState({ mode: 'focus' })
    act(() => {
      state().setFolder(OTHER)
    })
    useLineageViewStore.getState().toggleFocus('B')
    act(() => {
      state().setFolder(MAIN)
    })
    await flush()
    act(() => {
      lineageRegistry.lane(OTHER).commands.moveNode('B', 2, 3)
    })
    await act(async () => {
      await lineageRegistry.lane(OTHER).save()
    })
    await flush()
    const otherUndoIds = lineageRegistry.entry(OTHER)!.data.undoStack.map((e) => e.id)
    const otherBefore = identityOf(OTHER)
    expect(otherUndoIds, '前提：挂起图有已落库历史').toHaveLength(1)
    expect(otherBefore).toEqual({
      generation: lineageRegistry.entry(OTHER)!.data.sessionGeneration,
      undo: otherUndoIds, redo: [], unfinalized: true, focusSet: ['B']
    })
    expect(nodeRow('B'), '前提：旁图已落内容').toEqual({ x: 2, y: 3, updatedAt: addMs(BASE, 1) })
    const otherNoteBefore = noteRow(OTHER_NOTE_ID)
    expect(otherNoteBefore, '前提：旁图已落笔记内容').toEqual({ folderId: OTHER, x: 30, y: 40, content: OTHER_NOTE_TEXT, updatedAt: BASE })
    const otherNotesBefore = lineageRegistry.entry(OTHER)!.data.floatingNotes.map((n) => `${n.id}@${n.x},${n.y}:${n.content}`)
    const otherNodesBefore = lineageRegistry.entry(OTHER)!.data.nodes.map((n) => `${n.id}@${n.x},${n.y}`)
    stubApi.lineage.patchNode.mockClear()

    // 主图内存残稿再挂→普通 Q→落库（组件编辑面）
    useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
    setNoteDraftSnapshot({ noteId: RESIDUE_ID, text: RESIDUE_TEXT })
    await mountNotes()
    const created = state().floatingNotes.find((n) => n.content === RESIDUE_TEXT)!
    expect(state().folderId).toBe(MAIN)
    expect(state().queue).toHaveLength(1)
    await act(async () => {
      await state().save()
    })
    await flush()
    expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledTimes(1)
    expect(mainNoteRows()).toMatchObject([{ id: created.id, folder_id: MAIN, content: RESIDUE_TEXT }])
    expect([state().undoStack.length, state().redoStack.length, state().unfinalized]).toEqual([0, 0, true])

    // 旁图不动：身份（代/历史/U/焦点）＋已落内容＋库态均原样；其行未被再写
    expect(identityOf(OTHER), '挂起会话不被主图残稿重放波及').toEqual(otherBefore)
    expect(lineageRegistry.entry(OTHER)!.data.nodes.map((n) => `${n.id}@${n.x},${n.y}`)).toEqual(otherNodesBefore)
    expect(lineageRegistry.entry(OTHER)!.data.floatingNotes.map((n) => `${n.id}@${n.x},${n.y}:${n.content}`)).toEqual(otherNotesBefore)
    expect(nodeRow('B'), '旁图行未被再写').toEqual({ x: 2, y: 3, updatedAt: addMs(BASE, 1) })
    expect(noteRow(OTHER_NOTE_ID), '旁图笔记行未被改写').toEqual(otherNoteBefore)
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled()
    expect(stubApi.lineage.historyUnit).not.toHaveBeenCalled()
  })
})
