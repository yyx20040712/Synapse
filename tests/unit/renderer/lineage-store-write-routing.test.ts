// @vitest-environment jsdom
/**
 * [Task 4 T6 拆件自 lineage-store-write.test.ts；原 LG-03 / F-LGRAPH-01②U8]
 * lineage.store 写面 —— 线型编辑 action（applyEdgeLineStyle/saveLineTypeNames）、
 * 画线/删线/树拒绝与色行名整批合并、FIFO、saving 锁（低层铺队；命令路由课题链后
 * 队列面不变）。原 describe 与夹具注释随迁；原文件保留会话暂存/save/失败/冲突面。
 * always-active——不经 guardedDescribe。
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
    upsertLineTypes: vi.fn()
  }
})

import { showToast } from '../../../src/renderer/shared/ui/toast-store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import type { WriteAction } from '@shared/models/lineage-edit'
import { materializeEdgeInput } from '../../../src/renderer/features/lineage/lineage-write-actions'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2020,
    x: null,
    y: null,
    month: null,
    slot: null,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't',
    ...patch
  }
}

function edge(id: string, from: string, to: string, dashed = false, color = '#1e3a8a'): LineageEdge {
  return { id, fromNode: from, toNode: to, label: '', dashed, color, createdAt: 't', updatedAt: 't' }
}

const NAMES_A = ['主线', '待命名', '待命名', '待命名', '待命名', '待命名']
const NAMES_B = ['主线', '副线', '对比', '支撑', '衍生', '否证']

/** [W12-E2 02c] 低层铺队（计划行 324）：命令已迁课题链——排队测试用既有低层 enqueue 铺真实待写。 */
const enqueueRaw = (action: WriteAction): void => { lineageRegistry.ensure('__main__').lane.enqueue(action) }
/** 画线动作面（原 drawEdge enqueue 载荷同构——UUID 由用例指定）。 */
const edgeDrawAction = (id: string, from: string, to: string, label = ''): WriteAction => ({
  kind: 'upsert-edge',
  input: { id, fromNode: from, toNode: to, label, dashed: false, color: '#1e3a8a', via: null, fromAnchor: { side: 'bottom', slot: 1 }, toAnchor: { side: 'top', slot: 1 } },
  silentSave: true,
  isNew: true
})

/** 微任务排空：串行 flush 的逐动作推进（每动作两级 await：unwrap+回填 set） */
const settle = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

const state = () => useLineageStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  // once 队列跨用例残留防御（clearAllMocks 不清 once）：逐 fn reset 后重设默认
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
    ({ ok: true, data: { ...node(req.id ?? 'X'), ...req, updatedAt: 'server' } })
  )
  stubApi.lineage.removeNode.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.upsertEdge.mockImplementation(async (req: { id?: string; from: string; to: string }) =>
    ({ ok: true, data: edge(req.id ?? `e-${req.from}-${req.to}`, req.from, req.to) })
  )
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.upsertLineTypes.mockResolvedValue({ ok: true, data: [...NAMES_A] })
  useLineageStore.setState({
    nodes: [], edges: [], lineTypeNames: [...NAMES_A], status: 'ready', error: null,
    saveStatus: 'clean', lastWriteError: null, queue: [], flushing: false, inflight: null,
    needsReload: false, undoStack: [], redoStack: [], unfinalized: false, editRevision: 0,
    folderId: '__main__'
  })
})

describe('lineage.store 写面 —— [F-LGRAPH-01②U8] 线型编辑 action（applyEdgeLineStyle/saveLineTypeNames）', () => {
  it('edge-style 动作全载荷：id+from/to/label 读现值+dashed/color 成对置（A8 含 via 携行——[W12-E2 02c] 低层铺队）', async () => {
    useLineageStore.setState({
      nodes: [node('A'), node('B')],
      edges: [{ ...edge('e1', 'A', 'B', true, '#c07a2a'), label: '继承甲' }]
    })
    stubApi.lineage.upsertEdge.mockResolvedValue({
      ok: true,
      data: { ...edge('e1', 'A', 'B', false, '#0f8a6d'), label: '继承甲' }
    })
    enqueueRaw({ kind: 'upsert-edge', input: materializeEdgeInput(useLineageStore.getState().edges[0]!, { dashed: false, color: '#0f8a6d' }) })
    state().save()
    await settle()
    expect(stubApi.lineage.upsertEdge).toHaveBeenCalledWith({
      id: 'e1',
      from: 'A',
      to: 'B',
      label: '继承甲',
      dashed: false,
      color: '#0f8a6d',
      // [F-VISFB-66] 物化纪律扩面：via/双锚随现值 null 归一（未钉定边幂等落库）
      via: null,
      fromAnchor: null,
      toAnchor: null
    })
    // 回填：saved 行入 store（视觉字段更新面）
    expect(state().edges[0]?.dashed).toBe(false)
    expect(state().edges[0]?.color).toBe('#0f8a6d')
    // id 在场=更新语义不 toast（防噪——editManualEdgeLabel 同款）
    expect(showToast).not.toHaveBeenCalled()

    // 再改虚线橙（成对置回）
    stubApi.lineage.upsertEdge.mockResolvedValue({
      ok: true,
      data: { ...edge('e1', 'A', 'B', true, '#c07a2a'), label: '继承甲' }
    })
    enqueueRaw({ kind: 'upsert-edge', input: materializeEdgeInput(useLineageStore.getState().edges[0]!, { dashed: true, color: '#c07a2a' }) })
    state().save()
    await settle()
    expect(stubApi.lineage.upsertEdge).toHaveBeenLastCalledWith({
      id: 'e1',
      from: 'A',
      to: 'B',
      label: '继承甲',
      dashed: true,
      color: '#c07a2a',
      // [F-VISFB-66] 物化纪律扩面：via/双锚随现值 null 归一
      via: null,
      fromAnchor: null,
      toAnchor: null
    })
  })

  it('画线动作双锚透传+flush 落库（[W12-E2 02c] 低层铺队——命令路由课题链后载荷面不变）', async () => {
    useLineageStore.setState({ nodes: [node('A'), node('B')] })
    enqueueRaw(edgeDrawAction('e-ab', 'A', 'B'))
    // 乐观面先行断言（回显桩不含锚列——保存后以服务器行为准，此处锁暂存态）
    expect(state().edges).toHaveLength(1)
    expect(state().edges[0]!.fromAnchor).toEqual({ side: 'bottom', slot: 1 })
    expect(showToast).not.toHaveBeenCalled() // 接纳反馈不冒称落库成功（即时暂存提示面退役）
    state().save()
    await settle()
    expect(stubApi.lineage.upsertEdge).toHaveBeenCalledWith(expect.objectContaining({
      from: 'A',
      to: 'B',
      label: '',
      fromAnchor: { side: 'bottom', slot: 1 },
      toAnchor: { side: 'top', slot: 1 }
    })) // [F-VISFB-66] 本地 uuid 随行（A7）+双锚载荷（查重单点=store 层）
  })

  it('[R14-⑤] 树拒绝 UI 链：画线→save→service 成环拒 toast+丢弃（守卫仍活=覆盖在——多父守卫已随 U8 manual 不限条数退役）', async () => {
    useLineageStore.setState({
      nodes: [node('A'), node('B'), node('C')],
      edges: [edge('e-ab', 'A', 'B'), edge('e-bc', 'B', 'C')]
    })
    stubApi.lineage.upsertEdge.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '成环拒绝：该边将使脉络图出现环路（连线不得成环）' }
    })
    stubApi.lineage.graph.mockResolvedValue({
      ok: true, data: { nodes: [node('A'), node('B'), node('C')], edges: [edge('e-ab', 'A', 'B'), edge('e-bc', 'B', 'C')] }
    })
    enqueueRaw(edgeDrawAction('e-ca', 'C', 'A'))
    await state().save()
    await settle(10)
    expect(showToast).toHaveBeenCalledWith('成环拒绝：该边将使脉络图出现环路（连线不得成环）', 'error')
    expect(state().saveStatus).toBe('clean')
    expect(state().edges).toHaveLength(2) // 库态重拉消解乐观边
  })

  it('[R14-⑤] 树拒绝 UI 链：画线自环径（store 无向查重放行异 pair 无拦截面）→save→service 自环拒 toast', async () => {
    useLineageStore.setState({ nodes: [node('A'), node('B')] })
    stubApi.lineage.upsertEdge.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '自环边不允许（from 与 to 为同一节点）' }
    })
    stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [node('A'), node('B')], edges: [] } })
    // 自环经 UI 拖拽径结构性不可达（源卡排除）——防御路径：service 拒绝面仍活
    enqueueRaw(edgeDrawAction('e-ab', 'A', 'B'))
    stubApi.lineage.upsertEdge.mockResolvedValueOnce({
      ok: false,
      error: { code: 'CONFLICT', message: '自环边不允许（from 与 to 为同一节点）' }
    })
    await state().save()
    await settle(10)
    expect(showToast).toHaveBeenCalledWith('自环边不允许（from 与 to 为同一节点）', 'error')
    expect(state().saveStatus).toBe('clean')
  })

  it('drawEdge CONFLICT（service 守卫拒绝）：动作丢弃+toast reason+保存态回落 clean', async () => {
    useLineageStore.setState({ nodes: [node('A'), node('B'), node('C')] })
    stubApi.lineage.upsertEdge.mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: '该逻辑线已存在（C→B），重复边被拒绝' }
    })
    stubApi.lineage.graph.mockResolvedValue({
      ok: true, data: { nodes: [node('A'), node('B'), node('C')], edges: [] }
    })
enqueueRaw(edgeDrawAction('e-cb', 'C', 'B'))
    state().save()
    await settle(10)
    expect(showToast).toHaveBeenCalledWith('该逻辑线已存在（C→B），重复边被拒绝', 'error')
    expect(state().queue.length).toBe(0)
    expect(state().saveStatus).toBe('clean')
    expect(state().edges.length).toBe(0) // 库态重拉消解乐观边
  })

  it('色行名整批新队列动作：整批写+成功 set lineTypeNames（[W12-E2 02c] 低层铺队）', async () => {
    stubApi.lineage.upsertLineTypes.mockResolvedValue({ ok: true, data: [...NAMES_B] })
    enqueueRaw({ kind: 'upsert-line-type-names', input: NAMES_B })
    state().save()
    await settle()
    // [B4 L1 D2] 请求={folderId, names}（会话 folderId 由单一适配函数注入）
    expect(stubApi.lineage.upsertLineTypes).toHaveBeenCalledWith({ folderId: '__main__', names: NAMES_B })
    expect(state().lineTypeNames).toEqual(NAMES_B)
    expect(state().saveStatus).toBe('clean')
  })

  it('色行名整批动作 sameTarget 同类合并（整批=单实体——暂存期合并最后写胜出）', async () => {
    const n1 = [...NAMES_A]
    const n2 = [...NAMES_B]
    stubApi.lineage.upsertLineTypes.mockImplementation(async (req: { names: string[] }) => ({ ok: true, data: [...req.names] }))
    enqueueRaw({ kind: 'upsert-line-type-names', input: n1 })
    enqueueRaw({ kind: 'upsert-line-type-names', input: n2 })
    enqueueRaw({ kind: 'upsert-line-type-names', input: n1 })
    expect(state().queue).toHaveLength(1) // 整批单实体（中间值合并）
    state().save()
    await settle()
    expect(stubApi.lineage.upsertLineTypes).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.upsertLineTypes).toHaveBeenLastCalledWith({ folderId: '__main__', names: n1 })
    expect(state().lineTypeNames).toEqual(n1)
  })

  it('[B4 L1 D2 §5.4][Task 4 T6] 适配层单一注入：挂起原图会话的色行名动作（input=names 数组）落库时 folderId=该会话键（同一适配函数同一读点）', async () => {
    const names = [...NAMES_B]
    stubApi.lineage.upsertLineTypes.mockImplementation(async (req: { names: string[] }) => ({ ok: true, data: [...req.names] }))
    // [Task 4 T6] 原「恢复载荷 folderId」输入随磁盘恢复退役：改为挂起会话的普通待写——活动图仍是主图，动作只落原图键
    const suspended = 'f-suspended'
    lineageRegistry.ensure(suspended)
    lineageRegistry.lane(suspended).enqueue({ kind: 'upsert-line-type-names', input: names })
    expect(lineageRegistry.activeFolder(), '前提：活动图为原会话，目标会话挂起').toBe('__main__')
    expect(state().folderId).toBe('__main__')
    await lineageRegistry.lane(suspended).save()
    expect(stubApi.lineage.upsertLineTypes).toHaveBeenCalledWith({ folderId: suspended, names })
    lineageRegistry.remove(suspended)
  })

  it('队列序 FIFO：色行名整批先于随后入队的 edge（串行派发序）', async () => {
    stubApi.lineage.upsertLineTypes.mockResolvedValue({ ok: true, data: [...NAMES_A] })
    stubApi.lineage.upsertEdge.mockResolvedValue({ ok: true, data: edge('e2', 'A', 'B') })
    useLineageStore.setState({ nodes: [node('A'), node('B')] })
    enqueueRaw({ kind: 'upsert-line-type-names', input: NAMES_A })
    enqueueRaw(edgeDrawAction('e-ab', 'A', 'B'))
    state().save()
    await settle()
    const orderLt = stubApi.lineage.upsertLineTypes.mock.invocationCallOrder[0]
    const orderEdge = stubApi.lineage.upsertEdge.mock.invocationCallOrder[0]
    expect(orderLt).toBeDefined()
    expect(orderEdge).toBeDefined()
    expect(orderLt!).toBeLessThan(orderEdge!)
    expect(state().saveStatus).toBe('clean')
  })

  it('save 派发窗（saving）后续编辑拒绝（[回炉 R5] INV-94 saving 闸）：saving 中 B8 编辑零入队、课题链手势 busy；flight 完成即队列空回 clean', async () => {
    let resolveFirst!: (v: { ok: true; data: LineageEdge }) => void
    stubApi.lineage.upsertEdge
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockImplementation(async (req: { from: string }) =>
        ({ ok: true, data: edge(`e-${req.from}`, req.from, 'B') })
      )
    useLineageStore.setState({ nodes: [node('A'), node('B'), node('C')] })
enqueueRaw(edgeDrawAction('e-ab', 'A', 'B'))
    state().save() // X 派发（悬挂）
    state().moveNode('C', 5, 5) // saving 中 B8 编辑=拒绝（INV-94 编辑闸——moveNode 保留面）
    expect(state().queue).toHaveLength(1) // 仅 X 在队（零新入队）
    expect(state().undoStack).toHaveLength(0) // 拒绝=零编辑单元
    expect(state().drawEdge('C', 'B', { dashed: false, color: '#1e3a8a', label: '', fromAnchor: { side: 'bottom', slot: 1 }, toAnchor: { side: 'top', slot: 1 } })).toEqual({ ok: false, reason: 'busy' }) // saving 中课题链手势=busy（零写零派发）
    await settle()
    expect(stubApi.lineage.upsertEdge).toHaveBeenCalledTimes(1) // 仅 X 已派发
    resolveFirst({ ok: true, data: edge('e-A', 'A', 'B') })
    await settle(12)
    expect(state().queue).toHaveLength(0) // 无续发=队列空
    expect(state().saveStatus).toBe('clean')
    // clean 后编辑恢复（新单元正常入队）
    state().moveNode('C', 5, 5)
    expect(state().queue).toHaveLength(1)
  })
})
