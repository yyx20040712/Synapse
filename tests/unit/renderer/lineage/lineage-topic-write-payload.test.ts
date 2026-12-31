// @vitest-environment jsdom
/**
 * [B4 L1 §5.2 矩阵→课题链换轨（batch7）] 十写命令的载荷直证——自
 * lineage-history-commands.test.ts 拆件（glob 漏网件；主控续批 7 配方=命令载荷直证）。
 * [W12-E2 02c] 八命令（draw/label/style/via/reconnect/names/removeNode/removeEdge）
 * 唯一路由=课题链（无桥=拒绝零写）——B8 recorder changes 矩阵前提退役；本件按桥世界
 * 载荷直证逐行锁定：冻结 forward 载荷（意图 kind+业务字段+expected 冻结行）＋提交
 * 落库实读（dbEdge/dbNamesMeta）＋undo/redo 端态（runKeyboard——W8 键盘口）。
 * 拆件缘由：原矩阵格断言 B8 undoStack entry（lastEntry().changes）——课题链下零 B8
 * 历史项，观察点换轨见各格注。always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../../utils/api-client-mock'

const stubApi = makeApiStub({ lineage: { graph: vi.fn() } })

import {
  FOLDER,
  dbEdge,
  dbNamesMeta,
  forwardSubmits,
  bypassSql,
  runKeyboard,
  seedEdgeExact,
  seedShownNodes,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from '../w9-edge-scope-fixture'
import { LINE_TYPE_COLORS } from '../../../../src/shared/models/lineage'
import type { LineageEdgeState } from '../../../../src/shared/history/lineage-edge-contract'

void stubApi

const C0 = LINE_TYPE_COLORS[0]!
const C1 = LINE_TYPE_COLORS[1]!
const C2 = LINE_TYPE_COLORS[2]!
// [batch7] via 正交不变量①（via 相邻路点须横平竖直——topic 结算经真 service 单边
// 守卫；原 B8 世界 VIA 斜段走 api 桩无守卫，课题链下斜段前提不可入库）
const VIA = [{ x: 76, y: 120 }, { x: 76, y: 130 }]
const ANCHOR = { side: 'bottom' as const, slot: 1 as const }
const state = () => useLineageStore.getState()

import { useLineageStore } from '../../../../src/renderer/features/lineage/lineage.store'

/** 课题链航段结算排水（提交派发→协调器落库→回执应用——微任务级联） */
const settle = async (turns = 24): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}
/** 载荷窄化（断言失败即抛——测试面严格空检查；倒数第 i 笔 forward 提交记录） */
const fwd = (i = 1): { command: string; forward: unknown } => {
  const arr = forwardSubmits()
  const f = arr[arr.length - i]
  if (f === undefined || f.command === undefined) throw new Error(`倒数第 ${String(i)} 笔 forward 缺席`)
  return f as { command: string; forward: unknown }
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  show()
})

afterEach(() => {
  teardownEdgeScope()
})

describe('§5.2 矩阵·课题链载荷直证（八命令——冻结 forward＋落库实读）', () => {
  it('#3 drawEdge：意图载荷=双锚/视觉/渲染器自定 id；undo 恢复缺席、redo 恢复原 id', async () => {
    seedShownNodes(['A', 'B'])
    const r = state().drawEdge('A', 'B', { dashed: true, color: C2, label: '主线', fromAnchor: ANCHOR, toAnchor: { side: 'top', slot: 0 } })
    expect(r.ok).toBe(true)
    await settle()
    const f = fwd()
    expect(f.command).toBe('edge-draw')
    // 载荷直证（B8 changes before:null→after 面的换轨：edge-draw 语义=期望缺席后建立——
    // id 在 renderer 创建时确定=载荷 edgeId 与命令返回同一 UUID）
    expect(f.forward).toMatchObject({
      kind: 'edge-draw', edgeId: r.ok ? r.id : '', fromNode: 'A', toNode: 'B',
      dashed: true, color: C2, label: '主线', fromAnchor: ANCHOR, toAnchor: { side: 'top', slot: 0 }
    })
    expect(dbEdge(r.ok ? r.id : '')).not.toBeNull() // 提交落库
    expect(await runKeyboard('undo')).toBe(true)
    expect(dbEdge(r.ok ? r.id : '')).toBeNull() // 撤销=该边缺席
    expect(await runKeyboard('redo')).toBe(true)
    const restored = dbEdge(r.ok ? r.id : '')
    expect(restored).not.toBeNull()
    expect(restored).toMatchObject({ fromNode: 'A', toNode: 'B', fromAnchor: ANCHOR, toAnchor: { side: 'top', slot: 0 }, dashed: true, label: '主线' }) // redo 恢复原 id/端点/视觉/双锚
  })

  it('#4 editManualEdgeLabel：载荷携 expected 冻结行（仅 label 变）＋落库 after', async () => {
    seedShownNodes(['A', 'B'])
    seedEdgeExact('e1', 'A', 'B', '旧', VIA, { fromAnchor: ANCHOR, dashed: true })
    show()
    state().editManualEdgeLabel('e1', '新')
    await settle()
    const f = fwd()
    expect(f.command).toBe('edge-label')
    const expected = (f.forward as { expected: LineageEdgeState }).expected
    expect(expected).toMatchObject({ id: 'e1', label: '旧', via: VIA, fromAnchor: ANCHOR, dashed: true }) // before=E 冻结
    expect(dbEdge('e1')).toMatchObject({ label: '新', via: VIA, fromAnchor: ANCHOR, dashed: true }) // after=仅 label 变（其余保持）
  })

  it('#5 applyEdgeLineStyle：载荷 dashed/color 成对＋落库后 via/锚/label 保持', async () => {
    seedShownNodes(['A', 'B'])
    seedEdgeExact('e1', 'A', 'B', 'L', VIA, { fromAnchor: ANCHOR })
    show()
    state().applyEdgeLineStyle('e1', true, C1)
    await settle()
    const f = fwd()
    expect(f.command).toBe('edge-style')
    expect(f.forward).toMatchObject({ kind: 'edge-style', edgeId: 'e1', dashed: true, color: C1 })
    const expected = (f.forward as { expected: LineageEdgeState }).expected
    expect(expected).toMatchObject({ id: 'e1', dashed: false, color: C0 }) // before=E 冻结
    expect(dbEdge('e1')).toMatchObject({ dashed: true, color: C1, label: 'L', via: VIA, fromAnchor: ANCHOR }) // after=仅视觉变
  })

  it('#6 setEdgeVia：载荷显式 via=null 清除＋落库回自动路由', async () => {
    seedShownNodes(['A', 'B'])
    seedEdgeExact('e1', 'A', 'B', '线', VIA)
    show()
    state().setEdgeVia('e1', null)
    await settle()
    const f = fwd()
    expect(f.command).toBe('edge-via')
    expect(f.forward).toMatchObject({ kind: 'edge-via', edgeId: 'e1', via: null })
    const expected = (f.forward as { expected: LineageEdgeState }).expected
    expect(expected).toMatchObject({ id: 'e1', via: VIA }) // before=E 冻结（via 在场）
    expect(dbEdge('e1')?.via).toBeUndefined() // after.via=undefined（清除落库）
  })

  it('#7 reconnectEdge：载荷=end 导向（被抓端+新锚）＋落库=固定端锚保持/via 清', async () => {
    seedShownNodes(['A', 'B', 'C'])
    seedEdgeExact('e1', 'A', 'B', '线', VIA, { fromAnchor: ANCHOR, toAnchor: { side: 'left', slot: 2 } })
    show()
    const r = state().reconnectEdge('e1', { end: 'to', from: 'A', to: 'C', anchor: { side: 'top', slot: 1 } })
    expect(r.ok).toBe(true)
    await settle()
    const f = fwd()
    expect(f.command).toBe('edge-reconnect')
    expect(f.forward).toMatchObject({ kind: 'edge-reconnect', edgeId: 'e1', end: 'to', node: 'C', anchor: { side: 'top', slot: 1 } })
    const expected = (f.forward as { expected: LineageEdgeState }).expected
    expect(expected).toMatchObject({ id: 'e1', fromNode: 'A', toNode: 'B' }) // before=E 冻结
    // after（main 从实际行保持固定端——载荷无固定端字段，落库实读承载）
    expect(dbEdge('e1')).toMatchObject({ fromNode: 'A', toNode: 'C', fromAnchor: ANCHOR, toAnchor: { side: 'top', slot: 1 } })
    expect(dbEdge('e1')?.via).toBeUndefined() // 换端=清 via
  })

  it('#8 saveLineTypeNames：载荷携会话 folderId 与六行 names＋meta 落库', async () => {
    const names = ['主线', '副线', '对比', '支撑', '衍生', '否证']
    state().saveLineTypeNames(names)
    await settle()
    const f = fwd()
    expect(f.command).toBe('line-type-names')
    // 历史项绑定该 folderId 面（§5.4 签名链第 1 段）→载荷 folderId=冻结时会话 folder
    expect(f.forward).toMatchObject({ kind: 'line-type-names', folderId: FOLDER, names })
    expect(dbNamesMeta(FOLDER)).toEqual(names) // meta 落库
  })

  it('#9 removeNode（复合）：载荷=级联集合冻结（相关边/存留 via 边/帧）；落库=级联端态；undo 恢复原 id', async () => {
    seedShownNodes(['A', 'B', 'C', 'D'])
    bypassSql("UPDATE lineage_nodes SET month = 5 WHERE id IN ('A', 'B', 'C')")
    bypassSql("UPDATE lineage_nodes SET month = 9, slot = 0 WHERE id = 'D'")
    bypassSql("UPDATE lineage_nodes SET slot = 1 WHERE id = 'B'")
    bypassSql("UPDATE lineage_nodes SET slot = 2 WHERE id = 'C'")
    seedEdgeExact('eBC', 'B', 'C', '同帧存留', VIA)
    seedEdgeExact('eAB', 'A', 'B', '相关帧内', VIA)
    seedEdgeExact('eDA', 'D', 'A', '跨帧入边', undefined)
    seedEdgeExact('eDB', 'D', 'B', '跨帧直连', VIA)
    show()
    const before = snap().past.length
    state().removeNode('A')
    // 接纳段乐观级联（同步——与 B8 乐观面同语义）
    expect(state().nodes.map((n) => n.id)).toEqual(['B', 'C', 'D'])
    expect(state().edges.map((x) => x.id)).toEqual(['eBC', 'eDB'])
    expect(state().edges.every((x) => x.via === undefined)).toBe(true)
    await settle()
    expect(forwardSubmits().map((x) => x.command)).toEqual(['remove-node']) // 恰一复合单元
    const f = fwd()
    expect(f.command).toBe('remove-node')
    const p = f.forward as { kind: string; nodeId: string; frame: { year: number; month: number | null }; expectedCascadeEdges: Array<{ id: string }>; expectedSurvivingViaEdges: Array<{ id: string }> }
    expect(p.kind).toBe('remove-node')
    expect(p.nodeId).toBe('A')
    expect(p.frame).toEqual({ year: 2026, month: 5 }) // 被删节点帧冻结（seedFrameNode year=2026）
    // 级联集合直证（B8 changes 数组序面随 B8 撤销栈退役——集合内容=同一单源 removeNodeCascadeSets）
    expect(p.expectedSurvivingViaEdges.map((e) => e.id).sort()).toEqual(['eBC', 'eDB'])
    expect(p.expectedCascadeEdges.map((e) => e.id).sort()).toEqual(['eAB', 'eDA'])
    // 落库端态
    expect(dbEdge('eAB')).toBeNull()
    expect(dbEdge('eDA')).toBeNull()
    expect(dbEdge('eBC')?.via).toBeUndefined()
    expect(dbEdge('eDB')?.via).toBeUndefined()
    expect(snap().past.length).toBe(before + 1)
    // undo 恢复原 id 与相关边与存留边 via（W8 键盘逆向）
    expect(await runKeyboard('undo')).toBe(true)
    expect(dbEdge('eAB')).not.toBeNull() // 相关边原 id 恢复
    expect(dbEdge('eDA')).not.toBeNull()
    expect(dbEdge('eDA')?.label).toBe('跨帧入边')
    expect(dbEdge('eBC')?.via).toEqual(VIA) // 存留边原 via 恢复
    expect(dbEdge('eDB')?.via).toEqual(VIA)
  })

  it('#10 removeEdge：载荷携 expected 冻结行（E→null）＋落库删除', async () => {
    seedShownNodes(['A', 'B'])
    seedEdgeExact('e1', 'A', 'B', '线', VIA)
    show()
    state().removeEdge('e1')
    await settle()
    const f = fwd()
    expect(f.command).toBe('edge-delete')
    const expected = (f.forward as { expected: LineageEdgeState }).expected
    expect(expected).toMatchObject({ id: 'e1', via: VIA }) // before=E 冻结
    expect(dbEdge('e1')).toBeNull() // after=null（删除落库）
  })
})

describe('落库回显端态（store 接线格换轨——createdAt 以服务器为准）', () => {
  it('会话内新建实体回执行=服务器时戳（store 行与库行一致）；undo 后 redo 恢复原 id', async () => {
    seedShownNodes(['A', 'B'])
    const r = state().drawEdge('A', 'B', { dashed: false, color: C0, label: '', fromAnchor: ANCHOR, toAnchor: ANCHOR })
    const id = r.ok ? r.id : ''
    await settle()
    const dbRow = dbEdge(id)
    expect(dbRow).not.toBeNull()
    expect(dbRow?.createdAt).not.toBe('t0') // 服务器时戳（非渲染器乐观值）
    // 回执应用后 store 行=库行（同一服务器行——投影单源）
    expect(state().edges.find((x) => x.id === id)?.createdAt).toBe(dbRow?.createdAt)
    expect(await runKeyboard('undo')).toBe(true)
    expect(dbEdge(id)).toBeNull()
    expect(await runKeyboard('redo')).toBe(true)
    expect(dbEdge(id)?.createdAt).toBe(dbRow?.createdAt) // redo 精确恢复原 id/createdAt
  })
})
