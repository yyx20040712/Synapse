// @vitest-environment jsdom
/**
 * [RW4/D8 B1] 结构写（移动）按权威工作核实——真实 movePaperToFolder 直驱，无隔离
 * 档位 mock；桩只在 IPC 层（api 桩 workspaces.folderWork / papers.moveFolder /
 * library.list 与课题历史桥 spy）。
 *
 * 同步门 structuralWriteBlocked() 只是即时判据。只读参与者非空且无有效凭证时，移动
 * 已关闭的篇须本次 readFolderWork({ expected, target: { targetFolderId } })：
 * - 主端仍有历史、有可恢复的重做资格、写入在途或查询失败：零移动、零重载、提示
 *   一次，不自动续做；
 * - 已绑定非零版且两侧空不构成免核实：仍查重做资格，干净才放行且版本不变；
 * - 回执版本须等于起步版本；等待期间版本前进、来源四元组变化、新增未定稿修改或
 *   被移篇重新打开，都结束本次操作。
 * 三场景（只读开篇、存量图、定稿后开旁篇）的直接放行由真窗
 * tests/e2e/readonly-structural-write.spec.ts 承载；即时硬拒、无桥拒绝与同篇先关见
 * paper-move-gate 两档。
 * 旧版红因：旧门对只读参与者同步拒绝，readFolderWork 零调用——各例先过「本次核实
 * 已发出且入参精确」观察点，再改变输入。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy, toastStoreSpy } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  library: { list: vi.fn() },
  papers: { moveFolder: vi.fn() },
  workspaces: { folderWork: vi.fn() }
})

import { movePaperToFolder } from '../../../src/renderer/features/library/paper-move'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore, type TabState } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTopicFinalizeCoordinatorForTests } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  ensureTopicHistorySession,
  peekTopicHistorySession,
  resetTopicHistoryClientForTests,
  syncSnapshot
} from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { enqueueTabTask, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import type { FolderWork } from '../../../src/shared/history/folder-context'
import { makeTab } from '../../utils/factories'
import { deferred } from '../../utils/reader-note-raw-gates'
import { makeFolderContext } from './folder-scope-fixture'
import { CLEAN_FOLDER_WORK } from './local-entry-fixture'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

const SOURCE = makeFolderContext({ workspaceId: 'ws-rw4', generation: 'gen-rw4', folderId: 'f-1', folderEpoch: 0 })
const MOVED = 'p-b'
const SIDE = 'p-a'
const OTHER = 'f-2'
const MOVE_REQUIRED = '请先定稿保存，再移动文献'
const inspect = stubApi.workspaces.folderWork
const move = stubApi.papers.moveFolder
/** 课题历史桥 spy：只读观测定稿命令（submit）是否发出；不为核实绑定会话。 */
const history = { start: vi.fn(), snapshot: vi.fn(), submit: vi.fn(), acknowledge: vi.fn(), cancel: vi.fn() }
/** 主端定稿版本：历史桥与工作事实同源，供起步、回执、当前三处比对。 */
let mainVersion = 0

type Reply = { ok: true; data: FolderWork } | { ok: false; error: { code: string; message: string } }

/** 主端工作事实：来源恒为已核来源。 */
const workReply = (patch: Partial<FolderWork> = {}): Reply => ({
  ok: true,
  data: { source: SOURCE, version: mainVersion, ...CLEAN_FOLDER_WORK, ...patch }
})

const snapshotOf = (version: number) => ({
  status: 'active' as const,
  generation: SOURCE.generation,
  version,
  past: [],
  future: [],
  currentGeneration: SOURCE.generation,
  currentVersion: version
})

/** 两个文案入口（Toast 与 toast-store）合并读数，只取 [文案, 级别] 标量。 */
const prompts = (): Array<[string, string]> =>
  [...toastSpy.mock.calls, ...toastStoreSpy.mock.calls] as Array<[string, string]>

/** 有界微任务轮转：谓词成立即真，不靠超时制造红例。 */
async function reached(predicate: () => boolean, turns = 200): Promise<boolean> {
  for (let i = 0; i < turns && !predicate(); i += 1) await Promise.resolve()
  return predicate()
}
async function drain(turns = 20): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

/** 打开或替换一个只读签（默认无 U、无待写）；默认只带来源夹。 */
function openReadOnly(paperId: string, patch: Partial<TabState> = {}): void {
  const reader = useReaderStore.getState()
  useReaderStore.setState({
    tabs: { ...reader.tabs, [paperId]: makeTab(paperId, { folderId: SOURCE.folderId, ...patch }) },
    order: reader.order.includes(paperId) ? reader.order : [...reader.order, paperId],
    activeId: paperId
  })
}

/**
 * 扣住本次核实回包。先过观察点（本次核实已发出、入参精确），再把放行器交给调用方——
 * 调用方改变输入后放行。旧门零调用，在此观察点失败。
 */
async function holdInspect(reply: Reply = workReply()): Promise<{ flight: Promise<void>; release(): void }> {
  const held = deferred()
  inspect.mockImplementationOnce(async () => {
    await held.promise
    return reply
  })
  const flight = movePaperToFolder(MOVED, OTHER)
  const sent = await reached(() => inspect.mock.calls.length === 1)
  if (!sent) held.release()
  expect(sent, '本次移动须先核实来源工作').toBe(true)
  expect(inspect.mock.calls).toEqual([[{ expected: SOURCE, target: { targetFolderId: OTHER } }]])
  return { flight, release: held.release }
}

function resetDomain(): void {
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  resetLineageSessionsForTests()
  resetTabLanes()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
}

beforeEach(async () => {
  vi.clearAllMocks()
  mainVersion = 0
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [{ id: MOVED, folderId: SOURCE.folderId }], total: 1 } })
  move.mockResolvedValue({ ok: true, data: { ok: true } })
  inspect.mockReset()
  inspect.mockImplementation(async () => workReply())
  history.start.mockImplementation(async () => ({
    ok: true as const,
    data: { workspaceId: SOURCE.workspaceId, acknowledgedRequestId: 0, snapshot: snapshotOf(mainVersion) }
  }))
  history.snapshot.mockImplementation(async () => ({ ok: true as const, data: snapshotOf(mainVersion) }))
  window.apiHistoryIsolation = history as unknown as NonNullable<typeof window.apiHistoryIsolation>
  useLibraryStore.setState(createLibraryStoreInitialState())
  useLibraryStore.getState().installActiveContext(SOURCE)
  await useLibraryStore.getState().load()
  stubApi.library.list.mockClear()
  resetDomain()
})

afterEach(() => {
  delete window.apiHistoryIsolation
  resetDomain()
})

interface FactRow {
  name: string
  respond(): Reply
  /** 需求规定「提示先定稿」的两格锁定文案；在途与核不清只锁一次提示。 */
  text?: string
}

const MAIN_FACTS: FactRow[] = [
  { name: '仍有有效历史', respond: () => workReply({ hasHistory: true }), text: MOVE_REQUIRED },
  { name: '有可恢复的重做资格', respond: () => workReply({ hasRecoverableRemount: true }), text: MOVE_REQUIRED },
  { name: '写入在途', respond: () => workReply({ hasInFlight: true }) },
  { name: '查询失败', respond: () => ({ ok: false, error: { code: 'DB_ERROR', message: '未能读历史' } }) }
]

describe('RW4/D8 B1 移动按权威工作核实（真实 movePaperToFolder）', () => {
  it('未绑定·只读打开旁篇：本次核实干净→实发移动、列表重载、零定稿', async () => {
    openReadOnly(SIDE)
    const sideTab = useReaderStore.getState().tabs[SIDE]
    await movePaperToFolder(MOVED, OTHER)
    expect(inspect.mock.calls, '核实恰一，target 只带 targetFolderId').toEqual([
      [{ expected: SOURCE, target: { targetFolderId: OTHER } }]
    ])
    expect(move).toHaveBeenCalledTimes(1)
    expect(move).toHaveBeenCalledWith({ paperId: MOVED, toFolderId: OTHER })
    expect(stubApi.library.list, '成功收尾重载一次').toHaveBeenCalledTimes(1)
    expect(prompts()).toEqual([])
    expect(history.submit, '不发定稿').not.toHaveBeenCalled()
    expect(peekTopicHistorySession(), '不为核实建立历史会话').toBeNull()
    expect(useReaderStore.getState().tabs[SIDE] === sideTab, '只读签原实例不动').toBe(true)
  })

  it.each(MAIN_FACTS)('主端$name：零移动零重载、提示一次、不自动续做', async ({ respond, text }) => {
    openReadOnly(SIDE)
    inspect.mockImplementationOnce(respond)
    await movePaperToFolder(MOVED, OTHER)
    await drain()
    expect(inspect.mock.calls).toEqual([[{ expected: SOURCE, target: { targetFolderId: OTHER } }]])
    expect(move).not.toHaveBeenCalled()
    expect(stubApi.library.list).not.toHaveBeenCalled()
    const shown = prompts()
    expect(shown).toHaveLength(1)
    expect(shown[0]?.[1]).toBe('info')
    if (text !== undefined) expect(shown[0]?.[0]).toBe(text)
  })

  it('已绑定非零版、两侧空且无有效凭证：仍查重做资格——干净放行且版本不变，资格在场则拒', async () => {
    mainVersion = 3
    await ensureTopicHistorySession()
    inspect.mockResolvedValueOnce(workReply())
    await movePaperToFolder(MOVED, OTHER)
    expect(inspect, '空栈不免核实').toHaveBeenCalledTimes(1)
    expect(move).toHaveBeenCalledTimes(1)
    expect(history.submit, '不发定稿').not.toHaveBeenCalled()
    expect(peekTopicHistorySession()?.projection.snapshot?.version, '不推进定稿版本').toBe(3)
    inspect.mockResolvedValueOnce(workReply({ hasRecoverableRemount: true }))
    await movePaperToFolder(MOVED, OTHER)
    expect(move, '可恢复的重做资格在场不放行').toHaveBeenCalledTimes(1)
    expect(prompts()).toEqual([[MOVE_REQUIRED, 'info']])
  })

  it.each([
    { name: '回执版本与起步不符', reply: () => workReply({ version: mainVersion + 1 }), advance: false },
    { name: '等待回包期间版本前进', reply: () => workReply(), advance: true }
  ])('$name：结束本次操作，零移动', async ({ reply, advance }) => {
    mainVersion = 3
    await ensureTopicHistorySession()
    const { flight, release } = await holdInspect(reply())
    if (advance) {
      mainVersion = 4
      await syncSnapshot()
    }
    release()
    await flight
    expect(move).not.toHaveBeenCalled()
    expect(stubApi.library.list).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: '换到另一夹',
      change: () => useLibraryStore.getState().installActiveContext({ ...SOURCE, folderId: OTHER, folderEpoch: 1 })
    },
    { name: '同夹换了切夹序号', change: () => useLibraryStore.getState().installActiveContext({ ...SOURCE, folderEpoch: 1 }) },
    { name: '旁篇新增未定稿修改', change: () => openReadOnly(SIDE, { unfinalized: true }) },
    { name: '来源列表已不含被移篇', change: () => useLibraryStore.setState({ papers: [] }) },
    { name: '被移篇重新打开', change: () => openReadOnly(MOVED) }
  ])('回包前$name：结束本次操作，零移动零重载', async ({ change }) => {
    openReadOnly(SIDE)
    const { flight, release } = await holdInspect()
    try {
      change()
    } finally {
      release()
    }
    await flight
    await drain()
    expect(move, '不自动续做').not.toHaveBeenCalled()
    expect(stubApi.library.list).not.toHaveBeenCalled()
  })

  it('回包前旁篇新增在途写链（无未定稿）：结束本次操作，零移动零重载，链结束仍不自动重放', async () => {
    openReadOnly(SIDE)
    const inspectFlight = await holdInspect()
    const blockedWrite = deferred()
    const lane = enqueueTabTask(SIDE, () => blockedWrite.promise)
    try {
      inspectFlight.release()
      await inspectFlight.flight
      expect(move.mock.calls.length).toBe(0)
      expect(stubApi.library.list.mock.calls.length).toBe(0)
    } finally {
      blockedWrite.release()
      await lane
    }
    await drain()
    expect(move.mock.calls.length, '链结束仍不自动重放').toBe(0)
  })
})
