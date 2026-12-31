// @vitest-environment jsdom
/**
 * [B4 L1 / 设计稿 §5.1/§5.2/§12.2] B8 编辑命令的 changes 构造矩阵（保留面）——
 * lineage-history-commands（纯函数）+store 接线（recorder→changes）逐行锁定。
 * [batch7] 八命令矩阵格（drawEdge/label/style/via/reconnect/names/removeNode/
 * removeEdge——#3-#10）与 store 接线再锚格拆件迁桥世界：lineage/lineage-topic-
 * write-payload.test.ts（课题链唯一路由——B8 recorder 零历史项，前提退役；载荷
 * 直证配方）。本件保留：moveNode/applyObstacleReroute（B8 图事务保留面）、悬浮
 * 笔记三命令（null 语境=B8 低层直测面）、纯函数（buildChanges/entityDelta/
 * pushHistory/reanchorHistory——恢复重放与保留命令仍消费）。
 * 覆盖：保留命令各 entry.changes 的 before/after；复合删节点顺序（B8 纯函数面
 * removeNodeWatches）；no-op 不入栈不清 redo；星标不入历史；深度 10；写回显
 * 再锚纯函数面（reanchorHistory 直测）。
 * always-active 裸 describe。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../../utils/api-client-mock'
import { echoHistoryUnit } from '../../../utils/lineage-history-stub'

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
    historyUnit: vi.fn(),
    setStarred: vi.fn()
  },
  papers: { setStarred: vi.fn() }
})

import {
  buildChanges,
  entityDelta,
  frameViaClearEdges,
  namesDelta,
  pushHistory,
  reanchorHistory,
  removeNodeWatches
} from '../../../../src/renderer/features/lineage/lineage-history-commands'
import { useLineageStore } from '../../../../src/renderer/features/lineage/lineage.store'
import { LINE_TYPE_COLORS, type FloatingNote, type LineageEdge, type LineageNode } from '../../../../src/shared/models/lineage'
import type { LineageEntityDelta } from '../../../../src/shared/ipc/lineage-history.schemas'

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2020,
    x: 0,
    y: 0,
    month: 5,
    slot: 0,
    folderId: '__main__',
    createdAt: 't0',
    updatedAt: 't0',
    ...patch
  }
}
function edge(id: string, from: string, to: string, patch: Partial<LineageEdge> = {}): LineageEdge {
  return { id, fromNode: from, toNode: to, label: '', dashed: false, color: LINE_TYPE_COLORS[0], createdAt: 't0', updatedAt: 't0', ...patch }
}
const note = (id: string, patch: Partial<FloatingNote> = {}): FloatingNote => ({
  id, folderId: '__main__', x: 1, y: 2, content: 'c', createdAt: 't0', updatedAt: 't0', ...patch
})
const VIA = [{ x: 76, y: 120 }, { x: 90, y: 130 }]

const state = () => useLineageStore.getState()
const lastEntry = () => state().undoStack[state().undoStack.length - 1]!
/** 窄化取值（断言失败即抛——测试面严格空检查） */
const firstChange = () => {
  const d = lastEntry().changes[0]
  if (d === undefined) throw new Error('changes[0] 缺席')
  return d
}
const changeAt = (entry: { changes: LineageEntityDelta[] }, i: number): LineageEntityDelta => {
  const d = entry.changes[i]
  if (d === undefined) throw new Error(`changes[${String(i)}] 缺席`)
  return d
}
/** 语义比较：排除 updatedAt 与派生 isStarred（§5.1 指纹口径） */
function semantic(e: unknown): unknown {
  if (e === null || typeof e !== 'object') return e
  const { updatedAt: _u, isStarred: _s, ...rest } = e as Record<string, unknown>
  void _u
  void _s
  return JSON.parse(JSON.stringify(rest)) // 剥 undefined 键（JSON 往返=跨进程载荷形态）
}

beforeEach(() => {
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset()
  stubApi.papers.setStarred.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
    ({ ok: true, data: { ...node(String(req.id)), ...req, updatedAt: 'server' } as LineageNode })
  )
  stubApi.lineage.removeNode.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.upsertEdge.mockImplementation(async (req: { id?: string; from: string; to: string }) => {
    const cur = state().edges.find((e) => e.id === req.id)
    return { ok: true, data: cur ? { ...cur, createdAt: 'server-created', updatedAt: 'server' } : edge(req.id ?? 'x', req.from, req.to, { createdAt: 'server-created' }) }
  })
  stubApi.lineage.removeEdge.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.upsertLineTypes.mockImplementation(async (req: { names: string[] }) => ({ ok: true, data: [...req.names] }))
  stubApi.lineage.upsertFloatingNote.mockImplementation(async (req: { id?: string }) => {
    const cur = state().floatingNotes.find((n) => n.id === req.id)
    return { ok: true, data: cur ? { ...cur, createdAt: 'server-created', updatedAt: 'server' } : note(req.id ?? 'x', { createdAt: 'server-created' }) }
  })
  stubApi.lineage.removeFloatingNote.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
  useLineageStore.setState({
    nodes: [],
    edges: [],
    floatingNotes: [],
    lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'],
    status: 'ready',
    error: null,
    folderId: '__main__',
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    inflight: null,
    needsReload: false,
    undoStack: [],
    redoStack: [],
    unfinalized: false,
    editRevision: 0
  })
})

describe('§5.2 矩阵——13 命令的 changes（redo 顺序；undo 逆序写 before）', () => {
  it('#1 moveNode：该节点 N→N′（仅 x/y 改变——其余字段同值）', () => {
    useLineageStore.setState({ nodes: [node('A', { x: 3, y: 4 })] })
    state().moveNode('A', 30, 40)
    const e = lastEntry()
    expect(e.command).toBe('moveNode')
    expect(e.folderId).toBe('__main__')
    expect(e.changes).toHaveLength(1)
    const d = e.changes[0]!
    expect(d.kind).toBe('node')
    expect(d.kind === 'node' && semantic(d.before)).toEqual(semantic(node('A', { x: 3, y: 4 })))
    expect(d.kind === 'node' && semantic(d.after)).toEqual(semantic(node('A', { x: 30, y: 40 })))
  })

  it('#2 applyObstacleReroute：月组全部传入节点（slot 全序）+被清 via 的变化帧边（via=null）——一次拖放=一项', () => {
    useLineageStore.setState({
      nodes: [node('A', { slot: 0 }), node('B', { slot: 1 }), node('C', { slot: 2 })],
      edges: [edge('eAB', 'A', 'B', { via: VIA }), edge('eBC', 'B', 'C')]
    })
    state().applyObstacleReroute(['C', 'A', 'B'])
    const e = lastEntry()
    expect(e.command).toBe('applyObstacleReroute')
    expect(state().undoStack).toHaveLength(1)
    expect(e.changes.map((d) => (d.kind === 'edge' ? `edge:${d.id}` : d.kind === 'node' ? `node:${d.id}` : d.kind))).toEqual([
      'node:C', 'node:A', 'node:B', // 传入序=槽位序（各 N→N'）
      'edge:eAB' // 变化帧 manual 边 via 清除（E→E'，via=null）；eBC 自动边无 via 可清=不入 changes
    ])
    const slots = e.changes.flatMap((d) => (d.kind === 'node' ? [[d.id, d.kind === 'node' && d.before !== null ? d.before.slot : null, d.after !== null ? d.after.slot : null] as const] : []))
    expect(slots).toEqual([
      ['C', 2, 0],
      ['A', 0, 1],
      ['B', 1, 2]
    ])
    const viaDelta = e.changes.find((d) => d.kind === 'edge')
    if (viaDelta === undefined || viaDelta.kind !== 'edge') throw new Error('via delta 缺席')
    expect(viaDelta.kind === 'edge' && viaDelta.before !== null && viaDelta.before.via).toEqual(VIA)
    expect(viaDelta.kind === 'edge' && viaDelta.after !== null && viaDelta.after.via).toBeUndefined()
  })

  // [batch7] 矩阵 #3-#10（八课题链命令格）拆件迁桥世界：lineage/lineage-topic-
  // write-payload.test.ts（载荷直证配方——本件 B8 recorder 观察点前提退役）
  it('#11 addFloatingNote：新笔记 null→F′（本地 id 即持久 id）', () => {
    state().addFloatingNote(5, 6, '新笔记')
    const d = firstChange()
    const created = state().floatingNotes[0]!
    expect(lastEntry().command).toBe('addFloatingNote')
    expect(d.kind).toBe('floating-note')
    expect(d.kind === 'floating-note' && d.id).toBe(created.id)
    expect(d.kind === 'floating-note' && d.before).toBeNull()
    expect(d.kind === 'floating-note' && semantic(d.after)).toEqual(semantic(created))
    expect(created).toMatchObject({ folderId: '__main__', x: 5, y: 6, content: '新笔记' })
  })

  it('#12 updateFloatingNote：该笔记 F→F′（全载荷）；空 patch 仍无历史项', () => {
    const before = note('fn-1', { content: '前' })
    useLineageStore.setState({ floatingNotes: [before] })
    state().updateFloatingNote('fn-1', {})
    expect(state().undoStack).toHaveLength(0) // 空 patch=无编辑语义
    state().updateFloatingNote('fn-1', { content: '后', x: 9 })
    const d = firstChange()
    expect(lastEntry().command).toBe('updateFloatingNote')
    expect(d.kind === 'floating-note' && semantic(d.before)).toEqual(semantic(before))
    expect(d.kind === 'floating-note' && semantic(d.after)).toEqual(semantic(note('fn-1', { content: '后', x: 9 })))
  })

  it('#13 removeFloatingNote：该笔记 F→null', () => {
    useLineageStore.setState({ floatingNotes: [note('fn-1')] })
    state().removeFloatingNote('fn-1')
    const d = firstChange()
    expect(lastEntry().command).toBe('removeFloatingNote')
    expect(d.kind === 'floating-note' && semantic(d.before)).toEqual(semantic(note('fn-1')))
    expect(d.kind === 'floating-note' && d.after).toBeNull()
  })
})

describe('no-op 与星标（非撤销维度）', () => {
  it('语义 no-op（仅 updatedAt/派生 isStarred 差异）不产生 delta', () => {
    const base = node('A')
    expect(entityDelta({ kind: 'node', id: 'A' }, base, { ...base, updatedAt: '2999-01-01T00:00:00.000Z', isStarred: true })).toBeNull()
    expect(entityDelta({ kind: 'node', id: 'A' }, null, undefined)).toBeNull() // 退化：双缺席
    expect(entityDelta({ kind: 'node', id: 'A' }, base, { ...base, x: 1 })).not.toBeNull()
    expect(namesDelta(['a', 'b'], ['a', 'b'])).toBeNull()
  })

  it('同值 moveNode/不存在的节点 removeNode：不入栈、不清 redo、不入 history', async () => {
    useLineageStore.setState({ nodes: [node('A', { x: 5, y: 5 })] })
    state().moveNode('A', 1, 1)
    await state().undo() // 产生 redo（栈顶=甲单元）
    expect(state().redoStack).toHaveLength(1)
    state().moveNode('A', 5, 5) // 同值移动（=undo 后现值 x5）=no-op
    expect(state().undoStack).toHaveLength(0)
    expect(state().redoStack).toHaveLength(1) // no-op 不清 redo（RR13 对称锚）
    expect(state().saveStatus).toBe('dirty') // 动作仍入队（沿承现行行为——落库由 flush 收口）
    useLineageStore.setState({ saveStatus: 'clean', queue: [] })
    state().removeNode('ghost') // 图中不存在的节点：零历史项
    expect(state().undoStack).toHaveLength(0)
    expect(state().redoStack).toHaveLength(1)
  })

  it('toggleNodeStar 不入历史（不 editUnit/不入队）；仅星标变化不构成 delta', async () => {
    useLineageStore.setState({ nodes: [node('A', { isStarred: false })] })
    await state().toggleNodeStar({ id: 'A', paperId: 'paper-A', isStarred: false })
    expect(state().nodes[0]?.isStarred).toBe(true)
    expect(state().undoStack).toHaveLength(0)
    expect(state().redoStack).toHaveLength(0)
    expect(state().queue).toHaveLength(0)
    expect(state().saveStatus).toBe('clean')
    expect(state().unfinalized).toBe(false) // 星标=元数据写，不置 U
  })
})

describe('深度与纯函数', () => {
  it('深度 10：第 11 单元起丢最旧（pushHistory 截断+store 接线）', () => {
    useLineageStore.setState({ nodes: [node('A')] })
    for (let i = 1; i <= 11; i++) state().moveNode('A', i, i)
    expect(state().undoStack).toHaveLength(10)
    expect(state().undoStack[0]!.changes[0]).toMatchObject({ kind: 'node', id: 'A' }) // 栈底=第 2 单元（第 1 单元被截断）
    const first = changeAt(state().undoStack[0]!, 0)
    expect(first.kind === 'node' && first.before !== null && first.before.x).toBe(1)
  })

  it('removeNodeWatches/frameViaClearEdges：存留边（端点落帧且携 via）→相关边→节点；无 via 的边不入', () => {
    const nodes = [node('A'), node('B'), node('C'), node('D', { month: 9 })]
    const edges = [edge('eBC', 'B', 'C', { via: VIA }), edge('eAB', 'A', 'B'), edge('eAD', 'A', 'D'), edge('eBC2', 'B', 'C')]
    expect(removeNodeWatches(nodes, edges, 'A')).toEqual([
      { kind: 'edge', id: 'eBC' }, // 存留边（via 清）
      { kind: 'edge', id: 'eAB' }, // 相关边（同时端点落帧——只登记一次）
      { kind: 'edge', id: 'eAD' },
      { kind: 'node', id: 'A' }
    ])
    expect(frameViaClearEdges(edges, new Set(['B', 'C'])).map((e) => e.id)).toEqual(['eBC'])
    expect(frameViaClearEdges(edges, new Set())).toEqual([])
  })

  it('buildChanges：保持登记序；before 缺席且 read 返回 undefined（实体始终不在图中）=退化项剔除', () => {
    const a = node('A', { x: 1 })
    const changes = buildChanges(
      [
        { spec: { kind: 'node', id: 'A' }, before: a },
        { spec: { kind: 'edge', id: 'e1' }, before: null },
        { spec: { kind: 'line-type-names' }, before: ['a', 'b'] }
      ],
      (spec) =>
        spec.kind === 'node' ? { ...a, x: 2 } : spec.kind === 'edge' ? undefined : ['a', 'c']
    )
    expect(changes.map((d) => d.kind)).toEqual(['node', 'line-type-names']) // 退化 edge 项（双缺席）剔除
    expect(changeAt({ changes }, 1)).toEqual({ kind: 'line-type-names', before: ['a', 'b'], after: ['a', 'c'] })
  })

  it('pushHistory：上限截断丢最旧、保留入参不变', () => {
    const mk = (id: string) => ({ id, folderId: 'f', command: 'moveNode' as const, changes: [] })
    const stack = [mk('1'), mk('2'), mk('3')]
    const next = pushHistory(stack, mk('4'), 3)
    expect(next.map((e) => e.id)).toEqual(['2', '3', '4'])
    expect(stack.map((e) => e.id)).toEqual(['1', '2', '3']) // 入参不变
  })

  it('reanchorHistory：会话内新建实体的 createdAt 以服务器为准（同 id 全部历史实体同步）；after 语义相等取服务器 updatedAt', () => {
    const local = edge('e1', 'A', 'B', { createdAt: 'local-now', updatedAt: 'local-now' })
    const server = edge('e1', 'A', 'B', { createdAt: 'server-created', updatedAt: 'server' })
    const entry = { id: 'u1', folderId: '__main__', command: 'drawEdge' as const, changes: [{ kind: 'edge' as const, id: 'e1', before: null, after: local }] }
    const entry2 = { id: 'u2', folderId: '__main__', command: 'editManualEdgeLabel' as const, changes: [{ kind: 'edge' as const, id: 'e1', before: local, after: { ...local, label: 'x' } }] }
    const next = reanchorHistory({ undoStack: [entry, entry2], redoStack: [] }, { kind: 'edge', id: 'e1', server })
    const c1 = changeAt(next.undoStack[0]!, 0)
    const c2 = changeAt(next.undoStack[1]!, 0)
    expect(c1.kind === 'edge' && c1.after).toEqual(server) // after 语义相等→整体取服务器时戳
    expect(c2.kind === 'edge' && c2.before).toMatchObject({ createdAt: 'server-created', updatedAt: 'local-now' }) // before 仅同步 createdAt
    expect(c2.kind === 'edge' && c2.after).toMatchObject({ createdAt: 'server-created', label: 'x' }) // after≠服务器行→仅 createdAt
    // 入参不变
    expect(entry.changes[0]).toMatchObject({ after: { createdAt: 'local-now' } })
  })

  it('reanchorHistory：色行名——服务端归一（trim/空名→待命名）后的回显按同规则再锚 after；全等=no-op 不变引用', () => {
    const entry = { id: 'u1', folderId: '__main__', command: 'saveLineTypeNames' as const, changes: [{ kind: 'line-type-names' as const, before: ['a', 'b'], after: ['  主线 ', ''] }] }
    const next = reanchorHistory({ undoStack: [entry], redoStack: [] }, { kind: 'line-type-names', names: ['主线', '待命名'] })
    const d = changeAt(next.undoStack[0]!, 0)
    expect(d.kind === 'line-type-names' && d.after).toEqual(['主线', '待命名'])
    const same = reanchorHistory({ undoStack: [entry], redoStack: [] }, { kind: 'line-type-names', names: ['别的', '值'] })
    expect(same.undoStack[0]).toBe(entry) // 不匹配=引用不变
  })

  // [batch7] store 接线再锚格拆件迁桥世界（lineage-topic-write-payload.test.ts 落库回显端态格）
})
