// @vitest-environment jsdom
/**
 * [F-VISFB-66 单元一] store 边动作物化纪律扩面（设计书 v1.2 §0.3/§C.3——
 * W-01r2①②：恒全载荷物化（含 via/双锚 null 归一）；setEdgeVia「undefined=
 * 键缺省=清除」旧约定迁移为显式 via:null；drawEdge 可选参锚扩（向后兼容）；
 * linkNodes 物化 id（enqueue id 必填前置——构造层恒携 id）。always-active。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

import { echoHistoryUnit } from '../../utils/lineage-history-stub'
const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    historyUnit: vi.fn()
  }
})

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { materializeEdgeInput } from '../../../src/renderer/features/lineage/lineage-write-actions'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'

function node(id: string): LineageNode {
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
    updatedAt: 't'
  }
}

function edge(id: string, from: string, to: string, patch: Partial<LineageEdge> = {}): LineageEdge {
  return { id, fromNode: from, toNode: to, label: '', dashed: false, color: '#1e3a8a', createdAt: 't', updatedAt: 't', ...patch }
}

const settle = async (turns = 8): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

const state = () => useLineageStore.getState()

/** [W12-E2 02c] 低层铺队（计划行 324）：边编辑命令已迁课题链——B8 保留面的队列
 *  动作经既有低层 enqueue 铺真实待写（载荷单源=materializeEdgeInput）。 */
const enqueueEdge = (input: ReturnType<typeof materializeEdgeInput>): void => {
  lineageRegistry.ensure('__main__').lane.enqueue({ kind: 'upsert-edge', input })
}

beforeEach(() => {
  lineagePageMounted() // [W12-E2 02c] 课题链薄壳页门（命令路由格需要——离页=busy 拒绝）
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit) // [B4 L1] undo/redo=async history-unit
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.lineage.upsertEdge.mockImplementation(async (req: { id?: string; from: string; to: string }) => ({
    ok: true,
    data: edge(req.id ?? 'e-x', req.from, req.to)
  }))
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  useLineageStore.setState({
    nodes: [node('A'), node('B'), node('C')],
    edges: [],
    lineTypeNames: ['主线', '待命名', '待命名', '待命名', '待命名', '待命名'],
    status: 'ready',
    error: null,
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    undoStack: [],
    redoStack: [],
    folderId: '__main__'
  })
})

afterEach(() => {
  lineagePageUnmounted()
})

describe('F-VISFB-66·setEdgeVia 约定迁移（undefined=清除→显式 via:null）', () => {
  it('显式 via:null 清除：物化载荷 via:null 恒在（IPC 面 null 透传——[W12-E2 02c] 命令路由课题链后本面=materializeEdgeInput 单源契约）', async () => {
    useLineageStore.setState({
      edges: [edge('e1', 'A', 'B', { via: [{ x: 10, y: 10 }, { x: 40, y: 10 }] })]
    })
    const input = materializeEdgeInput(useLineageStore.getState().edges[0]!, { via: null })
    expect(input.via).toBeNull()
    enqueueEdge(input)
    state().save()
    await settle()
    const payload = stubApi.lineage.upsertEdge.mock.calls[0]![0] as Record<string, unknown>
    expect(payload.via).toBeNull()
  })

  it('via 值路径：全载荷含双锚 null 归一（未钉定边物化=NULL 幂等——[W12-E2 02c] 低层铺队）', async () => {
    useLineageStore.setState({ edges: [edge('e1', 'A', 'B')] })
    enqueueEdge(materializeEdgeInput(useLineageStore.getState().edges[0]!, { via: [{ x: 10, y: 10 }, { x: 40, y: 10 }] }))
    state().save()
    await settle()
    const payload = stubApi.lineage.upsertEdge.mock.calls[0]![0] as Record<string, unknown>
    expect(payload.via).toEqual([{ x: 10, y: 10 }, { x: 40, y: 10 }])
    expect(payload.fromAnchor).toBeNull()
    expect(payload.toAnchor).toBeNull()
  })
})

describe('F-VISFB-66·style 类动作物化（editManualEdgeLabel/applyEdgeLineStyle）', () => {
  it('applyEdgeLineStyle 全载荷：via 与双锚随现值物化（值保留/null 归一）', () => {
    useLineageStore.setState({
      edges: [
        edge('e1', 'A', 'B', {
          via: [{ x: 5, y: 5 }],
          fromAnchor: { side: 'bottom', slot: 1 }
        })
      ]
    })
    enqueueEdge(materializeEdgeInput(useLineageStore.getState().edges[0]!, { dashed: true, color: '#c07a2a' }))
    const input = (state().queue[0] as { input: Record<string, unknown> }).input
    expect(input.via).toEqual([{ x: 5, y: 5 }])
    expect(input.fromAnchor).toEqual({ side: 'bottom', slot: 1 })
    expect(input.toAnchor).toBeNull()
  })

  it('[R14-④ 迁回] edge-label 动作：保存回填+payload label（原 manual-edit 件用例补回——[W12-E2 02c] 低层铺队）', async () => {
    useLineageStore.setState({
      edges: [edge('e-man1', 'P1', 'B', { label: '旧说明' })]
    })
    stubApi.lineage.upsertEdge.mockImplementation(async (req: { id?: string; from: string; to: string; label?: string }) => ({
      ok: true,
      data: { ...edge(req.id ?? 'e-x', req.from, req.to), label: req.label ?? '' }
    }))
    enqueueEdge(materializeEdgeInput(useLineageStore.getState().edges[0]!, { label: '新说明' }))
    await state().save()
    await settle()
    expect(stubApi.lineage.upsertEdge).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e-man1', from: 'P1', to: 'B', label: '新说明' })
    )
    expect(state().edges[0]!.label).toBe('新说明') // 回填（服务器行覆盖乐观行）
    expect(state().edges).toHaveLength(1) // 更新非新建
  })

  it('edge-label 动作同物化纪律（全载荷含 via/双锚——materializeEdgeInput 单源）', () => {
    useLineageStore.setState({ edges: [edge('e1', 'A', 'B', { toAnchor: { side: 'top', slot: 0 } })] })
    const input = materializeEdgeInput(useLineageStore.getState().edges[0]!, { label: '新名' }) as unknown as Record<string, unknown>
    expect(input.label).toBe('新名')
    expect(input.fromAnchor).toBeNull()
    expect(input.toAnchor).toEqual({ side: 'top', slot: 0 })
  })
})

describe('F-VISFB-66·drawEdge 单径必携双锚（单元二签名重写——查重单点结果枚举）', () => {
  it('drawEdge 课题链路由：构造层物化 id 捕获一次、接纳终结、零旧写（同 ID 捕获与落库契约=w9-edge-isolation 真桥件）', () => {
    const r = state().drawEdge('A', 'B', {
      dashed: false,
      color: '#1e3a8a',
      label: '主线',
      fromAnchor: { side: 'bottom', slot: 1 },
      toAnchor: { side: 'top', slot: 1 }
    })
    expect(r.ok).toBe(true)
    expect(state().queue).toHaveLength(0) // 零旧写（不排 B8 队列）
    expect(state().undoStack).toHaveLength(0) // 零 B8 入栈
  })

  it('查重单点：同对再画=结果枚举 duplicate+零入队零 dirty 增量（toast 由调用面承载）', () => {
    useLineageStore.setState({ edges: [edge('e-old', 'B', 'A')] })
    const r = state().drawEdge('A', 'B', {
      dashed: false,
      color: '#1e3a8a',
      label: '',
      fromAnchor: { side: 'bottom', slot: 1 },
      toAnchor: { side: 'top', slot: 1 }
    })
    expect(r).toEqual({ ok: false, reason: 'duplicate' })
    expect(state().queue).toHaveLength(0)
    expect(useLineageStore.getState().edges).toHaveLength(1)
  })

  it('换端动作物化（R3）：被抓端新锚+固定端保持现值（legacy NULL 边仍 NULL）+via 恒 null 清（[W12-E2 02c] B8 物化单源契约保留面）', () => {
    useLineageStore.setState({
      edges: [edge('e1', 'A', 'B', { via: [{ x: 5, y: 5 }] })]
    })
    const input = materializeEdgeInput(useLineageStore.getState().edges[0]!, {
      fromNode: 'C',
      toNode: 'B',
      via: null,
      fromAnchor: { side: 'top', slot: 2 }
    }) as unknown as Record<string, unknown>
    expect(input.fromNode).toBe('C')
    expect(input.toNode).toBe('B')
    expect(input.via).toBeNull()
    expect(input.fromAnchor).toEqual({ side: 'top', slot: 2 }) // 被抓端新锚
    expect(input.toAnchor).toBeNull() // 固定端保持现值（未钉定=NULL 派生）
  })

  it('换端物化：固定端已钉定→保持（R3：物化另端现值——null/?? 二义消除）', () => {
    useLineageStore.setState({
      edges: [edge('e1', 'A', 'B', { toAnchor: { side: 'left', slot: 1 }, via: [{ x: 5, y: 5 }] })]
    })
    const input = materializeEdgeInput(useLineageStore.getState().edges[0]!, {
      fromNode: 'C',
      toNode: 'B',
      via: null,
      fromAnchor: { side: 'bottom', slot: 0 }
    }) as unknown as Record<string, unknown>
    expect(input.fromAnchor).toEqual({ side: 'bottom', slot: 0 })
    expect(input.toAnchor).toEqual({ side: 'left', slot: 1 }) // 固定端钉定保持
    expect(input.via).toBeNull()
  })

  it('换端动作被抓端新锚落库（flush 载荷直证——[W12-E2 02c] 低层铺队；真桥手势面=w9-edge-isolation）', async () => {
    useLineageStore.setState({ edges: [edge('e1', 'A', 'B')] })
    enqueueEdge(materializeEdgeInput(useLineageStore.getState().edges[0]!, { toNode: 'C', via: null, toAnchor: { side: 'top', slot: 1 } }))
    state().save()
    await settle()
    const payload = stubApi.lineage.upsertEdge.mock.calls[0]![0] as Record<string, unknown>
    expect(payload.to).toBe('C')
    expect(payload.toAnchor).toEqual({ side: 'top', slot: 1 })
    expect(payload.via).toBeNull()
  })

  it('reconnectEdge 自环/查重结果枚举沿承（end 形）', () => {
    useLineageStore.setState({ edges: [edge('e1', 'A', 'B'), edge('e2', 'C', 'B')] })
    expect(
      state().reconnectEdge('e1', { end: 'from', from: 'B', to: 'B', anchor: { side: 'top', slot: 0 } })
    ).toEqual({ ok: false, reason: 'self-loop' })
    expect(
      state().reconnectEdge('e1', { end: 'from', from: 'C', to: 'B', anchor: { side: 'top', slot: 0 } })
    ).toEqual({ ok: false, reason: 'duplicate' })
    expect(state().queue).toHaveLength(0)
  })

  it('busy 假成功消除（R6）：saving 窗 drawEdge/reconnectEdge 返回 reason:busy（非假成功）', () => {
    useLineageStore.setState({ edges: [edge('e1', 'A', 'B')], flushing: true })
    const d = state().drawEdge('A', 'C', {
      dashed: false,
      color: '#1e3a8a',
      label: '',
      fromAnchor: { side: 'bottom', slot: 1 },
      toAnchor: { side: 'top', slot: 1 }
    })
    expect(d).toEqual({ ok: false, reason: 'busy' })
    expect(state().queue).toHaveLength(0) // 不入队
    const r = state().reconnectEdge('e1', { end: 'from', from: 'C', to: 'B', anchor: { side: 'top', slot: 0 } })
    expect(r).toEqual({ ok: false, reason: 'busy' })
    expect(state().undoStack).toHaveLength(0) // 不入撤销栈
  })

  it('新边载荷 via:null 显式（R23——INV-151「含 via」措辞对齐；[W12-E2 02c] B8 物化单源契约保留面）', () => {
    const input = materializeEdgeInput(edge('e-new', 'A', 'B'), {}) as unknown as Record<string, unknown>
    expect(input.via).toBeNull()
    expect(input.fromAnchor).toBeNull()
    expect(input.toAnchor).toBeNull()
  })

})

describe('F-VISFB-66·[定点修 W-01-r4] undo 快照五元组原值直断言（store 级——非渲染投影）', () => {
  it('undo 后 edges[0] 全字段=编辑前原值（from/to/双锚钉定与 NULL 之别/via 内容）+redo 重放', async () => {
    const state = useLineageStore.getState()
    const via0 = [{ x: 10, y: 20 }, { x: 10, y: 30 }]
    const e0 = edge('e5', 'A', 'B', {
      fromAnchor: { side: 'bottom', slot: 1 },
      toAnchor: undefined,
      via: via0
    })
    useLineageStore.setState({
      nodes: [node('A'), node('B')],
      edges: [e0],
      lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'],
      status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null,
      queue: [], flushing: false, undoStack: [], redoStack: [], folderId: '__main__'
    })
    // 编辑：换端（from 抓端换 C 卡顶中锚——双锚/via 全变）→undo→原值逐字段回归
    // [W12-E2 02c] 低层单元铺态（换端命令已路由课题链——B8 历史恢复面经保留的
    // editUnit+enqueue 铺真实单元）
    useLineageStore.setState({ nodes: [node('A'), node('B'), node('C')], edges: [e0] })
    const lane = lineageRegistry.ensure('__main__').lane
    const opened = lane.editUnit('reconnectEdge', (u) => {
      u.watchEdge('e5')
      lane.enqueue({ kind: 'upsert-edge', input: materializeEdgeInput(useLineageStore.getState().edges[0]!, { fromNode: 'C', toNode: 'B', via: null, fromAnchor: { side: 'top', slot: 1 } }) })
    })
    expect(opened).toBe(true)
    expect(useLineageStore.getState().edges[0]!.via).toBeUndefined()
    await useLineageStore.getState().undo()
    expect(useLineageStore.getState().edges[0]).toEqual(e0)
    // redo=restore 共用快照语义——重放同组恒等（换端态）
    await useLineageStore.getState().redo()
    const eRc = useLineageStore.getState().edges[0]!
    expect(eRc.fromNode).toBe('C')
    expect(eRc.fromAnchor).toEqual({ side: 'top', slot: 1 })
    expect(eRc.toAnchor).toBeUndefined()
    expect(eRc.via).toBeUndefined()
    void state
  })
})
