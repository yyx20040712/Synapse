// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6a→T6.1-B 对照候选] FolderNav 三用户点过真实编排链的定稿门
 * 对照（复审条件 C2——既有 folder-nav 面零改全绿史料的等强替代；隔离档新用例
 * 一律本文件，文件级 vi.mock(isolation-build)=true＋桥桩＋backend=reader 不变）。
 *
 * [T6.1-B] onChange/lastPatch 观察点随范围收紧退役：行点击/右键进图改走
 * requestFolderSelection 唯一请求入口（严格 folderContext CAS——局部桥按实夹
 * 与 expected 核，非全局放行）。锁面（计划 §2 验收等强替代）：真实异夹→主图
 * （T≠C）被拦——toastStoreSpy 恰一次 W6a 文案、零 select、零新普通读、整份
 * query 与非空选中及已核 C 不变、三总线零广播、零目录重取；「全部文献」合计
 * 虚拟行已退役——异值拦/同值直达的替代=真实异夹被拦与主图同夹重选零门
 * （tests-map §导航行）。豁免与内部收口零拦（F3）：同夹重选放行（含 F-1 同夹
 * 正例 T=C≠G 右键不误拦——按图缓存 G 误拦即红、零 select、不预定稿）、
 * useFolderDelete 删当前夹回退与 folders.changed 选中夹消失回退=经
 * requestActiveFolderRecheck 核实主图安装（resolve 核归属、补主夹），零 toast。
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
  fallbackToMain,
  fireFoldersChanged,
  firstDisplayRead,
  folder,
  folderScopeOf,
  F_JIA,
  F_YI,
  host,
  installFolderWorkFacts,
  installWorld,
  MAIN,
  mountNav,
  plainReadScopes,
  resetBusCounts,
  resetWorldStores,
  rightClickRow,
  selectCalls,
  selectedFolderIds,
  setCatalog,
  setCur,
  settle,
  unmountNav,
  verifyActiveFolder,
  waitFor
} from './folder-nav-world'
import {
  clearReaderTabs,
  installHistoryIsolationStub,
  prepareGateBackend,
  resetGateInfra,
  seedReaderTab
} from './folder-nav-gate-world'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { hasPendingNavigationWork } from '../../../src/renderer/app/folder-work'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { topicFinalizeCredential } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { OPEN_LINEAGE_EVENT } from '../../../src/renderer/shared/open-lineage-bus'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'

const W6A_TEXT = TOPIC_SWITCH_FINALIZE_REQUIRED

beforeEach(() => {
  installWorld()
  resetWorldStores()
  resetBusCounts()
  prepareGateBackend()
  installHistoryIsolationStub()
  seedReaderTab('p-w6a-blk')
  // [T6.2] 跨夹拦截前提=主端工作事实（hasHistory/可恢复资格），由各负格经
  // installFolderWorkFacts 显式装配；不设全局桥——缺桥/错包仍失败，不以存量
  // 标签或只读签冒充工作。
  toastStoreSpy.mockClear()
})

afterEach(async () => {
  await unmountNav()
  resetLineageSessionsForTests()
  clearReaderTabs()
  resetGateInfra()
})

describe('W6a 隔离档真实链被拦面（T≠C——计划 §2 验收等强替代）', () => {
  it('点真实异夹行（T≠C）：W6a toast 恰一次、零 select、零新普通读、整份 query 与非空选中及已核 C 不变、零广播零目录重取', async () => {
    await bootToFolderCurrent(MAIN)
    // [T6.2] 负格前提=主端显式未定稿历史事实（hasHistory——完整来源 C CAS+目标实存核）。
    installFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    act(() => {
      useLibraryStore.setState({
        query: { ...useLibraryStore.getState().query, tagIds: ['t1'], offset: 20 },
        selectedId: 'p-kept'
      })
    })
    const queryBefore = useLibraryStore.getState().query
    const catalogCalls = api.folders.list.mock.calls.length
    await clickFolderRow(F_JIA)
    await settle()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
    expect(selectCalls()).toHaveLength(0)
    expect(plainReadScopes(), '零目标读（boot 首读之外零新增）').toEqual([folderScopeOf(MAIN)])
    expect(useLibraryStore.getState().query).toEqual(queryBefore)
    expect(useLibraryStore.getState().selectedId, '非空选中保留').toBe('p-kept')
    expect(currentCtx()?.folderId, '已核 C 不变').toBe(MAIN)
    expect(selectedFolderIds()).toEqual([MAIN])
    expect(api.folders.list.mock.calls.length).toBe(catalogCalls)
    expect(busTotal(), '拒绝零广播（本链此前挣得的广播一并收回）').toBe(0)
  })

  it('点主图行（T≠C 已核异夹）：同 W6a 拒绝面——「全部文献」虚拟行退役后异值拦=真实夹→主图（原查询与选中不变）', async () => {
    setCur(F_JIA) // 主端记住的最近有效夹——resolve 直装，不经点击不经门
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    expect(useLibraryStore.getState().ctx?.folderId).toBe(F_JIA)
    // [T6.2] 负格前提=主端显式未定稿历史事实（hasHistory——完整来源 C CAS+目标实存核）。
    installFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    act(() => {
      useLibraryStore.setState({
        query: { ...useLibraryStore.getState().query, tagIds: ['t1'], offset: 7 },
        selectedId: 'p-kept'
      })
    })
    const queryBefore = useLibraryStore.getState().query
    const catalogCalls = api.folders.list.mock.calls.length
    await clickFolderRow(MAIN)
    await settle()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
    expect(selectCalls()).toHaveLength(0)
    expect(plainReadScopes(), '零目标读（首读之外零新增）').toEqual([folderScopeOf(F_JIA)])
    expect(useLibraryStore.getState().query).toEqual(queryBefore)
    expect(useLibraryStore.getState().selectedId).toBe('p-kept')
    expect(selectedFolderIds()).toEqual([F_JIA])
    expect(api.folders.list.mock.calls.length, '拒绝零目录重取').toBe(catalogCalls)
    expect(busTotal()).toBe(0)
  })

  it('右键「在脉络图中打开」（T≠C）：菜单关闭保留（交互反馈非数据面）+零 select 零 OPEN_LINEAGE_EVENT+W6a', async () => {
    await bootToFolderCurrent(MAIN)
    // [T6.2] 负格前提=主端显式未定稿历史事实（hasHistory——完整来源 C CAS+目标实存核）。
    installFolderWorkFacts({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    const catalogCalls = api.folders.list.mock.calls.length
    rightClickRow(F_JIA)
    await clickMenuItem('在脉络图中打开')
    await settle()
    expect(host?.querySelector('[data-testid="folder-menu"]'), '菜单关闭=交互反馈保留').toBeNull()
    expect(busCount(OPEN_LINEAGE_EVENT), 'open-lineage 总线不派发（零 requestOpenLineage）').toBe(0)
    expect(selectCalls(), '零 select（选夹未提交主端）').toHaveLength(0)
    expect(plainReadScopes(), '零目标读').toEqual([folderScopeOf(MAIN)])
    expect(api.folders.list.mock.calls.length, '拒绝零目录重取').toBe(catalogCalls)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(W6A_TEXT, 'info')
  })
})

describe('W6a 同夹豁免与 F-1 同夹正例（T=C——不按图缓存 G 误拦）', () => {
  it('裁决 12 组合预检退役→F-1 同夹正例（T=C≠G 右键放行）：按 G 误拦即红——零 toast、恰一次广播、零 select、不预定稿', async () => {
    setCur(F_YI)
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    // 图与库分叉：旧投影 G=主图（picker 已切），已核 C=另一领域——旧组合键会误拦
    await act(async () => {
      lineageRegistry.ensure(MAIN)
      lineageRegistry.activate(MAIN)
    })
    expect(lineageRegistry.activeFolder()).toBe(MAIN)
    rightClickRow(F_YI)
    await clickMenuItem('在脉络图中打开')
    await settle()
    expect(toastStoreSpy, '同夹意图不因 G≠C 误拦（按 G 判即红）').not.toHaveBeenCalled()
    expect(busCount(OPEN_LINEAGE_EVENT), '同值豁免放行——requestOpenLineage 恰一次').toBe(1)
    expect(selectCalls(), '同夹零 select（原语义零触）').toHaveLength(0)
    expect(currentCtx()?.folderId).toBe(F_YI)
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(F_YI))
    expect(plainReadScopes(), '同夹重选原义刷新恰一次（首读+重选）').toEqual([
      folderScopeOf(F_YI),
      folderScopeOf(F_YI)
    ])
    expect(topicFinalizeCredential(), '不预定稿：零定稿凭证（豁免不经门）').toBeNull()
  })

  it('裁决 12 组合豁免保留（同图且同夹右键放行）：两维度均同值→原语义零触——零 toast+一次广播+零 select', async () => {
    setCur(F_YI)
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    await act(async () => {
      lineageRegistry.ensure(F_YI)
      lineageRegistry.activate(F_YI)
    })
    rightClickRow(F_YI)
    await clickMenuItem('在脉络图中打开')
    await settle()
    expect(toastStoreSpy).not.toHaveBeenCalled()
    expect(busCount(OPEN_LINEAGE_EVENT), '同图同夹→放行（requestOpenLineage 照常）').toBe(1)
    expect(selectCalls()).toHaveLength(0)
    expect(plainReadScopes()).toEqual([folderScopeOf(F_YI), folderScopeOf(F_YI)])
  })
})

describe('W6a 隔离档豁免与内部收口零拦（F3——隔离档零 toast 用例）', () => {
  it('同夹重选（验收 #5）：零 toast 零 select，同值豁免原义执行——归零偏移、清选中、标签保留、刷新恰一次', async () => {
    await bootToFolderCurrent(MAIN)
    act(() => {
      useLibraryStore.setState({
        query: { ...useLibraryStore.getState().query, tagIds: ['t1'], offset: 7 },
        selectedId: 'p-kept'
      })
    })
    await clickFolderRow(MAIN)
    await settle()
    const q = useLibraryStore.getState().query
    expect(q.folderScope).toEqual(folderScopeOf(MAIN))
    expect(q.tagIds, '同值不判变更——标签保留（原语义）').toEqual(['t1'])
    expect(q.offset, '同值重选原义归零偏移').toBe(0)
    expect(useLibraryStore.getState().selectedId, '同值重选清选中（原语义）').toBeNull()
    expect(plainReadScopes(), '同值仍走原刷新恰一次（首读+重选）').toEqual([
      folderScopeOf(MAIN),
      folderScopeOf(MAIN)
    ])
    expect(selectCalls()).toHaveLength(0)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('主图同夹重选零门（验收 #7——「全部文献」退役后主图直达）：零 toast、零 select、原义刷新恰一次', async () => {
    await bootToFolderCurrent(MAIN)
    await clickFolderRow(MAIN)
    await settle()
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(plainReadScopes()).toEqual([folderScopeOf(MAIN), folderScopeOf(MAIN)])
    expect(selectCalls()).toHaveLength(0)
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })

  it('useFolderDelete 删当前选中夹回退（内部收口——验收 #7）：零 toast、经重核 resolve 核归属回主图+恰一次主图读', async () => {
    setCur(F_JIA)
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    fallbackToMain() // 主端结构回退裁决：删当前夹后实夹=主图 epoch+1
    setCatalog([folder(MAIN, '主图', 2)])
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    rightClickRow(F_JIA)
    await clickMenuItem('删除文件夹')
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN), '重核回主图未落定').toBe(true)
    expect(api.folders.delete).toHaveBeenCalledWith({ id: F_JIA })
    expect(toastStoreSpy, '内部收口回退不消费门').not.toHaveBeenCalled()
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(plainReadScopes(), '回退恰一次主图读').toEqual([folderScopeOf(F_JIA), folderScopeOf(MAIN)])
  })

  it('[T6.3] 静默删夹在途计入离夹检查，落定后解除', async () => {
    setCur(F_JIA)
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    fallbackToMain()
    setCatalog([folder(MAIN, '主图', 2)])
    let release!: () => void
    api.folders.delete.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true as const, data: { ok: true } })
        })
    )
    rightClickRow(F_JIA)
    await clickMenuItem('删除文件夹')
    expect(await waitFor(() => api.folders.delete.mock.calls.length > 0), '静默删除已派发').toBe(true)
    expect(hasPendingNavigationWork(), '静默实删在途计入离夹检查').toBe(true)
    await act(async () => {
      release()
    })
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN), '删除落定回退主图').toBe(true)
    expect(hasPendingNavigationWork(), '删除落定后解除').toBe(false)
  })

  it('folders.changed 选中夹消失回退（内部收口——验收 #7）：零 toast、经重核核主图、范围明确', async () => {
    setCur(F_JIA)
    await mountNav()
    await verifyActiveFolder()
    await firstDisplayRead()
    fallbackToMain()
    setCatalog([folder(MAIN, '主图', 2)])
    await act(async () => {
      fireFoldersChanged()
    })
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN), '重核回主图未落定').toBe(true)
    expect(toastStoreSpy, '消失回退不消费门').not.toHaveBeenCalled()
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(plainReadScopes(), '回退恰一次主图读').toEqual([folderScopeOf(F_JIA), folderScopeOf(MAIN)])
  })
})
