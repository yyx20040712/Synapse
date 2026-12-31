// @vitest-environment jsdom
/**
 * [B5 设计稿 §2.2 mode × focusSet × folder × mount 全事件迁移枚举；§15.1 步骤 2 状态红测先行]
 * 逐格断言 §2.2 全表的目标语义（现状实现未满足=红；实现波落地后转绿）。
 *
 * 覆盖对照（§2.2 行号 → 本件用例；未在本件立例的行注明归属）：
 * - #1/#27 冷启动与不持久化；#5 resetForMount 保工具/F；#6 色板已收时同图重挂完全 no-op；
 *   #7 切换工具保集合（六组）；#8 经同图重挂或工具往返后仍是同一集合；
 * - #9/#10/#11 toggle 语义；#12/#13 清空聚焦（清空钮=唯一用户显式入口）；#14 Esc 分层退出；
 * - #2/#3/#4/#23/#24 挂载面（同图重挂、目标图同步、重渲染、graph loading/error、活动图失活重建）；
 * - #16/#17/#18 切图（per-folder 挂起恢复）；#19/#25/#26 图态写点与课题切换；
 * - 归属 lineage-focus-membership.test.ts（C3 剪枝）：#19 五类 nodes 写点全表、
 *   #20 挂起会话迟到回写只剪该会话、#21 undo 不复活聚焦、#22 redo 删除同帧移除、
 *   §5.3-8 重挂两例的死 id 分支；
 * - 归属既有锁：#15 点画布空白 no-op=lineage-mode-canvas.test（零改）；
 * - 归属 e2e（§12）：数据控件禁用、基态 opacity=1 等真渲染面。
 *
 * [UI02 第 8 项] 三模式退役：本件原 mode 观察点逐项改为线型工具观察点——同图重挂保留所选线型、
 * 切图复位线型（不清其他图的聚焦）、清空聚焦与历史写点不碰线型；#3 的归属与定稿核对不变。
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
// [T6.1 局部夹具] 本地多夹严格 CAS 桥：
// 已核 C 只经真实 resolve 回执安装；投影由真实 LineagePage 挂载同步（生产 hook 不另装宿主）
import {
  bindFolderWorkBridge,
  bindGraphFolderBridge,
  resyncContextToBoundGeneration,
  verifyGraphFolder
} from './lineage-folder-bridge'
// [batch6] 删卡=课题链正向（isolatedRemoveNode 唯一路由，无桥=拒绝零写）——#19 迁桥世界
import { dbNode, seedShownNodes, setupEdgeScope, teardownEdgeScope } from './w9-edge-scope-fixture'
import { echoHistoryUnit } from '../../utils/lineage-history-stub'
import { defaultLineTypeNames, LINE_TYPE_COLORS } from '../../../src/shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { requestFolderNavigation, type NavigationResult } from '../../../src/renderer/app/folder-navigation'
import {
  isCurrentFinalized, topicFinalizeCredential,
  resetTopicFinalizeCoordinatorForTests
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { toastStoreSpy } from '../../utils/api-client-mock'

import { B, MAIN, establishCredential, findClear, focusClearButton, focusCountView, graphOf, node, settle, view } from './lineage-mode-focus-fixture'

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
// [UI01] 卸载图页后才发目录请求。仅验证导航边界与重新挂载，不模拟离页交稿。
async function enterGraph(targetFolderId: string): Promise<NavigationResult> {
  act(() => {
    root?.unmount()
    host?.remove()
    root = null
    host = null
  })
  return requestFolderNavigation({ kind: 'lineage', targetFolderId })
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
    focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null,
    tool: 'select', paletteFor: null, zoom: 1, currentLineColor: { solid: LINE_TYPE_COLORS[0]!, dashed: LINE_TYPE_COLORS[0]! }
  })
  useLibraryStore.setState({ query: { sort: 'added_desc', offset: 0, limit: 50 } })
  // [T6.1 局部夹具] 已核主图夹只经真实首核回执安装（桥在册=MAIN/B/f-c 全集，
  // C.folderId=MAIN 与本件活动会话/节点实际归属一致）——挂载面（#2/#3/#23）
  // 首帧按已核 C 判读：同图 ready 重挂走 syncActiveSession 分支的既有断言照旧；
  // #3 经目录公共请求分别检查来源有历史和仅有已存图两种状态，落定后按已核夹真实挂载
  bindGraphFolderBridge({ generation: 'mode-focus-gate:1', folders: [MAIN, B, 'f-c'], folderId: MAIN })
  await verifyGraphFolder(MAIN)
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
  it('#9 id∉F：toggleFocus 尾部加入、所选线型不变', () => {
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-solid', paletteFor: null })
    view().toggleFocus('A2')
    expect(view().focusSet).toEqual(['A1', 'A2'])
    expect(view().tool, '聚焦不改线型').toBe('draw-solid')
  })

  it('#10 id∈F：再点同卡移出，其余次序不变', () => {
    useLineageViewStore.setState({ focusSet: ['A1', 'A2', 'A3'] })
    view().toggleFocus('A2')
    expect(view().focusSet).toEqual(['A1', 'A3'])
  })

  it.each(['select', 'draw-solid', 'draw-dashed'] as const)('#11 工具=%s：可切换所选卡聚焦，线型不变（浏览只读模式已退役）', (tool) => {
    useLineageViewStore.setState({ tool, paletteFor: null, focusSet: ['A1'] })
    view().toggleFocus('A2')
    expect(view().focusSet).toEqual(['A1', 'A2'])
    expect(view().tool).toBe(tool)
  })

  it('#12 F 非空＋图 ready：点「清空聚焦」→线型不变、F=[]、计数消失、钮转禁用', async () => {
    const Clear = focusClearButton()
    const Count = focusCountView()
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-solid', paletteFor: null })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <>
          <Clear />
          <Count />
        </>
      )
    })
    expect(q('[data-testid="lineage-focus-count"]')?.textContent).toBe('聚焦 1') // 前提
    expect(findClear(host)?.disabled, '集合非空=可用').toBe(false)
    await act(async () => {
      findClear(host)!.click()
    })
    expect(view().tool, '清空后线型不变').toBe('draw-solid')
    expect(view().focusSet).toEqual([])
    expect(q('[data-testid="lineage-focus-count"]'), '计数消失').toBeNull()
    expect(findClear(host)?.disabled, '清空后钮禁用').toBe(true)
  })

  it.each([
    ['集合非空，图 ready', 'select', ['A1'], 'ready', false],
    ['集合非空，已选虚线，图 ready', 'draw-dashed', ['A1'], 'ready', false],
    ['集合为空，图 ready', 'select', [], 'ready', true],
    ['集合非空，图 loading', 'select', ['A1'], 'loading', true],
    ['集合非空，图 error', 'select', ['A1'], 'error', true]
  ] as const)('#13 %s：清空聚焦钮按集合和就绪状态启用，与线型无关', async (_label, tool, focusSet, status, disabled) => {
    const Clear = focusClearButton()
    const Count = focusCountView()
    useLineageViewStore.setState({ tool, focusSet: [...focusSet], paletteFor: null })
    useLineageStore.setState({ status })
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <>
          <Clear />
          <Count />
        </>
      )
    })
    expect(findClear(host)?.disabled, _label).toBe(disabled)
    expect(q('[data-testid="lineage-focus-count"]')?.textContent ?? null, `${_label}：计数`)
      .toBe(focusSet.length === 0 ? null : `聚焦 ${focusSet.length}`)
  })

  it('#13 程序直接调用 clearFocus 不带工具语义：清空不改所选线型；只清当前图', () => {
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-dashed', paletteFor: null })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    view().clearFocus()
    expect([view().tool, view().paletteFor], '不变成线型切换钮').toEqual(['draw-dashed', null])
    expect(view().focusSet).toEqual([])
    expect(lineageRegistry.focusSetOf(B), '只清当前图').toEqual(['B1'])
  })
})

describe('#2/#3/#4/#23/#24 挂载面（LineagePage）', () => {
  it('#2 同图 ready 重挂：所选线型保持、合法集合同值同引用、色板收起、zoom/nav 不动、零新增 graph IPC、不经过 loading', async () => {
    const focus = ['A1']
    // §3.4 per-folder 读取效应保留——种 prefs 以测重挂不覆写已记忆宽度（store 单独种宽=真实运行不存在的失同步态）
    writeNavPrefs(MAIN, { width: 250, collapsed: false })
    useLineageViewStore.setState({ focusSet: focus, tool: 'draw-solid', paletteFor: 'solid', zoom: 1.3, navWidth: 250 })
    // 不闪 loading：记录挂载全程的图状态，同图 ready 重挂不得经过 loading
    const statuses: string[] = []
    const unsubscribe = useLineageStore.subscribe((s) => { statuses.push(s.status) })
    await mountPage().finally(unsubscribe)
    expect(view().focusSet).toBe(focus)
    expect(q('[data-testid="lineage-focus-count"]')?.textContent, '计数保留').toBe('聚焦 1')
    expect([view().tool, view().paletteFor], '保留所选线型，只收色板').toEqual(['draw-solid', null])
    expect([view().zoom, view().navWidth]).toEqual([1.3, 250])
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()
    expect(statuses, '同图 ready 重挂不经过 loading').not.toContain('loading')
    localStorage.clear() // [主控裁决①] 用后清 prefs 种子（不跨例残留）
  })

  it('#2 目标仍=活动图 A、F_A 含既有死 id：挂载只移除死 id（其余成员同序保留）', async () => {
    useLineageViewStore.setState({ focusSet: ['A1', 'A-dead'] })
    await mountPage()
    expect(view().focusSet, '挂载流程的恒等防御剪枝').toEqual(['A1'])
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()
  })

  it('#3 目录请求进图与已核夹挂载分段：有历史拦截，仅读取不拦；跨图保持各自聚焦集合、切图复位线型，独立核对定稿捕获范围', async () => {
    // [T6.1/T6.2] 挂载只同步已核范围；用公共导航请求验证拒绝时零目标读与原聚焦集合不变。
    useLineageViewStore.setState({ focusSet: ['A1', 'A-dead'], tool: 'draw-dashed', paletteFor: null })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready' })
    lineageRegistry.entry(B)!.data.focusSet = ['B1', 'B-dead'] // 预置既有死 id（绕过写路径——模拟遗留态）
    bindFolderWorkBridge({ hasHistory: true })
    await mountPage()
    // 挂载面恒等防御剪枝照旧发生（#2 同图 ready 义务——零取数）；B 零激活
    expect(state().folderId, '门拦：setFolder 零调用').toBe(MAIN)
    expect(view().tool, '同图重挂保留所选线型').toBe('draw-dashed')
    expect(view().focusSet, '挂载剪枝后保持 A 集合（A-dead 移除=挂载面既有义务；A-dead 不复活、B 集合零混入）').toEqual(['A1'])
    expect(q('[data-node-id="A1"]')?.textContent, '原图实字').toContain('节点A1')
    expect(await enterGraph(B)).toBe('blocked')
    expect(state().folderId, '来源有历史不能进入 B').toBe(MAIN)
    expect(stubApi.lineage.graph.mock.calls.filter((c) => (c[0] as { folderId: string }).folderId === B), '零目标图读').toEqual([])
    expect(view().tool, '被拦不切图：线型不变').toBe('draw-dashed')
    expect(view().focusSet, '被拦不激活 B 集合（focus 负义务）').toEqual(['A1'])
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    // 同一组存量图，工作事实为空时不需要先定稿。
    bindFolderWorkBridge({ hasHistory: false })
    expect(isCurrentFinalized()).toBe(false)
    expect(await enterGraph(B)).toBe('entered')
    await mountPage()
    expect(state().folderId).toBe(B)
    expect(view().focusSet, '首次加载 B 后已剪掉 B-dead').toEqual(['B1'])
    expect(q('[data-node-id="B1"]')?.textContent, '挂载按已核夹显示 B 实字').toContain('节点B1')
    expect(await enterGraph(MAIN)).toBe('entered')
    await mountPage()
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
    expect(await enterGraph(B)).toBe('entered')
    await mountPage()
    expect(state().folderId).toBe(B)
    expect(view().tool, '切图复位线型：进入 B 后线型复位').toBe('select')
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
    expect(await enterGraph('f-c')).toBe('entered')
    await mountPage()
    expect(state().folderId, '未物化图首次切换放行（gate 判定时点其会话不在册）').toBe('f-c')
    expect(isCurrentFinalized(), '任一新 entry 即失配（participants 捕获集）').toBe(false)
    bindFolderWorkBridge({ hasHistory: true })
    expect(await enterGraph(MAIN)).toBe('blocked')
    expect(state().folderId, '新增工作仍阻止离开图丙').toBe('f-c')
    expect(toastStoreSpy).toHaveBeenCalledTimes(2)
    expect(toastStoreSpy).toHaveBeenLastCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    bindFolderWorkBridge({ hasHistory: false })
    expect(await enterGraph(MAIN)).toBe('entered')
    await mountPage()
    expect(state().folderId, '无工作时不因旧凭证失配而拦截').toBe(MAIN)
    expect(view().tool, '切图复位线型').toBe('select')
    expect(view().focusSet).toEqual(['A1'])
    expect(toastStoreSpy).toHaveBeenCalledTimes(2)
  })

  it('#4 已挂载、集合非空：重渲染与同值效应重跑后全部不变（不隐式清空、不重复剪枝写）', async () => {
    await mountPage()
    // 集合与线型在挂载后置入——本例只锁「已挂载后的重渲染」，不与 #2 的挂载语义耦合
    act(() => {
      useLineageViewStore.setState({ tool: 'draw-solid', paletteFor: null })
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
    expect(view().tool, '重渲染后线型不变').toBe('draw-solid')
  })

  it.each(['loading', 'error'] as const)('#23 graph %s：focusSet 原引用、所选线型与计数保留，palette 收起，零新增 graph IPC', async (status) => {
    useLineageStore.setState({ status: 'loading' }) // 以 loading 初态挂载（首载经 setFolder）
    await mountPage()
    const seeded = ['A1']
    act(() => {
      useLineageViewStore.setState({ focusSet: seeded, tool: 'draw-solid', paletteFor: 'solid' })
    })
    const focus = view().focusSet
    expect(focus).toBe(seeded) // 前提
    expect(q('[data-testid="lineage-focus-count"]')?.textContent, '前提：计数在场').toBe('聚焦 1')
    const reads = stubApi.lineage.graph.mock.calls.length
    await act(async () => {
      useLineageStore.setState({ status, error: status === 'error' ? '图读失败' : null })
      await settle()
    })
    expect(view().focusSet).toBe(focus)
    expect([view().tool, view().paletteFor], 'graph loading/error 只收 palette，不清线型').toEqual(['draw-solid', null])
    expect(q('[data-testid="lineage-focus-count"]')?.textContent, '计数保留').toBe('聚焦 1')
    expect(stubApi.lineage.graph.mock.calls.length, '状态切换不触发取数').toBe(reads)
  })

  it('#24 活动图失活重建（同名新代）：线型不变、新会话初值集合为空、其他 folder 的集合不动', async () => {
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-solid', paletteFor: null })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    await act(async () => {
      // [Task 4 T5] 原输入=恢复替换；现=真实移除＋同名新代（图态同形带入）
      rebuildLineageEntry(lineageRegistry, MAIN, { nodes: [node('A1')], edges: [], status: 'ready' })
      await settle()
    })
    expect(view().tool, '重建会话≠切图：线型不变').toBe('draw-solid')
    expect(view().focusSet).toEqual([])
    expect(lineageRegistry.entry(B)!.data.focusSet, '其他 folder 不动').toEqual(['B1'])
  })
})

describe('#16–#18 切图（per-folder 挂起恢复）', () => {
  it('#16 A→B（B 有挂起会话）：A.data.focusSet 按 A.nodes 剪；B 的集合按 B.nodes 剪后恢复；切图复位线型（工具态收）', async () => {
    useLineageViewStore.setState({ focusSet: ['A1', 'A-dead'], tool: 'draw-solid', paletteFor: 'solid' })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready' })
    lineageRegistry.entry(B)!.data.focusSet = ['B1', 'B-dead'] // 预置既有死 id
    await act(async () => {
      state().setFolder(B)
      await settle()
    })
    expect(lineageRegistry.focusSetOf(MAIN), '离场集合挂起前按 A.nodes 剪').toEqual(['A1'])
    expect(view().focusSet, '目标集合按 B.nodes 剪后恢复').toEqual(['B1'])
    expect([view().tool, view().paletteFor]).toEqual(['select', null])
  })

  it('#17 A→B（B 无会话）：A 集合挂起；B 新会话集合为空——新图不继承 A 的 id；切图复位线型', async () => {
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-dashed', paletteFor: null })
    await act(async () => {
      state().setFolder(B)
      await settle()
    })
    expect(lineageRegistry.focusSetOf(MAIN)).toEqual(['A1'])
    expect(view().focusSet).toEqual([])
    expect([view().tool, view().paletteFor], '切图复位线型（不清其他图的聚焦）').toEqual(['select', null])
  })

  it('#18 返回 A（A 有挂起集合）：恢复按 A.nodes 剪后的集合；不清 A、不双取', async () => {
    useLineageViewStore.setState({ focusSet: ['A1'] })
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
    expect(stubApi.lineage.graph.mock.calls.length, '返回 ready 会话不双取').toBe(reads)
  })
})

describe('#19/#25/#26 图态写点与课题切换', () => {
  it('#19 普通删卡：nodes 与剪枝后的集合在同一写提交生效（其余成员同序、同帧可见）', async () => {
    // [batch6] 桥世界格：删卡=课题链正向——接纳段乐观移除+集合归一化（同帧）
    await setupEdgeScope()
    try {
      seedShownNodes(['A1', 'A2'])
      useLineageViewStore.setState({ focusSet: ['A1', 'A2'] })
      state().removeNode('A2')
      expect(state().nodes.map((n) => n.id)).toEqual(['A1'])
      expect(view().focusSet, '同帧剪除被删卡').toEqual(['A1'])
      await act(async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); expect(dbNode('A2')).toBeNull() }) // 提交落库（级联真写）
    } finally { teardownEdgeScope() }
  })

  it('#25 课题切换 flush 失败中止：旧线型、全部集合、历史/U 全保留（不执行半清理）', async () => {
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-dashed', paletteFor: null })
    lineageRegistry.ensure(B)
    lineageRegistry.update(B, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    stubApi.lineage.removeEdge.mockResolvedValue({ ok: false, error: { code: 'DB_ERROR', message: '落库失败' } })
    useLineageStore.setState({ queue: [{ kind: 'remove-edge', id: 'e-x' }], saveStatus: 'dirty', undoStack: [], unfinalized: true })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
    expect([view().tool, view().paletteFor], '失败保留旧态').toEqual(['draw-dashed', null])
    expect(view().focusSet).toEqual(['A1'])
    expect(lineageRegistry.entry(B)!.data.focusSet).toEqual(['B1'])
    expect([state().unfinalized, state().queue.length], 'U 与失败写保留').toEqual([true, 1])
  })

  it('#26 resetForWorkspace（store 面）：清集合、收工具态', () => {
    expect(view().resetForWorkspace, 'view.store 应提供独立的 resetForWorkspace（§5.2——不复用 resetForMount）').toBeTypeOf('function')
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-solid', paletteFor: 'solid' })
    view().resetForWorkspace()
    expect(view().focusSet).toEqual([])
    expect([view().tool, view().paletteFor]).toEqual(['select', null])
  })

  it('[02d] #26 全量 flush 成功→prepare 放行不清史：集合/工具态驻留（reset=成功后 afterSwitch）', async () => {
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-solid', paletteFor: 'solid' })
    lineageRegistry.update(lineageRegistry.ensure(B).key, { nodes: [node('B1', B)], status: 'ready', focusSet: ['B1'] })
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    expect(view().focusSet, 'prepare 放行零失效动作——集合驻留').toEqual(['A1'])
    expect([view().tool, view().paletteFor]).toEqual(['draw-solid', 'solid'])
    // 驻留双面：view.store 集合在；registry entry 面（本格未经写口回写 MAIN）原样
    expect(lineageRegistry.sessions().map((e) => e.data.focusSet)).toEqual([[], ['B1']])
  })
})
