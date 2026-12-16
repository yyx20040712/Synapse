// @vitest-environment jsdom
/**
 * [T6.1 先建对照] 真实文件夹行点击的连续选夹交错对照（普通连续选夹/失效拒绝
 * 与结果不明）。桥桩=workspaces.folderContext 单函数严格判别联合
 * （active-folder-world.tsx 单源分派）。B 段未接线时的旧版事实（对照红点）：
 * 点夹行即 setQuery→无范围核实直发目标夹普通列表、零核实选择动作。对照正像
 * （新契约）：首笔 select 扣回执时主端已切乙（标量），同一时刻至多一笔在途；
 * 点回甲非同值空操作、另选丙/重复乙合并；第二笔 expected=乙新 epoch（切夹
 * 序号全局推进）；中间夹零普通请求/零广播/旧行双击零打开；最终甲/丙按新序号
 * 的 list 确已发送并落定、唯一选中、查询完整对象与列表实字一致；旧列表成功/
 * 失败晚回错序不覆盖现夹（放行前证乙请求确已被扣）；结果不明只 resolve 重核
 * （重核回包先扣）不重发。扣回执先等请求真实到达（标量）再放行；断言只取
 * 标量与文本（Element 不入 expect）；afterEach 放行全部受控门。
 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { stubApiEvents } from '../../utils/api-client-mock'
import {
  activeView,
  armListHold,
  armLostReceipt,
  armResolveHold,
  armSelectHold,
  bootToFolderCurrent,
  busTotal,
  C_TITLE,
  clickFolderRow,
  currentCtx,
  dblclickRowByTitle,
  D_TITLE,
  F_BING,
  F_JIA,
  F_YI,
  GEN,
  hasLibAlert,
  host,
  installWorld,
  JIA_TITLES,
  lastRawScope,
  libLoading,
  listScopes,
  releaseAllGates,
  releaseListHold,
  releaseResolveHold,
  releaseSelectHolds,
  resolveCalls,
  rowTitles,
  selectCalls,
  selectedFolderIds,
  settleTurns,
  stubAppGlobals,
  unmountApp,
  waitFor,
  WS_ID
} from './active-folder-world'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

const folderEvents = new Set<() => void>()
stubApiEvents({
  onFoldersChanged(fn: () => void) {
    folderEvents.add(fn)
    return () => folderEvents.delete(fn)
  }
})

async function foldersChanged(): Promise<void> {
  expect(folderEvents.size).toBeGreaterThan(0)
  await act(async () => { for (const fn of [...folderEvents]) fn() })
}

const yiReads = (): number => listScopes().filter((s) => s === F_YI).length
const jiaReads = (): number => listScopes().filter((s) => s === F_JIA).length
const yiCtx = (epoch: number): FolderContext => ({
  workspaceId: WS_ID,
  generation: GEN,
  folderId: F_YI,
  folderEpoch: epoch
})

beforeEach(() => {
  installWorld()
  stubAppGlobals()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  resetReaderHistoryBackendForTests()
})

afterEach(async () => {
  await releaseAllGates() // 放行所有受控门（含未消费门）——不留悬挂回包
  await unmountApp()
  vi.unstubAllGlobals()
})

it('在途依次选乙、丙、乙：最终乙覆盖排队的丙，不补发过时选择', async () => {
  await bootToFolderCurrent(F_JIA)
  armSelectHold()
  await clickFolderRow(F_YI)
  expect(currentCtx()).toEqual(yiCtx(2))
  await clickFolderRow(F_BING)
  await clickFolderRow(F_YI)
  await releaseSelectHolds()
  expect(selectCalls().map((r) => r.targetFolderId)).toEqual([F_JIA, F_YI])
  expect(rowTitles()).toEqual([C_TITLE])
  expect(listScopes().includes(F_BING)).toBe(false)
})

it('连续选夹只发布最终范围，不能让标签或导入订阅者观察到被取代的中间夹', async () => {
  await bootToFolderCurrent(F_JIA)
  const published: string[] = []
  const off = useLibraryStore.subscribe((next, previous) => {
    if (next.ctx !== previous.ctx && next.ctx) published.push(next.ctx.folderId)
  })
  try {
    armSelectHold()
    await clickFolderRow(F_YI)
    await clickFolderRow(F_BING)
    expect(currentCtx()).toEqual(yiCtx(2))
    await releaseSelectHolds()
    expect(published).toEqual([F_BING])
    expect(rowTitles()).toEqual([D_TITLE])
  } finally {
    off()
  }
})

it('目录重核旧回包晚于选夹时，以后一次进入为准，不回到原夹', async () => {
  await bootToFolderCurrent(F_JIA)
  armResolveHold()
  await foldersChanged()
  expect(resolveCalls().length).toBeGreaterThan(1)
  await clickFolderRow(F_YI)
  await releaseResolveHold()
  expect(currentCtx()).toEqual(yiCtx(2))
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(rowTitles()).toEqual([C_TITLE])
  expect(lastRawScope()).toEqual({ kind: 'folder', folderId: F_YI })
})

it('选择回包未到时目录失效：不借重核提前发布，最后只读用户选定的夹', async () => {
  await bootToFolderCurrent(F_JIA)
  armSelectHold()
  await clickFolderRow(F_YI)
  expect(currentCtx()).toEqual(yiCtx(2))
  await foldersChanged()
  expect(useLibraryStore.getState().ctx?.folderId).toBe(F_JIA)
  await clickFolderRow(F_BING)
  await releaseSelectHolds()
  expect(yiReads()).toBe(0)
  expect(selectedFolderIds()).toEqual([F_BING])
  expect(rowTitles()).toEqual([D_TITLE])
})

it('扣住甲→乙首笔 select 回执时点回甲：第二笔以乙新序号串行提交，最终甲按新序号实读', async () => {
  await bootToFolderCurrent(F_JIA) // 甲为当前夹（A/B 在场；主端=甲 epoch1）
  armSelectHold() // 下一笔 select：主端同步切账、回包扣住
  await clickFolderRow(F_YI)
  // 旧版红点：未核成即直发乙普通列表（点行即 load）
  expect(yiReads(), '未核成不得发目标夹普通列表（旧版点行即直读）').toBe(0)
  expect(await waitFor(() => selectCalls().length >= 2), '未核成不得切夹（旧版零核实选择动作）').toBe(true)
  expect(currentCtx(), '主端已切乙且切夹序号推进（主图0→甲1→乙2）').toEqual(yiCtx(2))
  // 同一时刻不并发：点回甲只记最新意图，不并发第二笔
  await clickFolderRow(F_JIA)
  expect(selectCalls().length, '同一时刻至多一笔选择在途').toBe(2)
  expect(yiReads(), '中间夹零普通请求').toBe(0)
  expect(busTotal(), '在途窗零广播').toBe(0)
  // 旧行零写：双击旧行 A 零打开广播、视图不切
  await dblclickRowByTitle(JIA_TITLES[0])
  expect(busTotal(), '旧行双击零打开广播').toBe(0)
  expect(activeView()).toBe('文献库')
  expect((host.textContent ?? '').includes(C_TITLE), '中间夹零提前正文').toBe(false)
  // 放行乙回包：第二笔以乙新序号为 expected 串行提交（点回甲≠同值空操作）
  const jiaBefore = jiaReads()
  await releaseSelectHolds()
  expect(await waitFor(() => selectCalls().length >= 3), '回包后未串行提交第二笔').toBe(true)
  expect(selectCalls()[2], '第二笔 expected=乙新序号、目标=甲').toEqual({
    kind: 'select',
    expected: yiCtx(2),
    targetFolderId: F_JIA
  })
  // 最终甲：新甲 list 确已发送并落定（非启动期旧行残留）；唯一选中、实字、查询精确、序号=3
  expect(
    await waitFor(() => jiaReads() > jiaBefore && !libLoading() && rowTitles().length === 2),
    '甲新序号实读未发送/未落定'
  ).toBe(true)
  expect(selectedFolderIds()).toEqual([F_JIA])
  expect(rowTitles()).toEqual(JIA_TITLES)
  expect(lastRawScope(), '最终查询完整 scope 对照').toEqual({ kind: 'folder', folderId: F_JIA })
  expect(listScopes().some((s) => s === F_YI), '中间夹乙全程零普通请求').toBe(false)
  expect(currentCtx()).toEqual({ workspaceId: WS_ID, generation: GEN, folderId: F_JIA, folderEpoch: 3 })
})

it('扣住甲→乙首笔回执时另选丙：第二笔以乙新序号进入丙，中间夹零普通请求', async () => {
  await bootToFolderCurrent(F_JIA)
  armSelectHold()
  await clickFolderRow(F_YI)
  expect(yiReads(), '未核成不得发目标夹普通列表（旧版点行即直读）').toBe(0)
  expect(await waitFor(() => selectCalls().length >= 2), '首笔核实选择未发出').toBe(true)
  await clickFolderRow(F_BING)
  expect(selectCalls().length, '同一时刻至多一笔选择在途').toBe(2)
  expect(listScopes().some((s) => s === F_BING), '丙未核成零普通请求').toBe(false)
  expect(busTotal(), '在途窗零广播').toBe(0)
  await releaseSelectHolds()
  expect(await waitFor(() => selectCalls().length >= 3), '回包后未串行提交第二笔').toBe(true)
  expect(selectCalls()[2], '第二笔 expected=乙新序号、目标=丙').toEqual({
    kind: 'select',
    expected: yiCtx(2),
    targetFolderId: F_BING
  })
  expect(
    await waitFor(
      () => listScopes().some((s) => s === F_BING) && !libLoading() && rowTitles().length === 1 && rowTitles()[0] === D_TITLE
    ),
    '丙实读未发送/未落定'
  ).toBe(true)
  expect(selectedFolderIds()).toEqual([F_BING])
  expect(lastRawScope(), '最终查询完整 scope 对照').toEqual({ kind: 'folder', folderId: F_BING })
  expect(currentCtx()).toEqual({ workspaceId: WS_ID, generation: GEN, folderId: F_BING, folderEpoch: 3 })
})

it('扣住甲→乙首笔回执时重复点乙：重复目标合并，终态乙新序号唯一选中', async () => {
  await bootToFolderCurrent(F_JIA)
  armSelectHold()
  await clickFolderRow(F_YI)
  expect(yiReads(), '未核成不得发目标夹普通列表（旧版点行即直读）').toBe(0)
  expect(await waitFor(() => selectCalls().length >= 2), '首笔核实选择未发出').toBe(true)
  await clickFolderRow(F_YI)
  expect(selectCalls().length, '重复目标合并：在途窗不追加选择').toBe(2)
  await releaseSelectHolds()
  expect(
    await waitFor(() => yiReads() === 1 && !libLoading() && rowTitles().length === 1 && rowTitles()[0] === C_TITLE),
    '乙实读未发送/未落定'
  ).toBe(true)
  expect(selectCalls().length, '回执后不得追加第二笔（重复目标合并）').toBe(2)
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(listScopes().filter((s) => s === F_YI).length, '乙普通读恰一次').toBe(1)
  expect(currentCtx()).toEqual(yiCtx(2))
})

it('甲→乙→甲连切后乙旧列表成功晚回：不覆盖甲实字与唯一选中', async () => {
  await bootToFolderCurrent(F_JIA)
  armListHold(F_YI) // 扣住乙的普通列表回包
  await clickFolderRow(F_YI)
  expect(await waitFor(() => selectCalls().length >= 2), '旧版缺口：乙普通列表前零核实 select').toBe(true)
  // 乙请求确已被扣：已发送且仍在途未落定（早于旧回包放行）
  expect(await waitFor(() => yiReads() === 1 && libLoading()), '乙请求未在途在扣').toBe(true)
  const jiaBefore = jiaReads()
  await clickFolderRow(F_JIA) // 立即点回甲（乙列表未回）
  expect(
    await waitFor(() => jiaReads() > jiaBefore && !libLoading() && rowTitles().length === 2),
    '甲新读未发送/未落定'
  ).toBe(true)
  await releaseListHold() // 乙旧成功晚回
  await settleTurns()
  expect(rowTitles(), '乙旧成功晚到不得覆盖现夹实字').toEqual(JIA_TITLES)
  expect(selectedFolderIds()).toEqual([F_JIA])
  expect((host.textContent ?? '').includes(C_TITLE), '乙旧行不得混回').toBe(false)
  expect(hasLibAlert(), '晚到旧成功不得误报错误面').toBe(false)
  expect(currentCtx()).toEqual({ workspaceId: WS_ID, generation: GEN, folderId: F_JIA, folderEpoch: 3 })
})

it('乙旧列表失败晚回：不遮蔽现甲夹页面', async () => {
  await bootToFolderCurrent(F_JIA)
  armListHold(F_YI, { ok: false, error: { code: 'DB_ERROR', message: '乙旧请求受控失败' } })
  await clickFolderRow(F_YI)
  expect(await waitFor(() => selectCalls().length >= 2), '旧版缺口：乙普通列表前零核实 select').toBe(true)
  // 乙请求确已被扣：已发送且仍在途未落定（早于旧失败回包放行）
  expect(await waitFor(() => yiReads() === 1 && libLoading()), '乙请求未在途在扣').toBe(true)
  const jiaBefore = jiaReads()
  await clickFolderRow(F_JIA)
  expect(
    await waitFor(() => jiaReads() > jiaBefore && !libLoading() && rowTitles().length === 2),
    '甲新读未发送/未落定'
  ).toBe(true)
  await releaseListHold()
  await settleTurns()
  expect(rowTitles(), '晚到失败不得清空现夹列表').toEqual(JIA_TITLES)
  expect(hasLibAlert(), '旧失败晚到不得在现夹误报').toBe(false)
  expect(selectedFolderIds()).toEqual([F_JIA])
})

it('select 回执丢失（主端已切乙）：只 resolve 重核不重发，终态随主端实夹收敛', async () => {
  await bootToFolderCurrent(F_JIA)
  armLostReceipt()
  armResolveHold() // 先扣住重核回包：到达即扣，不靠即时态
  await clickFolderRow(F_YI)
  expect(yiReads(), '未核成不得发目标夹普通列表（旧版点行即直读）').toBe(0)
  expect(await waitFor(() => selectCalls().length >= 2), '首笔核实选择未发出').toBe(true)
  expect(currentCtx().folderId, '主端已切乙（结果不明根源）').toBe(F_YI)
  // 重核 resolve 已真实到达且回包在扣；等待窗零乙普通请求、不重发
  expect(await waitFor(() => resolveCalls().length >= 2), '结果不明后未重核 resolve').toBe(true)
  expect(selectCalls().length, '等待重核期间不重发（select 恒两笔）').toBe(2)
  expect(yiReads(), '重核回包未放行前零乙普通请求').toBe(0)
  await releaseResolveHold()
  expect(
    await waitFor(() => yiReads() === 1 && !libLoading() && rowTitles().length === 1 && rowTitles()[0] === C_TITLE),
    '重核放行后未按主端实夹收敛'
  ).toBe(true)
  expect(selectCalls().length, '结果不明只重核不重发（select 恒两笔）').toBe(2)
  expect(selectedFolderIds()).toEqual([F_YI])
  expect(lastRawScope(), '最终查询完整 scope 对照').toEqual({ kind: 'folder', folderId: F_YI })
  expect(currentCtx()).toEqual(yiCtx(2))
})
