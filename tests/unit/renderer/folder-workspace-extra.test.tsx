// @vitest-environment jsdom
/**
 * [T6.2 §5–6 独立测试块·补件] 课题切换进入门处置对照（folder-workspace-extra 族）。
 *
 * [UI01] 独立管理页与 Rail 课题钮已撤：选课题与创建即切从文献库目录发起；实际
 * 装配失败后从故障面目录（App 组合根 workspace-boot 内的只读目录）刷新清单并
 * 回选原库。新建课题行由目录标题行「新建」菜单真实点击后按需出现，输入口与
 * 「创建并切换」沿用 input[aria-label="新课题名称"]、button.ws-create。故障面目录
 * 不标 aria-current，清单当前项以 .ws-tree-record 的「清单记录：…（未核实）」列出；
 * 被禁用的坏目标点击不产生任何切换。
 *
 * 末两题分别是：真实用户路径（故障面目录可见错误、只读，点课题行零查询；原目录为
 * 保留输入隐藏在 main[hidden] 内）与原门负例（直接调用注入链里的
 * blockWorkspaceEntry，对未核实范围仍提示先重新核实——门层核对，非真实用户路径）。
 *
 * 与 folder-workspace-navigation.test.tsx 互补：彼件锁查净正格（两次来源核实+
 * 全量准备的次序）与「全量准备后出现新工作」；本件锁进入门（blockWorkspaceEntry）
 * 对来源工作事实的处置与失败救援边界。与 app-shell-workspace-flush.test.tsx
 * 的 F6 后段互为对照：彼处人工放行后验全量保存，此处一律走真实门判据、不人工
 * 放行（F6 原件零改）。
 *
 * 真：App、workspace/library/reader/lineage store、真实注入链（gate/recheck/
 * prepare/afterSwitch/onSwitchFailed）、blockWorkspaceEntry 全部分支。
 * 桩：局部 IPC（switch/create/list、folderContext/folderWork 桥）与传输面
 * （reload、confirm）；在途/失败/横幅状态按本批夹具语言手注（F6 同式注入）。
 * 断言只取标量与文本，不展开 DOM。
 *
 * 观察点（N/renderer-plan.md §5）：门在 dirty confirm 与 switch 之前可观察；
 * 在途/失败 settle 本地即判（零来源查询）；旧凭证后新历史恰查一次判 confirm；
 * 创建成功仍保留新课题、取消不续切；实际 switch 失败且装配核不清后仅原库回选
 * 放行，回选仍走全量准备且不伪造来源查询；普通重核失败不得泛化为目录免门。
 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toastSpy, toastStoreSpy } from '../../utils/api-client-mock'
import {
  button, clickNoticeCancel, clickRefreshList, clickRecoveryTopic, clickTopic, CURRENT_TOPIC, noticeText,
  readyDirectory, recordText, recoveryTopic, reload, stubReload, switchWorkspace, createWorkspace, topic,
  topicNames, TOPIC_TARGET
} from './folder-workspace-extra-world'
import { openTopicCreate } from './workspace-directory-commands'
import {
  api, bootToFolderCurrent, currentCtx, fail, folderContext, F_JIA, F_YI, host, installWorld, MAIN,
  ok, releaseAllGates, stubAppGlobals, unmountApp, WS_ID
} from './active-folder-world'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useLibraryStore, createLibraryStoreInitialState } from '../../../src/renderer/features/library/library.store'
import { useWorkspaceStore, createWorkspaceStoreInitialState } from '../../../src/renderer/features/workspaces/workspace.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { workspaceNavigationPending } from '../../../src/renderer/app/folder-navigation'
import { blockWorkspaceEntry } from '../../../src/renderer/app/workspace-entry'
import { dismissFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'

const ITEMS = (): Array<{ id: string; name: string; createdAt: string; paperCount: number }> => [
  { id: WS_ID, name: '甲课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 5 },
  { id: 'ws-yi', name: '乙课题', createdAt: '2026-12-01T00:00:00Z', paperCount: 1 }
]

const cleanWork = (): { source: ReturnType<typeof currentCtx>; version: number; hasHistory: boolean; hasRecoverableRemount: boolean; hasInFlight: boolean } =>
  ({ source: currentCtx(), version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })

/** 业务正文挂载点（任一在场=业务页已挂载） */
const BODY = '.lib-page,.lib-row,.lib-fn-row,.workspace-bar,.workspace-tools,.workspace-actions'

beforeEach(async () => {
  installWorld()
  stubAppGlobals()
  stubReload()
  reload.mockReset()
  switchWorkspace.mockReset().mockResolvedValue(ok({ ok: true }))
  createWorkspace.mockReset().mockResolvedValue(ok({ id: 'ws-new' }))
  dismissFolderNotice()
  resetReaderHistoryBackendForTests()
  resetLineageSessionsForTests()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
  useLibraryStore.setState(createLibraryStoreInitialState())
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  await bootToFolderCurrent(F_JIA)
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
  await releaseAllGates()
  await unmountApp()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** 手注一条 patch-node 队列（F6 同式夹具注入——不触发真实写链、不设默认成功） */
function injectQueue(folderId: string, nodeId: string, x: number, y: number, extra: object = {}): void {
  lineageRegistry.ensure(folderId)
  lineageRegistry.update(folderId, {
    queue: [{ kind: 'patch-node', id: nodeId, patch: { x, y } }],
    saveStatus: 'dirty',
    unfinalized: true,
    ...extra
  })
}

it('两图手注在途写：目录选课题在前门拦下——零来源查询、零确认、零全量准备、零切换；取消后不自动重试，再次选择重新判', async () => {
  await readyDirectory()
  act(() => {
    injectQueue(MAIN, 'g-a', 10, 10)
    injectQueue(F_YI, 'g-b', 20, 20)
  })
  const prepare = vi.spyOn(useNotesStore.getState(), 'flushAllNow')
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await clickTopic(TOPIC_TARGET)
  expect(api.workspaces.folderWork.mock.calls, '在途本地即判：不查来源').toEqual([])
  expect(confirmSpy, '门拦先于 dirty confirm').not.toHaveBeenCalled()
  expect(prepare, '门拦先于全量准备').not.toHaveBeenCalled()
  expect(switchWorkspace.mock.calls, '门前零切换 IPC').toEqual([])
  expect(reload, '门前零 reload').not.toHaveBeenCalled()
  expect(noticeText() ?? '', '在途提示给等待与核实方式').toContain('请等待正在处理的操作完成')
  expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
  expect(workspaceNavigationPending(), '拦后恢复导航：跨页事件不入队').toBe(false)
  expect(useWorkspaceStore.getState().currentId).toBe(WS_ID)
  await clickNoticeCancel()
  expect(noticeText(), '取消后提示离场').toBeNull()
  expect(api.workspaces.folderWork.mock.calls, '取消不自动重试').toEqual([])
  expect(switchWorkspace.mock.calls).toEqual([])
  await clickTopic(TOPIC_TARGET)
  expect(api.workspaces.folderWork.mock.calls, '再次选择=新请求重新判（仍本地即判）').toEqual([])
  expect(noticeText(), '旧取消不取消新请求：重新判仍拦').not.toBeNull()
  expect(switchWorkspace.mock.calls).toEqual([])
})

it('挂起图失败写留队首（活动图干净）：前门同样拦下，失败稿不自动重试不清理', async () => {
  await readyDirectory()
  act(() => {
    injectQueue(F_YI, 'g-b', 33, 44, { saveStatus: 'error', lastWriteError: '挂起图写失败' })
  })
  const prepare = vi.spyOn(useNotesStore.getState(), 'flushAllNow')
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await clickTopic(TOPIC_TARGET)
  expect(api.workspaces.folderWork.mock.calls, '失败写留队首=在途：不查来源').toEqual([])
  expect(confirmSpy).not.toHaveBeenCalled()
  expect(prepare).not.toHaveBeenCalled()
  expect(switchWorkspace.mock.calls).toEqual([])
  expect(reload).not.toHaveBeenCalled()
  expect(noticeText() ?? '').toContain('请等待正在处理的操作完成')
  const entry = lineageRegistry.entry(F_YI)
  expect(entry?.data.lastWriteError, '失败稿保留原样，不因门拦被清理或重试').toBe('挂起图写失败')
  expect(entry?.data.queue).toHaveLength(1)
})

it('主端报旧凭证后的新历史：恰一次来源查询判需确认，拦在确认弹窗与切换之前', async () => {
  await readyDirectory()
  const source = currentCtx()
  api.workspaces.folderWork.mockImplementationOnce(async () =>
    ok({ ...cleanWork(), source: currentCtx(), version: 1, hasHistory: true })
  )
  const prepare = vi.spyOn(useNotesStore.getState(), 'flushAllNow')
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await clickTopic(TOPIC_TARGET)
  expect(api.workspaces.folderWork.mock.calls, '本地查净才查来源，且恰一次').toEqual([[{ expected: source }]])
  expect(confirmSpy, '工作确认先于切换确认弹窗').not.toHaveBeenCalled()
  expect(prepare, '未通过门不发全量准备').not.toHaveBeenCalled()
  expect(switchWorkspace.mock.calls).toEqual([])
  expect(reload).not.toHaveBeenCalled()
  expect(noticeText() ?? '', '需确认类提示给后果说明').toContain('定稿后将无法撤销或重做')
  expect(workspaceNavigationPending()).toBe(false)
})

it('创建成功但来源有工作：目录保留新课题、输入已清空、取消不续切；再次选新课题重新判仍拦', async () => {
  await readyDirectory()
  act(() => {
    injectQueue(MAIN, 'g-a', 10, 10)
  })
  createWorkspace.mockResolvedValue(ok({ id: 'ws-new' }))
  api.workspaces.list.mockResolvedValue(
    ok({ currentId: WS_ID, items: [...ITEMS(), { id: 'ws-new', name: '课题丙', createdAt: '2026-12-02T00:00:00Z', paperCount: 0 }] })
  )
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  // 新建课题行由目录标题行「新建」菜单真实点击后出现
  openTopicCreate(host)
  const input = host.querySelector<HTMLInputElement>('input[aria-label="新课题名称"]')
  if (input === null) throw new Error('新建行输入口不在场')
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, '课题丙')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    button('button.ws-create').click()
  })
  expect(createWorkspace.mock.calls, '创建已成功（本来无删除路径）').toEqual([[{ name: '课题丙' }]])
  expect(api.workspaces.folderWork.mock.calls, '在途本地即判：不查来源').toEqual([])
  expect(switchWorkspace.mock.calls, '门拦=零切换 IPC').toEqual([])
  expect(reload).not.toHaveBeenCalled()
  expect(confirmSpy, '创建即切在确认前被工作检查拦下').not.toHaveBeenCalled()
  expect(topicNames(), '创建成功仍保留新课题').toContain('课题丙')
  expect(input.value, '门拒完成本轮后才清输入').toBe('')
  expect(noticeText() ?? '').toContain('请等待正在处理的操作完成')
  await clickNoticeCancel()
  const newTopic = host.querySelector<HTMLElement>(topic('ws-new'))
  expect(newTopic === null, '新课题行仍可再次选择').toBe(false)
  await act(async () => {
    newTopic!.click()
  })
  expect(switchWorkspace.mock.calls, '再次选新课题重新判：仍拦，不续切不重建').toEqual([])
  expect(createWorkspace.mock.calls).toHaveLength(1)
  expect(noticeText()).not.toBeNull()
})

it('实际切换失败且装配核不清：坏库指针刷新可见后仅原库回选放行——仍走全量准备、不再查来源；坏库目标未查清不放行', async () => {
  await readyDirectory()
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  folderContext.mockResolvedValueOnce(fail('课题库尚未就绪'))
  switchWorkspace.mockResolvedValueOnce(fail('新课题库装配失败'))
  await clickTopic(TOPIC_TARGET)
  expect(switchWorkspace.mock.calls, '切换已实际发出后失败').toEqual([[{ id: 'ws-yi' }]])
  expect(api.workspaces.folderWork.mock.calls.length, '失败前门与终检各查一次来源').toBe(2)
  expect(reload).not.toHaveBeenCalled()
  const lib = useLibraryStore.getState()
  expect(lib.ctxState, '装配核不清=error 态，旧 C 保留').toBe('error')
  expect(lib.ctx?.workspaceId).toBe(WS_ID)
  expect(lib.ctxError).toBe('课题库尚未就绪')
  expect(toastSpy).toHaveBeenCalledWith('新课题库装配失败', 'error')
  // 实际装配失败卸载业务：故障面目录只读、不标 aria-current，清单当前项以「清单记录」列出
  expect(host.querySelectorAll(BODY).length, '业务正文已卸载').toBe(0)
  expect(host.querySelector(CURRENT_TOPIC) === null, '恢复目录不标 aria-current').toBe(true)
  expect(recordText(), '刷新前清单仍记原课题').toBe('清单记录：甲课题（未核实）')
  api.workspaces.list.mockResolvedValue(ok({ currentId: 'ws-yi', items: ITEMS() }))
  await clickRefreshList()
  expect(recordText(), '坏库指针经清单刷新可见').toBe('清单记录：乙课题（未核实）')
  expect(button(recoveryTopic(TOPIC_TARGET)).disabled, '坏库目标不可点').toBe(true)
  expect(button(recoveryTopic(WS_ID)).disabled, '原库可回选').toBe(false)
  const folderWorkBefore = api.workspaces.folderWork.mock.calls.length
  const prepare = vi.spyOn(useNotesStore.getState(), 'flushAllNow')
  await clickRecoveryTopic(TOPIC_TARGET)
  expect(switchWorkspace.mock.calls, '坏库目标未查清：点坏目标不产生任何切换').toEqual([[{ id: 'ws-yi' }]])
  expect(prepare).not.toHaveBeenCalled()
  await clickRecoveryTopic(WS_ID)
  expect(switchWorkspace.mock.calls, '回选原库：仍实际切换').toEqual([[{ id: 'ws-yi' }], [{ id: WS_ID }]])
  expect(reload, '回选成功才重载').toHaveBeenCalledTimes(1)
  expect(api.workspaces.folderWork.mock.calls.length, 'error 态回选不伪造来源查询').toBe(folderWorkBefore)
  expect(prepare.mock.calls.length, '回选仍走全量准备').toBeGreaterThan(0)
  expect(
    prepare.mock.invocationCallOrder.at(-1)!,
    '全量准备先于回选切换 IPC'
  ).toBeLessThan(switchWorkspace.mock.invocationCallOrder[1]!)
  expect(confirmSpy, '本轮无 IO 脏：不弹切换确认').not.toHaveBeenCalled()
})

it('来源查询失败不得放行：连续两次选择均拦在确认与准备之前，查询恢复后重新判才通过', async () => {
  await readyDirectory()
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const prepare = vi.spyOn(useNotesStore.getState(), 'flushAllNow')
  api.workspaces.folderWork.mockImplementation(async () => fail('来源查询失败'))
  await clickTopic(TOPIC_TARGET)
  expect(api.workspaces.folderWork.mock.calls.length).toBe(1)
  expect(toastStoreSpy, '查询失败按可重试提示出面').toHaveBeenCalledWith('来源查询失败', 'error')
  expect(noticeText(), '失败路径不出工作确认提示').toBeNull()
  expect(confirmSpy).not.toHaveBeenCalled()
  expect(prepare).not.toHaveBeenCalled()
  expect(switchWorkspace.mock.calls).toEqual([])
  await clickTopic(TOPIC_TARGET)
  expect(api.workspaces.folderWork.mock.calls.length, '再次选择重新查、仍拦：不泛化为目录免门').toBe(2)
  expect(switchWorkspace.mock.calls).toEqual([])
  api.workspaces.folderWork.mockImplementation(async () => ok(cleanWork()))
  await clickTopic(TOPIC_TARGET)
  expect(switchWorkspace.mock.calls, '查询恢复后重新判通过').toEqual([[{ id: 'ws-yi' }]])
  expect(reload).toHaveBeenCalledTimes(1)
})

it('选夹重核失败的 ready 横幅不构成回选救援：故障面目录可见错误、只读，点课题行零查询零切换', async () => {
  await readyDirectory()
  // 普通重核失败的事实面=ready+ctxError（与 error 态救援的判别键是 ctxState）。
  // drain 外层 catch 即置此面；此处按夹具语言手注同一状态。
  act(() => {
    useLibraryStore.getState().flagContextError('活动夹重核失败')
  })
  const folderWorkBefore = api.workspaces.folderWork.mock.calls.length
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  // 真实用户路径：只能重试。故障面目录给出可见错误，课题行全部禁用、不标 aria-current。
  // 原文献库目录为保留输入仍挂载（隐藏在 main[hidden] 内），它的当前课题行照常带
  // 位置标记——「不标 current」只对可见的故障面目录成立。
  expect(host.querySelector('.workspace-boot [role="alert"]')?.textContent).toContain('活动夹重核失败')
  expect(recordText()).toBe('清单记录：甲课题（未核实）')
  expect(host.querySelectorAll('.workspace-boot .ws-tree-topic:not(:disabled)').length, '故障面目录只读').toBe(0)
  expect(host.querySelectorAll(`.workspace-boot ${CURRENT_TOPIC}`).length, '故障面目录不标 aria-current').toBe(0)
  expect(host.querySelectorAll('main[hidden] .ws-tree-topic').length, '原目录为保留输入仍挂载（隐藏）').toBe(2)
  expect(api.workspaces.folderWork.mock.calls.length, '未核实不查来源').toBe(folderWorkBefore)
  await clickRecoveryTopic(TOPIC_TARGET)
  expect(api.workspaces.folderWork.mock.calls.length, '点被禁用的课题行：零查询').toBe(folderWorkBefore)
  expect(confirmSpy).not.toHaveBeenCalled()
  expect(switchWorkspace.mock.calls).toEqual([])
  expect(reload).not.toHaveBeenCalled()
  expect(useWorkspaceStore.getState().currentId).toBe(WS_ID)
})

it('选夹重核失败的 ready 横幅不构成回选救援：门对未核实范围仍提示先重新核实（门层核对，非真实用户路径）', async () => {
  await readyDirectory()
  // 普通重核失败的事实面=ready+ctxError（与 error 态救援的判别键是 ctxState）。
  // drain 外层 catch 即置此面；此处按夹具语言手注同一状态，门分支走真实链。
  act(() => {
    useLibraryStore.getState().flagContextError('活动夹重核失败')
  })
  const folderWorkBefore = api.workspaces.folderWork.mock.calls.length
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  // 门层核对（非真实用户路径）：故障面目录全部禁用，隐藏的原目录点不到。这里直接
  // 调用 App 注入链里的同一道门 blockWorkspaceEntry，独立保留它对未核实范围的负例。
  let blocked: boolean | null = null
  await act(async () => { blocked = await blockWorkspaceEntry(TOPIC_TARGET) })
  expect(blocked, '未核实范围被门拦下').toBe(true)
  expect(toastStoreSpy).toHaveBeenCalledWith('当前文件夹尚未核实，请先重新核实', 'error')
  expect(api.workspaces.folderWork.mock.calls.length, '未核实不查来源').toBe(folderWorkBefore)
  expect(confirmSpy).not.toHaveBeenCalled()
  expect(switchWorkspace.mock.calls).toEqual([])
  expect(reload).not.toHaveBeenCalled()
  expect(useWorkspaceStore.getState().currentId).toBe(WS_ID)
})
