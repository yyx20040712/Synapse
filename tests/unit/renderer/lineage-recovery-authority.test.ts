// @vitest-environment jsdom
/**
 * [F-RECOV-02] needsReload 权威收口锁（INV-175——设计终稿 v3 §6 矩阵 T1-T10
 * +undo/redo 触发面对称锁 T11）。store 级：api.lineage.* 派发层；fire 计数
 * 口径=loadSpy（spy 于 api.lineage.graph）在每次 save/undo/redo 前重置；land=
 * 图四面（nodes/edges/lineTypeNames/floatingNotes）实际变更核验（逐一 toEqual；
 * derived 三面不在比较器——服务器计算面随 load 权威重取域外自然对齐）。
 * [Task 4 T4] 恢复副本载入/放弃专用格（原 T1/T2/T2c/T2d/T3/T7）随磁盘恢复域退役；
 * 保留格改用普通编辑＋结构失效（lineageFolderReconcile.onStructureChanged）/
 * CONFLICT／系统失败／读失败／重试触发 needsReload，不再调用 applyRecoverySession
 * 或 discardSession。T8/T9/T10 用 deferred promise 控制响应时序。调度器不装配
 * （未装配一切入口 no-op+门恒开——存量单测兼容面）。always-active（无
 * guardedDescribe）。
 * [B4 L1 最小迁移——为保持绿所必需（L1 语义迫使，非 L2 per-folder 面）]：flush
 * 尾 `void load()`→链尾和解任务（await 落定；读失败=IO error 位保留）；undo/redo
 * =flush-then-unit（先和解后 history-unit——#13a/#13b）；在途 flush 重复触发=让位
 * 早退/单飞复用（#34a）；飞行期新编辑由同会话 saving 锁前置承担（INV-94），gate
 * 旁路的 Q>0 由和解应用判据丢弃（#10d）。翻转点逐条标注于用例题。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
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

import { echoHistoryUnit } from '../../utils/lineage-history-stub'
import { lineageFolderReconcile } from '../../../src/renderer/features/lineage/lineage-folder-reconcile'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { defaultLineTypeNames } from '@shared/models/lineage'
import type { LineageNode } from '@shared/models/lineage'

function node(id: string, over: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2022,
    x: null,
    y: null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't0',
    updatedAt: 't0',
    ...over
  }
}

/** 库态回包（graph 单读形——四面+派生三面空集） */
function graphOk(nodes: LineageNode[]): { ok: true; data: Record<string, unknown> } {
  return {
    ok: true,
    data: {
      nodes,
      edges: [],
      paperMetrics: {},
      pubNos: {},
      tagNames: {},
      lineTypeNames: defaultLineTypeNames(),
      floatingNotes: []
    }
  }
}

function defer(): { promise: Promise<unknown>; resolve: (v: unknown) => void } {
  let resolve!: (v: unknown) => void
  const promise = new Promise<unknown>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const store = () => useLineageStore.getState()
const loadSpy = stubApi.lineage.graph
const settle = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}
const faces = () => ({
  nodes: store().nodes,
  edges: store().edges,
  lineTypeNames: store().lineTypeNames,
  floatingNotes: store().floatingNotes
})

/** land 核验：图四面==库态（A 回库位——残值消解） */
function expectGraphEquals(nodes: LineageNode[]): void {
  expect(faces()).toEqual({
    nodes,
    edges: [],
    lineTypeNames: defaultLineTypeNames(),
    floatingNotes: []
  })
}

/** graph 桩脚本：先按序消费 script 项（deferred/错误回包），耗尽后回退 dbGraph() */
const script: Promise<unknown>[] = []
let dbGraph: () => { ok: true; data: Record<string, unknown> } = () => graphOk([])

beforeEach(() => {
  vi.clearAllMocks()
  resetLineageSessionsForTests() // 跨用例不复用旧会话与残留 idle timer
  script.length = 0
  dbGraph = () => graphOk([])
  stubApi.lineage.graph.mockImplementation(() =>
    script.length > 0 ? script.shift()! : Promise.resolve(dbGraph())
  )
  stubApi.lineage.patchNode.mockImplementation(
    async (req: Partial<LineageNode> & { id: string }) =>
      ({ ok: true, data: { ...node(req.id), ...req } as LineageNode })
  )
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit) // [B4 L1] undo/redo=history-unit
  useLineageStore.setState({
    nodes: [],
    edges: [],
    paperMetrics: {},
    pubNos: {},
    tagNames: {},
    lineTypeNames: defaultLineTypeNames(),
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

describe('F-RECOV-02 needsReload 恢复权威收口（INV-175）', () => {
  it('T4 格2回归守卫：结构失效置位＋保存遇 CONFLICT→丢弃续队→单 if 单次 fire=1', async () => {
    dbGraph = () => graphOk([node('A')])
    useLineageStore.setState({ nodes: [node('A')] })
    store().moveNode('A', 1, 1) // 普通队列待写（Q=1）
    lineageFolderReconcile.onStructureChanged() // 真实结构失效：置 needsReload、推进 epoch；有 Q 不立即和解
    expect(store().needsReload).toBe(true)
    stubApi.lineage.patchNode.mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: '冲突' } })
    loadSpy.mockClear()
    await store().save()
    await settle()
    expect(store().queue).toEqual([]) // 丢弃自愈（队空）
    expect(loadSpy).toHaveBeenCalledTimes(1) // conflictTouched∨needsReload 单 if 不双发
    expect(store().needsReload).toBe(false) // [修复轮 k1-N1] CONFLICT 格对针②敏感化（落地清位）
    expectGraphEquals([node('A')]) // 落地后四面==库态
  })

  it('T5 格3/S4前半：结构失效＋系统失败→error 期标志保持 true+零 fire→重试全成重试窗 fire=1+清', async () => {
    const db = [node('A', { x: 1, y: 1 })]
    dbGraph = () => graphOk(db)
    useLineageStore.setState({ nodes: [node('A')] })
    store().moveNode('A', 1, 1)
    lineageFolderReconcile.onStructureChanged()
    expect(store().needsReload).toBe(true)
    stubApi.lineage.patchNode.mockResolvedValue({ ok: false, error: { code: 'DB_ERROR', message: '库失败' } })
    loadSpy.mockClear()
    await store().save()
    await settle()
    expect(store().saveStatus).toBe('error')
    expect(loadSpy).not.toHaveBeenCalled() // 失败窗无干净化点
    expect(store().needsReload).toBe(true) // 标志留驻（无清点——先红）
    expect(store().queue).toHaveLength(1) // 系统失败停队头、失败写保留
    stubApi.lineage.patchNode.mockImplementation(
      async (req: Partial<LineageNode> & { id: string }) =>
        ({ ok: true, data: { ...node(req.id), ...req } as LineageNode })
    )
    loadSpy.mockClear()
    await store().save()
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1) // 重试窗（收尾触发）
    expect(store().needsReload).toBe(false)
    expectGraphEquals(db)
  })

  it('T6 非恢复负向：常规编辑保存全成→标志恒 false+零 fire', async () => {
    dbGraph = () => graphOk([node('A', { x: 1, y: 2 })])
    useLineageStore.setState({ nodes: [node('A')] })
    store().moveNode('A', 1, 2)
    expect(store().saveStatus).toBe('dirty')
    expect(store().needsReload).toBe(false)
    loadSpy.mockClear()
    await store().save()
    await settle()
    expect(store().saveStatus).toBe('clean')
    expect(store().needsReload).toBe(false)
    expect(loadSpy).not.toHaveBeenCalled() // 普通会话零触发零清位面
  })

  it('T8 格11/S6（B1a）→[B4 L1 迁移；回炉 W-B3·R-B7 翻转（用户裁决 D-2＝甲）] 结构失效＋在途和解读遇 saving 锁拒绝与 gate 旁路待写（Q>0）→在途读被丢（不写图态+标志留）→链尾 drain 旁路项→按当前 epoch 续拉恰一次→落地清（#10d/#34d——无需二次 save）', async () => {
    const dbFinal = [node('A', { x: 7, y: 7 })]
    dbGraph = () => graphOk(dbFinal)
    const d1 = defer()
    const d2 = defer() // 第二道闸：把链尾续拉读挂住（断言时点）
    script.push(d1.promise, d2.promise)
    useLineageStore.setState({ nodes: [node('A', { x: 100, y: 100 })] })
    store().moveNode('A', 3, 3) // 普通队列待写（Q=1）
    lineageFolderReconcile.onStructureChanged() // 真实结构失效：needsReload=1、epoch+1；有 Q 不立即和解
    loadSpy.mockClear()
    const first = store().save() // drain→链尾和解（deferred 飞行中——flush await 落定）
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    store().moveNode('A', 7, 7) // 飞行期新编辑：saving 锁拒绝（原「互锁丢弃」面由锁前置承担）
    expect(store().queue).toHaveLength(0)
    expect(store().nodes[0]?.x).toBe(3) // 编辑无效（乐观应用同拒）
    // gate 旁路（读在途期间新入链的待写——saving 期可达）直注待写：和解应用判据 Q0 不成立→丢弃不写图态
    useLineageStore.setState({ queue: [{ kind: 'patch-node', id: 'A', patch: { x: 9, y: 9 } }] })
    const before = faces()
    d1.resolve(graphOk([node('A')])) // 在途响应到达
    await settle() // 被丢→链尾：drain 旁路项→续拉读（d2 飞行中）
    // [回炉 W-B3·R-B7 翻转] 原「二次手工 save 第二窗 fire=1」→ 链在 drain 新 Q 后自动续拉恰一次
    expect(loadSpy).toHaveBeenCalledTimes(2) // 首读 1＋链尾续拉恰 1（第二读在途——d2 挂住）
    expect(store().queue).toHaveLength(0) // 旁路项已 drain
    // 被丢不写图态：第一读载荷（node('A')——x/y 为 null）未落图；图四面＝旁路项的写回显（x=9,y=9）
    expect(faces()).toEqual({ nodes: [{ ...before.nodes[0]!, x: 9, y: 9 }], edges: before.edges, lineTypeNames: before.lineTypeNames, floatingNotes: before.floatingNotes })
    expect(store().needsReload).toBe(true) // 标志留驻（续读在途——无清点）
    d2.resolve(graphOk(dbFinal)) // 放行链尾续拉读
    await first
    expect(store().needsReload).toBe(false)
    expectGraphEquals(dbFinal) // 权威落地覆盖
    expect(loadSpy).toHaveBeenCalledTimes(2) // 无第二次 save——首 save 的链尾完成续拉
  })

  it('T9 格12（B1b）→[B4 L1 迁移] 结构失效＋和解读失败=IO error+标志留驻（图读面 status 不变）→复绿后二次 save fire=1→落地清', async () => {
    const db = [node('A')]
    dbGraph = () => graphOk(db)
    useLineageStore.setState({ nodes: [node('A')] })
    store().moveNode('A', 5, 5)
    lineageFolderReconcile.onStructureChanged()
    expect(store().needsReload).toBe(true)
    script.push(Promise.resolve({ ok: false, error: { code: 'DB_ERROR', message: '图读失败' } }))
    loadSpy.mockClear()
    await store().save() // drain 普通写→收尾和解 fire#1→读失败
    await settle()
    expect(store().saveStatus).toBe('error') // [B4 L1 翻转] 和解失败=IO error（原断言 status='error'）
    expect(store().lastWriteError).toBe('图读失败')
    expect(store().status).toBe('ready')
    expect(store().needsReload).toBe(true) // 失败不清位
    expect(store().queue).toHaveLength(0) // 普通写已落地；失败的和解不重排待写
    loadSpy.mockClear()
    await store().save() // 队空直通→第二窗
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(store().needsReload).toBe(false)
    expectGraphEquals(db)
  })

  it('T10 格13（B1c）→[B4 L1 翻转] 结构失效＋save 在途重复触发=让位/单飞（#34a：不并发第二读——原「两发 load 合流+旧 seq 丢弃」退役）', async () => {
    const db2 = [node('A', { x: 8, y: 8 })]
    dbGraph = () => graphOk(db2)
    const d1 = defer()
    script.push(d1.promise)
    useLineageStore.setState({ nodes: [node('A', { x: 100, y: 100 })] })
    store().moveNode('A', 3, 3)
    lineageFolderReconcile.onStructureChanged()
    loadSpy.mockClear()
    const first = store().save() // drain→reconcile fire#1（d1 飞行）
    await settle()
    await store().save() // 在途 flush 让位早退——零新增 keyed 读
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(store().needsReload).toBe(true) // 未落地不清
    d1.resolve(graphOk(db2))
    await first
    expectGraphEquals(db2)
    expect(store().needsReload).toBe(false)
  })

  it('T11a 格14（undo 面）→[B4 L1 迁移] 结构失效＋编辑后 undo：先 drain→needsReload 先和解（#13a，fire=1）→history-unit 反向写回编辑前', async () => {
    const db = [node('A')]
    dbGraph = () => graphOk(db)
    useLineageStore.setState({ nodes: [node('A', { x: 100, y: 100 })] })
    store().moveNode('A', 1, 1) // E1：待和解会话上的新编辑
    lineageFolderReconcile.onStructureChanged()
    expect(store().saveStatus).toBe('dirty')
    loadSpy.mockClear()
    const undone = store().undo() // flush-then-unit：drain→和解→history-unit
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1) // history 前先和解
    expect(store().needsReload).toBe(false)
    expect(await undone).toBe(true)
    expectGraphEquals([node('A', { x: 100, y: 100 })]) // undo=回到编辑前（对 DB 的新反向写）
  })

  it('T11b 格14（redo 对称面）→[B4 L1 迁移] 读失败留位后 redo 同走先和解（fire=1）→history-unit；IO 回 clean', async () => {
    const db = [node('A')]
    dbGraph = () => graphOk(db)
    useLineageStore.setState({ nodes: [node('A', { x: 5, y: 5 })] })
    store().moveNode('A', 6, 6)
    await store().save()
    expect(await store().undo()).toBe(true) // 真实撤销产生 redo 栈顶（原栈尾注入退役）
    script.push(Promise.resolve({ ok: false, error: { code: 'DB_ERROR', message: '图读失败' } }))
    lineageFolderReconcile.onStructureChanged() // 活动会话 IO clean→立即和解→读失败，needsReload 保留
    await settle()
    expect(store().needsReload).toBe(true)
    loadSpy.mockClear()
    const redone = store().redo()
    await settle()
    expect(store().saveStatus).toBe('clean')
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(store().needsReload).toBe(false)
    expect(await redone).toBe(true)
    expectGraphEquals([node('A', { x: 6, y: 6 })]) // history-unit 回显 after
  })

  it('T11c 格14（undo 触发面失败窗，d1-W4/W5）→[B4 L1 迁移] 结构失效＋和解失败=history 不执行不弹栈（#13b）、标志留驻→复绿再编辑再 undo 第二窗 fire=1→落地清', async () => {
    const db = [node('A')]
    dbGraph = () => graphOk(db)
    useLineageStore.setState({ nodes: [node('A', { x: 100, y: 100 })] })
    store().moveNode('A', 1, 1)
    lineageFolderReconcile.onStructureChanged()
    script.push(Promise.resolve({ ok: false, error: { code: 'DB_ERROR', message: '图读失败' } }))
    loadSpy.mockClear()
    const first = store().undo() // 先和解：fire#1→读失败
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(store().needsReload).toBe(true) // 失败位保留（防早清位）
    expect(await first).toBe(false) // history 不执行、不弹栈
    expect(store().undoStack).toHaveLength(1)
    store().moveNode('A', 2, 2) // 再编辑
    loadSpy.mockClear()
    const second = store().undo() // 再 undo→第二窗（graph 复绿）→和解成功→history-unit
    await settle()
    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(store().needsReload).toBe(false)
    expect(await second).toBe(true)
    expectGraphEquals([node('A', { x: 1, y: 1 })]) // 撤销「再编辑」=回到 x1
  })
})
