// @vitest-environment jsdom
/**
 * [T6.1 先建对照] 真 App+真 store：清单就绪→核夹→普通读的门次序与失败面。
 * 桥桩=workspaces.folderContext 单函数严格判别联合（active-folder-world.tsx
 * 单源分派；形状=schema 推导类型，本件零手写跨进程类型）。B 段未接线时的
 * 旧版事实（对照红点）：①清单就绪未核夹即无范围直读（混库正文+历史键提前
 * 注册）；②核夹失败无原因/无重试且仍直读；③虚拟「全部文献」行在场、全库
 * 选中态、异夹正文混出。对照正像=核成前零普通读/零正文/零历史键、失败显
 * 原因可重试、首笔普通 list 精确 folderScope（完整对象对照）、改名的非首项
 * 主图唯一 aria 选中、行计数不随命中漂移、无虚拟行。断言只取标量与文本
 * （Element 不入 expect）；红例落在行为缺口，不是模块缺失或超时。
 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  alertText,
  armResolveHold,
  CATALOG,
  countCell,
  currentCtx,
  F_BING,
  F_JIA,
  F_YI,
  fail,
  folderContext,
  folderRow,
  folderRowIds,
  hasAlert,
  host,
  installWorld,
  listRawScopes,
  listScopes,
  MAIN,
  mountApp,
  ok,
  releaseAllGates,
  releaseResolveHold,
  resolveCalls,
  rowByText,
  rowTitles,
  selectedFolderIds,
  settleTurns,
  stubAppGlobals,
  unmountApp,
  waitFor,
  WS_ID
} from './active-folder-world'
import { createWorkspaceStoreInitialState, useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { createLibraryStoreInitialState, useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'

/** 真实可取消键（bubbles 到 document——keymap 消费路径；workspace-initial-load 同型） */
function pressCtrlZ(): KeyboardEvent {
  const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
  document.dispatchEvent(ev)
  return ev
}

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

it('清单就绪夹未核实：零普通读/零正文/零历史键；核成后首笔普通读精确 folderScope', async () => {
  armResolveHold() // 首笔 resolve 回包扣住：核成前窗口可观察（先到后放）
  await mountApp()
  await settleTurns(40) // 让旧版「直读」完整暴露；新实现此处静默等待核夹
  // 核成前零普通读/零正文/零历史键（旧版三处全部违规）
  expect(listScopes().length, '核夹前不得发普通列表（旧版清单就绪即直读）').toBe(0)
  expect(host.querySelectorAll('.lib-row').length, '核夹前不得展示正文（旧版混库行已渲染）').toBe(0)
  expect(pressCtrlZ().defaultPrevented, '核夹前历史键面不得注册（旧版 Ctrl+Z 已被消费）').toBe(false)
  // resolve 真实到达且请求=严格判别联合形状 {kind:'resolve',workspaceId}
  expect(await waitFor(() => resolveCalls().length > 0), '未发出核夹 resolve').toBe(true)
  expect(resolveCalls()[0], 'resolve 请求形状').toEqual({ kind: 'resolve', workspaceId: WS_ID })
  await releaseResolveHold()
  expect(await waitFor(() => listScopes().length > 0), '核成后未发首笔普通读').toBe(true)
  // 首笔普通读精确范围=已核 C.folderId（改名的非首项主图真 ID——非首行/非名称/非空串）
  expect(listRawScopes()[0], '首笔普通读完整 scope 对照').toEqual({ kind: 'folder', folderId: MAIN })
})

it('核夹失败：显原因可重试且零普通读；重试核成才首读', async () => {
  folderContext.mockResolvedValue(fail('活动夹核实失败：主图不可核实'))
  await mountApp()
  await settleTurns(40)
  expect(listScopes().length, '核夹失败时不得发普通列表（旧版无核实仍直读）').toBe(0)
  expect(await waitFor(() => hasAlert()), '核夹失败未显原因面').toBe(true)
  expect(alertText(), '失败须显原因实字').toContain('主图不可核实')
  expect(host.querySelectorAll('.lib-row').length, '失败窗零正文（不展示待核夹内容）').toBe(0)
  // 重试：核成才发首笔普通读（仍精确范围；resolve 恰两次=失败+重试）
  folderContext.mockResolvedValueOnce(ok({ ...currentCtx() }))
  const retry = host.querySelector<HTMLButtonElement>('[role="alert"] button')
  expect(retry === null, '失败面须提供重试钮').toBe(false)
  await act(async () => {
    retry!.click()
  })
  expect(resolveCalls().length).toBe(2)
  expect(await waitFor(() => listScopes().length > 0), '重试核成后未发首笔普通读').toBe(true)
  expect(listRawScopes()[0], '重试后首笔普通读完整 scope 对照').toEqual({ kind: 'folder', folderId: MAIN })
})

it('已核主图呈现：无全部文献虚拟行、实夹唯一选中、计数不随命中漂移、异夹零正文', async () => {
  await mountApp()
  expect(await waitFor(() => rowTitles().length > 0), '首笔普通读未落定').toBe(true)
  expect(await waitFor(() => folderRowIds().length === CATALOG.length), '目录行未就绪').toBe(true)
  // 虚拟行退役：本世界无同名种子，可按文案负锚（旧版虚拟行在场=红）
  expect(rowByText('全部文献') === undefined, '「全部文献」虚拟行必须不存在').toBe(true)
  // 实夹唯一选中：aria-current 唯一且=改名的非首项主图真 ID（非首行、非名称推断）
  expect(selectedFolderIds(), '实夹唯一选中=主图真 ID（旧版全库态无实夹选中）').toEqual([MAIN])
  expect(host.querySelectorAll('.lib-fn-row[aria-current="true"]').length, '选中行唯一').toBe(1)
  expect(folderRow(MAIN)?.querySelector('.lib-fn-nm')?.textContent, '主图真名渲染（改名生效）').toBe('总览')
  // 目录乱序仍按目录序呈现（主图非首项）
  expect(folderRowIds()).toEqual([F_JIA, MAIN, F_YI, F_BING])
  // 行计数=目录 paperCount 单源（本夹命中 total=1，甲行仍 2——不随命中漂移）
  expect(countCell(F_JIA)).toBe('2')
  expect(countCell(MAIN)).toBe('1')
  expect(countCell(F_YI)).toBe('1')
  expect(countCell(F_BING)).toBe('1')
  // 异夹零正文：列表仅已核夹题名集合（乙夹 C 不得混出）
  expect(rowTitles(), '列表只含已核夹题名（旧版无范围读=整库混出）').toEqual(['总览导言'])
  expect((host.textContent ?? '').includes('长江口沉积序列重构'), '异夹正文不得混出').toBe(false)
})
