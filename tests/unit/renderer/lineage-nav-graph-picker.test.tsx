// @vitest-environment jsdom
/**
 * [F-LGRAPH-01①U4] NavGraphPicker —— 导航窗格图/文件夹下拉（自
 * LineageGraphSwitcher 迁移改写：S2 导入 busy 禁切/S3 folders.changed 联动/
 * S4 当前图删除回退主图——三语义行为面零变；**并集首项退役**：每图只显示
 * 自身，主图恒在列）。always-active（不经 guardedDescribe）。
 * [B4 L2 回炉 E4] 追加「无结构事件的后台删夹」一例：打开下拉即重拉活夹清单，
 * 清单落定后经既有 effect 交 lineage-folder-reconcile 处置已删会话（S4 恢复沿）。
 *
 * [T6.1-B 迁移（graph-delta §B.3/§C；scope-plan §3 图入口）] 切换=选夹链同一
 * 入口：判据=已核 C（library.store ctx，非投影 folderId G）；准入（原 W6b 拒绝）
 * 落点=点击后、select 提交前（app/folder-navigation 统一串行链）；放行终态只
 * 换装已核范围，setFolder/graph 取数单点=LineagePage 挂载效应按 ctx 同步——
 * 故「切换=setFolder+graph({folderId}) 重取；按钮图名跟随」改经**整页挂载的
 * 真实入口**观察（裸 picker 不再直连 registry/store 切图）。本件零手改 query
 * 切图夹具（旧 scopeTo 随范围收紧退役）；已核 C 一律经 verifyCurrentFolder 走
 * 真实首核入口安装（局部桥=显式实夹+严格 expected 四键 CAS——禁全局默认核成）。
 * S4 回退主图改经 B 重核（主端核实删除与结构回退、序号+1）；清单含已核 C 才
 * 交 lineage-folder-reconcile 处置会话（#42/#40），过期清单沿不处置。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  armResolveHold, bindScopeWork, FOLDER_GEN, MAIN, releaseResolveHold, WS_ID, flush, foldersNow,
  graphCalls, host, mount, ok, openPickerMenu, pickerButtonText, pickerMenuOpen,
  pickerMenuOptions, pickGraph, resetLineageWorld, resolveCalls, selectCalls,
  setFoldersNow, stubApi, teardownLineageWorld, verifyCurrentFolder, waitFor,
  fireFoldersChangedEvent
} from './lineage-folder-scope-world'
import { CLEAN_FOLDER_WORK } from './local-entry-fixture'

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
import { lineageFolderReconcile } from '../../../src/renderer/features/lineage/lineage-folder-reconcile'
import { lineageRegistry as registry } from '../../../src/renderer/features/lineage/lineage-session-registry'

beforeEach(() => {
  // 世界装配：store/registry/桩复位；本件目录=主图+调研计划（主图恒在列；
  // 目录顺序不按首项猜——图名=文件夹名单一真相源；paperCount=行计数单源）
  resetLineageWorld()
  bindScopeWork(CLEAN_FOLDER_WORK)
  setFoldersNow([
    { id: MAIN, name: '主图', position: 0, paperCount: 2 },
    { id: 'f-1', name: '调研计划', position: 1, paperCount: 1 }
  ])
  stubApi.lineage.graph.mockResolvedValue(
    ok({ nodes: [], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'] })
  )
})

afterEach(async () => {
  await teardownLineageWorld()
})

describe('F-LGRAPH-01①U4 NavGraphPicker（图/文件夹下拉——并集退役）', () => {
  it('下拉面=folders 平铺（主图恒在列+每图只显示自身）；并集退役负锚；当前图名真文本', async () => {
    await verifyCurrentFolder(MAIN) // 已核 C 经真实首核入口安装（非默认核成）
    await mount(<NavGraphPicker />)
    await flush()
    await openPickerMenu()
    expect(pickerMenuOptions()).toEqual(['主图', '调研计划']) // 1:1 folders（无「全部图（并集）」行）
    expect(pickerMenuOptions()).not.toContain('全部图（并集）') // 并集退役负锚（在场即红）
    expect(pickerButtonText()).toContain('主图') // 当前图名（缺省主图）
  })

  it('切换=选夹链提交 select（严格 expected）→LineagePage 按 C 单点 setFolder+graph 重取；按钮图名跟随；收起列表', async () => {
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    expect(graphCalls()).toEqual([{ folderId: MAIN }]) // 前提自证：挂载按已核 C 首读一次
    await openPickerMenu()
    await pickGraph('f-1')
    expect(await waitFor(() => useLineageStore.getState().folderId === 'f-1'), '目标图投影就绪').toBe(true)
    expect(useLineageStore.getState().folderId).toBe('f-1')
    expect(stubApi.lineage.graph).toHaveBeenLastCalledWith({ folderId: 'f-1' })
    expect(pickerButtonText()).toContain('调研计划')
    expect(pickerMenuOpen()).toBe(false) // 选行后收起（T5/T6）
    // 等强观察（新入口）：放行终态=以完整 C 作 expected 的 select（CAS——旧序号
    // 0→真实切夹新序号 1）+已核范围换装（查询投影随 install 换签）；setFolder/graph
    // 零直连（由页面同步承担——picker 不再自取）
    expect(selectCalls()).toEqual([
      {
        kind: 'select',
        expected: { workspaceId: WS_ID, generation: FOLDER_GEN, folderId: MAIN, folderEpoch: 0 },
        targetFolderId: 'f-1'
      }
    ])
    expect(useLibraryStore.getState().ctx?.folderId).toBe('f-1')
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: 'f-1' })
  })

  it('S3：folders.changed→列表与图名联动刷新（改名跟随——图名=文件夹名单一真相源）', async () => {
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    await openPickerMenu()
    await pickGraph('f-1')
    expect(await waitFor(() => useLineageStore.getState().folderId === 'f-1'), '目标图投影就绪').toBe(true)
    foldersNow[1] = { id: 'f-1', name: '改名后的图', position: 1, paperCount: 1 }
    await act(async () => {
      fireFoldersChangedEvent()
    })
    await flush()
    expect(pickerButtonText()).toContain('改名后的图')
    await openPickerMenu()
    expect(pickerMenuOptions()).toContain('改名后的图')
  })

  it('S4：当前图文件夹消失（删除级联）→重核结构回退主图+页面按 C 单点回退（内存会话直投影；结构事件经 #41 单飞和解补权威读——__main__ 恒在场不可删）', async () => {
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    await openPickerMenu()
    await pickGraph('f-1')
    expect(await waitFor(() => useLineageStore.getState().folderId === 'f-1'), '目标图投影就绪').toBe(true)
    stubApi.lineage.graph.mockClear()
    foldersNow.splice(1) // f-1 被删除，只剩主图
    const resolvesBefore = resolveCalls().length
    const selectsBefore = selectCalls().length
    // [B4 L2 §2.6 #41] 生产面=App 级事件接线（bindLineageFolderEvents）；本件直调单例
    lineageFolderReconcile.onStructureChanged()
    await act(async () => {
      fireFoldersChangedEvent()
    })
    // [T6.1-B] 清单缺已核 C=过期清单沿→共用 B 重核：主端核实删除并结构回退
    // （resolve 回执序号+1），重核沿零新 select（不与前序切夹 select 混计）、
    // 不自行换主图
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN), '重核结构回退主图').toBe(true)
    expect(resolveCalls().length).toBe(resolvesBefore + 1)
    expect(selectCalls().length).toBe(selectsBefore)
    // 回退显示=LineagePage 按 C 单点 setFolder：needsReload 和解恰读主图权威图
    expect(await waitFor(() => useLineageStore.getState().folderId === MAIN), '回退主图').toBe(true)
    expect(pickerButtonText()).toContain('主图')
    expect(stubApi.lineage.graph).toHaveBeenLastCalledWith({ folderId: MAIN })
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN })
  })

  it('S4 挂载路径：store 残留 stale folderId（他页已删该文件夹）→首拉落定即回退主图', async () => {
    await verifyCurrentFolder(MAIN)
    // 残留 stale 投影夹具（registry 写闸路由——原用例同式）：active 会话改键 f-1
    useLineageStore.setState({ folderId: 'f-1', status: 'ready' })
    foldersNow.splice(1) // f-1 已被删
    stubApi.lineage.graph.mockClear()
    await mount(<NavGraphPicker />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe(MAIN)
    expect(pickerButtonText()).toContain('主图')
    expect(stubApi.lineage.graph).toHaveBeenLastCalledWith({ folderId: MAIN })
  })

  it('S2：导入 busy 态下拉禁切（按钮 disabled）', async () => {
    await verifyCurrentFolder(MAIN)
    await mount(<NavGraphPicker />)
    await flush()
    act(() => {
      useImportBusyStore.getState().setBusy(true)
    })
    await flush()
    const btn = host?.querySelector('[data-testid="lineage-nav-graph"]') as HTMLButtonElement | null
    if (btn === null) throw new Error('picker 按钮未渲染')
    expect(btn.disabled).toBe(true)
  })

  it('[B4 L2 回炉 E4] 无结构事件的后台删夹：on-open 重拉恰一次；过期快照不能清会话（扣住 resolve 见原夹仍在）；主端核成后立即处置、只读主图，无需再次打开 picker', async () => {
    await verifyCurrentFolder(MAIN)
    await mount(<LineagePage />)
    await flush()
    await openPickerMenu()
    await pickGraph('f-1')
    expect(await waitFor(() => useLineageStore.getState().folderId === 'f-1'), '目标图投影就绪').toBe(true)
    expect(registry.entry('f-1')).toBeDefined() // f-1 缓存会话驻留（IO clean）
    // 页面外删夹：库态已无 f-1。全程不触发 folders.changed（回调零调用）
    // ——清单只能由本件自己的重拉更新（= e2e C2 的会话面）
    foldersNow.splice(1)
    const resolvesBefore = resolveCalls().length
    const selectsAfterPick = selectCalls().length
    const listCallsBefore = stubApi.folders.list.mock.calls.length
    const graphCallsAtOpen = stubApi.lineage.graph.mock.calls.length
    armResolveHold() // 扣住重核 resolve——过期窗口可控（交错为可控验证，非传输故障证据）
    await openPickerMenu()
    // ① 扣住 resolve 前核原 on-open 单次 folders.list（恰次数，不以≥取代）
    expect(stubApi.folders.list.mock.calls.length).toBe(listCallsBefore + 1)
    // ② 菜单不再列出死夹
    expect(pickerMenuOptions()).toEqual(['主图'])
    // ③ 过期快照不能清会话：resolve 未核成——f-1 会话驻留、零处置零回退、
    //    零新 select（不与前序切夹 select 混计）
    expect(registry.entry('f-1'), '过期快照不处置会话（主端未核成）').toBeDefined()
    expect(useLibraryStore.getState().ctx?.folderId).toBe('f-1')
    expect(useLineageStore.getState().folderId).toBe('f-1')
    expect(selectCalls().length).toBe(selectsAfterPick)
    // ④ 主端核成后立即处置：结构回退回执换装→f-1 会话清出（无需再次打开 picker）、
    //    只读主图（驻留主图会话直投影——零重取恰数，出现任何新读即红）
    await releaseResolveHold()
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN), '重核结构回退主图').toBe(true)
    expect(await waitFor(() => useLineageStore.getState().folderId === MAIN), '回退主图（页面按 C 同步）').toBe(true)
    expect(registry.entry('f-1')).toBeUndefined()
    expect(pickerButtonText()).toContain('主图')
    expect(resolveCalls().length).toBe(resolvesBefore + 1) // 扣住的这笔重核恰一次
    expect(selectCalls().length).toBe(selectsAfterPick) // 放开窗口零新 select（恰次数）
    // ⑤ 放开后新图挂载的列表单独计：零额外重拉（恰次数）；零新增图读（零 f-1/异夹读）
    expect(stubApi.folders.list.mock.calls.length).toBe(listCallsBefore + 1)
    expect(graphCalls().slice(graphCallsAtOpen)).toEqual([])
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN })
  })
})
