// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6a] library.store 真实 store 夹具（复审条件 C2/F5a——store
 * 级断言归属：blocked 时 query 快照等价+零 load IPC；放行时 setQuery 原语义
 * 执行含 scopeChanged 分支；同值重选=scopeChanged=false 路径仍触发原 load）。
 * FolderNav onChange 直连真实 useLibraryStore.setQuery（LibraryPage 同接线形
 * 态）；既有 library.store.test.ts 零改。隔离档（文件级 vi.mock=true）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

type Folder = { id: string; name: string; position: number; paperCount: number }
const folder = (id: string, name: string, paperCount = 0): Folder => ({ id, name, position: 0, paperCount })

let foldersNow: Folder[] = [folder('__main__', '主图', 2), folder('f-1', '调研计划', 1), folder('f-2', '另一领域', 0)]
const stubApi = makeApiStub({
  library: { list: vi.fn() },
  folders: { list: vi.fn() },
  lineage: { graph: vi.fn() },
  notes: { get: vi.fn(), save: vi.fn() }
})

import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { installNoteTopicBridge } from '../../../src/renderer/shared/history/note-topic-ports'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  installW5FinalizeTestHooks,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { FolderNav } from '../../../src/renderer/features/library/FolderNav'
import { FilterBar } from '../../../src/renderer/features/library/FilterBar'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const generation = 'w6-lib-store:1'
let bridgeVersion = 0
/** [W9① 观察面] W1 paper-note-save 冻结载荷捕获（真实落库证据单源）。 */
interface NoteForwardCapture {
  paperId: string
  contentMd: string
  expectedRow: unknown
}
let noteForwards: NoteForwardCapture[] = []

function installBridge(): void {
  bridgeVersion = 0
  noteForwards = []
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: { request: { requestId: number; unit?: { unitId: string; command: string; forward?: Record<string, unknown> } } }) => {
      bridgeVersion += 1
      // [W9① 主控裁决：观察/注入点迁移] 总评落库走 W1 paper-note-save——桥按
      // 真实 coordinator 合约回 committed＋settledUnit（回显行=载荷 after 同源），
      // 冻结载荷捕获为「真实落库证据」断言单源；其余命令维持通用 committed。
      const unit = req.request.unit
      if (unit?.command === 'paper-note-save') {
        const forward = unit.forward as { workspaceId: string; paperId: string; contentMd: string; expectedRow: unknown }
        noteForwards.push({ paperId: forward.paperId, contentMd: forward.contentMd, expectedRow: forward.expectedRow })
        const baseline = forward.expectedRow as { id: string; createdAt: string } | null
        const echo = {
          id: baseline?.id ?? 'n-w6lib',
          paperId: forward.paperId,
          contentMd: forward.contentMd,
          createdAt: baseline?.createdAt ?? 't0',
          updatedAt: 't2'
        }
        const restore = (expected: unknown, row: unknown) => ({
          kind: 'paper-note-restore', workspaceId: forward.workspaceId, paperId: forward.paperId,
          noteId: echo.id, expected, row
        })
        const undoRow = baseline ?? { ...echo, contentMd: '' }
        return {
          ok: true as const,
          data: topicHistoryResponseSchema.parse({
            generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
            currentGeneration: generation, currentVersion: bridgeVersion,
            settledUnit: {
              unitId: unit.unitId, domain: 'reader', scopeId: [forward.paperId], command: 'paper-note-save',
              forward: { kind: 'paper-note-save', workspaceId: forward.workspaceId, paperId: forward.paperId, before: baseline, after: echo },
              inverse: { undo: restore(echo, undoRow), redo: restore(undoRow, echo) }
            }
          })
        }
      }
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
          currentGeneration: generation, currentVersion: bridgeVersion
        })
      }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

async function finalizeSuccessfully(): Promise<void> {
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-w6lib': makeTab('p-w6lib', { instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
    order: [...s.order, 'p-w6lib'],
    activeId: 'p-w6lib'
  }))
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

let root: Root | null = null
let host: HTMLDivElement | null = null

/** FolderNav→真实 store 接线（LibraryPage 同形态：onChange=setQuery） */
async function renderWithRealStore(): Promise<void> {
  await act(async () => {
    root?.render(
      <FolderNav
        query={useLibraryStore.getState().query}
        onChange={(patch) => useLibraryStore.getState().setQuery(patch)}
        onMutated={() => undefined}
      />
    )
  })
  await settle()
}

async function settle(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

function navRow(label: string): HTMLButtonElement | undefined {
  return [...(host?.querySelectorAll<HTMLButtonElement>('.lib-fn-row') ?? [])].find((b) =>
    (b.textContent ?? '').startsWith(label)
  )
}

async function click(el: HTMLElement | undefined): Promise<void> {
  expect(el).toBeDefined()
  await act(async () => {
    el!.click()
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.library.list.mockReset()
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  stubApi.folders.list.mockReset()
  foldersNow = [folder('__main__', '主图', 2), folder('f-1', '调研计划', 1), folder('f-2', '另一领域', 0)]
  stubApi.folders.list.mockImplementation(async () => ({ ok: true, data: foldersNow }))
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [], paperMetrics: {}, lineTypes: [], pubNos: {} } })
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  // [W9①] reader→notes 组合端口装桥（总评 W1 正向信封 originInstance 来源——
  // 与生产 installTopicHistoryIsolationCommands 同一查表面）
  installNoteTopicBridge({ tabInstanceIdOf: (paperId) => useReaderStore.getState().tabs[paperId]?.instanceId })
  installW5FinalizeTestHooks()
  // 裁决 13：blocked 判定前提=课题有可定稿对象——seed 一个 reader tab
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-w6lib-blk': makeTab('p-w6lib-blk', { instanceId: 'i1', editRevision: 0 } as never) },
    order: [...s.order, 'p-w6lib-blk'],
    activeId: 'p-w6lib-blk'
  }))
  useLibraryStore.setState({
    papers: [],
    total: 0,
    query: { sort: 'added_desc', offset: 0, limit: 50 },
    selectedId: null,
    loading: false,
    error: null,
    detailOpen: null
  })
  toastStoreSpy.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
  delete (window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks
})

describe('W6a 真实 store 夹具：blocked 时 query 等价+零 load IPC（验收 #2）', () => {
  it('无凭证选异夹：library.store query 前后深等价、library.list 零调用、toast 恰一次', async () => {
    useLibraryStore.setState({ query: { sort: 'added_desc', offset: 20, limit: 50, tagIds: ['t1'] } })
    const queryBefore = useLibraryStore.getState().query
    await renderWithRealStore()
    await click(navRow('调研计划'))
    await settle()
    expect(useLibraryStore.getState().query).toEqual(queryBefore)
    expect(useLibraryStore.getState().selectedId).toBeNull()
    expect(stubApi.library.list).not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  })
})

describe('W6a 真实 store 夹具：定稿后放行与同值路径（验收 #5/#6）', () => {
  it('定稿成功（真实凭证）选异夹：放行→setQuery 原语义（offset 归零+清选中+load 恰一次）', async () => {
    await finalizeSuccessfully()
    await renderWithRealStore()
    expect(stubApi.library.list).not.toHaveBeenCalled()
    await click(navRow('调研计划'))
    await settle()
    const q = useLibraryStore.getState().query
    expect(q.folderScope).toEqual({ kind: 'folder', folderId: 'f-1' })
    expect(q.offset).toBe(0)
    expect(stubApi.library.list, '放行后原 load 恰一次').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('同夹重选（无凭证同值豁免）：scopeChanged=false 路径——tagIds 保留、load 仍触发（原 load 语义零触）', async () => {
    useLibraryStore.setState({ query: { sort: 'added_desc', offset: 7, limit: 50, tagIds: ['t1'], folderScope: { kind: 'folder', folderId: 'f-1' } } })
    await renderWithRealStore()
    await click(navRow('调研计划'))
    await settle()
    const q = useLibraryStore.getState().query
    expect(q.folderScope).toEqual({ kind: 'folder', folderId: 'f-1' })
    expect(q.tagIds, '同值不判变更——tagIds 不清（原语义）').toEqual(['t1'])
    expect(stubApi.library.list, '同值仍走原 load（既有语义零触）').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})


describe('W6a/F4 真实入口证据补强（审核 F4——不以谓词矩阵替代真实入口）', () => {
  it('真实落库且 IO clean 后点异夹仍被拦：W1 严查写冻结携最新值与 expected+pending 清零（独立查态）→click→query 等价+零 load+toast', async () => {
    // 真实写路径（[W9①] 隔离档总评落库经 W1 paper-note-save）：notes load→edit
    // →flushAllNow→W1 冻结载荷携最新正文与严查 expected、回显时戳被消费（IO
    // clean）；api.notes.save 零调用（零降级）。随后真实入口点击被拦
    useReaderStore.setState((s) => ({
      tabs: { ...s.tabs, 'p-w6lib': makeTab('p-w6lib', { instanceId: 'i1' } as never) },
      order: [...s.order, 'p-w6lib']
    }))
    stubApi.notes.get.mockResolvedValue({
      ok: true as const,
      data: { id: 'n-w6lib', paperId: 'p-w6lib', contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
    })
    await useNotesStore.getState().load('p-w6lib')
    useNotesStore.getState().edit('p-w6lib', { contentMd: 'W6 真实落库值' })
    expect(useNotesStore.getState().noteByPaper['p-w6lib']?.pending, '前提：编辑后待写').toBe(true)
    await useNotesStore.getState().flushAllNow()
    expect(noteForwards, '真实落库证据：W1 冻结携最新值＋严查 expected（基线整行）').toEqual([
      {
        paperId: 'p-w6lib',
        contentMd: 'W6 真实落库值',
        expectedRow: { id: 'n-w6lib', paperId: 'p-w6lib', contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
      }
    ])
    expect(stubApi.notes.save, '零降级：api.notes.save 零调用').not.toHaveBeenCalled()
    expect(
      useNotesStore.getState().noteByPaper['p-w6lib']?.savedAt,
      '回显消费：savedAt=settledUnit 回显行 updatedAt（真实回执）'
    ).toBe('t2')
    expect(useNotesStore.getState().noteByPaper['p-w6lib']?.pending, '独立查态：IO clean（pending 清）').toBe(false)
    useLibraryStore.setState({ query: { sort: 'added_desc', offset: 9, limit: 50 } })
    const queryBefore = useLibraryStore.getState().query
    await renderWithRealStore()
    await click(navRow('另一领域'))
    await settle()
    expect(useLibraryStore.getState().query, 'IO clean 后被拦——query 前后等价').toEqual(queryBefore)
    expect(stubApi.library.list, '零 load IPC').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
  })

  it('同夹异图组合预检保留真实选中态（真实 store 选中哨兵非空）', async () => {
    // 真实入口链：selectPaper 置真实选中→右键 f-1 在脉络图中打开（活动图=f-2 异图，
    // 裁决 12 组合键）→被拦→selectedId 与 query 均保留
    useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50, folderScope: { kind: 'folder', folderId: 'f-1' } } })
    await renderWithRealStore()
    useLibraryStore.getState().selectPaper('p-real-sentinel')
    expect(useLibraryStore.getState().selectedId, '前提：真实选中哨兵在场').toBe('p-real-sentinel')
    await act(async () => {
      lineageRegistry.ensure('f-2')
      lineageRegistry.activate('f-2')
    })
    rightClickRow('调研计划')
    await clickMenuButton('在脉络图中打开')
    await settle()
    expect(useLibraryStore.getState().selectedId, '组合预检被拦——真实选中态保留').toBe('p-real-sentinel')
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: 'f-1' })
    expect(toastStoreSpy, '库页语境 W6a 文案').toHaveBeenCalledTimes(1)
  })

  it('真实搜索路径（FilterBar 挂载→防抖回写 search）不受门影响：零 toast+load 照常', async () => {
    useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50 } })
    await act(async () => {
      root?.render(
        <FilterBar
          query={useLibraryStore.getState().query}
          onChange={(patch) => useLibraryStore.getState().setQuery(patch)}
        />
      )
    })
    await settle()
    const input = host?.querySelector<HTMLInputElement>('input[aria-label="搜索文献"]')
    if (input === null || input === undefined) throw new Error('搜索框未渲染')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(input, 'W6 关键词')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // 防抖 300ms——真实计时器等待回写
    await act(async () => {
      await new Promise((r) => setTimeout(r, 450))
    })
    await settle()
    expect(useLibraryStore.getState().query.search, '真实搜索回写（不含 folderScope——零门）').toBe('W6 关键词')
    expect(stubApi.library.list, 'search 变更照常 load').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy, '搜索路径零 toast').not.toHaveBeenCalled()
  })
})

/** FolderNav 行右键（真实挂载面辅助——本文件 FolderNav 挂载复用） */
function rightClickRow(label: string): void {
  const row = navRow(label)
  if (row === undefined) throw new Error(`行未渲染：${label}`)
  act(() => {
    row.dispatchEvent(new MouseEvent('contextmenu', { clientX: 210, clientY: 160, bubbles: true, cancelable: true }))
  })
}

function clickMenuButton(label: string): Promise<void> {
  const btn = [...(host?.querySelectorAll<HTMLButtonElement>('[data-testid="folder-menu"] button') ?? [])].find(
    (b) => (b.textContent ?? '').includes(label)
  )
  if (btn === undefined) throw new Error(`菜单项未渲染：${label}`)
  return click(btn)
}
