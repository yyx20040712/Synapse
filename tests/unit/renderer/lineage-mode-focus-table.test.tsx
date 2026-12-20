// @vitest-environment jsdom
/**
 * [B5 设计稿 §2.2 mode × focusSet × folder × mount 全事件迁移枚举；§15.1 步骤 2 状态红测先行]
 * 逐格断言 §2.2 全表的目标语义（现状实现未满足=红；实现波落地后转绿）。
 *
 * 覆盖对照（§2.2 行号 → 本件用例；未在本件立例的行注明归属）：
 * - #1/#27 冷启动与不持久化；#5 resetForMount 保 mode/F；#6 同值 setMode 完全 no-op；
 *   #7 不同模式切换保集合（六组）；#8 退出聚焦再进恢复同一集合；
 * - #9/#10/#11 toggle 语义；#12/#13 清空聚焦（清空钮=唯一用户显式入口）；#14 Esc 分层退出；
 * - #2/#3/#4/#23/#24 挂载面（同图重挂、目标图同步、重渲染、graph loading/error、活动图失活重建）；
 * - #16/#17/#18 切图（per-folder 挂起恢复）；#19/#25/#26 图态写点与课题切换；
 * - 归属 lineage-focus-membership.test.ts（C3 剪枝）：#19 五类 nodes 写点全表、
 *   #20 挂起会话迟到回写只剪该会话、#21 undo 不复活聚焦、#22 redo 删除同帧移除、
 *   §5.3-8 重挂两例的死 id 分支；
 * - 归属既有锁：#15 点画布空白 no-op=lineage-mode-canvas.test（零改）；
 * - 归属 e2e（§12）：数据控件禁用、基态 opacity=1 等真渲染面。
 *
 * 未落地目标 API 以本件「目标类型说明」一层访问（断言失败=红，不以类型/加载错误充红）。
 * always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  notes: { get: vi.fn(), save: vi.fn() },
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn(),
    historyUnit: vi.fn()
  },
  folders: { list: vi.fn() }
})
stubApiEvents({ onFoldersChanged: vi.fn(() => () => undefined) })

import * as ModeBarModule from '../../../src/renderer/features/lineage/LineageModeBar'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { writeNavPrefs } from '../../../src/renderer/features/lineage/nav-pane-prefs' // [主控裁决①] #2 夹具种 per-folder nav prefs
import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { api } from '../../../src/renderer/api/client'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
// [T6.1 局部夹具] 直接 picker 真实宿主+本地多夹严格 CAS 桥：生产投影 hook 宿主
// 单装、已核 C 只经真实 resolve 回执安装（lineage-picker-host 头注）
import {
  PickerHost,
  bindFolderWorkBridge,
  bindPickerHostBridge,
  resyncContextToBoundGeneration,
  verifyPickerHostFolder
} from './lineage-picker-host'
// [batch6] 删卡=课题链正向（isolatedRemoveNode 唯一路由，无桥=拒绝零写）——#19 迁桥世界
import { dbNode, seedShownNodes, setupEdgeScope, teardownEdgeScope } from './w9-edge-scope-fixture'
import { echoHistoryUnit } from '../../utils/lineage-history-stub'
import { defaultLineTypeNames, LINE_TYPE_COLORS } from '../../../src/shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'
import { TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH } from '../../../src/renderer/app/topic-finalize/switch-gate'
import {
  isCurrentFinalized, topicFinalizeCredential,
  resetTopicFinalizeCoordinatorForTests
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { toastStoreSpy } from '../../utils/api-client-mock'

import { B, MAIN, establishCredential, findClear, focusClearButton, graphOf, node, pickHostFolder, settle, view } from './lineage-mode-focus-fixture'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const state = () => useLineageStore.getState()
const graphs: Record<string, () => Promise<{ ok: true; data: LineageGraphRes } | { ok: false; error: { code: string; message: string } }>> = {}

let root: Root | null = null
let host: HTMLDivElement | null = null

async function mountPage(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<LineagePage />)
    await settle()
  })
}
const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
// [T6.1 局部夹具] #3 迁真实切夹入口后本件不再手改 query（原 scopeTo 把手随
// 「query 改挂载异值判据」退役删除——真实入口见下方 mountHost/pickHostFolder）
// ── [T6.1 局部夹具] #3 真实切夹宿主面（生产投影 hook 单装——不与 LineagePage 双装）──
async function mountHost(): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<PickerHost />)
    await settle()
  })
}
beforeEach(async () => {
  vi.clearAllMocks()
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  graphs[MAIN] = async () => ({ ok: true, data: graphOf([node('A1')]) })
  graphs[B] = async () => ({ ok: true, data: graphOf([node('B1', B)]) })
  stubApi.lineage.graph.mockImplementation((req: { folderId: string }) => graphs[req.folderId]!())
  stubApi.folders.list.mockResolvedValue({
    ok: true,
    data: [
      { id: MAIN, name: '主图', position: 0, paperCount: 0 },
      { id: B, name: '图乙', position: 1, paperCount: 0 }
    ]
  })
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  resetLineageSessionsForTests()
  useLineageStore.setState({
    nodes: [node('A1')], edges: [], floatingNotes: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(),
    status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null, queue: [], flushing: false, inflight: null,
    needsReload: false, invalidationEpoch: 0, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0,
    staleHistory: null, folderId: MAIN
  })
  useLineageViewStore.setState({
    mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null,
    tool: 'select', paletteFor: null, zoom: 1, currentLineColor: { solid: LINE_TYPE_COLORS[0]!, dashed: LINE_TYPE_COLORS[0]! }
  })
  useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50 } })
  // [T6.1 局部夹具] 已核主图夹只经真实首核回执安装（桥在册=MAIN/B/f-c 全集，
  // C.folderId=MAIN 与本件活动会话/节点实际归属一致）——挂载面（#2/#3/#23）
  // 首帧按已核 C 判读：同图 ready 重挂走 syncActiveSession 分支的既有断言照旧；
  // #3 在真实图选择器分别检查来源有历史和仅有已存图两种状态
  bindPickerHostBridge({ generation: 'mode-focus-gate:1', folders: [MAIN, B, 'f-c'], folderId: MAIN })
  await verifyPickerHostFolder(MAIN)
  toastStoreSpy.mockClear()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
})

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  resetLineageSessionsForTests()
  delete window.apiHistoryIsolation
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
})

describe('#9–#13 toggle 与清空聚焦', () => {
  it('#9 focus＋id∉F：toggleFocus 尾部加入、mode 保持 focus', () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'] })
    view().toggleFocus('A2')
    expect(view().focusSet).toEqual(['A1', 'A2'])
    expect(view().mode).toBe('focus')
  })

  it('#10 focus＋id∈F：再点同卡移出，其余次序不变', () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1', 'A2', 'A3'] })
    view().toggleFocus('A2')
    expect(view().focusSet).toEqual(['A1', 'A3'])
  })

  it.each(['edit', 'browse'] as const)('#11 %s：toggleFocus=no-op', (mode) => {
    useLineageViewStore.setState({ mode, focusSet: ['A1'] })
    view().toggleFocus('A2')
    expect(view().focusSet).toEqual(['A1'])
    expect(view().mode).toBe(mode)
  })

  it('#12 focus＋F 非空＋图 ready：点「清空聚焦」→停留 focus、F=[]、计数消失、钮转禁用', async () => {
    const Clear = focusClearButton()
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'] })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <>
          <ModeBarModule.LineageModeBar />
          <Clear />
        </>
      )
    })
    expect(q('[data-testid="lineage-focus-count"]')?.textContent).toBe('聚焦 1') // 前提
    expect(findClear(host)?.disabled, 'focus 且集合非空=可用').toBe(false)
    await act(async () => {
      findClear(host)!.click()
    })
    expect(view().mode, '清空后停留 focus').toBe('focus')
    expect(view().focusSet).toEqual([])
    expect(q('[data-testid="lineage-focus-count"]'), '计数消失').toBeNull()
    expect(findClear(host)?.disabled, '清空后钮禁用').toBe(true)
  })

  it.each([
    ['edit，集合非空', 'edit', ['A1'], 'ready'],
    ['browse，集合非空', 'browse', ['A1'], 'ready'],
    ['focus，集合为空', 'focus', [], 'ready'],
    ['focus＋集合非空，图 loading', 'focus', ['A1'], 'loading'],
    ['focus＋集合非空，图 error', 'focus', ['A1'], 'error']
  ] as const)('#13 %s：清空聚焦钮禁用', async (_label, mode, focusSet, status) => {
    const Clear = focusClearButton()
    useLineageViewStore.setState({ mode, focusSet: [...focusSet] })
    useLineageStore.setState({ status })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <>
          <ModeBarModule.LineageModeBar />
          <Clear />
        </>
      )
    })
    expect(findClear(host)?.disabled, '非可用条件=禁用').toBe(true)
  })

  it('#13 程序直接调用 clearFocus 不带模式语义：非 focus 下清空不切模式；只清当前图', () => {
    useLineageViewStore.setState({ mode: 'browse', focusSet: ['A1'] })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    view().clearFocus()
    expect(view().mode, '不变成模式切换钮').toBe('browse')
    expect(view().focusSet).toEqual([])
    expect(lineageRegistry.focusSetOf(B), '只清当前图').toEqual(['B1'])
  })
})

describe('#2/#3/#4/#23/#24 挂载面（LineagePage）', () => {
  it('#2 同图 ready 重挂：mode 保持、合法集合同值同引用、工具态收、zoom/nav 不动、零新增 graph IPC', async () => {
    const focus = ['A1']
    // §3.4 per-folder 读取效应保留——种 prefs 以测重挂不覆写已记忆宽度（store 单独种宽=真实运行不存在的失同步态）
    writeNavPrefs(MAIN, { width: 250, collapsed: false })
    useLineageViewStore.setState({ mode: 'focus', focusSet: focus, tool: 'draw-solid', paletteFor: 'solid', zoom: 1.3, navWidth: 250 })
    await mountPage()
    expect(view().mode).toBe('focus')
    expect(view().focusSet).toBe(focus)
    expect([view().tool, view().paletteFor]).toEqual(['select', null])
    expect([view().zoom, view().navWidth]).toEqual([1.3, 250])
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()
    localStorage.clear() // [主控裁决①] 用后清 prefs 种子（不跨例残留）
  })

  it('#2 目标仍=活动图 A、F_A 含既有死 id：挂载只移除死 id（其余成员同序保留）', async () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1', 'A-dead'] })
    await mountPage()
    expect(view().focusSet, '挂载流程的恒等防御剪枝').toEqual(['A1'])
    expect(view().mode).toBe('focus')
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()
  })

  it('#3 图选择器：有历史拦截，仅读取不拦；跨图保持模式与各自聚焦集合，独立核对定稿捕获范围', async () => {
    // [T6.1/T6.2] 挂载只同步已核范围；用真实选择器验证拒绝时零目标读与原聚焦集合不变。
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1', 'A-dead'] })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready' })
    lineageRegistry.entry(B)!.data.focusSet = ['B1', 'B-dead'] // 预置既有死 id（绕过写路径——模拟遗留态）
    bindFolderWorkBridge({ hasHistory: true })
    await mountHost()
    // 挂载面恒等防御剪枝照旧发生（#2 同图 ready 义务——零取数）；B 零激活
    expect(state().folderId, '门拦：setFolder 零调用').toBe(MAIN)
    expect(view().mode).toBe('focus')
    expect(view().focusSet, '挂载剪枝后保持 A 集合（A-dead 移除=挂载面既有义务；A-dead 不复活、B 集合零混入）').toEqual(['A1'])
    await pickHostFolder(host!, B)
    expect(state().folderId, '来源有历史不能进入 B').toBe(MAIN)
    expect(stubApi.lineage.graph.mock.calls.filter((c) => (c[0] as { folderId: string }).folderId === B), '零目标图读').toEqual([])
    expect(view().mode).toBe('focus')
    expect(view().focusSet, '被拦不激活 B 集合（focus 负义务）').toEqual(['A1'])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    // 同一组存量图，工作事实为空时不需要先定稿。
    bindFolderWorkBridge({ hasHistory: false })
    expect(isCurrentFinalized()).toBe(false)
    await pickHostFolder(host!, B)
    expect(state().folderId).toBe(B)
    expect(view().focusSet, '首次加载 B 后已剪掉 B-dead').toEqual(['B1'])
    await pickHostFolder(host!, MAIN)
    expect(view().focusSet).toEqual(['A1'])
    expect(vi.mocked(api.workspaces.folderContext).mock.calls.map(([q]) => q.kind),
      '首核后两次真实切夹均应直接取得新序号，不靠出错后再 resolve 放行').toEqual(['resolve', 'select', 'select'])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    // 显式定稿只用于核实凭证与捕获集，前面的 A/B 往返并不依赖它。
    await act(async () => { await establishCredential() })
    await act(async () => { await resyncContextToBoundGeneration() }) // [T6.1 局部夹具] 定稿重绑历史代后已核 C 经真实重核同步
    expect(isCurrentFinalized(), '原图当前、所有已物化图仍匹配时，结构写凭证有效').toBe(true)
    const original = topicFinalizeCredential()!
    expect(original.source.folderId).toBe(MAIN)
    expect(original.capture.lineageEntries.map(e => e.folderId).sort()).toEqual([MAIN, B].sort())
    await pickHostFolder(host!, B)
    expect(state().folderId).toBe(B)
    expect(view().mode).toBe('focus')
    expect(view().focusSet, 'B 的集合按 B.nodes 剪').toEqual(['B1'])
    expect(lineageRegistry.focusSetOf(MAIN), 'A 的集合挂起前按 A.nodes 剪').toEqual(['A1'])
    // [T6.4 / 01a §7.2] 全量观察仍在，已物化的 B 不能使用甲的来源夹凭证。
    expect(topicFinalizeCredential() === original).toBe(true)
    expect(isCurrentFinalized()).toBe(false)
    await act(async () => { await establishCredential() })
    expect(topicFinalizeCredential()?.source.folderId).toBe(B)
    expect(isCurrentFinalized()).toBe(true)
    // [01a §7.2] 新增捕获集外的图会使凭证失配，但只读本身不是未定稿工作。
    graphs['f-c'] = async () => ({ ok: true, data: graphOf([node('C1', 'f-c')]) })
    const foldersNow = [
      { id: MAIN, name: '主图', position: 0, paperCount: 0 },
      { id: B, name: '图乙', position: 1, paperCount: 0 },
      { id: 'f-c', name: '图丙', position: 2, paperCount: 0 }
    ]
    stubApi.folders.list.mockResolvedValue({ ok: true as const, data: foldersNow })
    await act(async () => {
      root?.unmount()
    })
    await mountHost()
    await pickHostFolder(host!, 'f-c')
    expect(state().folderId, '未物化图首次切换放行（gate 判定时点其会话不在册）').toBe('f-c')
    expect(isCurrentFinalized(), '任一新 entry 即失配（participants 捕获集）').toBe(false)
    await act(async () => {
      root?.unmount()
    })
    await mountHost()
    bindFolderWorkBridge({ hasHistory: true })
    await pickHostFolder(host!, MAIN)
    expect(state().folderId, '新增工作仍阻止离开图丙').toBe('f-c')
    expect(toastStoreSpy).toHaveBeenCalledTimes(2)
    expect(toastStoreSpy).toHaveBeenLastCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    bindFolderWorkBridge({ hasHistory: false })
    await pickHostFolder(host!, MAIN)
    expect(state().folderId, '无工作时不因旧凭证失配而拦截').toBe(MAIN)
    expect(view().mode).toBe('focus')
    expect(view().focusSet).toEqual(['A1'])
    expect(toastStoreSpy).toHaveBeenCalledTimes(2)
  })

  it('#4 已挂载、focus、集合非空：重渲染与同值效应重跑后全部不变（不隐式清空、不重复剪枝写）', async () => {
    await mountPage()
    // 模式与集合在挂载后置入——本例只锁「已挂载后的重渲染」，不与 #2 的挂载语义耦合
    act(() => {
      useLineageViewStore.setState({ mode: 'focus' })
      useLineageViewStore.getState().toggleFocus('A1')
    })
    const focus = view().focusSet
    expect(focus).toEqual(['A1']) // 前提
    await act(async () => {
      root!.render(<LineagePage />)
      useLineageStore.setState({ editRevision: state().editRevision })
      await settle()
    })
    expect(view().focusSet).toBe(focus)
    expect(view().mode).toBe('focus')
  })

  it.each(['loading', 'error'] as const)('#23 graph %s：mode/focusSet 保留，palette 收起', async (status) => {
    useLineageStore.setState({ status: 'loading' }) // 以 loading 初态挂载（首载经 setFolder）
    await mountPage()
    const seeded = ['A1']
    act(() => {
      useLineageViewStore.setState({ mode: 'focus', focusSet: seeded, tool: 'draw-solid', paletteFor: 'solid' })
    })
    const focus = view().focusSet
    expect(focus).toBe(seeded) // 前提
    await act(async () => {
      useLineageStore.setState({ status, error: status === 'error' ? '图读失败' : null })
      await settle()
    })
    expect(view().mode).toBe('focus')
    expect(view().focusSet).toBe(focus)
    expect(view().paletteFor, 'graph loading/error 收 palette').toBeNull()
  })

  it('#24 活动图失活重建（同名新代）：mode 不变、新会话初值集合为空、其他 folder 的集合不动', async () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'] })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    await act(async () => {
      // [Task 4 T5] 原输入=恢复替换；现=真实移除＋同名新代（图态同形带入）
      rebuildLineageEntry(lineageRegistry, MAIN, { nodes: [node('A1')], edges: [], status: 'ready' })
      await settle()
    })
    expect(view().mode).toBe('focus')
    expect(view().focusSet).toEqual([])
    expect(lineageRegistry.entry(B)!.data.focusSet, '其他 folder 不动').toEqual(['B1'])
  })
})

describe('#16–#18 切图（per-folder 挂起恢复）', () => {
  it('#16 A→B（B 有挂起会话）：A.data.focusSet 按 A.nodes 剪；B 的集合按 B.nodes 剪后恢复；mode 保持；工具态收', async () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1', 'A-dead'], tool: 'draw-solid', paletteFor: 'solid' })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready' })
    lineageRegistry.entry(B)!.data.focusSet = ['B1', 'B-dead'] // 预置既有死 id
    await act(async () => {
      state().setFolder(B)
      await settle()
    })
    expect(lineageRegistry.focusSetOf(MAIN), '离场集合挂起前按 A.nodes 剪').toEqual(['A1'])
    expect(view().focusSet, '目标集合按 B.nodes 剪后恢复').toEqual(['B1'])
    expect(view().mode).toBe('focus')
    expect([view().tool, view().paletteFor]).toEqual(['select', null])
  })

  it('#17 A→B（B 无会话）：A 集合挂起；B 新会话集合为空——新图不继承 A 的 id；mode 保持', async () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'] })
    await act(async () => {
      state().setFolder(B)
      await settle()
    })
    expect(lineageRegistry.focusSetOf(MAIN)).toEqual(['A1'])
    expect(view().focusSet).toEqual([])
    expect(view().mode).toBe('focus')
  })

  it('#18 返回 A（A 有挂起集合）：恢复按 A.nodes 剪后的集合；mode 保持；不清 A、不双取', async () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'] })
    await act(async () => {
      state().setFolder(B)
      await settle()
    })
    lineageRegistry.entry(MAIN)!.data.focusSet = ['A1', 'A-dead'] // A 挂起期间预置死 id
    const reads = stubApi.lineage.graph.mock.calls.length
    await act(async () => {
      state().setFolder(MAIN)
      await settle()
    })
    expect(view().focusSet).toEqual(['A1'])
    expect(view().mode).toBe('focus')
    expect(stubApi.lineage.graph.mock.calls.length, '返回 ready 会话不双取').toBe(reads)
  })
})

describe('#19/#25/#26 图态写点与课题切换', () => {
  it('#19 普通删卡：nodes 与剪枝后的集合在同一写提交生效（其余成员同序、同帧可见）', async () => {
    // [batch6] 桥世界格：删卡=课题链正向——接纳段乐观移除+集合归一化（同帧）
    await setupEdgeScope()
    try {
      seedShownNodes(['A1', 'A2'])
      useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1', 'A2'] })
      state().removeNode('A2')
      expect(state().nodes.map((n) => n.id)).toEqual(['A1'])
      expect(view().focusSet, '同帧剪除被删卡').toEqual(['A1'])
      await act(async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); expect(dbNode('A2')).toBeNull() }) // 提交落库（级联真写）
    } finally { teardownEdgeScope() }
  })

  it('#25 课题切换 flush 失败中止：旧 mode、全部集合、历史/U 全保留（不执行半清理）', async () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'] })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    stubApi.lineage.removeEdge.mockResolvedValue({ ok: false, error: { code: 'DB_ERROR', message: '落库失败' } })
    useLineageStore.setState({ queue: [{ kind: 'remove-edge', id: 'e-x' }], saveStatus: 'dirty', undoStack: [], unfinalized: true })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect(view().mode).toBe('focus')
    expect(view().focusSet).toEqual(['A1'])
    expect(lineageRegistry.entry(B)!.data.focusSet).toEqual(['B1'])
    expect([state().unfinalized, state().queue.length], 'U 与失败写保留').toEqual([true, 1])
  })

  it('#26 resetForWorkspace（store 面）：清集合、归 browse、收工具态', () => {
    expect(view().resetForWorkspace, 'view.store 应提供独立的 resetForWorkspace（§5.2——不复用 resetForMount）').toBeTypeOf('function')
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'], tool: 'draw-solid', paletteFor: 'solid' })
    view().resetForWorkspace()
    expect(view().mode).toBe('browse')
    expect(view().focusSet).toEqual([])
    expect([view().tool, view().paletteFor]).toEqual(['select', null])
  })

  it('[02d] #26 全量 flush 成功→prepare 放行不清史：mode/集合/工具态驻留（reset=成功后 afterSwitch）', async () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'], tool: 'draw-solid', paletteFor: 'solid' })
    lineageRegistry.update(lineageRegistry.ensure(B).key, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(view().mode, 'prepare 放行零失效动作——mode 驻留').toBe('focus')
    expect(view().focusSet).toEqual(['A1'])
    expect([view().tool, view().paletteFor]).toEqual(['draw-solid', 'solid'])
    // 驻留双面：view.store 集合在；registry entry 面（本格未经写口回写 MAIN）原样
    expect(lineageRegistry.sessions().map((e) => e.data.focusSet)).toEqual([[], ['B1']])
  })
})
