// @vitest-environment jsdom
/**
 * [T6.2 §5–6 独立测试块·补件] 装配核不清后的原库回选与补确认处置
 * （folder-workspace-extra 族第二件；前件 folder-workspace-extra.test.tsx 锁
 * 前门处置与普通失败不放行，本件锁补确认单源在回选链上的真实执行）。
 *
 * 真：App、真实总评写链（notes→note-topic 桥→history isolation 提交）、
 * blockWorkspaceEntry/recheckWorkspaceEntry、prepareWorkspaceSwitch、
 * confirmSwitchWriteConfirmations 补 ACK+只读 start。
 * 桩：局部 IPC（switch/list/folderContext 桥）、确认水位严格桥
 * （workspace-switch-ack-world 可编排 ACK 步）、reload。不 mock App、写入、
 * prepare 或门本身。
 *
 * 前提链（每用例装配）：第一笔真实总评写确认成功（L=N）→ 点异课题实际切换
 * 失败 → 装配核不清（error 态、旧 C 保留）→ 清单刷新可见坏库指针 → 第二笔
 * 真实写首 ACK 失败（欠确认 L<N、连续已观察终态）。
 *
 * 观察点（N/renderer-plan.md §5「仍过全量准备及补确认」）：回选原库仍走全量
 * 准备；补确认恰一补 ACK+恰一只读 start 并推进水位；补核成功本轮仍不续切；
 * 补核失败不放行、水位不推进、可重试；回选全程不伪造来源查询（error 态无
 * 已安装 C）；清史单点仍在 reload 前。
 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { seedDirtyNote, setupAckWorld, world, expectConfirmedThrough, expectNotConfirmedThrough } from './workspace-switch-ack-world'
import { button, clickCard, gotoWorkspaces, reload, stubReload, switchWorkspace } from './folder-workspace-extra-world'
import {
  api, fail, folderContext, GEN, host, installWorld, MAIN, mountApp, ok, releaseAllGates,
  stubAppGlobals, unmountApp, waitFor, WS_ID
} from './active-folder-world'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLibraryStore, createLibraryStoreInitialState } from '../../../src/renderer/features/library/library.store'
import { useWorkspaceStore, createWorkspaceStoreInitialState } from '../../../src/renderer/features/workspaces/workspace.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { dismissFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'

const CONFIRMED = '已核实保存结果，请再次选择目标课题'
const CONFIRM_FAILED = '保存结果核实未完成，请稍后重试切换课题'

const ITEMS = (): Array<{ id: string; name: string; createdAt: string; paperCount: number }> => [
  { id: WS_ID, name: '甲课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 5 },
  { id: 'ws-yi', name: '乙课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 1 }
]

let readerOrderAtReload: string[] | null = null

beforeEach(async () => {
  setupAckWorld()
  // 确认水位严格桥的课题代对齐 active-folder-world 的 C：来源查询、上下文桥
  // 与已绑定历史三方同代，readFolderWork 的交叉核对才可能通过。
  world.generation = GEN
  installWorld()
  api.workspaces.folderWork.mockImplementation(async () => ok({
    source: { workspaceId: WS_ID, generation: GEN, folderId: MAIN, folderEpoch: 0 },
    version: 0,
    hasHistory: false,
    hasRecoverableRemount: false,
    hasInFlight: false
  }))
  stubAppGlobals()
  dismissFolderNotice()
  reload.mockReset()
  reload.mockImplementation(() => {
    readerOrderAtReload = [...useReaderStore.getState().order]
  })
  stubReload()
  switchWorkspace.mockReset().mockResolvedValue(ok({ ok: true }))
  resetLineageSessionsForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  readerOrderAtReload = null
  await mountApp()
  expect(
    await waitFor(() => host.querySelector<HTMLButtonElement>('nav.rail button[aria-label="课题"]')?.disabled === false),
    '课题钮未解锁：清单或首核未就绪'
  ).toBe(true)
  await gotoWorkspaces()
})

afterEach(async () => {
  await act(async () => {
    for (const entry of lineageRegistry.sessions()) {
      lineageRegistry.update(entry.key, { queue: [], inflight: null })
    }
  })
  lineageRegistry.cancelAllIdle()
  resetLineageSessionsForTests()
  dismissFolderNotice()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
  resetTopicHistoryClientForTests()
  await releaseAllGates()
  await unmountApp()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** 前提链：真实写 #1（ACK 成功）→ 实际切换失败且装配核不清 → 坏库指针清单可见
 *  → 真实写 #2（首 ACK 失败=欠确认，连续已观察终态）。 */
async function switchFailIntoErrorState(): Promise<void> {
  await seedDirtyNote('p-a', '救援前正文')
  await useNotesStore.getState().flushAllNow()
  expect(world.submitRequestIds, '前提：第一笔真实总评写已提交').toEqual([1])
  folderContext.mockResolvedValueOnce(fail('课题库尚未就绪'))
  switchWorkspace.mockResolvedValueOnce(fail('新课题库装配失败'))
  await clickCard('.ws-card:not(.on)')
  expect(switchWorkspace.mock.calls, '前提：切换已实际发出后失败').toEqual([[{ id: 'ws-yi' }]])
  expect(useLibraryStore.getState().ctxState, '前提：装配核不清=error 态').toBe('error')
  api.workspaces.list.mockResolvedValue(ok({ currentId: 'ws-yi', items: ITEMS() }))
  await act(async () => {
    button('.ws-error button').click()
  })
  world.ackScript = ['fail']
  useNotesStore.getState().edit('p-a', { contentMd: '救援前第二笔' })
  await useNotesStore.getState().flushAllNow()
  expect(world.submitRequestIds, '前提：第二笔已提交且首 ACK 失败（欠确认）').toEqual([1, 2])
}

it('装配核不清后仅原库回选仍走全量与补确认：恰一补 ACK+只读 start 推进水位，本轮不续切；再次回选才实际切换', async () => {
  await switchFailIntoErrorState()
  const folderWorkBefore = api.workspaces.folderWork.mock.calls.length
  const prepare = vi.spyOn(useNotesStore.getState(), 'flushAllNow')
  await clickCard('.ws-card:not(.on)')
  expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
  expect(world.ackCalls, '恰一补 ACK(2)（两笔写各一次 ACK 在前）').toEqual([1, 2, 2])
  expect(world.startCalls, '恰一补核只读 start（另一次=首次绑定）').toBe(2)
  expectConfirmedThrough(2)
  expect(switchWorkspace.mock.calls, '补核成功本轮不续切：零新切换').toEqual([[{ id: 'ws-yi' }]])
  expect(reload).not.toHaveBeenCalled()
  expect(api.workspaces.folderWork.mock.calls.length, 'error 态回选不伪造来源查询').toBe(folderWorkBefore)
  expect(prepare.mock.calls.length, '回选仍走全量准备').toBeGreaterThan(0)
  prepare.mockClear()
  await clickCard('.ws-card:not(.on)')
  expect(switchWorkspace.mock.calls, '水位已推进：再次回选实际切换').toEqual([[{ id: 'ws-yi' }], [{ id: WS_ID }]])
  expect(reload, '回选成功才重载').toHaveBeenCalledTimes(1)
  expect(api.workspaces.folderWork.mock.calls.length).toBe(folderWorkBefore)
  expect(prepare.mock.calls.length, '再次回选仍走全量准备').toBeGreaterThan(0)
  expect(readerOrderAtReload, '清史单点仍在 reload 前（afterSwitch）').toEqual([])
})

it('回选时补确认失败仍不放行：提示可重试、零切换零 reload、水位不推进；确认恢复后同门补核成功仍不续切', async () => {
  await switchFailIntoErrorState()
  world.ackDefault = 'fail'
  await clickCard('.ws-card:not(.on)')
  expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRM_FAILED, 'error')
  expect(world.ackCalls, '补核 ACK 已尝试（第 2 号）').toEqual([1, 2, 2])
  expect(world.startCalls, 'ACK 未过不读 start').toBe(1)
  expectNotConfirmedThrough(2)
  expect(switchWorkspace.mock.calls, '补核失败不放行').toEqual([[{ id: 'ws-yi' }]])
  expect(reload).not.toHaveBeenCalled()
  world.ackDefault = 'ok'
  await clickCard('.ws-card:not(.on)')
  expect(toastStoreSpy).toHaveBeenCalledWith(CONFIRMED, 'info')
  expect(world.ackCalls).toEqual([1, 2, 2, 2])
  expect(world.startCalls).toBe(2)
  expectConfirmedThrough(2)
  expect(switchWorkspace.mock.calls, '补核成功也不自动续切').toEqual([[{ id: 'ws-yi' }]])
  await clickCard('.ws-card:not(.on)')
  expect(switchWorkspace.mock.calls, '原库回选实际切换').toEqual([[{ id: 'ws-yi' }], [{ id: WS_ID }]])
  expect(reload).toHaveBeenCalledTimes(1)
})
