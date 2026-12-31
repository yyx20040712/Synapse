// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6a→T6.1-B 对照候选] library.store 真实 store 夹具（复审条件
 * C2/F5a——store 级断言归属；既有 library.store.test.ts 零改）。隔离档（文件级
 * vi.mock(isolation-build)=true）。
 *
 * [T6.1-B] FolderNav onChange 直连 setQuery 随范围收紧退役：真实入口=真实行
 * 点击/右键经 requestFolderSelection→严格 folderContext CAS→installActiveContext
 * →load（folder-nav-world 局部桥按实夹与 expected 核，非全局放行）。锁面：
 * blocked 时 query 前后深等价+非空选中保留+零 select/零新 load/零广播；放行时
 * select 核准换装原语义执行（offset 归零+清选中+恰一次 load）；同值重选=标签
 * 保留、原义刷新（零 select）。F-1（graph-review §阻断项）迁移：旧「同夹异图
 * 组合预检被拦」断言与新 C/G 判定互斥——两组合负例（T=G≠C、T≠G 且 T≠C）
 * 必保：拒绝提示、整份 query、非空选中、零普通列表/select/open-lineage 广播/
 * 目标图读/激活；同夹正例 T=C≠G 不误拦（零预定稿、一次广播、最终乙范围）。
 * 「缺省源」补真实夹夹具；保留真实 IO clean 未确认（F4）与防抖搜索各自对照。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { toastStoreSpy } from '../../utils/api-client-mock'
import {
  api,
  bootToFolderCurrent,
  busCount,
  busTotal,
  clickFolderRow,
  clickMenuItem,
  currentCtx,
  firstDisplayRead,
  folderScopeOf,
  F_JIA,
  F_YI,
  host,
  installCleanFolderWorkBridge,
  installFolderWorkFacts,
  installWorld,
  MAIN,
  mountElement,
  mountNav,
  plainReadScopes,
  resetBusCounts,
  resetWorldStores,
  rightClickRow,
  selectCalls,
  setCur,
  settle,
  unmountNav,
  verifyActiveFolder
} from './folder-nav-world'
import {
  clearReaderTabs,
  finalizeSuccessfully,
  installFinalizeBridge,
  installReaderNoteBridge,
  noteForwardsSeen,
  prepareGateBackend,
  resetGateInfra,
  seedReaderTab
} from './folder-nav-gate-world'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { topicFinalizeCredential } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { OPEN_LINEAGE_EVENT } from '../../../src/renderer/shared/open-lineage-bus'
import { ensureTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { FilterBar } from '../../../src/renderer/features/library/FilterBar'

const W6A_TEXT = TOPIC_SWITCH_FINALIZE_REQUIRED

beforeEach(() => {
  installWorld()
  resetWorldStores()
  resetBusCounts()
  prepareGateBackend()
  installFinalizeBridge()
  installReaderNoteBridge()
  seedReaderTab('p-w6lib-blk')
  // [T6.2] 跨夹拦截前提=主端工作事实（hasHistory/可恢复资格），由各负格经
  // installFolderWorkFacts 显式装配；定稿正例走净值干净事实（真实定稿挣得）。
  // 不设全局桥——缺桥/错包仍失败，不以存量标签或只读签冒充工作。
  toastStoreSpy.mockClear()
})

afterEach(async () => {
  await unmountNav()
  resetLineageSessionsForTests()
  clearReaderTabs()
  resetGateInfra()
})

describe('W6a 真实 store 夹具：blocked 时 query 等价+零 load IPC（验收 #2）', () => {
  it('主端有未定稿历史（显式工作事实）选异夹（真实行点击）：library.store query 前后深等价、非空选中保留、零 select/零新普通读/零广播/零目录重取、toast 恰一次', async () => {
    await bootToFolderCurrent(MAIN)
    // [T6.2] 负格前提=主端显式未定稿历史事实（hasHistory——完整来源 C CAS+目标实存核）。
    installFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    act(() => {
      useLibraryStore.setState({
        query: { ...useLibraryStore.getState().query, offset: 20, tagIds: ['t1'] },
        selectedId: 'p-kept'
      })
    })
    const queryBefore = useLibraryStore.getState().query
    const catalogCalls = api.folders.list.mock.calls.length
    await clickFolderRow(F_JIA)
    await settle()
    expect(useLibraryStore.getState().query).toEqual(queryBefore)
    expect(useLibraryStore.getState().selectedId, '真实非空选中保留').toBe('p-kept')
    expect(plainReadScopes(), '零新 load（boot 首读之外零新增）').toEqual([folderScopeOf(MAIN)])
    expect(selectCalls(), '零 select（选夹未提交主端）').toHaveLength(0)
    expect(api.folders.list.mock.calls.length, '拒绝零目录重取').toBe(catalogCalls)
    expect(busTotal(), '零导航广播').toBe(0)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
  })
})

describe('W6a 真实 store 夹具：定稿后放行与同值路径（验收 #5/#6）', () => {
  it('定稿成功（真实凭证）选异夹：放行→select(expected=主图实夹) 核准换装（offset 归零+清选中+load 恰一次）', async () => {
    // [T6.4] 定稿来源=已核活动夹且须与定稿桥同代：先绑定历史桥再首核（实核回执
    // 携绑定代），定稿在该已核 C 上建立凭证——boot 首读在前，定稿仍零业务读
    await ensureTopicHistorySession()
    await bootToFolderCurrent(MAIN)
    await finalizeSuccessfully()
    const expectedCtx = currentCtx() // 已绑历史代=定稿桥 GENERATION——expected 取实核回执
    expect(plainReadScopes(), '定稿零业务读；boot 首读恰一').toEqual([folderScopeOf(MAIN)])
    expect(topicFinalizeCredential(), '前提：真实定稿凭证（封口向量）在场').not.toBeNull()
    // [T6.2] 放行仍走真判据：真实定稿封口后的净值干净事实桥（不预清历史，
    // expected 与主端实夹 CAS；核对与目标核实同 installFolderWorkFacts）。
    installCleanFolderWorkBridge()
    await clickFolderRow(F_JIA)
    await settle()
    const q = useLibraryStore.getState().query
    expect(q.folderScope).toEqual(folderScopeOf(F_JIA))
    expect(q.offset).toBe(0)
    expect(useLibraryStore.getState().selectedId).toBeNull()
    expect(selectCalls(), '放行后真实 select 恰一次（expected=已核主图 C 整值）').toEqual([
      { kind: 'select', expected: expectedCtx, targetFolderId: F_JIA }
    ])
    expect(plainReadScopes(), '放行后原 load 恰一次（首读+目标读）').toEqual([
      folderScopeOf(MAIN),
      folderScopeOf(F_JIA)
    ])
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('同夹重选（无凭证同值豁免）：原 load 语义——tagIds 保留、offset 归零、清选中、恰一次刷新（零 select）', async () => {
    setCur(F_JIA) // 主端记住的最近有效夹——resolve 直装（无凭证不挡同值豁免）
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    act(() => {
      useLibraryStore.setState({ query: { ...useLibraryStore.getState().query, offset: 7, tagIds: ['t1'] } })
    })
    await clickFolderRow(F_JIA)
    await settle()
    const q = useLibraryStore.getState().query
    expect(q.folderScope).toEqual(folderScopeOf(F_JIA))
    expect(q.tagIds, '同值不判变更——tagIds 不清（原语义）').toEqual(['t1'])
    expect(q.offset, '同值重选原义归零偏移').toBe(0)
    expect(useLibraryStore.getState().selectedId).toBeNull()
    expect(plainReadScopes(), '同值仍走原 load（首读+重选恰两次）').toEqual([
      folderScopeOf(F_JIA),
      folderScopeOf(F_JIA)
    ])
    expect(selectCalls()).toHaveLength(0)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})

describe('W6a/F4 真实入口证据补强（审核 F4——不以谓词矩阵替代真实入口）', () => {
  it('真实落库且 IO clean 后点异夹仍被拦：W1 严查写冻结携最新值与 expected+pending 清零（独立查态）→真实行点击→query 等价+零 load+toast', async () => {
    // 先绑定历史桥，让首核和总评写入使用同一代，避免把代际冲突误判为未定稿拦截。
    await ensureTopicHistorySession()
    await bootToFolderCurrent(MAIN)
    // 真实写路径（[W9①] 隔离档总评落库经 W1 paper-note-save）：notes load→edit
    // →flushAllNow→W1 冻结载荷携最新正文与严查 expected、回显时戳被消费（IO
    // clean）；api.notes.save 零调用（零降级）。随后真实入口点击被拦
    seedReaderTab('p-w6lib')
    api.notes.get.mockResolvedValue({
      ok: true as const,
      data: { id: 'n-w6lib', paperId: 'p-w6lib', contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
    })
    await useNotesStore.getState().load('p-w6lib')
    useNotesStore.getState().edit('p-w6lib', { contentMd: 'W6 真实落库值' })
    expect(useNotesStore.getState().noteByPaper['p-w6lib']?.pending, '前提：编辑后待写').toBe(true)
    await useNotesStore.getState().flushAllNow()
    expect(noteForwardsSeen(), '真实落库证据：W1 冻结携最新值＋严查 expected（基线整行）').toEqual([
      {
        paperId: 'p-w6lib',
        contentMd: 'W6 真实落库值',
        expectedRow: { id: 'n-w6lib', paperId: 'p-w6lib', contentMd: '基线', createdAt: 't0', updatedAt: 't1' }
      }
    ])
    expect(api.notes.save, '零降级：api.notes.save 零调用').not.toHaveBeenCalled()
    expect(
      useNotesStore.getState().noteByPaper['p-w6lib']?.savedAt,
      '回显消费：savedAt=settledUnit 回显行 updatedAt（真实回执）'
    ).toBe('t2')
    expect(useNotesStore.getState().noteByPaper['p-w6lib']?.pending, '独立查态：IO clean（pending 清）').toBe(false)
    // [T6.2] 拦截前提=真实落库对应的主端未定稿历史事实（W1 已提交单元计入主端
    // 历史栈，完整来源 C CAS+目标实存核）；不以缺桥错误或存量冒充工作。
    installFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    act(() => {
      useLibraryStore.setState({ query: { ...useLibraryStore.getState().query, offset: 9 } })
    })
    const queryBefore = useLibraryStore.getState().query
    await clickFolderRow(F_YI)
    await settle()
    expect(useLibraryStore.getState().query, 'IO clean 后被拦——query 前后等价').toEqual(queryBefore)
    expect(plainReadScopes(), '零 load IPC（首读之外）').toEqual([folderScopeOf(MAIN)])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
  })

  it('F-1 组合负例 A（T=G≠C）：旧投影缓存同值不豁免——右键图缓存目标仍按 T≠C 拒绝，query/选中/C/广播/图读/激活全零', async () => {
    await bootToFolderCurrent(MAIN)
    // [T6.2] 负格前提=主端显式未定稿历史事实（hasHistory——完整来源 C CAS+目标实存核）。
    installFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    act(() => {
      useLibraryStore.getState().selectPaper('p-real-sentinel')
    })
    expect(useLibraryStore.getState().selectedId, '前提：真实选中哨兵在场').toBe('p-real-sentinel')
    await act(async () => {
      lineageRegistry.ensure(F_YI)
      lineageRegistry.activate(F_YI) // G=另一领域 ≠ 已核 C=主图
    })
    expect(lineageRegistry.activeFolder()).toBe(F_YI)
    const catalogCalls = api.folders.list.mock.calls.length
    rightClickRow(F_YI)
    await clickMenuItem('在脉络图中打开')
    await settle()
    expect(toastStoreSpy, '库页语境 W6a 文案（T≠C 真实跨夹拒绝——G 同值不豁免）').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
    expect(useLibraryStore.getState().selectedId, '拒绝——真实选中态保留').toBe('p-real-sentinel')
    expect(currentCtx()?.folderId, '已核 C 不变').toBe(MAIN)
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(selectCalls()).toHaveLength(0)
    expect(plainReadScopes(), '零普通列表读（首读之外）').toEqual([folderScopeOf(MAIN)])
    expect(api.folders.list.mock.calls.length, '拒绝零目录重取').toBe(catalogCalls)
    expect(busTotal(), '零 open-lineage/open-library 广播').toBe(0)
    expect(api.lineage.graph, '零目标图读').not.toHaveBeenCalled()
    expect(lineageRegistry.activeFolder(), '零激活').toBe(F_YI)
  })

  it('F-1 组合负例 B（T≠G 且 T≠C）：两维度均异值仍按 T≠C 拒绝——同一零副作用集', async () => {
    await bootToFolderCurrent(MAIN)
    // [T6.2] 负格前提=主端显式未定稿历史事实（hasHistory——完整来源 C CAS+目标实存核）。
    installFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    act(() => {
      useLibraryStore.getState().selectPaper('p-real-sentinel')
    })
    await act(async () => {
      lineageRegistry.ensure(F_YI)
      lineageRegistry.activate(F_YI) // G=另一领域；T=调研计划——两维均异
    })
    const catalogCalls = api.folders.list.mock.calls.length
    rightClickRow(F_JIA)
    await clickMenuItem('在脉络图中打开')
    await settle()
    expect(toastStoreSpy, '库页语境 W6a 文案（T≠C 拒绝）').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
    expect(useLibraryStore.getState().selectedId).toBe('p-real-sentinel')
    expect(currentCtx()?.folderId).toBe(MAIN)
    expect(selectCalls()).toHaveLength(0)
    expect(plainReadScopes()).toEqual([folderScopeOf(MAIN)])
    expect(api.folders.list.mock.calls.length, '拒绝零目录重取').toBe(catalogCalls)
    expect(busTotal()).toBe(0)
    expect(api.lineage.graph).not.toHaveBeenCalled()
    expect(lineageRegistry.activeFolder()).toBe(F_YI)
  })

  it('F-1 同夹正例（T=C≠G）：当前乙夹右键进乙图零误拦——不预定稿、恰一次广播、最终乙范围、零 select 零目标图读', async () => {
    setCur(F_YI)
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    await act(async () => {
      lineageRegistry.ensure(MAIN)
      lineageRegistry.activate(MAIN) // G=主图 ≠ 已核 C=乙——按 G 判即误拦（红）
    })
    rightClickRow(F_YI)
    await clickMenuItem('在脉络图中打开')
    await settle()
    expect(toastStoreSpy, 'T=C≠G 零误拦（graph-review F-1 正例）').not.toHaveBeenCalled()
    expect(busCount(OPEN_LINEAGE_EVENT), '恰一次进图广播').toBe(1)
    expect(selectCalls(), '同夹零 select（原语义零触）').toHaveLength(0)
    expect(currentCtx()?.folderId, '最终乙范围').toBe(F_YI)
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(F_YI))
    expect(plainReadScopes(), '同夹重选原义刷新（首读+重选）').toEqual([
      folderScopeOf(F_YI),
      folderScopeOf(F_YI)
    ])
    expect(topicFinalizeCredential(), '不预定稿：零定稿凭证（豁免不经门）').toBeNull()
    expect(api.lineage.graph, '零目标图读').not.toHaveBeenCalled()
  })

  it('真实搜索路径（FilterBar 挂载→防抖回写 search）不受门影响：零 toast+load 照常', async () => {
    await verifyActiveFolder()
    await firstDisplayRead()
    await mountElement(
      <FilterBar
        query={useLibraryStore.getState().query}
        onChange={(patch) => useLibraryStore.getState().setQuery(patch)}
      />
    )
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
    expect(plainReadScopes(), 'search 变更照常 load（首读+搜索读）').toEqual([
      folderScopeOf(MAIN),
      folderScopeOf(MAIN)
    ])
    expect(toastStoreSpy, '搜索路径零 toast').not.toHaveBeenCalled()
  })
})
