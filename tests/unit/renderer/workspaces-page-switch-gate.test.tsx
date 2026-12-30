// @vitest-environment jsdom
/**
 * [UI01 / F-UNDOHIST-02 W6c] WorkspaceDirectory 与 ViewHost 切换门。
 * C3/C4 验证和组合根相同的实际注入：
 * blockWorkspaceEntry/recheckWorkspaceEntry/prepareWorkspaceSwitch/
 * clearAllMemoryHistoryForSwitch/checkWorkspaceAfterFailure——ViewHost 组合根同款。
 *
 * 锁面：点异行被拦强断言（F7——confirm/prepare/switch/reload 全零、提示恰一次、
 * currentId 与行选中态不变）；新建被拒不删（裁决 8——创建前不含丙、刷新后有行、
 * 无删除 IPC）；成功才清内存先于 reload（afterSwitch 单点）；真实失败终态与真实
 * flight 在途的用户路径（busy 优先、释放后重新点击、全程计数不被 mockClear 掩盖）。
 * 前四组隔离挂真实目录（当前课题挂夹子树=库页同形）；末题经 ViewHost view='library'
 * 真实接线（真库页、真 FolderNav 夹行），库页读面只补 API 桩，不 mock 业务校验。
 *
 * 面划分（约束取舍）：真实导航不消费定稿凭证与 changed——拦截前提=真实本地待写
 * （tab dirty=pending-writes 单源面）或来源工作事实（洁净/有历史合成桥显式声明，
 * 不按期望返回值设置历史）；参与者非空本身不拦（case「来源净放行」即其负对照）。
 * b 合成档：合成桥、backend、C、清单和当前课题一致（backend 与已核 C 同课题）。
 * 真实 W11-T 自建世界固定 default 与实际 generation：在写扣住后取真实会话，先核
 * 已检身份再装 C，不在放行前重装 C（folderWork 严格 CAS 即守卫）。来源 C 的身份
 * 一致/错配负例（错课题/错代/异夹/旧序号/坏包/缺桥/与已绑定历史不符）单源在
 * folder-context-client.test.ts「folder-context-client —— 错包拒绝（不猜主图、
 * 不采用）」与「folder-context-client —— 已绑定历史代比对」两个 describe；
 * 来源查询失败/未核来源不构成目录免门的处置面在 folder-workspace-extra
 * .test.tsx「来源查询失败不得放行…」「选夹重核失败的 ready 横幅不构成回选救援…」。
 * ViewHost 末题为真进入门（blockWorkspaceEntry）——按实际课题补已核 C 与真实
 * hasHistory 事实，原拒绝零副作用与提示次数不删改。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { makeFolderContext } from './folder-scope-fixture'
import { makeFolderWorkBridge } from './local-entry-fixture'

const stubApi = makeApiStub({
  workspaces: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), switch: vi.fn(), folderWork: vi.fn() },
  // [UI01] 末题 ViewHost view='library' 挂真库页的读面桩（只补桩，不 mock 业务校验）
  library: { list: vi.fn() },
  folders: { list: vi.fn() },
  tags: { list: vi.fn() }
})
stubApiEvents({ onImportProgress: vi.fn(() => () => undefined) })

import { DirectoryWithFolder, topicRow } from './workspace-directory-fixture'
import { ViewHost } from '../../../src/renderer/app/ViewHost'
import { blockWorkspaceEntry, recheckWorkspaceEntry } from '../../../src/renderer/app/workspace-entry'
import { checkWorkspaceAfterFailure } from '../../../src/renderer/app/useAppNavigation'
import { clearAllMemoryHistoryForSwitch, prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { dismissFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { useLibraryStore, createLibraryStoreInitialState } from '../../../src/renderer/features/library/library.store'
import { useFolderCatalog } from '../../../src/renderer/features/library/folder-catalog.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { peekTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  closeFinalizeIoWorlds,
  installCommentWriteGate,
  setupFinalizeIoWorld,
  startRealCommentWrite,
  waitForCommentWriteHeld
} from '../../utils/w11-t-finalize-io'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { TOPIC_SWITCH_FINALIZE_BUSY, TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { openTopicCreate } from './workspace-directory-commands'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const WS_A = { id: 'a', name: '课题甲', createdAt: '2026-01-01T00:00:00.000Z', paperCount: 0 }
const WS_B = { id: 'b', name: '课题乙', createdAt: '2026-01-02T00:00:00.000Z', paperCount: 0 }
/** W11-T 世界档清单项（世界固定 default） */
const WS_DEFAULT = { id: 'default', name: '默认课题', createdAt: '2026-01-01T00:00:00.000Z', paperCount: 3 }
/** 创建即切的新课题行（case 刷新后在场） */
const WS_NEW = { id: 'ws-new', name: '课题丙', createdAt: '2026-01-03T00:00:00.000Z', paperCount: 0 }

const generation = 'w6-ws-page:1'
let bridgeVersion = 0

/** [T6.2 §6] ViewHost 组合根注入验证的实际课题已核 C（b=本档 beforeEach 当前课题；
 *  经生产换装唯一通道 installActiveContext 装配——独立挂载宿主显式装配端口，不设
 *  全局默认成功；folderWork 桥按同源 C 严格 CAS，拦截来自来源工作事实非未核夹） */
const VIEWHOST_C_SEED = { workspaceId: 'b', generation, folderId: '__main__', folderEpoch: 0 }

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    // [T6.2 §6] b 合成档一致性：start 回包课题=backend=已核 C=当前课题（b）
    start: async () => ({ ok: true as const, data: { workspaceId: 'b', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: { request: { requestId: number } }) => {
      bridgeVersion += 1
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
          currentGeneration: generation, currentVersion: bridgeVersion
        })
      }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 真实失败凭据路径：真实批注写一次被拒（真实终态回执→dirty/收口凭据）→定稿 failed 终态（凭证不建档） */
async function finalizeFailed(): Promise<void> {
  // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：目标行真库触发器拒一次——
  // 真实写事务中止→协调器真实终态失败回执（失败凭据→dirty/收口凭据）。
  // 世界固定 default：写身份 backend 与会话同课题（b 合成档与本档世界分档）
  setReaderHistoryWorkspaceId('default')
  const world = setupFinalizeIoWorld()
  const target = world.seedCommentTarget('p-wsp', { instanceId: 'i1', editRevision: 0 })
  const gate = installCommentWriteGate({ rejectOnceFor: { paperId: 'p-wsp', annotationId: target.id } })
  const write = startRealCommentWrite('p-wsp', 'W6c 失败批注正文')
  const result = (await write) as { ok: boolean }
  expect(result.ok, '前提：真实写一次被拒（真实终态失败）').toBe(false)
  expect(gate.requests()).toHaveLength(1)
  // 真实协调器终态（合成回执替代=delegateRaw 缺席即红）
  expect(gate.delegateRaw()?.data).toMatchObject({ status: 'failed' })
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('failed')
}

/** W11-T 世界档装配单源（failed 终态与在途 flight 两例共用）：世界固定 default 与
 *  实际 generation——在写扣住后取真实会话，先核已检身份再装 C 与清单/当前课题；
 *  folderWork 严格 CAS 桥按该 C 显式装配（缺省洁净事实——事实由世界声明，不按
 *  期望返回值设置历史）。不在放行前重装 C：放行段沿用同一 C，CAS 按原 C 放行即证。 */
function installDefaultWorldContext(): ReturnType<typeof makeFolderContext> {
  const session = peekTopicHistorySession()
  if (session === null) throw new Error('真实会话未绑定')
  expect(session.workspaceId, 'W11-T 世界固定 default').toBe('default')
  expect(session.generation, '实际 generation（非 b 合成档常量）').not.toBe(generation)
  const ctx = makeFolderContext({ workspaceId: session.workspaceId, generation: session.generation, folderId: '__main__', folderEpoch: 0 })
  useLibraryStore.setState(createLibraryStoreInitialState())
  useLibraryStore.getState().installActiveContext(ctx)
  stubApi.workspaces.folderWork.mockImplementation(makeFolderWorkBridge(ctx))
  useWorkspaceStore.setState({ items: [WS_DEFAULT, WS_B], currentId: 'default', loading: false, error: null })
  stubApi.workspaces.list.mockResolvedValue({ ok: true, data: { items: [WS_DEFAULT, WS_B], currentId: 'default' } })
  return ctx
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let reloadSpy: ReturnType<typeof vi.fn>
/** reload 触发时刻的 reader order 快照（afterSwitch 先于 reload 的时序证明面） */
let readerOrderAtReload: string[] | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

/** [T6.2 §6] 真实注入链挂载（ViewHost 组合根同款五 props；dirty=true/prepare 计数面由用例给） */
function mountRealChain(prepare: () => Promise<boolean>): void {
  mount(
    <DirectoryWithFolder
      dirty
      gate={blockWorkspaceEntry}
      recheck={recheckWorkspaceEntry}
      prepare={prepare}
      afterSwitch={clearAllMemoryHistoryForSwitch}
      onSwitchFailed={checkWorkspaceAfterFailure}
    />
  )
}

const flush = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

const topicNames = (): string[] => [...document.querySelectorAll('.ws-tree-topic .ws-tree-name')].map((n) => n.textContent ?? '')

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.create.mockReset()
  stubApi.workspaces.rename.mockReset()
  stubApi.workspaces.switch.mockReset()
  // [T6.2 §6] folderWork 事实桥缺省=严格洁净（b 合成场景；用例按需覆写事实）
  stubApi.workspaces.folderWork.mockReset().mockImplementation(makeFolderWorkBridge(VIEWHOST_C_SEED))
  // [UI01] 库页读面（末题）：空文献、主图夹、零标签——目录经真实 FolderNav 取得夹子树
  stubApi.library.list.mockReset().mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  stubApi.folders.list.mockReset().mockResolvedValue({ ok: true, data: [{ id: '__main__', name: '主图', position: 0, paperCount: 0 }] })
  stubApi.tags.list.mockReset().mockResolvedValue({ ok: true, data: [] })
  useFolderCatalog.setState({ folders: null, loading: false, error: null, invalidations: 0 })
  reloadSpy = vi.fn(() => {
    readerOrderAtReload = [...useReaderStore.getState().order]
  })
  Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  vi.spyOn(window, 'confirm').mockImplementation(() => true)
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  // [W11-T] 真实失败回执的失败凭据按篇键持久（R3 语义）——用例间清真实写链状态
  resetCommentIsolationForTests()
  // b 合成场景：参与者 tab 在场但零真实待写——真实门不因参与者非空或旧凭证拦截
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-wsp-blk': makeTab('p-wsp-blk', { instanceId: 'i1', editRevision: 0 } as never) },
    order: [...s.order, 'p-wsp-blk'],
    activeId: 'p-wsp-blk'
  }))
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  // [T6.2 §6] b 合成档一致性：backend 与已核 C 同课题（W11-T 世界档用例自行分档）
  setReaderHistoryWorkspaceId('b')
  installBridge()
  dismissFolderNotice()
  // [T6.2 §6] 已核 C 与当前课题一致（真实门检查 ctx.workspaceId === currentId）：
  // 经生产换装唯一通道安装，清单/当前课题与桥同源
  useLibraryStore.setState(createLibraryStoreInitialState())
  useLibraryStore.getState().installActiveContext(makeFolderContext(VIEWHOST_C_SEED))
  useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'b', loading: false, error: null })
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: { items: [WS_A, WS_B], currentId: 'b' }
  })
  stubApi.workspaces.create.mockResolvedValue({ ok: true, data: { id: 'ws-new' } })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
  readerOrderAtReload = null
  toastStoreSpy.mockClear()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  useFolderCatalog.setState({ folders: null })
  dismissFolderNotice()
  closeFinalizeIoWorlds()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W6c 点异课题行被拦强断言（验收 #1——F7，真实注入链）', () => {
  it('真实本地待写点异课题：拦在确认与切换之前——confirm/prepare/switch/reload 全零、零来源查询、提示恰一次、currentId 与行选中态不变', async () => {
    // 工作前提=真实待写（tab dirty）；仅参与者非空不构成真实导航的工作
    useReaderStore.getState().markTabDirty('p-wsp-blk')
    expect(useReaderStore.getState().tabs['p-wsp-blk']?.dirty, '前提：真实待写在场').toBe(true)
    const prepare = vi.fn(prepareWorkspaceSwitch)
    mountRealChain(prepare)
    await flush()
    const confirmSpy = vi.spyOn(window, 'confirm')
    expect(topicRow(0).classList.contains('on'), '前提：当前课题=b').toBe(false)
    await act(async () => {
      topicRow(0).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.folderWork, '本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(confirmSpy, '门拦=confirm 弹窗不出现').not.toHaveBeenCalled()
    expect(prepare, '门拦时不启动全量保存').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch, '门拦=零切换 IPC').not.toHaveBeenCalled()
    expect(reloadSpy, '门拦=零 reload').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(useWorkspaceStore.getState().currentId, '留旧课题').toBe('b')
    expect(topicRow(1).classList.contains('on'), '行选中态不变').toBe(true)
    expect(document.querySelector('.ws-tree') === null, '目录仍在场（当前课题数据可见）').toBe(false)
  })
})

describe('W6c 新建被拒不删（验收 #7——Q2/裁决 8 口径，真实注入链）', () => {
  it('create 成功→创建前不含丙、刷新后有行→真实门拦：零确认/准备/切换/重载、新课题行保留、输入已清', async () => {
    useReaderStore.getState().markTabDirty('p-wsp-blk')
    // 创建前清单=既有真实清单（不含丙；目录挂载不重拉清单）；create 成功后的清单
    // 刷新才带丙（真实 store.load 沿）——旧件靠管理页挂载重拉消耗首包，目录无此一读
    stubApi.workspaces.list.mockResolvedValue({ ok: true as const, data: { items: [WS_A, WS_B, WS_NEW], currentId: 'b' } })
    const prepare = vi.fn(prepareWorkspaceSwitch)
    mountRealChain(prepare)
    await flush()
    const confirmSpy = vi.spyOn(window, 'confirm')
    expect(topicNames(), '创建前不含丙').not.toContain('课题丙')
    expect(stubApi.workspaces.list, '创建前零清单请求（目录挂载不重拉）').not.toHaveBeenCalled()
    openTopicCreate()
    const input = document.querySelector<HTMLInputElement>('input[aria-label="新课题名称"]')
    if (input === null) throw new Error('新建输入框不在场')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(input, '课题丙')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('button.ws-create')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.create, 'create 已成功（本来无删除路径）').toHaveBeenCalledWith({ name: '课题丙' })
    expect(stubApi.workspaces.list, '创建后清单重拉恰一次（刷新后才带丙）').toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.folderWork, '本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(confirmSpy, '门拦时不询问切换').not.toHaveBeenCalled()
    expect(prepare, '门拦时不启动全量保存').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch, '门拦=零切换 IPC（不删除新课题）').not.toHaveBeenCalled()
    expect(reloadSpy, '门拦=零 reload').not.toHaveBeenCalled()
    expect(topicNames(), '创建成功仍保留新课题行（刷新后在场）').toContain('课题丙')
    expect(input.value, '门拒完成本轮后才清输入').toBe('')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
  })
})

describe('W6c 来源净放行全链（验收 #5——真实门+afterSwitch 透传）', () => {
  it('来源净（参与者在场零真实工作）→点异课题放行：confirm→可计数 prepare→switch→afterSwitch 清史先于 reload', async () => {
    // 工作前提：beforeEach 参与者 tab 零真实待写、folderWork 桥洁净——真实门放行
    // （仅凭参与者非空/旧凭证不等于真实导航有工作——放行即其负对照）
    stubApi.workspaces.switch.mockImplementation(async () => {
      // switch 成功时刻 reader order 仍在（清史尚未执行——release 现位、清史后移形态 A）
      expect(useReaderStore.getState().order, 'switch 前 afterSwitch 未跑（清史后移形态 A）').toEqual(['p-wsp-blk'])
      return { ok: true as const, data: { ok: true } }
    })
    const prepare = vi.fn(prepareWorkspaceSwitch)
    mountRealChain(prepare)
    await flush()
    const confirmSpy = vi.spyOn(window, 'confirm')
    await act(async () => {
      topicRow(0).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(toastStoreSpy, '净来源零拦截 toast').not.toHaveBeenCalled()
    expect(confirmSpy, 'dirty=true：真实切换确认恰一次').toHaveBeenCalledTimes(1)
    expect(prepare, '可计数 prepare 恰一次（真实全量编排）').toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.folderWork, '门与终检各核一次来源（同 C CAS）').toHaveBeenCalledTimes(2)
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'a' })
    expect(reloadSpy, '成功切换 reload 必达').toHaveBeenCalledTimes(1)
    expect(readerOrderAtReload, 'afterSwitch 清史先于 reload（close 已清 reader order）').toEqual([])
  })
})

describe('W6c/F4 课题目录真实用户路径（审核 F4——failed 终态与真实 flight 在途的点击证据）', () => {
  it('W5 failed 终态后点异课题仍拦：真实写一次被拒（真实终态回执）→失败残留待写→点击→提示恰一次+零确认/准备/切换/重载（失败不续切、留旧课题）', async () => {
    // 真实失败路径：读者 tab 在场→失败注入→定稿 failed 终态（凭证不建档）
    await finalizeFailed()
    installDefaultWorldContext()
    // 前提自证：失败残留=真实待写（tab dirty），非凭证
    expect(useReaderStore.getState().tabs['p-wsp']?.dirty, '前提：真实失败残留 tab dirty').toBe(true)
    const prepare = vi.fn(prepareWorkspaceSwitch)
    mountRealChain(prepare)
    await flush()
    const confirmSpy = vi.spyOn(window, 'confirm')
    expect(topicRow(1).classList.contains('on'), '前提：当前课题=default').toBe(false)
    await act(async () => {
      topicRow(1).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.folderWork, '本地在途即判：零来源查询').not.toHaveBeenCalled()
    expect(prepare, '门拦先于全量准备：可计数 prepare 零调用').not.toHaveBeenCalled()
    expect(confirmSpy, '失败不续切：仍拦在确认之前').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch, 'failed 后仍拦——零 switch IPC').not.toHaveBeenCalled()
    expect(reloadSpy, '零 reload').not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(useWorkspaceStore.getState().currentId, '留旧课题').toBe('default')
  })

  it('真实 flight 在途（真实写 IO 扣交付）点异课题→busy 优先（零工作查询）；释放定稿成功后重新点击放行全链（不重装 C；成功才清内存先于 reload）', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界固定 default：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-wsp-flight', { instanceId: 'i9', editRevision: 0, unfinalized: true })
    setReaderHistoryWorkspaceId('default') // 世界档写身份（与 b 合成档分档）
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-wsp-flight', 'W6c 在途批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const ctx = installDefaultWorldContext()
    const prepare = vi.fn(prepareWorkspaceSwitch)
    const confirmSpy = vi.spyOn(window, 'confirm')
    mountRealChain(prepare)
    await flush()
    await act(async () => {
      topicRow(1).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    try {
      // 在途窗累计计数（无 mockClear——若释放路径自动续切，此窗显红）
      expect(toastStoreSpy, '在途点击=busy 文案（busy 优先于工作检查）').toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
      expect(stubApi.workspaces.folderWork, 'busy 先于工作查询：零来源查询').not.toHaveBeenCalled()
      expect(prepare, '在途窗零全量准备').not.toHaveBeenCalled()
      expect(confirmSpy, '在途窗零确认').not.toHaveBeenCalled()
      expect(stubApi.workspaces.switch, '在途窗零切换 IPC（自动续切在此显红）').not.toHaveBeenCalled()
      expect(reloadSpy, '在途窗零 reload').not.toHaveBeenCalled()
    } finally {
      // finally 释放扣住的写：任一在途窗断言失败也不泄漏在途写（flight 落定）
      gate.release()
    }
    expect((await flight).outcome).toBe('success')
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
    // 释放后重新点击：不重装 C——同一已检身份通过真实门（CAS 按原 C 放行即证）。
    // 计数全程累计（无 mockClear）：确认/准备/切换/重载仅在重选后恰一次
    await act(async () => {
      topicRow(1).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush(20)
    expect(useLibraryStore.getState().ctx?.generation, '不在放行前重装 C：已检身份未变').toBe(ctx.generation)
    expect(stubApi.workspaces.folderWork.mock.calls, '两笔来源查询（门+终检）均按原已检 C——在途窗零查询，即两笔全在重选窗').toEqual([
      [{ expected: ctx }],
      [{ expected: ctx }]
    ])
    expect(toastStoreSpy, '全程恰一次提示（在途 busy；放行零拦截 toast——busy 亦不再现）').toHaveBeenCalledTimes(1)
    expect(confirmSpy, '仅重选后恰一次确认（dirty=true）').toHaveBeenCalledTimes(1)
    expect(prepare, '仅重选后恰一次全量准备').toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.switch, '仅重选后恰一次切换 IPC（自动续切在此显红）').toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'b' })
    expect(reloadSpy, '放行 reload 恰一次达成').toHaveBeenCalledTimes(1)
    expect(readerOrderAtReload, '成功才清内存先于 reload（close 已清 reader order）').toEqual([])
  })
})

describe('W6c ViewHost 组合根注入验证（C4——view=library 真实接线；T6.2 §6 真进入门）', () => {
  it('ViewHost 注入的真进入门生效：按实际课题补已核 C、来源报真实 hasHistory→点异课题行拦在确认与切换之前（拒绝零副作用+W6a/W6c 文案恰一次）', async () => {
    // [T6.2 §6] 独立挂载宿主显式装配：已核 C 经生产换装唯一通道安装，folderWork
    // 严格 CAS 桥按同源 C 报真实 hasHistory——拦截来自来源工作事实，非未核夹。
    useLibraryStore.setState(createLibraryStoreInitialState())
    useLibraryStore.getState().installActiveContext(makeFolderContext(VIEWHOST_C_SEED))
    stubApi.workspaces.folderWork.mockImplementation(
      makeFolderWorkBridge(VIEWHOST_C_SEED, { hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    )
    mount(<ViewHost view="library" changeView={() => undefined} quitDirty={false} guideHidden={false} />)
    await flush()
    expect(document.querySelectorAll('.ws-tree-topic').length).toBeGreaterThan(0)
    expect(topicRow(1).getAttribute('aria-current'), '库页真实夹行挂当前课题子树').toBe('location')
    await act(async () => {
      topicRow(0).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.folderWork, '已核 C 才查来源：恰一次严格 CAS 查询').toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.folderWork.mock.calls[0]).toEqual([{ expected: makeFolderContext(VIEWHOST_C_SEED) }])
    expect(stubApi.workspaces.switch, '有历史拦截=零 IPC（原拒绝零副作用）').not.toHaveBeenCalled()
    expect(reloadSpy, '零 reload').not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().currentId, '留旧课题').toBe('b')
    expect(toastStoreSpy, '提示恰一次（W6a/W6c 文案——原提示面不删改）').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
  })
})
