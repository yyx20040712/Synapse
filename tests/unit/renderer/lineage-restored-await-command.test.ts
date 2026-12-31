// @vitest-environment jsdom
/**
 * [回炉 W-B2c / 设计稿 §2.5 #10a/#39、§2.6 #41、§8.4「课题切换」行；io-phase-inventory §12]
 * [Task 4 T4] 恢复待令标记（restoredAwaitingCommand）随磁盘恢复域退役：本文件改锁普通
 * 会话的待和解位（needsReload）在本会话写链各任务入链口、闸拒、结构事件、干净删夹与课题
 * 重置下的行为——不再有「首次命令清位」、恢复载入豁免与恢复副本放弃。
 * - 输入：普通就绪会话的本地图四面（nodes/floatingNotes 与库态分叉）＋ needsReload=1；
 *   Q 有/无按各格需要给出。
 * - 入链口 C1-C7：settleEdit／historyCommand／saveActiveFolder（finalize）／save／
 *   flushFirst／reconcileNow／idle 到期 flush——有 needsReload 即按和解链任务单飞读取一次。
 * - 闸拒的命令不达入链口，needsReload 保持。
 * - #41 结构事件：Q=0 的普通就绪会话立即单飞和解（原恢复待令豁免退役）；Q>0 保位，
 *   首次显式保存后和解一次。
 * - 边界 #42：Q=0 的待和解会话其文件夹被后台删除：仍按 IO clean 清会话并回退主图。
 * 调度器不装配（未装配一切入口 no-op+门恒开）。always-active。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_FLUSH_MS } from '@shared/constants'
import { MAIN_GRAPH_ID } from '@shared/models/lineage'
import type { FloatingNote, LineageNode } from '../../../src/shared/models/lineage'
import type { WriteAction } from '@shared/models/lineage-edit'
import { makeApiStub } from '../../utils/api-client-mock'
import { echoHistoryUnit } from '../../utils/lineage-history-stub'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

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
import { lineageFolderReconcile } from '../../../src/renderer/features/lineage/lineage-folder-reconcile'

const NAMES = ['一', '二', '三', '四', '五', '六']
const DB_TEXT = '库态正文'
const COPY_TEXT = '本地图正文'

function node(id: string, over: { x?: number | null; y?: number | null } = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2021,
    x: over.x ?? null,
    y: over.y ?? null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't0',
    updatedAt: 't0'
  }
}
const note = (id: string, content: string): FloatingNote => ({ id, folderId: '__main__', x: 100, y: 100, content, createdAt: 't0', updatedAt: 't0' })

/** 库态回包（graph 单读形——四面+派生三面空集） */
const dbGraph = (): { ok: true; data: Record<string, unknown> } => ({
  ok: true,
  data: { nodes: [node('A')], edges: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: NAMES, floatingNotes: [note('fn', DB_TEXT)] }
})

/** 普通就绪会话的本地图四面（与库态处处不同：位置、笔记正文）＋可选待写队列与待和解位 */
function seedGraph(queue: WriteAction[] = [], needsReload = true): void {
  useLineageStore.setState({
    nodes: [node('A', { x: 100, y: 100 })],
    edges: [],
    lineTypeNames: NAMES,
    floatingNotes: [note('fn', COPY_TEXT)],
    queue,
    saveStatus: queue.length > 0 ? 'dirty' : 'clean',
    needsReload,
    unfinalized: true,
    status: 'ready'
  })
}

const state = () => useLineageStore.getState()
const loadSpy = stubApi.lineage.graph
const settle = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}
/** 图四面（与库态回包逐一比较——derived 三面不在比较器） */
const faces = () => ({ nodes: state().nodes, edges: state().edges, lineTypeNames: state().lineTypeNames, floatingNotes: state().floatingNotes })
const dbFaces = () => ({ nodes: [node('A')], edges: [], lineTypeNames: NAMES, floatingNotes: [note('fn', DB_TEXT)] })
/** 本地图四面（seedGraph 植入的现值） */
const copyFaces = () => ({ nodes: [node('A', { x: 100, y: 100 })], edges: [], lineTypeNames: NAMES, floatingNotes: [note('fn', COPY_TEXT)] })

beforeEach(() => {
  vi.clearAllMocks()
  loadSpy.mockReset()
  loadSpy.mockResolvedValue(dbGraph())
  stubApi.lineage.patchNode.mockImplementation(
    async (req: Partial<LineageNode> & { id: string }) => ({ ok: true, data: { ...node(req.id), ...req } })
  )
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
  resetLineageSessionsForTests() // 跨用例不复用旧会话
  useLineageStore.setState({
    nodes: [node('A')],
    edges: [],
    floatingNotes: [],
    status: 'ready',
    error: null,
    inflight: null,
    folderId: '__main__',
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    needsReload: false,
    undoStack: [],
    redoStack: []
  })
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  resetLineageSessionsForTests()
})

describe('(ii) 普通待和解会话的 save()：有/无 Q 均和解恰一次→四面=库态', () => {
  it('save()·T1 形（Q=1）：drain→和解恰一次→四面=库态、saveStatus=clean', async () => {
    seedGraph([{ kind: 'patch-node', id: 'A', patch: { x: 9, y: 9 } }])
    loadSpy.mockClear()
    await state().save()
    await settle()
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
    expect(faces()).toEqual(dbFaces())
    expect(state().saveStatus).toBe('clean')
  })

  it('save()·T2 形（Q=0）：和解恰一次→四面=库态', async () => {
    seedGraph()
    loadSpy.mockClear()
    await state().save()
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
    expect(faces()).toEqual(dbFaces())
  })

  it('saveActiveFolder()（定稿）：和解恰一次→定稿（U 清）', async () => {
    seedGraph()
    loadSpy.mockClear()
    await expect(state().saveActiveFolder()).resolves.toBe(true)
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
    expect(state().unfinalized).toBe(false)
  })
})

describe('(iv) 会话重建／移除／课题重置后新会话为干净初值', () => {
  it('会话移除后同键再建：新会话 needsReload 假', async () => {
    seedGraph()
    lineageRegistry.remove('__main__')
    state().setFolder('__main__') // 活动会话被清后的回退径（lineage-folder-reconcile S4）：新会话整幅投影
    await settle()
    expect(lineageRegistry.entry('__main__')?.data.needsReload).toBe(false)
    expect(state().needsReload).toBe(false)
  })

  it('课题切换 reset：全部会话新建，待和解位为假', () => {
    seedGraph()
    lineageRegistry.resetWorkspace('ws-2')
    expect(lineageRegistry.sessions().length).toBeGreaterThan(0)
    for (const entry of lineageRegistry.sessions()) expect(entry.data.needsReload).toBe(false)
    expect(state().needsReload).toBe(false)
  })
})

describe('入链口 C1-C7：本节会话写链的任一任务起步即处理待和解位', () => {
  it('C5 flushFirst()：入链即和解恰一次', async () => {
    seedGraph()
    loadSpy.mockClear()
    lineageRegistry.entry('__main__')!.lane.flushFirst()
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
  })

  it('C6 reconcileNow()：和解照常执行并清位', async () => {
    seedGraph()
    loadSpy.mockClear()
    await expect(lineageRegistry.entry('__main__')!.lane.reconcileNow()).resolves.toBe('applied')
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
  })

  it('C2 historyCommand（undo）：和解恰一次后 history-unit 执行', async () => {
    vi.useFakeTimers()
    seedGraph()
    state().moveNode('A', 1, 1) // 待和解会话上的新编辑（不是链任务）
    expect(state().needsReload).toBe(true)
    loadSpy.mockClear()
    await expect(state().undo()).resolves.toBe(true)
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
    expect(state().nodes[0]?.x).toBe(100) // 撤销新编辑=回到编辑前
  })

  it('C3 finalize：定稿前和解一次', async () => {
    vi.useFakeTimers()
    seedGraph()
    state().moveNode('A', 1, 1)
    expect(state().needsReload).toBe(true)
    await expect(state().saveActiveFolder()).resolves.toBe(true)
    await settle()
    expect(state().needsReload).toBe(false)
  })

  it('C1 settleEdit：落位写留暂存、不自带和解', async () => {
    vi.useFakeTimers()
    seedGraph()
    loadSpy.mockClear()
    const entry = lineageRegistry.entry('__main__')!
    await expect(entry.lane.settleEdit(() => entry.lane.commands.moveNode('A', 3, 3))).resolves.toBe(true)
    expect(entry.data.queue).toHaveLength(1) // 落位写留暂存
    expect(entry.data.needsReload).toBe(true) // settle 任务不自带 drain/和解
    expect(loadSpy).not.toHaveBeenCalled() // settle 任务不自带 drain/和解
    await entry.lane.save() // 用例自清
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
  })

  it('C7 idle 到期的 flush：待和解会话上先编辑、1.5s 到期后 flush 并和解', async () => {
    vi.useFakeTimers()
    seedGraph()
    state().moveNode('A', 1, 1)
    expect(state().needsReload).toBe(true)
    expect(vi.getTimerCount()).toBe(1)
    loadSpy.mockClear()
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    await settle()
    expect(vi.getTimerCount()).toBe(0)
    expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(state().needsReload).toBe(false)
  })

  it('A8 闸拒的命令不达入链口：空栈 undo 返回 false，needsReload 保持、零 keyed 读', async () => {
    seedGraph()
    loadSpy.mockClear()
    await expect(state().undo()).resolves.toBe(false)
    expect(state().needsReload).toBe(true)
    expect(loadSpy).not.toHaveBeenCalled()
  })
})

describe('(v) #41 结构事件：普通就绪会话按 Q 分流（原恢复待令豁免退役）', () => {
  it('Q=0：活动会话 IO clean→立即单飞和解恰一次、清位、图=库态', async () => {
    seedGraph([], false)
    expect(faces()).toEqual(copyFaces()) // 前提自证：本地图=副本四面
    loadSpy.mockClear()
    lineageFolderReconcile.onStructureChanged()
    await settle()
    expect(loadSpy, '#41 普通就绪会话 IO clean→立即单飞和解').toHaveBeenCalledTimes(1)
    expect(loadSpy.mock.calls[0]).toEqual([{ folderId: '__main__' }])
    expect(state().inflight).toBe(null)
    expect(state().needsReload).toBe(false)
    expect(state().invalidationEpoch).toBe(1) // 位已在 #41 循环里置上（epoch 推进）
    expect(faces()).toEqual(dbFaces())
  })

  it('Q=1：不触发立即和解，待和解位与本地图四面保留；首次显式保存→和解恰一次→位清、图=库态', async () => {
    seedGraph([{ kind: 'patch-node', id: 'A', patch: { x: 9, y: 9 } }], false)
    loadSpy.mockClear()
    lineageFolderReconcile.onStructureChanged()
    await settle()
    expect(loadSpy).not.toHaveBeenCalled()
    expect(state().needsReload).toBe(true)
    expect(state().invalidationEpoch).toBe(1)
    expect(state().floatingNotes.map((n) => n.content)).toEqual([COPY_TEXT])
    expect(faces(), '本地图四面保留').toEqual(copyFaces())
    await state().save() // 首次命令入链
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(loadSpy.mock.calls[0]).toEqual([{ folderId: '__main__' }])
    expect(state().needsReload).toBe(false)
    expect(faces()).toEqual(dbFaces())
  })
})

describe('边界：#42 后台删夹路径不变（ioClean 不看 needsReload）', () => {
  it('Q=0 的待和解会话其文件夹被后台删除：仍按 IO clean 清会话并回退主图', async () => {
    useLineageStore.setState({
      folderId: 'f-x',
      nodes: [],
      edges: [],
      lineTypeNames: NAMES,
      floatingNotes: [{ ...note('fn-x', COPY_TEXT), folderId: 'f-x' }],
      queue: [],
      saveStatus: 'clean',
      needsReload: true,
      status: 'ready'
    })
    expect(state().folderId).toBe('f-x') // 前提：目标会话是活动会话
    expect(state().needsReload).toBe(true)
    expect(lineageFolderReconcile.onFoldersRefreshed([MAIN_GRAPH_ID]), '已删文件夹的会话照常清出（#42「IO clean 的挂起会话可清」）').toBe('fallback')
    await settle()
    expect(lineageRegistry.entry('f-x')).toBeUndefined()
    expect(state().folderId).toBe('__main__')
  })
})
