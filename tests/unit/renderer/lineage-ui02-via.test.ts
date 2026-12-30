/**
 * [UI02 专项验收 3 / 实施计划 7] 手调折点随落槽保留——rerouteSlotVia 几何正反例
 * + 落槽派生修复值与显示重算接通。需求=docs/design/
 * 2026-12-14_folder-workflow-requirements.md「按实际占槽寻路」：保留有效的手调
 * 折点，尽量只调整受影响的部分，不因同属一个月就清空其他线的折点；两端没动
 * 而原路径被新卡挡住也要避让。约束=INV-79（终门第三方集）、INV-119（锚-via 正交）。
 *
 * rerouteSlotVia(edge, before, after)：before/after=落槽前后实卡∪月标∪年份头
 * 场景（SlotScene，普通数组）；返回落槽后的 via 原值、修复值或 null（仅该线转
 * 自动）。净空预言机=routeEdge 单边复算——manual 分支同源（锚派生+finalizePath
 * 第三方集），不另写谓词；manual 终门障碍集=第三方集（源/目标卡豁免）；「成立」
 * =正交 ∧ 无折返 ∧ 终门净空。各例先核前提（原成立/落槽后原值失效），再断言结果。
 * 夹具=合成几何（卡 128×72），期望值手注于断言旁。always-active 裸 describe。
 */
import { describe, expect, it } from 'vitest'
import type { LineageEdgeState } from '../../../src/shared/history/lineage-edge-contract'
import type { SlotScene } from '../../../src/shared/history/lineage-slot-reroute-contract'
import type { LineageViaPoint } from '../../../src/shared/models/lineage'
import { rerouteSlotVia } from '../../../src/shared/lineage/slot-via'
import {
  planRerun, routeAll, routeEdge,
  type EdgeGeomInput, type LayoutSnapshot, type MonthFrame, type Pt, type RoutedPath
} from '../../../src/renderer/features/lineage/lineage-routing'

type Card = SlotScene['cards'][number]

const card = (id: string, x: number, y: number): Card => ({ id, x, y, w: 128, h: 72 })
const scene = (cards: Card[], extra: Partial<Pick<SlotScene, 'labels' | 'yearHeads'>> = {}): SlotScene => ({
  cards, labels: [], yearHeads: [], frames: [{ x: -1.6, y: 0, w: 620, h: 520 }], contentH: 540, ...extra
})
const edgeOf = (id: string, from: string, to: string, via: ReadonlyArray<Pt>, extra: Partial<LineageEdgeState> = {}): LineageEdgeState => ({
  id, fromNode: from, toNode: to, label: '', dashed: false, color: '#000000',
  via: via.map((p) => ({ x: p.x, y: p.y })), fromAnchor: null, toAnchor: null, ...extra
})

/** manual 分支同源预言机：routeEdge 单边复算（锚派生/终门与 routeOne 同体；
 *  frames 空表——manual 边只走 finalizePath，不消费车道面） */
const project = (e: LineageEdgeState, via: ReadonlyArray<Pt>, s: SlotScene): RoutedPath =>
  routeEdge(
    {
      edgeId: e.id, sourceId: e.fromNode, targetId: e.toNode,
      via: via.map((p) => ({ x: p.x, y: p.y })),
      fromAnchor: e.fromAnchor ?? undefined, toAnchor: e.toAnchor ?? undefined
    },
    {
      cards: new Map<string, Card>(s.cards.map((c) => [c.id, c])),
      cardFrame: new Map(), labels: s.labels, yearHeads: s.yearHeads, frames: [], contentW: 0, contentH: 0
    }
  )
const isBlocked = (e: LineageEdgeState, via: ReadonlyArray<Pt>, s: SlotScene): boolean => project(e, via, s).clearance === 'blocked'
const isOrthogonal = (pts: ReadonlyArray<Pt>): boolean => pts.slice(1).every((p, i) => p.x === pts[i]!.x || p.y === pts[i]!.y)
/** manual 终门障碍集=第三方集（源/目标卡豁免）：斜段与折返穿回源卡终门不拦，由 rerouteSlotVia 承担 */
const holds = (e: LineageEdgeState, via: ReadonlyArray<Pt>, s: SlotScene): boolean => {
  const path = project(e, via, s)
  const pts = path.pts
  const reversal = pts.slice(2).some((c, i) => {
    const a = pts[i]!
    const b = pts[i + 1]!
    return (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0
  })
  return path.clearance !== 'blocked' && isOrthogonal(pts) && !reversal
}

/** 完整快照（含帧——自动边分配面）；月标=骑帧顶线的 20px 胶囊（top:−10） */
const frameOf = (key: string, y: number, h: number): MonthFrame => ({ x: -1.6, y, w: 620, h, year: null, frameKey: key })
const snapOf = (groups: ReadonlyArray<{ f: MonthFrame; cards: Card[] }>, contentH: number): LayoutSnapshot => ({
  cards: new Map<string, Card>(groups.flatMap((g) => g.cards.map((c) => [c.id, c] as const))),
  cardFrame: new Map<string, string | null>(groups.flatMap((g) => g.cards.map((c) => [c.id, g.f.frameKey] as const))),
  labels: groups.map((g) => ({ x: 12, y: g.f.y - 10, w: 100, h: 20 })),
  frames: groups.map((g) => g.f),
  yearHeads: [], contentW: 620, contentH
})
const sceneOf = (s: LayoutSnapshot): SlotScene => ({
  frames: [...s.frames], contentH: s.contentH,
  cards: [...s.cards].map(([id, r]) => ({ id, x: r.x, y: r.y, w: r.w, h: r.h })),
  labels: s.labels.map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.h })),
  yearHeads: s.yearHeads.map((y) => ({ x: y.x, y: y.y, w: y.w, h: y.h }))
})
/** 前次运行面（prev 全图路径）→ 本次重算计划 */
const planShift = (
  prevSnap: LayoutSnapshot, nextSnap: LayoutSnapshot, inputs: EdgeGeomInput[]
): { prevPaths: RoutedPath[]; plan: ReturnType<typeof planRerun> } => {
  const prevPaths = routeAll(inputs, prevSnap)
  const plan = planRerun({ prev: { snap: prevSnap, inputs, paths: prevPaths, uiScale: 1 }, snap: nextSnap, inputs, uiScale: 1 })
  return { prevPaths, plan }
}
/** 修复值回灌显示链：仅换该边 via，经重算计划重投影 */
const replay = (
  prevSnap: LayoutSnapshot, nextSnap: LayoutSnapshot, inputs: EdgeGeomInput[], prevPaths: RoutedPath[],
  id: string, via: LineageViaPoint[]
): RoutedPath[] | null => {
  const next = inputs.map((e) => (e.edgeId === id ? { ...e, via } : e))
  // 与实际 useLineageRoutes 一致：复用上一批路径和旧输入，不重新造一组前态引用。
  const plan = planRerun({ prev: { snap: prevSnap, inputs, paths: prevPaths, uiScale: 1 }, snap: nextSnap, inputs: next, uiScale: 1 })
  return plan.mode === 'full' ? routeAll(next, nextSnap, undefined, plan.carried) : null
}

/** 基夹具：A(12,18)/B(12,238) 同列上下；手调线 e0=A→B，via=(76,160)——
 *  锚 A:底½=(76,90)、B:顶½=(76,238)，链为 x=76 竖线（原成立） */
const A = card('A', 12, 18)
const B = card('B', 12, 238)
const S0 = scene([A, B])
const VIA: Pt[] = [{ x: 76, y: 160 }]
const E0 = edgeOf('e0', 'A', 'B', VIA)

describe('UI02-7 rerouteSlotVia：手调折点随落槽保留（几何正反例）', () => {
  const keepCases: Array<[string, SlotScene]> = [
    ['布局不变', scene([A, B])],
    ['邻卡落入旁侧空槽不压线', scene([A, B, card('C', 140, 120)])]
  ]
  it.each(keepCases)('落槽后原路仍成立 → via 原值保留（%s）', (_label, after) => {
    expect(holds(E0, VIA, S0)).toBe(true)
    expect(holds(E0, VIA, after)).toBe(true)
    expect(rerouteSlotVia(E0, S0, after)).toEqual([{ x: 76, y: 160 }])
  })

  it('两端同量位移（整月下移一行）→ 相同平移保留全部折点，不保留折返的原值', () => {
    const after = scene([card('A', 12, 162), card('B', 12, 382)])
    expect(holds(E0, VIA, S0)).toBe(true)
    // 原值不动：拐点落到源卡上方 → 派生锚翻为顶½ (76,162)，首段 (76,162)→(76,160) 2px 折返后穿回源卡
    const raw = project(E0, VIA, after).pts
    expect(raw).toEqual([{ x: 76, y: 162 }, { x: 76, y: 160 }, { x: 76, y: 382 }])
    expect(isBlocked(E0, VIA, after)).toBe(false) // 终门不拦（源卡豁免）——折返由本函数承担
    expect(rerouteSlotVia(E0, S0, after)).toEqual([{ x: 76, y: 304 }]) // 两端锚各移 (0,+144)：(76,234)→(76,304)→(76,382)
  })

  const skewCases: Array<[string, Partial<LineageEdgeState>]> = [
    ['派生锚', {}],
    ['钉定锚', { fromAnchor: { side: 'bottom', slot: 1 } }]
  ]
  it.each(skewCases)('端点位移使首段斜向 → 局部正交修复并保留原拐点（%s）', (_label, extra) => {
    // 源卡同行换槽 A→(172,18)：派生锚改选左侧 (172,72)，钉定底½=(236,90)；首段到 (76,160) 均斜向
    const after = scene([card('A', 172, 18), B])
    const edge = { ...E0, ...extra }
    expect(holds(E0, VIA, S0)).toBe(true)
    const raw = project(edge, VIA, after).pts
    expect(raw[0]).toEqual(extra.fromAnchor === undefined ? { x: 172, y: 72 } : { x: 236, y: 90 })
    expect(isOrthogonal(raw)).toBe(false)
    expect(isBlocked(edge, VIA, after)).toBe(false) // 终门不拦斜段（钉定斜段压回源卡亦豁免）——正交性由本函数承担
    const fixed = rerouteSlotVia(edge, S0, after)
    expect(fixed).not.toBeNull()
    const pts = project(edge, fixed!, after).pts
    expect(holds(edge, fixed!, after)).toBe(true)
    expect(pts.slice(1, -1)).toContainEqual({ x: 76, y: 160 }) // 原拐点仍有效=保留
    if (extra.fromAnchor !== undefined) expect(pts[0]).toEqual({ x: 236, y: 90 }) // 钉定端不迁移
  })

  const hitCases: Array<[string, SlotScene]> = [
    ['实卡落入线穿过的空槽', scene([A, B, card('C', 12, 120)])],
    ['年月文字位移压线', scene([A, B], { yearHeads: [{ x: 40, y: 150, w: 80, h: 20 }] })]
  ]
  it.each(hitCases)('原路新碰%s → 仅该线局部修复绕开，不清空整线', (_label, after) => {
    expect(holds(E0, VIA, S0)).toBe(true)
    expect(holds(E0, VIA, after)).toBe(false)
    const fixed = rerouteSlotVia(E0, S0, after)
    expect(fixed).not.toBeNull()
    expect(holds(E0, fixed!, after)).toBe(true)
    expect(project(E0, fixed!, after).pts).not.toContainEqual({ x: 76, y: 160 }) // 被压的原拐点不可保留（保留必撞新障碍）
  })

  it('多点折线只动受影响部分：未被压的拐点原值保留', () => {
    // B(200,238)；链 (76,90)→(76,160)→(150,160)→(150,200)→(264,200)→B 顶½(264,238)
    const lower = card('B', 200, 238)
    const base = scene([A, lower])
    const via: Pt[] = [{ x: 76, y: 160 }, { x: 150, y: 160 }, { x: 150, y: 200 }, { x: 264, y: 200 }]
    const edge = edgeOf('e-z', 'A', 'B', via)
    // 新卡 E(100,96) 膨胀带 [94,234]×[90,174]：压拐点 (150,160) 及其两侧段；(150,200)、(264,200) 在带外
    const after = scene([A, lower, card('E', 100, 96)])
    expect(holds(edge, via, base)).toBe(true)
    expect(holds(edge, via, after)).toBe(false)
    const fixed = rerouteSlotVia(edge, base, after)
    expect(fixed).not.toBeNull()
    const pts = project(edge, fixed!, after).pts
    expect(holds(edge, fixed!, after)).toBe(true)
    expect(pts).not.toContainEqual({ x: 150, y: 160 })
    expect(pts).toContainEqual({ x: 150, y: 200 })
    expect(pts).toContainEqual({ x: 264, y: 200 })
  })

  const illegalCases: Array<[string, SlotScene, SlotScene, Pt[]]> = [
    ['落槽前已穿第三方卡', scene([A, B, card('D', 12, 120)]), scene([A, card('B', 12, 298), card('D', 12, 120)]), VIA],
    ['落槽前末段已斜向', scene([A, B]), scene([A, card('B', 12, 298)]), [{ x: 76, y: 160 }, { x: 150, y: 160 }]]
  ]
  it.each(illegalCases)('原非法（%s）不修不清：原值保留，落槽后原样带回', (_label, before, after, via) => {
    const edge = edgeOf('e-bad', 'A', 'B', via)
    expect(holds(edge, via, before)).toBe(false)
    expect(rerouteSlotVia(edge, before, after)).toEqual(via)
  })

  it('源卡 12 锚桩区全落第三方膨胀带（端点封死）且原路被压 → null=仅该线转自动', () => {
    // A 上 U(12,−62)/下 C(12,98)/左 L(−116,18)/右 R(140,18)：各锚外法线 10px 桩均进邻卡 ±6 膨胀带
    const after = scene([A, B, card('U', 12, -62), card('L', -116, 18), card('R', 140, 18), card('C', 12, 98)])
    expect(holds(E0, VIA, S0)).toBe(true)
    expect(holds(E0, VIA, after)).toBe(false)
    expect(rerouteSlotVia(E0, S0, after)).toBeNull()
  })
})

/** 空槽穿线夹具：k1 行内 A(12,38)｜空槽(212,38)｜B(412,38)（节距 200），k2 行 D/E。
 *  e-a=A→B 自动（直连 y=74 穿空槽）、e-m=A→B 手调（拐点 (292,74) 落空槽内）、
 *  e-u=D→E 手调（k2，与本次落槽无关）。next=卡片 C 放入空槽 */
const VIA_M: Pt[] = [{ x: 292, y: 74 }]
function slotFill(): { prevSnap: LayoutSnapshot; nextSnap: LayoutSnapshot; inputs: EdgeGeomInput[] } {
  const k1 = frameOf('k1', 0, 148)
  const k2 = frameOf('k2', 174, 148)
  const lower: Card[] = [card('D', 12, 212), card('E', 212, 212)]
  return {
    prevSnap: snapOf([{ f: k1, cards: [card('A', 12, 38), card('B', 412, 38)] }, { f: k2, cards: lower }], 330),
    nextSnap: snapOf([{ f: k1, cards: [card('A', 12, 38), card('C', 212, 38), card('B', 412, 38)] }, { f: k2, cards: lower }], 330),
    inputs: [
      { edgeId: 'e-a', sourceId: 'A', targetId: 'B' },
      { edgeId: 'e-m', sourceId: 'A', targetId: 'B', via: VIA_M },
      { edgeId: 'e-u', sourceId: 'D', targetId: 'E', via: [{ x: 172, y: 248 }] }
    ]
  }
}
/** 下移夹具：k1 下拉扩一行（148→292）→ k2 整体下移 144（帧/卡/月标）；
 *  e-ab=k1 行内直连（两端卡未动）、e-ac=A→C 跨月自动、e-am=A→C 跨月手调
 *  （链 (140,92)→(150,92)→(150,200)→(76,200)→C 顶½）。 */
function monthShift(): { prevSnap: LayoutSnapshot; nextSnap: LayoutSnapshot; inputs: EdgeGeomInput[] } {
  const row: Card[] = [card('A', 12, 38), card('B', 212, 38)]
  const via: Pt[] = [{ x: 150, y: 92 }, { x: 150, y: 200 }, { x: 76, y: 200 }]
  return {
    prevSnap: snapOf([{ f: frameOf('k1', 0, 148), cards: row }, { f: frameOf('k2', 174, 148), cards: [card('C', 12, 212)] }], 330),
    nextSnap: snapOf([{ f: frameOf('k1', 0, 292), cards: row }, { f: frameOf('k2', 318, 148), cards: [card('C', 12, 356)] }], 476),
    inputs: [
      { edgeId: 'e-ab', sourceId: 'A', targetId: 'B' },
      { edgeId: 'e-ac', sourceId: 'A', targetId: 'C' },
      { edgeId: 'e-am', sourceId: 'A', targetId: 'C', via }
    ]
  }
}

describe('UI02-7 落槽派生修复值与显示重算接通（scope/rerun 纯函数）', () => {
  // [UX8] 原折点受阻与修复后可见是两份输入。前者不占道，后者须按可见手调段择优。
  it.each([
    {
      name: '空槽放卡', fixture: slotFill, auto: 0,
      // 新卡上下绕行均为四拐、364px。手调线走下侧 h120，自动线改走上侧 h28，
      // 从 v398 接入，只有共同的首末桩（10+14）仍重合。
      original: [[140, 74], [150, 74], [150, 120], [350, 120], [350, 74], [412, 74]],
      visible: [[140, 74], [150, 74], [150, 28], [398, 28], [398, 74], [412, 74]]
    },
    {
      name: '跨月下移', fixture: monthShift, auto: 1,
      // 月标左右绕行均为四拐、394px。修复线沿 v2 下行，自动线走 v150、从 h346 入桩，
      // 只与保留段 v150 的 [120,200] 和末桩 [346,356] 重合，避免复用左侧 230px。
      original: [[76, 110], [76, 120], [2, 120], [2, 336], [76, 336], [76, 356]],
      visible: [[76, 110], [76, 120], [150, 120], [150, 346], [76, 346], [76, 356]]
    }
  ])('UX8 $name：受阻手调线不占道，修复后自动线避让且与同输入冷算一致', ({ fixture, auto, original, visible }) => {
    const { prevSnap, nextSnap, inputs } = fixture()
    const { prevPaths, plan } = planShift(prevSnap, nextSnap, inputs)
    if (plan.mode !== 'full') throw new Error('落槽必须重算')
    const m = inputs[auto + 1]!
    const out = routeAll(inputs, nextSnap, undefined, plan.carried)
    const absent = routeAll(inputs.filter((e) => e !== m), nextSnap, undefined, plan.carried)
    expect(out[auto + 1]!.clearance).toBe('blocked')
    expect(out[auto]).toEqual(absent[auto])
    expect(out[auto]!.pts.map(({ x, y }) => [x, y])).toEqual(original)
    const edge = edgeOf(m.edgeId, m.sourceId, m.targetId, m.via!)
    const via = rerouteSlotVia(edge, sceneOf(prevSnap), sceneOf(nextSnap))
    if (!via) throw new Error('手调线应保留修复后的折点')
    const final = replay(prevSnap, nextSnap, inputs, prevPaths, m.edgeId, via)!
    const cold = routeAll(inputs.map((e) => e === m ? { ...m, via } : e), nextSnap)
    expect(final[auto + 1]!.pts.slice(1, -1)).toEqual(via)
    expect(final[auto + 1]!.clearance).toBeUndefined()
    expect(final[auto]!.clearance).toBeUndefined()
    expect(final[auto]!.anchorMarks).toEqual(out[auto]!.anchorMarks)
    expect(final[auto]).toEqual(cold[auto])
    expect(final[auto]!.pts.map(({ x, y }) => [x, y])).toEqual(visible)
  })

  it('空槽穿线后放卡：自动线绕开；受挡手调线原值撤销显示→修复值回灌为手调态净空；无关手调线原样', () => {
    const { prevSnap, nextSnap, inputs } = slotFill()
    const { prevPaths, plan } = planShift(prevSnap, nextSnap, inputs)
    expect(prevPaths.map((p) => p.clearance)).toEqual([undefined, undefined, undefined])
    expect(plan.mode).toBe('full')
    if (plan.mode !== 'full') return
    expect(plan.scope.recompute).toEqual(new Set(['e-a', 'e-m']))
    const out = routeAll(inputs, nextSnap, undefined, plan.carried)
    expect(out[2]).toBe(prevPaths[2]) // k2 手调线=carried 直通（引用即原值）
    expect(out[1]).toMatchObject({ route: 'manual-override', clearance: 'blocked', d: '' }) // 原路受挡=撤销显示，不穿新卡
    // 终门第三方集含新卡：非 blocked 即不穿 C；端点仍落 A/B 锚（INV-119）
    expect(out[0]!.clearance).toBeUndefined()
    expect(out[0]!.pts[0]).toEqual({ x: 140, y: 74 })
    expect(out[0]!.pts.at(-1)).toEqual({ x: 412, y: 74 })
    // 落槽派生修复值：两端未动的手调线只换受阻中段，回灌后同一重算链显示为手调态净空
    const edge = edgeOf('e-m', 'A', 'B', VIA_M)
    const fixed = rerouteSlotVia(edge, sceneOf(prevSnap), sceneOf(nextSnap))
    expect(fixed).not.toBeNull()
    expect(fixed).not.toEqual(VIA_M)
    expect(holds(edge, fixed!, sceneOf(nextSnap))).toBe(true)
    const replayed = replay(prevSnap, nextSnap, inputs, prevPaths, 'e-m', fixed ?? [])
    expect(replayed).not.toBeNull()
    expect(replayed![1]).toMatchObject({ route: 'manual-override' })
    expect(replayed![1]!.clearance).toBeUndefined()
    expect(replayed![1]!.pts.slice(1, -1)).toEqual(fixed)
    expect(replayed![1]!.pts[0]).toEqual({ x: 140, y: 74 })
    expect(replayed![1]!.pts.at(-1)).toEqual({ x: 412, y: 74 })
    expect(replayed![2]).toBe(prevPaths[2])
  })

  it('下方月份整体下移：两端未动的线同解；跨月线端点跟随新锚位；跨月手调线保留前段、末段绕开位移后的月标', () => {
    const { prevSnap, nextSnap, inputs } = monthShift()
    const { prevPaths, plan } = planShift(prevSnap, nextSnap, inputs)
    expect(prevPaths[0]!.pts).toEqual([{ x: 140, y: 74 }, { x: 212, y: 74 }])
    expect(holds(edgeOf('e-am', 'A', 'C', inputs[2]!.via ?? []), inputs[2]!.via ?? [], sceneOf(prevSnap))).toBe(true)
    expect(plan.mode).toBe('full')
    if (plan.mode !== 'full') return
    expect(plan.scope.recompute).toEqual(new Set(['e-ab', 'e-ac', 'e-am']))
    const out = routeAll(inputs, nextSnap, undefined, plan.carried)
    expect(out[0]!.pts).toEqual([{ x: 140, y: 74 }, { x: 212, y: 74 }])
    expect(out[1]!.clearance).toBeUndefined() // 终门第三方集含位移后的 k2 月标
    expect(out[1]!.pts[0]).toEqual({ x: 76, y: 110 })
    expect(out[1]!.pts.at(-1)).toEqual({ x: 76, y: 356 })
    expect(out[1]!.pts).not.toEqual(prevPaths[1]!.pts)
    // 原值末段 (76,200)→新顶½(76,356) 穿位移后的月标=撤销显示；修复值保留前三个拐点，末段改道后回灌净空
    expect(out[2]).toMatchObject({ route: 'manual-override', clearance: 'blocked' })
    const via = inputs[2]!.via ?? []
    const edge = edgeOf('e-am', 'A', 'C', via)
    expect(holds(edge, via, sceneOf(nextSnap))).toBe(false)
    const fixed = rerouteSlotVia(edge, sceneOf(prevSnap), sceneOf(nextSnap))
    expect(fixed).not.toBeNull()
    expect(fixed!.slice(0, 3)).toEqual(via)
    const replayed = replay(prevSnap, nextSnap, inputs, prevPaths, 'e-am', fixed ?? [])
    expect(replayed).not.toBeNull()
    expect(holds(edge, fixed!, sceneOf(nextSnap))).toBe(true)
    expect(replayed![2]).toMatchObject({ route: 'manual-override' })
    expect(replayed![2]!.clearance).toBeUndefined()
    expect(replayed![2]!.pts.slice(1, -1)).toEqual(fixed)
    expect(replayed![2]!.pts[0]).toEqual({ x: 140, y: 92 })
    expect(replayed![2]!.pts.at(-1)).toEqual({ x: 76, y: 356 })
    expect(replayed![0]!.pts).toEqual(out[0]!.pts)
  })
})
