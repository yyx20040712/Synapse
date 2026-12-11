// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6b] 脉络图定稿门隔离档组件合约（复审条件 C2/N2——既有
 * lineage-nav-graph-picker/lineage-page-mount-flush-first 文件零改；隔离档新
 * 用例一律新建独立文件，文件级 vi.mock(isolation-build)=true＋桥桩＋backend=reader）。
 *
 * 锁面（计划 §3 验收）：picker 选异图被拦（store folderId 不变、registry 零
 * activate、零 graph IPC、toast=W6b 文案）；挂载效应 target≠current 未定稿被
 * 拦（独立用例——已决②恢复异图同按门拦）；failed 终态仍拦；flight 在途 busy
 * 文案；同目标豁免（picker 同图/同图挂载短路零 toast）；定稿后放行（setFolder
 * 原语义+离场 flushFirst 夹具——F6，registry 注入不递增 editRevision，非真实
 * 用户编辑路径）；内部收口零拦（reconcile fallbackToMain/applyRecoverySession）；
 * LineagePage「去文献库」挂载夹具被拦（W6a 第四点——N6/C2，沿 mount-flush-first
 * 模式）。open-lineage/open-library 总线消费零门=组合结构面（挂点全集 grep 复核）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), patchNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn() },
  folders: { list: vi.fn() },
  notes: { get: vi.fn() },
  reader: { listAnnotations: vi.fn() },
  ai_sensor: { listByPaper: vi.fn() },
  library: { detail: vi.fn(() => Promise.reject(new Error('library.detail: 侧栏接缝面未桩接'))) }
})
stubApiEvents({
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { closeFinalizeIoWorlds, installCommentWriteGate, setupFinalizeIoWorld, startRealCommentWrite,
  waitForCommentWriteHeld } from '../../utils/w11-t-finalize-io'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import {
  TOPIC_SWITCH_FINALIZE_BUSY,
  TOPIC_SWITCH_FINALIZE_REQUIRED,
  TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH
} from '../../../src/renderer/app/topic-finalize/switch-gate'
import { OPEN_LIBRARY_EVENT } from '../../../src/renderer/shared/open-library-bus'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { LineageNode } from '../../../src/shared/models/lineage'
import type { LineageRecoveryPayload } from '../../../src/shared/recovery/schemas'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const generation = 'w6-lineage-gate:1'
let bridgeVersion = 0

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: snapshotOf(bridgeVersion) } }),
    submit: async () => {
      bridgeVersion += 1
      return { ok: true as const, data: { generation, requestId: 1, status: 'committed', committedVersion: bridgeVersion, currentGeneration: generation, currentVersion: bridgeVersion } }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2021,
    x: null,
    y: null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't',
    ...patch
  }
}

/** 三节点链（主图内容——投影仍显示的文本锚=「扩散模型起点」） */
function chainGraph() {
  return {
    ok: true as const,
    data: {
      nodes: [node('A', { title: '扩散模型起点' }), node('B', { paperId: null, title: '主题分组' })],
      edges: []
    }
  }
}

async function finalizeSuccessfully(): Promise<void> {
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-lineage-gate': makeTab('p-lineage-gate', { instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
    order: [...s.order, 'p-lineage-gate'],
    activeId: 'p-lineage-gate'
  }))
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

async function finalizeFailed(): Promise<void> {
  // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：目标行真库触发器拒一次——真实
  // 写事务中止→协调器真实终态失败回执（失败凭据→dirty/收口凭据）
  const world = setupFinalizeIoWorld()
  const target = world.seedCommentTarget('p-lineage-gate', { instanceId: 'i1', editRevision: 0 })
  const gate = installCommentWriteGate({ rejectOnceFor: { paperId: 'p-lineage-gate', annotationId: target.id } })
  const write = startRealCommentWrite('p-lineage-gate', 'W6b 失败批注正文')
  const result = (await write) as { ok: boolean }
  expect(result.ok, '前提：真实写一次被拒（真实终态失败）').toBe(false)
  expect(gate.requests()).toHaveLength(1)
  // 真实协调器终态（合成回执替代=delegateRaw 缺席即红）
  expect(gate.delegateRaw()?.data).toMatchObject({ status: 'failed' })
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('failed')
}

let root: Root | null = null
let host: HTMLDivElement | null = null

async function mount(element: JSX.Element): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(element)
  })
}

async function unmount(): Promise<void> {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
}

const flush = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

const graphCalls = (): Array<{ folderId: string }> =>
  stubApi.lineage.graph.mock.calls.map((c) => c[0] as { folderId: string })

/** picker 独立挂载（nav-graph-picker 既有测试同型） */
async function renderPicker(): Promise<void> {
  await mount(<NavGraphPicker />)
  await flush(4)
}

function pickerButton(): HTMLButtonElement {
  const el = host?.querySelector('[data-testid="lineage-nav-graph"]')
  if (el === null || el === undefined) throw new Error('picker 按钮未渲染')
  return el as HTMLButtonElement
}

async function openMenu(): Promise<void> {
  await act(async () => {
    pickerButton().dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(2)
}

async function pickFolder(id: string): Promise<void> {
  const el = host?.querySelector(`[data-testid="lineage-nav-graph-menu"] [data-folder-id="${id}"]`)
  if (el === null || el === undefined) throw new Error(`picker 选项未渲染：${id}`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await flush(4)
}

function scopeTo(folderId: string | undefined): void {
  useLibraryStore.setState({
    query: { sort: 'added_desc', offset: 0, limit: 50, ...(folderId !== undefined ? { folderScope: { kind: 'folder' as const, folderId } } : {}) }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.folders.list.mockReset()
  stubApi.lineage.graph.mockReset()
  stubApi.notes.get.mockReset()
  stubApi.reader.listAnnotations.mockReset()
  stubApi.ai_sensor.listByPaper.mockReset()
  stubApi.folders.list.mockImplementation(async () => ({
    ok: true as const,
    data: [
      { id: '__main__', name: '主图', position: 0, paperCount: 0 },
      { id: 'f-x', name: '测试图乙', position: 1, paperCount: 0 },
      { id: 'f-y', name: '测试图丙', position: 2, paperCount: 0 }
    ]
  }))
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [], paperMetrics: {}, lineTypes: [], pubNos: {} } })
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.notes.get.mockResolvedValue({ ok: true, data: null })
  stubApi.reader.listAnnotations.mockResolvedValue({ ok: true, data: [] })
  stubApi.ai_sensor.listByPaper.mockResolvedValue({ ok: true, data: [] })
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
  // [W11-T] 真实失败回执的失败凭据按篇键持久（R3 语义）——用例间清真实写链状态
  resetCommentIsolationForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  // 裁决 13：blocked 判定前提=课题有可定稿对象——seed 一个 reader tab
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-lin-base': makeTab('p-lin-base', { instanceId: 'i1', editRevision: 0 } as never) },
    order: [...s.order, 'p-lin-base'],
    activeId: 'p-lin-base'
  }))
  useLineageStore.setState({
    nodes: [],
    edges: [],
    floatingNotes: [],
    status: 'loading',
    error: null,
    folderId: '__main__',
    saveStatus: 'clean',
    lastWriteError: null,
    needsReload: false,
    queue: [],
    flushing: false,
    inflight: null,
    undoStack: [],
    redoStack: []
  })
  useLineageViewStore.setState({ mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null })
  useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50 } })
  toastStoreSpy.mockClear()
})

afterEach(async () => {
  if (root !== null) await unmount()
  closeFinalizeIoWorlds()
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W6b picker 选异图被拦（验收 #1——无凭证）', () => {
  it('store folderId 不变、registry 零 activate、零 graph IPC、toast=W6b 文案恰一次、菜单收起', async () => {
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    const activateSpy = vi.spyOn(lineageRegistry, 'activate')
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId, 'setFolder 零调用').toBe('__main__')
    expect(activateSpy).not.toHaveBeenCalled()
    expect(graphCalls(), '零 graph IPC').toEqual([])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(host?.querySelector('[data-testid="lineage-nav-graph-menu"]'), '菜单关闭=交互反馈保留').toBeNull()
    activateSpy.mockRestore()
  })
})

describe('W6b 挂载效应 target≠current 未定稿被拦（验收 #2——F4/已决②）', () => {
  it('无凭证挂载（scope 目标≠当前会话图）：toast=W6b+setFolder 零调用+当前图投影仍显示', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    await unmount()
    scopeTo('f-x')
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId, 'setFolder 零调用——folderId 不变').toBe('__main__')
    expect(graphCalls(), '零 graph IPC（目标图不取数）').toEqual([])
    expect(host?.textContent, '当前图投影仍显示（非目标图空壳）').toContain('扩散模型起点')
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
  })
})

describe('W6b failed 终态与 flight 在途（验收 #3/#4）', () => {
  it('定稿 failed 后 picker 异图仍拦（凭证不建档）', async () => {
    await finalizeFailed()
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
  })

  it('定稿 failed 后挂载异图仍拦', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    await unmount()
    await finalizeFailed()
    scopeTo('f-x')
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
  })

  it('flight 在途（真实写 IO 扣交付——[W11-T]）：picker 异图→busy 文案（busy 优先于 blocked）', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-flight', { instanceId: 'i1', editRevision: 0, unfinalized: true })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-flight', 'W6b 在途批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_BUSY, 'info')
    gate.release()
    expect((await flight).outcome).toBe('success')
  })
})

describe('W6b 同目标豁免（验收 #5——F3 隔离档零 toast）', () => {
  it('picker 选当前图（同值重选）：零 toast 零门、同值语义（folderId 不变+零新 graph IPC）', async () => {
    useLineageStore.setState({ folderId: 'f-x', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId).toBe('f-x')
    expect(graphCalls(), '同值重选=既有会话不双取（§8.3）').toEqual([])
    expect(toastStoreSpy).not.toHaveBeenCalled()
    expect(host?.querySelector('[data-testid="lineage-nav-graph-menu"]')).toBeNull()
  })

  it('同图挂载短路（无凭证）：零门零 toast 零 graph IPC（既有 §8.3 短路保持在前）', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    await unmount()
    stubApi.lineage.graph.mockClear()
    await mount(<LineagePage />)
    await flush()
    expect(graphCalls(), 'ready+needsReload=0 同图重挂零 IPC').toEqual([])
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})

describe('W6b 定稿后放行（验收 #6——真实凭证+F6 flushFirst 夹具案）', () => {
  it('定稿成功后 picker 异图放行：setFolder 原语义（folderId 变+目标图取数+零 toast）；离场会话注入 pending 队列→flushFirst 执行', async () => {
    stubApi.lineage.graph.mockResolvedValue(chainGraph())
    await mount(<LineagePage />)
    await flush()
    await unmount()
    await finalizeSuccessfully()
    // F6 夹具案（计划明示非真实用户编辑路径）：定稿收口后参与者已清，真实用户
    // 编辑会推进 editRevision 使向量失配被门拦——「真实凭证+待落定写」纯真实
    // 路径不可共存；经 registry 注入口向离场会话注入 pending 队列（不递增
    // editRevision），验证「门放行后 setFolder 副作用链完整」
    lineageRegistry.update('__main__', { queue: [{ kind: 'remove-edge', id: 'e-x' }], saveStatus: 'dirty' })
    const leavingLane = lineageRegistry.entry('__main__')!.lane
    const flushFirstSpy = vi.spyOn(leavingLane, 'flushFirst')
    useLineageStore.setState({ folderId: '__main__', status: 'ready' })
    await renderPicker()
    await openMenu()
    await pickFolder('f-x')
    expect(useLineageStore.getState().folderId, '门放行→setFolder 原语义执行').toBe('f-x')
    expect(graphCalls().at(-1)).toEqual({ folderId: 'f-x' })
    // 既有原语义含立即 flushFirst+拖拽收口后的补发（§8.1 两处调用点）——断言「执行过」
    expect(flushFirstSpy.mock.calls.length, '离场会话 flush-first 执行（副作用链完整）').toBeGreaterThan(0)
    flushFirstSpy.mockRestore()
    expect(toastStoreSpy).not.toHaveBeenCalled()
  })
})

describe('W6b 内部收口不误拦（验收 #7——F3 隔离档零 toast）', () => {
  it('reconcile fallbackToMain（无凭证，picker 挂载路径）：回退主图零 toast 零拦截', async () => {
    // f-x 会话 IO clean；folders.list 落定无 f-x→reconcile 清会话+回退主图
    useLineageStore.setState({ folderId: 'f-x', status: 'ready' })
    const foldersNow = [{ id: '__main__', name: '主图', position: 0, paperCount: 0 }]
    stubApi.folders.list.mockImplementation(async () => ({ ok: true as const, data: foldersNow }))
    await renderPicker()
    await flush()
    expect(useLineageStore.getState().folderId, 'fallbackToMain 照常').toBe('__main__')
    expect(toastStoreSpy, '内部收口不消费门').not.toHaveBeenCalled()
  })

  it('裁决 5/F4：恢复待令会话×库异图——首次挂载被拦（恢复图正文保留+定稿入口可达）', async () => {
    // 恢复载入（同图恢复待令会话——正文真实渲染前提）
    act(() => {
      useLineageStore.getState().applyRecoverySession({
        folderId: '__main__',
        graph: { nodes: [node('A', { title: '恢复正文锚节点' })], edges: [], lineTypeNames: ['一', '二', '三', '四', '五', '六'], floatingNotes: [] },
        queue: [],
        draft: null
      } as LineageRecoveryPayload)
    })
    expect(useLineageStore.getState().restoredAwaitingCommand, '前提：恢复待令在场').toBe(true)
    // 库 scope=异图（f-x）→ 脉络页首次挂载 target≠current——裁决 5：按门拦不豁免
    scopeTo('f-x')
    await mount(<LineagePage />)
    await flush()
    expect(useLineageStore.getState().folderId, 'setFolder 零调用——留恢复图').toBe('__main__')
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(host?.textContent, '恢复图内容保留（正文锚节点仍渲染）').toContain('恢复正文锚节点')
    expect(host?.querySelector('[data-testid="lineage-save-btn"]'), '定稿入口同页可达（W11 片 F 隔离档主保存钮承载，不困于已删对象）').not.toBeNull()
  })

  it('applyRecoverySession 恢复载入（无凭证）：零 toast 零拦截、恢复待令会话落地', () => {
    const payload: LineageRecoveryPayload = {
      folderId: '__main__',
      graph: { nodes: [node('A', { title: '恢复图节点' })], edges: [], lineTypeNames: ['一', '二', '三', '四', '五', '六'], floatingNotes: [] },
      queue: [],
      draft: null
    }
    act(() => {
      useLineageStore.getState().applyRecoverySession(payload)
    })
    expect(useLineageStore.getState().folderId).toBe('__main__')
    expect(useLineageStore.getState().restoredAwaitingCommand).toBe(true)
    expect(toastStoreSpy, '恢复载入绕过 setFolder 零门').not.toHaveBeenCalled()
  })
})

describe('W6a 第四点：LineagePage「去文献库」挂载夹具被拦（N6/C2）', () => {
  it('无凭证点「去文献库」：toast=W6a 文案恰一次、零 OPEN_LIBRARY_EVENT、library query/选中不变', async () => {
    stubApi.lineage.graph.mockResolvedValue({
      ok: true as const,
      data: { nodes: [node('A', { title: '扩散模型起点', folderId: 'f-lib' })], edges: [] }
    })
    await mount(<LineagePage />)
    await flush()
    const cardA = host?.querySelector('[data-node-id="A"]')
    if (cardA === null || cardA === undefined) throw new Error('节点 A 未渲染')
    await act(async () => {
      cardA.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    const libBtn = host?.querySelector('[data-testid="card-goto-library"]') as HTMLButtonElement | null
    if (libBtn === null) throw new Error('去文献库钮未渲染（侧栏选中面未就绪）')
    const queryBefore = useLibraryStore.getState().query
    const seen: string[] = []
    const listener = (): void => {
      seen.push('fired')
    }
    window.addEventListener(OPEN_LIBRARY_EVENT, listener)
    try {
      await act(async () => {
        libBtn.click()
      })
      await flush()
      expect(seen, 'open-library 总线不派发（零 requestOpenLibrary）').toEqual([])
      expect(useLibraryStore.getState().query, 'setQuery 零调用——query 等价').toEqual(queryBefore)
      expect(useLibraryStore.getState().selectedId, 'selectPaper 零调用').toBeNull()
      expect(toastStoreSpy).toHaveBeenCalledTimes(1)
      expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    } finally {
      window.removeEventListener(OPEN_LIBRARY_EVENT, listener)
    }
  })
})
