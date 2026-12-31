// @vitest-environment jsdom
/**
 * [F-UIRES-01 批 A U1→T6.1-B 对照候选] FolderNav —— 库页左栏资源管理器导航
 * （FolderFilter 退役承接件，设计稿 §2.1/§2.2+R8/R9）。覆盖：真实夹导航行与
 * 计数（RR1-2 域独立：夹行计数=paperCount 快照单源——store.total 查询态零参与
 * +未归档计数查询零调用负锚；「全部文献」合计虚拟行随 [T6.1-B] 范围收紧退役
 * ——无虚拟行负锚，整课题总计移管理页另验）/引导态隐藏面（INV-87）/busy 禁用
 * 清单/右键三件菜单（重命名=行内编辑·三键范式/删除=静默判据分流/在脉络图中
 * 打开=P-8 通道）/新建内联输入/当前夹消失经重核回主图/folders.changed 双失效/
 * W1/W2 删除在途族三用例（RR2-2 自 folder-filter 移植——hangGraph 挂起桩范式
 * 照搬；行内编辑流拆件=folder-nav-edit.test.tsx）。[F-ALIGN-01 D4] 静默判据
 * 扩 paperCount（任一非零=弹窗）。
 * [T6.1-B] onChange/lastPatch patch 观察点退役：FolderNav 不收 onChange，行点击
 * /右键进图改走 requestFolderSelection→严格 folderContext→installActiveContext
 * →load（对照世界=folder-nav-world：真实挂载、真实 store、CAS expected 局部
 * 桥，非全局放行）；删当前夹/消失回退=重核 resolve 核归属后按实夹（主图）安装。
 * always-active（不经 guardedDescribe——K3 威胁结构性缺位）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toastSpy, toastStoreSpy } from '../../utils/api-client-mock'
import {
  api,
  bootToFolderCurrent,
  busCount,
  busTotal,
  buttonByText,
  CATALOG,
  clickEl,
  clickFolderRow,
  clickMenuItem,
  countCell,
  EMPTY_GRAPH_OK,
  enterValue,
  fallbackToMain,
  fireFoldersChanged,
  folder,
  folderRow,
  folderRowIds,
  folderScopeOf,
  F_JIA,
  F_YI,
  GEN,
  host,
  installCleanFolderWorkBridge,
  installWorld,
  MAIN,
  mountNav,
  mutatedCount,
  ok,
  okGraph,
  plainReadScopes,
  resetBusCounts,
  resetWorldStores,
  resolveCalls,
  rightClickRow,
  rowByText,
  selectCalls,
  selectedFolderIds,
  setCatalog,
  settle,
  unmountNav,
  waitFor,
  waitForPlainReads,
  WS_ID
} from './folder-nav-world'
import { OPEN_LINEAGE_EVENT } from '../../../src/renderer/shared/open-lineage-bus'
import { useImportBusyStore } from '../../../src/renderer/shared/import-busy.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'

beforeEach(() => {
  installWorld()
  // [T6.2] 跨夹进入链正例事实显式装配（干净来源工作——installWorld 不默认装；
  // 缺桥负例归 gate 件环境，本件不消费）
  installCleanFolderWorkBridge()
  resetWorldStores()
  resetBusCounts()
  toastSpy.mockClear()
  toastStoreSpy.mockClear()
})

afterEach(async () => {
  await unmountNav()
})

describe('F-UIRES-01 U1 真实夹导航行与计数（[F-ALIGN-01 D5] 未归档行+[T6.1-B] 合计虚拟行退役）', () => {
  it('行渲染：目录实夹如实渲染（主图行零特判、快照原序主图非首项）+虚拟行/未归档行零残留负锚', async () => {
    await mountNav()
    expect(folderRowIds(), '目录实夹全渲染（顺序=快照原序，主图零特判非首项）').toEqual([F_JIA, MAIN, F_YI])
    expect(rowByText('全部文献'), '[T6.1-B] 合计虚拟行退役（在场即红；本世界无同名种子）').toBeUndefined()
    expect(rowByText('未归档'), '[F-ALIGN-01 D5] 未归档行消亡（在场即红）').toBeUndefined()
    expect(countCell(F_JIA), '调研计划行计数快照实字').toBe('1')
  })

  it('计数派生（RR1-2 域独立）：夹行计数=paperCount 快照单源；未归档计数查询零调用（独立查询退役负锚）', async () => {
    await mountNav()
    expect(countCell(MAIN), '主图行计数=paperCount').toBe('2')
    expect(countCell(F_JIA), '调研计划行计数=paperCount').toBe('1')
    expect(api.library.list, 'FolderNav 零普通读（未归档独立计数查询随域退役；首读=业务页挂载沿）').not.toHaveBeenCalled()
  })

  it('RR1-2 判别锚：夹行计数不随查询命中数漂移（store.total=99 恒不入行计数）', async () => {
    useLibraryStore.setState({
      query: { sort: 'added_desc', offset: 0, limit: 50, folderScope: folderScopeOf(F_JIA) }
    })
    await mountNav()
    expect(countCell(MAIN), '主图行计数=paperCount（非 store.total）').toBe('2')
    expect(countCell(F_JIA), '调研计划行计数=paperCount').toBe('1')
  })

  it('点按载荷（两方向精确）：主图→调研计划→主图各经 select(expected=实夹 C) 核准换装+恰一次精确 scope 读+唯一选中互换', async () => {
    await bootToFolderCurrent(MAIN)
    expect(plainReadScopes(), 'boot 含业务页首读替身（install 不自动读）').toEqual([folderScopeOf(MAIN)])
    await clickFolderRow(F_JIA)
    expect(await waitForPlainReads(2), '目标夹读未落定').toBe(true)
    expect(selectCalls()).toEqual([
      {
        kind: 'select',
        expected: { workspaceId: WS_ID, generation: GEN, folderId: MAIN, folderEpoch: 0 },
        targetFolderId: F_JIA
      }
    ])
    expect(useLibraryStore.getState().query).toMatchObject({ folderScope: folderScopeOf(F_JIA), offset: 0 })
    expect(plainReadScopes()).toEqual([folderScopeOf(MAIN), folderScopeOf(F_JIA)])
    expect(selectedFolderIds()).toEqual([F_JIA])
    await clickFolderRow(MAIN)
    expect(await waitForPlainReads(3), '回程读未落定').toBe(true)
    expect(selectCalls()).toHaveLength(2)
    expect(selectCalls()[1]).toEqual({
      kind: 'select',
      expected: { workspaceId: WS_ID, generation: GEN, folderId: F_JIA, folderEpoch: 1 },
      targetFolderId: MAIN
    })
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(plainReadScopes()).toEqual([folderScopeOf(MAIN), folderScopeOf(F_JIA), folderScopeOf(MAIN)])
    expect(selectedFolderIds(), '仅主图一行选中').toEqual([MAIN])
  })

  it('选中锚：folder 态选中行挂 aria-current；其余行不挂（S1 e2e anchor 面）', async () => {
    await bootToFolderCurrent(MAIN)
    expect(selectedFolderIds(), '首核安装后主图唯一选中').toEqual([MAIN])
    await clickFolderRow(F_JIA)
    expect(await waitFor(() => selectedFolderIds()[0] === F_JIA), '换装后选中未更新').toBe(true)
    expect(selectedFolderIds()).toEqual([F_JIA])
    expect(folderRow(MAIN)?.getAttribute('aria-current')).toBe(null)
  })
})

describe('F-UIRES-01 U1 引导态（INV-87 三条件——guideHidden 注入）', () => {
  it('引导态隐藏面：分隔线/文件夹列表/新建入口全隐藏；无可选夹行（合计虚拟行退役——不再有唯一行）', async () => {
    await mountNav({ guideHidden: true })
    expect(host.querySelectorAll('.lib-fn-row').length, '引导态零可选夹行（虚拟行退役后不再有「全部文献」行）').toBe(0)
    expect(buttonByText('新建文件夹')).toBeUndefined()
    expect(host.querySelector('.lib-fn-sep')).toBeNull()
  })

  it('解除态（guideHidden=false）：完整结构再现（分隔线+目录全部实夹+新建入口）', async () => {
    await mountNav()
    expect(host.querySelector('.lib-fn-sep')).not.toBeNull()
    expect(buttonByText('新建文件夹')).toBeDefined()
    expect(folderRowIds().length, '解除后恰为目录全部实夹').toBe(3)
  })
})

describe('F-UIRES-01 U1 busy 禁用清单（§2.1——导航行切换/新建锁定）', () => {
  it('导入 busy：全部夹行与新建入口禁用（folderScope 锁定——主图与普通夹均禁）', async () => {
    await mountNav()
    act(() => {
      useImportBusyStore.getState().setBusy(true)
    })
    await settle()
    for (const id of folderRowIds()) {
      expect(folderRow(id)?.disabled, `busy 行禁用：${id}`).toBe(true)
    }
    expect(buttonByText('新建文件夹')?.disabled).toBe(true)
  })
})

describe('F-UIRES-01 U1 右键三件菜单（§2.2）', () => {
  it('右键文件夹行→菜单三项文本：重命名/删除文件夹…/在脉络图中打开（空夹直删子标注）', async () => {
    await mountNav()
    rightClickRow(F_JIA)
    const menu = host.querySelector('[data-testid="folder-menu"]')
    expect(menu).not.toBeNull()
    expect(menu?.textContent).toContain('重命名')
    expect(menu?.textContent).toContain('删除文件夹…')
    expect(menu?.textContent).toContain('空夹直删')
    expect(menu?.textContent).toContain('在脉络图中打开')
  })

  it('主图行（__main__）菜单无删除入口：重命名/在脉络图中打开仍在（lib-C1——服务端恒 CONFLICT，高危预告流不得进场）', async () => {
    await mountNav()
    rightClickRow(MAIN)
    const menu = host.querySelector('[data-testid="folder-menu"]')
    expect(menu).not.toBeNull()
    expect(menu?.textContent, '主图不可删——菜单不得出现删除项').not.toContain('删除文件夹')
    const items = menu?.querySelectorAll('button[role="menuitem"]')
    expect(items?.length, '主图菜单=重命名+打开两件').toBe(2)
    expect(menu?.textContent).toContain('重命名')
    expect(menu?.textContent).toContain('在脉络图中打开')
  })

  it('busy 期菜单三项禁用（重命名/删除/导航均锁——§2.1 清单）', async () => {
    await mountNav()
    act(() => {
      useImportBusyStore.getState().setBusy(true)
    })
    await settle()
    rightClickRow(F_JIA)
    const items = host.querySelectorAll<HTMLButtonElement>('[data-testid="folder-menu"] button')
    expect(items.length).toBe(3)
    for (const item of items) {
      expect(item.disabled).toBe(true)
    }
  })

  it('P-8「在脉络图中打开」：跨夹经链核准换装目标夹+落定恰一次 open-lineage 广播（先换装后广播、零提前广播）', async () => {
    await bootToFolderCurrent(MAIN)
    rightClickRow(F_JIA)
    await clickMenuItem('在脉络图中打开')
    expect(await waitFor(() => busCount(OPEN_LINEAGE_EVENT) === 1), 'open-lineage 广播未落定').toBe(true)
    expect(useLibraryStore.getState().ctx?.folderId, '右键进图=选夹意图核准换装').toBe(F_JIA)
    expect(selectCalls()).toHaveLength(1)
    expect(plainReadScopes()).toEqual([folderScopeOf(MAIN), folderScopeOf(F_JIA)])
    expect(busTotal(), '仅 lineage 一路广播（无 paper/library 路）').toBe(1)
    expect(toastStoreSpy, '放行路径零门 toast').not.toHaveBeenCalled()
  })
})

describe('F-UIRES-01 U1 新建内联输入（底部常驻入口）', () => {
  it('新建：底部入口→内联输入 Enter 提交 create→列表刷新出新行', async () => {
    await mountNav()
    await clickEl(buttonByText('新建文件夹'))
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新文件夹名"]')
    expect(input).not.toBeNull()
    api.folders.create.mockResolvedValue({ ok: true, data: folder('f-9', '新领域', 0) })
    setCatalog([...CATALOG, folder('f-9', '新领域', 0)])
    enterValue(input as HTMLInputElement, '新领域')
    await settle()
    expect(api.folders.create).toHaveBeenCalledWith({ name: '新领域' })
    await settle()
    expect(rowByText('新领域')).toBeDefined()
  })

  it('重名 toast：create 拒 CONFLICT→error toast 中文原文+输入保留（不收输入行）', async () => {
    await mountNav()
    await clickEl(buttonByText('新建文件夹'))
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新文件夹名"]')
    api.folders.create.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '文件夹名已被占用' }
    })
    enterValue(input as HTMLInputElement, '调研计划')
    await settle()
    expect(toastSpy).toHaveBeenCalledWith('文件夹名已被占用', 'error')
    expect(host.querySelector('input[aria-label="新文件夹名"]')).not.toBeNull()
  })

  it('组词中 Enter 不提交（isComposing 守卫）+Esc 取消收起输入', async () => {
    await mountNav()
    await clickEl(buttonByText('新建文件夹'))
    const input = host.querySelector<HTMLInputElement>('input[aria-label="新文件夹名"]')
    api.folders.create.mockResolvedValue({ ok: true, data: folder('f-9', 'x', 0) })
    enterValue(input as HTMLInputElement, '组词中的文件夹', true)
    await settle()
    expect(api.folders.create).not.toHaveBeenCalled()
    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
    expect(host.querySelector('input[aria-label="新文件夹名"]')).toBeNull()
  })
})

describe('F-UIRES-01 U1 删除流承接（useFolderDelete 拆件原样+FolderDeleteDialog 保留）', () => {
  async function clickDelete(): Promise<void> {
    rightClickRow(F_JIA)
    await clickMenuItem('删除文件夹')
    await settle()
  }

  function hangGraph(): (v: unknown) => void {
    let resolveGraph!: (v: unknown) => void
    api.lineage.graph.mockImplementation(
      () => new Promise((res) => {
        resolveGraph = res
      })
    )
    return (v: unknown) => resolveGraph(v)
  }

  /** [RR2-2] W1/W2 删除在途族（自 folder-filter.test.tsx 移植——挂起桩范式照
   * 搬；useFolderDelete 本体零改）。实时计数桩随世界收口：serveList 按夹精算
   * （limit:1 预检与普通读同桥分流——plainReadScopes），total>0 面显式覆写 */
  async function clickDeleteMenu(): Promise<void> {
    rightClickRow(F_JIA)
    await clickMenuItem('删除文件夹')
    await settle()
  }

  it('静默直删：空图+实时零文献→folders.delete+graph/计数双预检+当前夹经重核回主图（无弹窗、恰一次主图读）', async () => {
    setCatalog([folder(MAIN, '主图', 2), folder(F_JIA, '调研计划', 0)])
    await bootToFolderCurrent(F_JIA)
    fallbackToMain() // 主端结构回退裁决：删当前夹后实夹=主图 epoch+1（resolve 核归属）
    setCatalog([folder(MAIN, '主图', 2)]) // 目录随删夹演进（重拉后 f-1 行消亡）
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    await clickDelete()
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(api.lineage.graph).toHaveBeenCalledWith({ folderId: F_JIA })
    expect(api.folders.delete).toHaveBeenCalledWith({ id: F_JIA })
    expect(
      await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN),
      '重核回主图未落定'
    ).toBe(true)
    expect(useLibraryStore.getState().ctx?.folderId, '删当前夹经重核核归属=主图（不虚拟回退）').toBe(MAIN)
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(plainReadScopes(), '回退恰一次主图读（不读已删除夹）').toEqual([
      folderScopeOf(MAIN),
      folderScopeOf(F_JIA),
      folderScopeOf(MAIN)
    ])
    expect(folderRow(F_JIA)).toBeNull()
    expect(toastSpy).not.toHaveBeenCalled()
    expect(toastStoreSpy, '删当前夹回退=内部收口零门 toast').not.toHaveBeenCalled()
  })

  it('[F-ALIGN-01 D4] 静默判据扩面：实时计数 total>0 且空图→弹窗（域删语义——文献随夹灭，任一非零=弹窗）', async () => {
    await mountNav()
    // 显示 scope=f-1（选中显示面）；实时 total=1（图空）——旧判据静默直删，D4 后=弹窗
    act(() => {
      useLibraryStore.setState({
        query: { sort: 'added_desc', offset: 0, limit: 50, folderScope: folderScopeOf(F_JIA) }
      })
    })
    api.library.list.mockResolvedValueOnce(ok({ items: [], total: 1 }))
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    await clickDelete()
    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(api.folders.delete).not.toHaveBeenCalled()
  })

  it('[RR1 W-A] 快照滞后注入：folders.list 快照 paperCount=0 但实时 total=1+空图→不静默（弹窗+零 delete——TOCTOU 修复主锚）', async () => {
    // 快照滞后：菜单持有的 FolderDTO=旧快照（paperCount=0），库内实际 1 篇——
    // 快照判据会 false-silent 直删（D4 域删下文献灭失无预告），实时源判据拒
    setCatalog([folder(MAIN, '主图', 2), folder(F_JIA, '调研计划', 0)])
    await mountNav()
    api.library.list.mockResolvedValueOnce(ok({ items: [], total: 1 }))
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    await clickDelete()
    // 预检源锚：实时计数查询（folderScope=folder+limit:1 只取 total）
    expect(api.library.list).toHaveBeenCalledWith(
      expect.objectContaining({ folderScope: folderScopeOf(F_JIA), limit: 1 })
    )
    expect(host.querySelector('[role="dialog"]')).not.toBeNull()
    expect(api.folders.delete).not.toHaveBeenCalled()
  })

  it('[RR1 W-A] 判据单源=实时计数：快照 paperCount=1 但实时 total=0+空图→静默直删（快照值不入判据）', async () => {
    // 目录快照 paperCount=1（世界 CATALOG 缺省）与实库 0 篇相悖——判据只认实时源
    await mountNav()
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    await clickDelete()
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(api.folders.delete).toHaveBeenCalledWith({ id: F_JIA })
  })

  it('W1：在途删除异目标→info toast 轻量告知+第二目标不执行（graph 预检都不发——hook 级串行语义保留）', async () => {
    const resolveGraph = hangGraph()
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    setCatalog([folder(MAIN, '主图', 2), folder(F_JIA, '调研计划', 0), folder(F_YI, '另一领域', 0)])
    await mountNav()
    await clickDeleteMenu()
    // 在途窗内右键删除另一目标（普通夹——主图删除项已随 lib-C1 隐藏）
    rightClickRow(F_YI)
    await clickMenuItem('删除文件夹')
    await settle()
    expect(toastSpy).toHaveBeenCalledWith('上一次删除仍在进行，请稍候', 'info')
    expect(api.lineage.graph).toHaveBeenCalledTimes(1)
    // 第一目标照常落定（不被第二请求干扰）
    resolveGraph(EMPTY_GRAPH_OK)
    await settle()
    expect(api.folders.delete).toHaveBeenCalledTimes(1)
    expect(api.folders.delete).toHaveBeenCalledWith({ id: F_JIA })
  })

  it('W1：同目标重复删除→静默早退（防双击面语义保留——无 toast+仅一次预检/删除）', async () => {
    const resolveGraph = hangGraph()
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    await mountNav()
    await clickDeleteMenu()
    rightClickRow(F_JIA)
    await clickMenuItem('删除文件夹')
    await settle()
    expect(api.lineage.graph).toHaveBeenCalledTimes(1)
    expect(toastSpy).not.toHaveBeenCalled()
    resolveGraph(EMPTY_GRAPH_OK)
    await settle()
    expect(api.folders.delete).toHaveBeenCalledTimes(1)
  })

  it('W2：删除在途用户点真实夹行切走→落定后不被抢回（仅当仍指向被删夹才重核回退）', async () => {
    const resolveGraph = hangGraph()
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    await bootToFolderCurrent(F_JIA)
    await clickDeleteMenu()
    expect(api.lineage.graph).toHaveBeenCalledTimes(1)
    // 在途窗内用户点真实夹行切走（requestFolderSelection 同链核准换装——不因在途删除禁行）
    await clickFolderRow(F_YI)
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === F_YI), '切走未核准').toBe(true)
    setCatalog([folder(MAIN, '主图', 2), folder(F_YI, '另一领域', 0)])
    resolveGraph(EMPTY_GRAPH_OK)
    expect(await waitFor(() => folderRow(F_JIA) === null), '目录重拉未落定').toBe(true)
    expect(api.folders.delete).toHaveBeenCalledWith({ id: F_JIA })
    expect(useLibraryStore.getState().ctx?.folderId, '已切走——删除落定不抢回（回执晚到只对最新 C 生效）').toBe(F_YI)
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(F_YI))
    expect(plainReadScopes(), '切走读一次+删除落定零额外读（非当前夹删除不重读）').toEqual([
      folderScopeOf(MAIN),
      folderScopeOf(F_JIA),
      folderScopeOf(F_YI)
    ])
    expect(folderRow(F_JIA)).toBeNull()
    expect(mutatedCount(), '未消失沿计数联动保留').toBeGreaterThan(0)
  })

  it('有资产→FolderDeleteDialog 保护弹窗（[F-ALIGN-01 D4] 文案=域删级联预告）+确认删除经重核回主图联动', async () => {
    await bootToFolderCurrent(F_JIA)
    // 造数口径：graph 预检与弹窗挂载自取（FolderDialogs 各读一次 lineage.graph）
    // ——覆写须覆盖两窗（Once 只落预检，弹窗回缺省空图=「0 个节点」假文案）
    api.lineage.graph.mockResolvedValue(okGraph([{ id: 'a' }]))
    api.library.list.mockResolvedValueOnce(ok({ items: [], total: 1 }))
    api.folders.delete.mockResolvedValue({ ok: true, data: { ok: true } })
    setCatalog([folder(MAIN, '主图', 3)])
    fallbackToMain()
    await clickDelete()
    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('删除文件夹「调研计划」？')
    expect(dialog?.textContent).toContain(
      '将永久删除该文件夹内的 1 篇文献及其脉络图（1 个节点、0 条连线）、笔记与标注——全部不可恢复。'
    )
    const del = [...(dialog?.querySelectorAll('button') ?? [])].find((b) => b.textContent === '删除文件夹')
    await clickEl(del)
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN), '重核回主图未落定').toBe(true)
    expect(api.folders.delete).toHaveBeenCalledWith({ id: F_JIA })
    expect(useLibraryStore.getState().ctx?.folderId, '确认删除经重核核归属=主图').toBe(MAIN)
    expect(plainReadScopes()).toEqual([folderScopeOf(MAIN), folderScopeOf(F_JIA), folderScopeOf(MAIN)])
    expect(folderRow(F_JIA)).toBeNull()
    expect(toastStoreSpy, '删除回退=内部收口零门 toast').not.toHaveBeenCalled()
  })
})

describe('F-UIRES-01 U1 联动与回退（folders.changed 双失效）', () => {
  it('folders.changed→目录单飞重拉（他页删除联动——catalog 共享读面失效单点）', async () => {
    await mountNav()
    api.folders.list.mockClear()
    await act(async () => {
      fireFoldersChanged()
    })
    await settle()
    expect(api.folders.list).toHaveBeenCalled()
  })

  it('当前夹消失（并发删除）→经重核 resolve 核归属回主图+恰一次主图读（不按通知擅自切夹——主端裁决单源）', async () => {
    await bootToFolderCurrent(F_JIA)
    setCatalog([folder(MAIN, '主图', 2)])
    fallbackToMain()
    await act(async () => {
      fireFoldersChanged()
    })
    expect(await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN), '重核回主图未落定').toBe(true)
    expect(useLibraryStore.getState().ctx?.folderId, '消失回退=重核实夹（主图），非虚拟无夹态').toBe(MAIN)
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(resolveCalls().length, '消失沿触发活动夹 resolve 重核').toBeGreaterThan(1)
    expect(plainReadScopes(), '回退恰一次主图读（不读已删除夹）').toEqual([
      folderScopeOf(MAIN),
      folderScopeOf(F_JIA),
      folderScopeOf(MAIN)
    ])
    expect(folderRow(F_JIA)).toBeNull()
    expect(toastStoreSpy, '消失回退不消费门（内部收口）').not.toHaveBeenCalled()
  })

  it('未指向消失夹（切走后抵达的 changed）→不触发重核不抢选（错误回退护栏），计数面联动保留', async () => {
    await bootToFolderCurrent(MAIN)
    setCatalog([folder(MAIN, '主图', 2)])
    const resolves = resolveCalls().length
    await act(async () => {
      fireFoldersChanged()
    })
    await settle()
    expect(resolveCalls().length, '当前夹未消失——零重核').toBe(resolves)
    expect(plainReadScopes(), '零新普通读').toEqual([folderScopeOf(MAIN)])
    expect(useLibraryStore.getState().ctx?.folderId).toBe(MAIN)
    expect(mutatedCount(), '未消失沿=onMutated 联动（计数面刷新）').toBeGreaterThan(0)
  })
})
