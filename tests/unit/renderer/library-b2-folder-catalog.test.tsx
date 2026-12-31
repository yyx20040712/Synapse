// @vitest-environment jsdom
/**
 * [B2① 收口→T6.1-B 对照候选] library 域 folders.list 共享目录读面
 * （folder-catalog.store 单飞+单订阅）。三消费面共挂=单次取数、单次 changed=
 * 单次重取（设计稿 docs/design/2026-11-22_b2-resource-subscription.md §7）。
 *
 * [T6.1-B] 对照候选改造：FolderNav 不收 onChange（挂载走 folder-nav-world
 * NavHost 同族接线——query 显示面+onMutated 联动）；「全部文献」合计虚拟行
 * 退役——RR1-2 计数域=夹行 paperCount 快照单源（整课题总计移管理页另验，
 * 本件以行级精确实字+store.total 不入行计数+零普通读负锚承拍）；「失效沿
 * 失败不提前回退、成功再消费一次」=真世界 boot（清单 currentId→首核→真实行
 * 进夹）下当前夹消失经 requestActiveFolderRecheck 核归属回主图（resolve 核
 * 归属、补主夹），零普通读直至核实完成。
 * 夹具说明：三组件直接共挂（合成面）——LibraryPage 组合中 PaperRowMenu 仅
 * 右键挂载，但取数面=共享读面单飞，共挂夹具是同一收口面的最小可测形。
 * 数据正确性守卫用例锁「收面不丢数据」（FolderNav 行/导入条目标名解析）。
 * mock 面申报：makeApiStub（api/client 展开型，收口在 folder-nav-world）+
 * onFoldersChanged/onImportProgress 订阅捕获。always-active（ADR-0017 裁决 3）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  api,
  bootToFolderCurrent,
  CATALOG,
  countCell,
  fallbackToMain,
  fail,
  fireFoldersChanged,
  folderRowIds,
  folderScopeOf,
  F_JIA,
  F_YI,
  installCleanFolderWorkBridge,
  installWorld,
  MAIN,
  mountElement,
  ok,
  plainReadScopes,
  resetWorldStores,
  rerenderElement,
  resolveCalls,
  settle,
  unmountNav,
  waitFor
} from './folder-nav-world'
import { FolderNav } from '../../../src/renderer/features/library/FolderNav'
import { folderRowsOnly } from './library-directory-fixture'
import { useFolderCatalog } from '../../../src/renderer/features/library/folder-catalog.store'
import { ImportDropZone } from '../../../src/renderer/features/library/ImportDropZone'
import { PaperRowMenu } from '../../../src/renderer/features/library/PaperRowMenu'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import type { LibraryQuery } from '@shared/models/paper'

const BASE_QUERY: LibraryQuery = { sort: 'added_desc', offset: 0, limit: 50 }
const PAPER = { id: 'p1', title: '示例文献', isStarred: false }

/** 三消费面共挂夹具（目录读面收口的最小合成面——见文件头注）；
 *  targetFolderId 参数化=重渲染切目标的 reconcile 保持面（换根类型=整树重挂，
 *  会污染取数计数） */
function CatalogConsumers(props: { targetFolderId?: string }): JSX.Element {
  return (
    <>
      <FolderNav query={BASE_QUERY} onMutated={() => undefined} renderDirectory={folderRowsOnly} />
      <ImportDropZone onImported={() => undefined} targetFolderId={props.targetFolderId ?? MAIN} />
      <PaperRowMenu
        paper={PAPER}
        anchor={{ x: 10, y: 10 }}
        onClose={() => undefined}
        onOpen={() => undefined}
        onMove={() => undefined}
        onDelete={() => undefined}
        onToggleStar={() => undefined}
      />
    </>
  )
}

const listCalls = (): number => api.folders.list.mock.calls.length

beforeEach(() => {
  installWorld()
  resetWorldStores()
})

afterEach(async () => {
  await unmountNav()
})

describe('[B2] library 域共享目录读面——folders.list 收口（单飞+单订阅）', () => {
  it('三消费面共挂=folders.list 单次取数（共享读面单飞；数据正确性守卫=行/条目名解析不丢）', async () => {
    const before = listCalls()
    await mountElement(<CatalogConsumers />)
    const delta = listCalls() - before
    expect(delta, '三个消费面共挂=共享读面单次取数（单飞并发等待者共享同一窗口）').toBe(1)
    // 数据正确性守卫（收面不丢数据）：导航行与导入条目标名照常解析
    expect(document.body.textContent, 'FolderNav 行数据在场').toContain('调研计划')
    expect(document.body.textContent, '导入条目标名解析（主图）在场').toContain('主图')
    expect(document.body.querySelector('[role="menu"]'), 'PaperRowMenu 菜单挂载').not.toBeNull()
  })

  it('folders.changed 单次广播=单次重取（失效单点+单飞合并——非多订阅者各自重拉）', async () => {
    await mountElement(<CatalogConsumers />)
    expect(listCalls(), '前提自证：changed 前=挂载取数面（三消费面共挂）').toBeGreaterThan(0)
    api.folders.list.mockClear()
    const before = listCalls()
    await act(async () => {
      fireFoldersChanged()
    })
    await settle()
    const delta = listCalls() - before
    expect(delta, 'changed 失效+单飞=单次重取（多消费面不各自重拉）').toBe(1)
  })
})

describe('[B2] 目录读面消费语义守卫（全程保持绿——实现批不得削弱）', () => {
  it('收面后 FolderNav 行计数域仍=folders.list 载荷单源（RR1-2——合计行随虚拟行退役，总计移管理页另验）', async () => {
    await mountElement(<CatalogConsumers />)
    expect(folderRowIds(), '目录实夹全渲染').toEqual([F_JIA, MAIN, F_YI])
    expect(countCell(MAIN), '主图行计数=paperCount 2（载荷单源）').toBe('2')
    expect(countCell(F_JIA), '调研计划行计数=paperCount 1').toBe('1')
    expect(document.body.textContent, '合计虚拟行退役（「全部文献」文案不存在——本世界无同名种子）').not.toContain('全部文献')
    act(() => {
      useLibraryStore.setState({ total: 99 })
    })
    expect(countCell(MAIN), 'store.total=99 恒不入夹行计数').toBe('2')
    expect(api.library.list, 'FolderNav 零普通读（未归档独立计数查询随域退役负锚）').not.toHaveBeenCalled()
  })

  it('收面后 ImportDropZone 名解析随 targetFolderId 切换不重取（静态参考数据语义保持）', async () => {
    await mountElement(<CatalogConsumers />)
    const callsAtSteady = listCalls()
    await rerenderElement(<CatalogConsumers targetFolderId={F_JIA} />)
    expect(document.body.textContent, '目标名解析随 folderId 切换（f-1=调研计划）在场').toContain('调研计划')
    expect(
      listCalls(),
      'targetFolderId 切换零新增取数（数据已覆盖全部文件夹行——现状语义保持）'
    ).toBe(callsAtSteady)
  })

  it('失效重取失败不消费失效沿：后续成功 reload 发现当前夹消失才核主图并读一次', async () => {
    installCleanFolderWorkBridge()
    await bootToFolderCurrent(F_JIA)
    const reads = plainReadScopes().length
    const checks = resolveCalls().length
    fallbackToMain() // 主端结构回退裁决：当前夹已灭，实夹=主图 epoch+1
    api.folders.list.mockResolvedValueOnce(fail('目录重取失败'))
    await act(async () => {
      fireFoldersChanged()
    })
    await settle()
    expect(useFolderCatalog.getState().error, '前提：失效重取确实失败且保留旧目录').toBe('目录重取失败')
    expect(useFolderCatalog.getState().folders).toEqual(CATALOG)
    expect(resolveCalls().length, '失败沿不触发活动夹重核（旧目录仍在，不提前回退）').toBe(checks)
    expect(plainReadScopes().length, '失败沿零新普通读').toBe(reads)
    expect(useLibraryStore.getState().ctx?.folderId).toBe(F_JIA)
    expect(folderRowIds()).toContain(F_JIA)

    api.folders.list.mockResolvedValueOnce(ok(CATALOG.filter((f) => f.id !== F_JIA)))
    await act(async () => {
      await useFolderCatalog.getState().load()
    })
    expect(folderRowIds(), '成功 reload 后被删夹行消亡').not.toContain(F_JIA)
    expect(
      await waitFor(() => useLibraryStore.getState().ctx?.folderId === MAIN),
      '成功落定消费失效沿：经重核核归属回主图'
    ).toBe(true)
    expect(useLibraryStore.getState().query.folderScope).toEqual(folderScopeOf(MAIN))
    expect(resolveCalls().length, '重核恰至少一次（resolve 核归属）').toBeGreaterThan(checks)
    expect(plainReadScopes().slice(reads), '主图读恰一次（不读已删除夹）').toEqual([folderScopeOf(MAIN)])
  })
})
