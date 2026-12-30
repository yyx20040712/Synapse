// @vitest-environment jsdom
/**
 * [F-STRUCTGATE-01] paper-move-gate —— 文献移动前置保存门（真实
 * movePaperToFolder 业务入口直驱；文件级装配=无隔离 mock；隔离档矩阵在
 * paper-move-gate-isolation.test.tsx）。
 *
 * 锁面（移动门判定矩阵）：B8=quitDirty（reader IO 两源 ∪ lineage 实际 IO ∪
 * 悬浮笔记草稿）∨ readerUnfinalized ∨ lineageUnfinalized ∨ 任一打开篇
 * laneDepth>0 → 拦：零 moveFolder IPC、零列表重载、零改选、一次「请先定稿保存，
 * 再移动文献」info 提示；不自动 flush/保存/定稿，解除条件不自动续办，用户重发
 * 才派发一次。B8 全空 → 放行走现有即时移动。即时读=getState 同 tick 现态
 * （非上一次 render/拖拽开始时的布尔）。[W12-E2 02d] W6 verdict 无档位短路：
 * 课题面非空（lineage 会话图内容）缺凭证→同门拦截（提示仍恰一次、W6 文案不
 * 穿透）；backend off 不再短路（全空豁免照常放行、B8 拦不豁免）。
 * [R13 同篇先关门之后] 被移动篇恒已关；仍打开/有待写的拦截源均为旁篇——
 * 本件矩阵全部落在结构写门，不被同篇先关门遮盖。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy, toastStoreSpy } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  library: { list: vi.fn() },
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn() },
  tags: { list: vi.fn() }
})

import { movePaperToFolder } from '../../../src/renderer/features/library/paper-move'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { enqueueTabTask, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { makeTab } from '../../utils/factories'
import { makeFolderContext } from './folder-scope-fixture'

const MSG = '请先定稿保存，再移动文献'
const LIST_ROW = { ok: true, data: { items: [{ id: 'p1', folderId: 'f-1' }], total: 1 } }

/** 打开 p1 的 reader tab（可 patch U/dirty） */
function seedReaderTab(paperId: string, unfinalized = false): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { unfinalized }) },
    order: [paperId],
    activeId: paperId
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.library.list.mockResolvedValue(LIST_ROW)
  stubApi.folders.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  stubApi.papers.moveFolder.mockResolvedValue({ ok: true, data: { ok: true } })
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  useLibraryStore.setState({ selectedId: null })
  // [T6.1 局部夹具] 显式安装已核实夹（生产换装单点；C.folderId=LIST_ROW 行实际
  // folderId 'f-1'，install 同步对齐 query.folderScope）——放行格成功收尾的列表
  // 重载出站门按真实范围通过；B8/W6 拦截矩阵不读 C，零 IPC/零重载断言原样
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'ws-move', generation: 'gen-move', folderId: 'f-1', folderEpoch: 0 })
  )
  resetLineageSessionsForTests()
  resetTabLanes()
  toastSpy.mockClear()
  toastStoreSpy.mockClear()
})

afterEach(() => {
  setNoteDraftSnapshot(null)
  resetLineageSessionsForTests()
  resetTabLanes()
  configureReaderHistoryBackend('reader')
})

describe('F-STRUCTGATE-01 移动前置保存门·常规档（B8 拦/放矩阵）', () => {
  it('B8 全空→放行：moveFolder 恰一、列表重载、行仍在→选中保持、零提示', async () => {
    useLibraryStore.setState({ selectedId: 'p1' })
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder).toHaveBeenCalledTimes(1)
    expect(stubApi.papers.moveFolder).toHaveBeenCalledWith({ paperId: 'p1', toFolderId: 'f-1' })
    expect(stubApi.library.list, '成功收尾走列表重载').toHaveBeenCalledTimes(1)
    expect(useLibraryStore.getState().selectedId, '行仍在视图→保持').toBe('p1')
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('拦：旁篇 reader U（已打开未定稿）→零 IPC 零重载零改选、提示恰一次、无 W6 文案', async () => {
    seedReaderTab('p2', true)
    const flushSpy = vi.spyOn(useNotesStore.getState(), 'flushNow')
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(stubApi.library.list).not.toHaveBeenCalled()
    expect(useLibraryStore.getState().selectedId, '目标归属/选中不动').toBeNull()
    expect(flushSpy, '不自动保存').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
    expect(toastStoreSpy, 'W6 切换文案不穿透').not.toHaveBeenCalled()
  })

  it('拦：quitDirty 两源——旁篇 notes pending（打开 tab）与悬浮笔记草稿', async () => {
    seedReaderTab('p2', false)
    useNotesStore.setState({
      noteByPaper: { p2: { contentMd: 'x', saving: false, savedAt: null, pending: true, saveFailed: false } }
    })
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    setNoteDraftSnapshot({ noteId: 'fn-move', text: '悬浮笔记草稿' })
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(2)
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
  })

  it('拦：lineage 两轴分立——全图实际 IO（Q≥1）与挂起会话 U（IO clean）', async () => {
    useLineageStore.setState({ saveStatus: 'dirty', queue: [{ kind: 'remove-edge', id: 'e-x' }] })
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, '实际 IO 待写拦').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    resetLineageSessionsForTests()
    useLineageStore.setState({ unfinalized: true, queue: [], saveStatus: 'clean' })
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, '仅 U（挂起图未定稿）也拦').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(2)
  })

  it('拦：旁篇链待写 laneDepth>0（已打开篇入链未 settle）', async () => {
    seedReaderTab('p2', false)
    void enqueueTabTask('p2', () => new Promise<boolean>(() => undefined))
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
  })

  it('同 tick 改 store 再点：门读 getState 现态——置旁篇 U 立即拦；清 U 后旁篇在场仍拦（参与者非空、无凭证）；关篇立即放', async () => {
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder).toHaveBeenCalledTimes(1)
    seedReaderTab('p2', true) // 同 tick 置旁篇 U（不等 React 下一轮）
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, '现态 U 在→拦').toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledTimes(1)
    useReaderStore.setState({ tabs: { p2: makeTab('p2', { unfinalized: false }) } })
    await movePaperToFolder('p1', 'f-1')
    // [W12-E2 02d] W6 verdict 无短路：旁篇打开在场=可定稿参与者非空、无凭证→不直通
    expect(stubApi.papers.moveFolder, '清 U 后旁篇在场→仍拦').toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledTimes(2)
    useReaderStore.setState({ tabs: {}, order: [], activeId: null }) // 同 tick 关旁篇（课题面回空——第零级豁免）
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, '现态关篇→放行').toHaveBeenCalledTimes(2)
    expect(toastSpy).toHaveBeenCalledTimes(2)
  })

  it('解除条件不自动续办：拦后清 U 零 IPC 零新提示（旁篇在场仍拦）；关篇后用户重发才恰一次', async () => {
    seedReaderTab('p2', true)
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder).not.toHaveBeenCalled()
    useReaderStore.setState({ tabs: { p2: makeTab('p2', { unfinalized: false }) } })
    for (let i = 0; i < 4; i += 1) await Promise.resolve()
    expect(stubApi.papers.moveFolder, '无自动移动').not.toHaveBeenCalled()
    expect(toastSpy, '无自动补发提示').toHaveBeenCalledTimes(1)
    useReaderStore.setState({ tabs: {}, order: [], activeId: null }) // 关旁篇=课题面回空（第零级豁免）
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, '重发恰一次').toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })

  it('课题面非空缺凭证（W6 verdict 无档位短路）：零 IPC、提示恰一次、W6 文案不穿透', async () => {
    const entry = lineageRegistry.ensure('f-move-gate')
    entry.data.nodes = [{ id: 'n-g', paperId: 'pg', title: '图卡', year: 2026, month: 1, slot: 0, folderId: 'f-move-gate', x: 0, y: 0, createdAt: '', updatedAt: '' }]
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, '课题面未定稿不直通').not.toHaveBeenCalled()
    expect(stubApi.library.list).not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith(MSG, 'info')
    expect(toastStoreSpy, 'W6 切换文案不穿透').not.toHaveBeenCalled()
  })

  it('backend off 不再短路：全空豁免照常放行；B8 在仍拦（off 不豁免 B8）', async () => {
    configureReaderHistoryBackend('off')
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, 'off 档全空照常放行').toHaveBeenCalledTimes(1)
    seedReaderTab('p2', true)
    await movePaperToFolder('p1', 'f-1')
    expect(stubApi.papers.moveFolder, 'off 不豁免 B8').toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })
})
