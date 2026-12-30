// @vitest-environment jsdom
/**
 * [B4 L2 / 设计稿 §2.3/§8.1/§2.5 #32-#36、§12.2 lineage-session-ui·rr14·b2-remount 行]
 * lineage-session-registry —— per-folder 会话挂起锁定合约面（store 公开 API 驱动；
 * 夹具=api 桩——断言全部经 useLineageStore/useLineageViewStore 现值）。
 * always-active 裸 describe（K3）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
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
  }
})

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { echoHistoryUnit } from '../../utils/lineage-history-stub'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { defaultLineTypeNames, type LineageNode } from '../../../src/shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'

const MAIN = '__main__'

function node(id: string, folderId: string = MAIN, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2020,
    x: 1,
    y: 1,
    month: null,
    slot: null,
    folderId,
    createdAt: 't',
    updatedAt: 't',
    ...patch
  }
}

function graphOf(nodes: LineageNode[]): LineageGraphRes {
  return { nodes, edges: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(), floatingNotes: [] }
}

const graphs: Record<string, () => Promise<{ ok: true; data: LineageGraphRes } | { ok: false; error: { code: string; message: string } }>> = {}

const settle = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

const state = () => useLineageStore.getState()
const ids = (): string[] => state().nodes.map((n) => n.id)

beforeEach(() => {
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  graphs[MAIN] = async () => ({ ok: true, data: graphOf([node('A1')]) })
  graphs['f-b'] = async () => ({ ok: true, data: graphOf([node('B1', 'f-b')]) })
  stubApi.lineage.graph.mockImplementation(async (req: { folderId: string }) => (graphs[req.folderId] ?? (async () => ({ ok: true as const, data: graphOf([]) })))())
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
    ({ ok: true, data: { ...node(req.id ?? 'X'), ...req, updatedAt: 'server' } })
  )
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
  useLineageStore.setState({
    nodes: [node('A1')],
    edges: [],
    floatingNotes: [],
    paperMetrics: {},
    pubNos: {},
    tagNames: {},
    status: 'ready',
    error: null,
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    inflight: null,
    needsReload: false,
    undoStack: [],
    redoStack: [],
    unfinalized: false,
    editRevision: 0,
    folderId: MAIN
  })
  useLineageViewStore.setState({ focusSet: [], tool: 'select', paletteFor: null })
})

describe('folder 切换 flush-first（§2.5 #32、§8.1 同步段四步）', () => {
  it('A 有待写→切换同步段：activeFolder 即切 B（不等 flush 回执）；A 的落库随即发出且只写 A', async () => {
    state().moveNode('A1', 10, 10) // A：Q=1
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled()
    state().setFolder('f-b')
    expect(state().folderId).toBe('f-b') // activeFolder 同步变 B
    await settle()
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.patchNode.mock.calls[0]![0]).toMatchObject({ id: 'A1', x: 10, y: 10 })
    expect(ids()).toEqual(['B1'])
    expect(stubApi.lineage.graph).toHaveBeenCalledWith({ folderId: 'f-b' })
  })

  it('saving 不禁切：A 的 flush 在飞时切 B——立即切换；A 的迟到回显不写 B', async () => {
    let release!: (v: { ok: true; data: LineageNode }) => void
    stubApi.lineage.patchNode.mockImplementationOnce(() => new Promise((r) => (release = r)))
    state().moveNode('A1', 10, 10)
    void state().save()
    await settle()
    expect(state().flushing).toBe(true) // A 在飞（RR14 窗口）
    state().setFolder('f-b')
    expect(state().folderId).toBe('f-b')
    await settle()
    expect(ids()).toEqual(['B1'])
    release({ ok: true, data: node('A1', MAIN, { x: 10, y: 10 }) })
    await settle()
    expect(ids()).toEqual(['B1']) // 迟到回显只回写 A 会话
    expect(state().queue).toEqual([])
    expect(state().flushing).toBe(false)
  })

  it('同值重选=既有会话：零 graph IPC、图态不变（§8.3 返回不双取）', async () => {
    stubApi.lineage.graph.mockClear()
    state().setFolder(MAIN)
    await settle()
    expect(stubApi.lineage.graph).not.toHaveBeenCalled()
    expect(ids()).toEqual(['A1'])
  })

  it('B error 不污染 A：B 读失败驻 B 会话；返回 A=原图 ready，A 不重取', async () => {
    graphs['f-b'] = async () => ({ ok: false, error: { code: 'DB_ERROR', message: '图乙读失败' } })
    state().setFolder('f-b')
    await settle()
    expect(state().status).toBe('error')
    expect(state().error).toBe('图乙读失败')
    const calls = stubApi.lineage.graph.mock.calls.length
    state().setFolder(MAIN)
    await settle()
    expect(state().status).toBe('ready')
    expect(state().error).toBeNull()
    expect(ids()).toEqual(['A1'])
    expect(stubApi.lineage.graph.mock.calls.length).toBe(calls) // A 有内存会话→不 graph IPC
  })

  it('迟到 A graph 不写 B：A 读在途时切 B，A 的响应只落 A 会话；返回 A 不重取（§8.3/#19）', async () => {
    let releaseMain!: (v: { ok: true; data: LineageGraphRes }) => void
    graphs[MAIN] = () => new Promise((r) => (releaseMain = r))
    useLineageStore.setState({ status: 'loading' })
    void state().load() // A 读在途
    state().setFolder('f-b')
    await settle()
    expect(ids()).toEqual(['B1'])
    releaseMain({ ok: true, data: graphOf([node('A1', MAIN, { x: 7, y: 7 })]) })
    await settle()
    expect(ids()).toEqual(['B1']) // B 不被 A 的响应改写
    const calls = stubApi.lineage.graph.mock.calls.length
    state().setFolder(MAIN)
    await settle()
    expect(ids()).toEqual(['A1'])
    expect(state().nodes[0]?.x).toBe(7) // A 的迟到响应已落 A 会话
    expect(state().status).toBe('ready')
    expect(stubApi.lineage.graph.mock.calls.length).toBe(calls) // 返回 A：不重取
  })
})

describe('切图挂起：每图 U/历史/focusSet 驻留（§2.3、§2.5 #32/#33）', () => {
  it('A 编辑→切 B→编辑→返回 A：两图 undo 栈各自驻留、返回不重取；A/B 分别 undo 互不串图', async () => {
    state().moveNode('A1', 10, 10)
    expect(state().undoStack).toHaveLength(1)
    state().setFolder('f-b')
    await settle()
    expect(state().undoStack).toHaveLength(0) // B 新会话 H/R 空
    expect(state().unfinalized).toBe(false)
    state().moveNode('B1', 20, 20)
    expect(state().undoStack).toHaveLength(1)
    const graphCalls = stubApi.lineage.graph.mock.calls.length
    state().setFolder(MAIN)
    await settle()
    expect(state().folderId).toBe(MAIN)
    expect(state().undoStack).toHaveLength(1) // A 历史恢复
    expect(state().unfinalized).toBe(true) // A 的 U 恢复
    expect(state().nodes[0]).toMatchObject({ id: 'A1', x: 10, y: 10 })
    expect(stubApi.lineage.graph.mock.calls.length).toBe(graphCalls) // 返回不双取
    // A 分别 undo：A1 回原位（B 不动）
    expect(await state().undo()).toBe(true)
    expect(state().nodes[0]).toMatchObject({ id: 'A1', x: 1, y: 1 })
    expect(state().redoStack).toHaveLength(1)
    state().setFolder('f-b')
    await settle()
    expect(state().nodes[0]).toMatchObject({ id: 'B1', x: 20, y: 20 }) // B 未被 A 的 undo 波及
    expect(state().undoStack).toHaveLength(1)
    expect(await state().undo()).toBe(true)
    expect(state().nodes[0]).toMatchObject({ id: 'B1', x: 1, y: 1 })
  })

  it('focusSet 按图挂起：A 聚焦集在 A 返回时恢复；B 显示自身（空）集——切图复位线型工具、不清其他图', async () => {
    useLineageViewStore.getState().toggleLineTool('solid')
    useLineageViewStore.getState().toggleFocus('A1')
    expect(useLineageViewStore.getState().focusSet).toEqual(['A1'])
    state().setFolder('f-b')
    await settle()
    expect(useLineageViewStore.getState().focusSet).toEqual([]) // B 自身集
    expect(useLineageViewStore.getState().tool, '切图复位线型（setFolder→resetTool），不清其他图的聚焦').toBe('select')
    state().setFolder(MAIN)
    await settle()
    expect(useLineageViewStore.getState().focusSet).toEqual(['A1'])
  })
})

describe('改键=新身份（§2.3 sessionGeneration、§2.5 #19/#35、§2.6 #43——[回炉 W-B1·R-B4]）', () => {
  it('改键=换新身份：注册表键与 data.folderId 一致、代际已变、旧身份离场', async () => {
    let calls = 0
    stubApi.lineage.graph.mockImplementation((req: { folderId: string }) => {
      calls += 1
      if (calls === 1) return new Promise<{ ok: true; data: LineageGraphRes }>(() => undefined) // f-a 首读挂起
      return Promise.resolve({ ok: true as const, data: graphOf([node('B-NEW', req.folderId)]) })
    })
    useLineageStore.setState({ folderId: 'f-a', status: 'loading', nodes: [], queue: [], inflight: null, flushing: false })
    void state().load() // f-a 首读在途
    await settle()
    expect(stubApi.lineage.graph).toHaveBeenCalledWith({ folderId: 'f-a' })
    const generationBefore = lineageRegistry.entry('f-a')!.data.sessionGeneration
    useLineageStore.setState({ folderId: 'f-b', status: 'loading', nodes: [], queue: [], inflight: null, flushing: false })
    // 改键=换新身份：注册表键与 data.folderId 一致，代际已变，旧身份离场
    expect(lineageRegistry.entry('f-b')?.key).toBe('f-b')
    expect(lineageRegistry.entry('f-b')?.data.folderId).toBe('f-b')
    expect(lineageRegistry.entry('f-b')?.data.sessionGeneration).not.toBe(generationBefore)
    expect(lineageRegistry.entry('f-a')).toBeUndefined()
  })

  it('在读途中改键：旧文件夹的迟到响应不写改键后的会话（按身份键丢弃）；按新身份续拉', async () => {
    let releaseA!: (v: { ok: true; data: LineageGraphRes }) => void
    let calls = 0
    stubApi.lineage.graph.mockImplementation((req: { folderId: string }) => {
      calls += 1
      if (calls === 1) return new Promise((r) => (releaseA = r))
      return Promise.resolve({ ok: true as const, data: graphOf([node('B-NEW', req.folderId)]) })
    })
    useLineageStore.setState({ folderId: 'f-a', status: 'loading', nodes: [], queue: [], inflight: null, flushing: false })
    const loading = state().load() // f-a 首读在途
    await settle()
    expect(stubApi.lineage.graph).toHaveBeenCalledWith({ folderId: 'f-a' })
    useLineageStore.setState({ folderId: 'f-b', status: 'loading', nodes: [], queue: [], inflight: null, flushing: false })
    expect(stubApi.lineage.graph).toHaveBeenCalledTimes(2) // 按新身份续拉（f-b 的读已发出）
    releaseA({ ok: true, data: graphOf([node('A-OLD', 'f-a')]) }) // 旧文件夹的迟到响应
    await loading
    await settle()
    expect(state().folderId).toBe('f-b')
    expect(state().nodes.map((n) => n.id)).toEqual(['B-NEW']) // 迟到响应丢弃；落的是 f-b 的图
    expect(state().status).toBe('ready')
  })

  it('另一文件夹持待写队列：活动会话改键不动它——队列原样保留并照常落库', async () => {
    lineageRegistry.ensure('f-b') // 挂起会话 f-b（update 只写既有会话——先建）
    lineageRegistry.update('f-b', { nodes: [node('B1', 'f-b')], status: 'ready' })
    lineageRegistry.lane('f-b').commands.moveNode('B1', 20, 20) // f-b：Q=1（idle timer 未到——未 flush）
    const queued = lineageRegistry.entry('f-b')!.data.queue
    expect(queued).toHaveLength(1)
    useLineageStore.setState({ folderId: 'f-x' }) // 活动会话（主图）改键
    expect(state().folderId).toBe('f-x')
    expect(stubApi.lineage.patchNode).not.toHaveBeenCalled() // 改键本身不触发 f-b 的写
    expect(lineageRegistry.entry('f-b')?.data.queue).toBe(queued) // 队列引用原样
    await lineageRegistry.lane('f-b').save() // 照常落库
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.patchNode.mock.calls[0]![0]).toMatchObject({ id: 'B1', x: 20, y: 20 })
    expect(lineageRegistry.entry('f-b')?.data.saveStatus).toBe('clean')
    expect(ids()).toEqual(['A1']) // 改键后的活动会话图态不被 f-b 的回显波及
  })

  it('单一写路径守卫：携异键 folderId 的 patch 不落会话（注册表键=data.folderId 恒等）', () => {
    lineageRegistry.update(MAIN, { folderId: 'f-other', needsReload: true })
    const entry = lineageRegistry.entry(MAIN)!
    expect(entry.data.folderId).toBe(MAIN)
    expect(entry.data.needsReload).toBe(false) // 整条身份越界的 patch 拒收
    expect(state().folderId).toBe(MAIN)
  })
})

// ── [回炉 W-D1·T-B02] 设计稿 §12.2 行 786 增补：「显式清空只清当前图」的独立判别例（§2.3 focusSet 行、
//    §14 终裁 2）。既有「focusSet 按图挂起」例只覆盖切图不清其他图；本段覆盖只作用于目标图的三个输入。
//    [Task 4 T5] 恢复载入消费面（applyRecoverySession）随磁盘恢复域退役：前两例的输入改为会话失活重建
//    （lineage-entry-rebuild 助手——真实移除＋同名新代）。保留义务=恢复目标换代→同名新代（代际递增、
//    旧 entry 出表）、线型保持（重建会话与显式清空都不是切图）、旁图聚焦集驻留、被清的图不复活；「路由到恢复目标」是恢复专有行为，
//    改为挂起图原位留（重建不夺活动会话），进入目标走真实 setFolder。[UI02 第 8 项] 原「模式保持」
//    观察点逐项改为线型工具观察点：预置虚线后，重建与清空不复位，切图复位。
//    显式清空的现存消费面=ghost 降级 registry.clearFocusOf（第三例，不变）。
describe('会话失活重建与显式清空只作用于目标图（§2.3 focusSet 行、§14 终裁 2——[回炉 W-D1]）', () => {
  const view = () => useLineageViewStore.getState()
  /** 主图（活动）聚焦 [A1]、f-b 挂起且聚焦 [B1]——两图各有聚焦集，活动图=主图；回到主图后预置虚线线型 */
  const seedFocusBoth = async (): Promise<void> => {
    view().toggleFocus('A1')
    state().setFolder('f-b')
    await settle()
    view().toggleFocus('B1')
    state().setFolder(MAIN)
    await settle()
    expect(view().focusSet).toEqual(['A1']) // 前提：返回主图=自身集恢复
    view().toggleLineTool('dashed') // 预置线型：重建与清空不得复位，切图才复位
  }

  it('同名新代·目标=活动图（失活重建）：活动图聚焦集回新会话初值空集、线型保持；另一挂起图的聚焦集原样驻留，被清的图不复活', async ({ onTestFinished }) => {
    const { resetLineageSessionsForTests } = await import('./lineage-test-session-reset')
    onTestFinished(() => resetLineageSessionsForTests()) // 本段新建挂起会话——用后清出，不跨例残留
    await seedFocusBoth()
    expect(lineageRegistry.focusSetOf('f-b')).toEqual(['B1'])
    const before = lineageRegistry.entry(MAIN)!
    const generationBefore = before.data.sessionGeneration
    // [Task 4 T5] 原输入=恢复载入；现=真实移除＋同名新代（图态同形带入）
    const { previous, entry } = rebuildLineageEntry(lineageRegistry, MAIN, { nodes: [node('A1')], edges: [], status: 'ready' })
    expect(previous === before, '旧 entry 句柄').toBe(true)
    expect(lineageRegistry.isAlive(before), '旧 entry 出表成孤儿').toBe(false)
    expect(entry === before, '失活重建=新 entry（非同 entry 原位换代）').toBe(false)
    expect(entry.data.sessionGeneration, '失活重建=新代际').toBeGreaterThan(generationBefore)
    expect(state().folderId, '目标=活动图：活动键不变（原位留活动）').toBe(MAIN)
    expect(state().sessionGeneration, '活动投影=新会话').toBe(entry.data.sessionGeneration)
    expect(view().focusSet, '新会话初值集合为空（活动图）').toEqual([])
    expect(view().tool, '线型保持（重建会话≠切图）').toBe('draw-dashed')
    state().setFolder('f-b')
    await settle()
    expect(view().focusSet, '另一图的聚焦集不受波及').toEqual(['B1'])
    expect(view().tool, '切图复位线型').toBe('select')
    state().setFolder(MAIN)
    await settle()
    expect(view().focusSet, '被清的图不复活（返回=新会话的空集）').toEqual([])
    expect(ids(), '重建带入的图态在返回后显示').toEqual(['A1'])
  })

  it('同名新代·目标=挂起图（各有聚焦集）：目标图原位挂起（不夺活动）、其聚焦集回新会话初值空集；原活动图的聚焦集与线型不动，进入目标后线型复位、返回恢复聚焦集', async ({ onTestFinished }) => {
    const { resetLineageSessionsForTests } = await import('./lineage-test-session-reset')
    onTestFinished(() => resetLineageSessionsForTests())
    await seedFocusBoth() // 主图活动 [A1]、f-b 挂起 [B1]
    const main = lineageRegistry.entry(MAIN)!
    const mainGeneration = main.data.sessionGeneration
    const activeFocus = view().focusSet
    expect(activeFocus).toEqual(['A1']) // 前提：活动集合引用
    const stale = lineageRegistry.entry('f-b')!
    // [Task 4 T5] 原输入=恢复载入（路由到恢复目标）；现=挂起图失活重建——不路由、不夺活动
    const { previous, entry } = rebuildLineageEntry(lineageRegistry, 'f-b', { nodes: [node('B1', 'f-b')], edges: [], status: 'ready' })
    expect(previous === stale, '旧 entry 句柄').toBe(true)
    expect(lineageRegistry.isAlive(stale), '旧 entry 出表成孤儿').toBe(false)
    expect(entry.data.sessionGeneration, '失活重建=新代际').toBeGreaterThan(stale.data.sessionGeneration)
    expect(lineageRegistry.activeFolder(), '挂起图原位留：重建不夺活动会话').toBe(MAIN)
    expect(state().folderId).toBe(MAIN)
    expect(view().focusSet, '活动图聚焦集不动（同引用——挂起会话的集合不写入活动面）').toBe(activeFocus)
    expect(view().tool, '活动图线型不动').toBe('draw-dashed')
    expect(lineageRegistry.focusSetOf('f-b'), '目标图（仍挂起）集合=新会话初值空集').toEqual([])
    expect(lineageRegistry.entry(MAIN) === main, '其他 folder 不动：会话未替换').toBe(true)
    expect(main.data.sessionGeneration).toBe(mainGeneration)
    const reads = stubApi.lineage.graph.mock.calls.length
    state().setFolder('f-b') // 进入重建图（真实切图）
    await settle()
    expect(view().focusSet, '进入目标：旧集合不复活').toEqual([])
    expect(view().tool, '切图复位线型').toBe('select')
    expect(ids()).toEqual(['B1'])
    expect(stubApi.lineage.graph.mock.calls.length, '带入 ready 图态=不重取').toBe(reads)
    state().setFolder(MAIN)
    await settle()
    expect(view().focusSet, '原活动图的聚焦集驻留').toEqual(['A1'])
  })

  it('registry.clearFocusOf（ghost 降级消费面）按图清：清挂起图不动活动图的聚焦集；清活动图不动挂起图的聚焦集', async ({ onTestFinished }) => {
    const { resetLineageSessionsForTests } = await import('./lineage-test-session-reset')
    onTestFinished(() => resetLineageSessionsForTests())
    await seedFocusBoth() // 主图活动 [A1]、f-b 挂起 [B1]
    lineageRegistry.clearFocusOf('f-b') // 挂起图被矫正到主图：只清该图
    expect(lineageRegistry.focusSetOf('f-b')).toEqual([])
    expect(view().focusSet, '活动图的聚焦集不动').toEqual(['A1'])
    state().setFolder('f-b')
    await settle()
    view().toggleFocus('B1') // f-b 重新持有聚焦集 [B1]；随后切回主图使其挂起
    state().setFolder(MAIN)
    await settle()
    // [B5 设计稿 §5 C3 断言翻转] 原用不存在的节点 id 'B2' 聚焦并断言其跨挂起存活——锁的是死 id 缺陷本身；
    // 挂起前按离场图 nodes 剪枝后死 id 不再残留，改用 f-b 图内真实节点（意图不变：挂起集合跨切换存活）
    expect(lineageRegistry.focusSetOf('f-b')).toEqual(['B1'])
    view().toggleLineTool('solid') // 预置线型：显式清空只清聚焦集
    lineageRegistry.clearFocusOf(MAIN) // 活动图被矫正：只清活动图
    expect(view().focusSet).toEqual([])
    expect([view().tool, view().paletteFor], '清空聚焦不改线型').toEqual(['draw-solid', null])
    expect(lineageRegistry.focusSetOf('f-b'), '挂起图的聚焦集不动').toEqual(['B1'])
  })
})
