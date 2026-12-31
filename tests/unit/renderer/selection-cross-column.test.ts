// @vitest-environment jsdom
/**
 * [P5 §2.4/§3] selection-cross-column —— 读序手势内核（text-hit × flow-gesture
 * × flowRangeOf）按计划 §2.4/§3 场景核。真实 PDF 页（extractFlowPage）+真实
 * jsdom Text + 实际坐标边界/字符宽度量测桩（夹具单源）；范围断言用独立手标参
 * 照 pdf-flow-reference flowCases 经真实生产分割 flowRangeOf 核对原文。
 * 覆盖：S1/S5 同栏正反（按栏+交错）、多段公式中间成员、不入图注；S2/S3 按栏
 * 与交错正反、停缝不变、回起始栏非起始段收回、回起点原块相、再入可扩；S4
 * 同块分侧（right 变体）：本侧起拖即 flow 相、行隙不换不丢、真命中同板块另一
 * 成员切换、真命中同块另一板块（公式）不借块号换侧、回起点经 flowRange 可空；
 * 同块另一侧同板块真命中切换（合成 sideSplit 页，分侧判据=flow.parts 同源候
 * 选）；滚动按当前层原点换算；未分侧起始成员内不发新解释。真实手势接线、释
 * 放/复制与 S6 归后续接线任务。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { extractFlowPage } from '../../utils/pdf-flow-page'
import { flowCases, flowPoints } from '../../utils/pdf-flow-reference'
import {
  gesturePageOf, makeGesturePage, restoreGestureStubs
} from './selection-flow-gesture-fixture'
import { pageFlowOf } from '../../../src/renderer/features/reader/interact/selection-flow'
import { flowRangeOf, type FlowRangeResult } from '../../../src/renderer/features/reader/interact/selection-flow-range'
import { startFlowGesture } from '../../../src/renderer/features/reader/interact/selection-flow-gesture'

afterEach(restoreGestureStubs)

type Order = 'columns' | 'interleaved'
const caseByName = (name: string) => flowCases.find((c) => c.name === name)!

/** 断言切片：parts 区间精确、拼接原文=手标 quote、columnBreak */
function expectSlice(
  result: FlowRangeResult,
  parts: readonly (readonly [number, number])[],
  raw: string,
  quote: string,
  columnBreak?: number
): void {
  expect(result).toEqual({
    kind: 'slice',
    slice: { parts: parts.map(([start, end]) => ({ start, end })), ...(columnBreak === undefined ? {} : { columnBreak }) }
  })
  const slice = (result as Extract<FlowRangeResult, { kind: 'slice' }>).slice
  expect(slice.parts.map(({ start, end }) => raw.slice(start, end)).join('')).toBe(quote)
}

/** flowCase 在该流上的手标 parts 与 columnBreak */
function referenceOf(name: string, order: Order) {
  const flowCase = caseByName(name)
  const ref = order === 'columns' ? flowCase.columns : flowCase.interleaved
  return {
    flowCase,
    parts: [...ref.left, ...ref.right] as readonly (readonly [number, number])[],
    columnBreak: ref.left.length > 0 && ref.right.length > 0 ? ref.left.length : undefined
  }
}

/** 按下（授权块 id）→ 移动（无块约束）→ flowRangeOf 全链断言（S 正反拖共用） */
async function dragCase(order: Order, name: string, forward: boolean): Promise<void> {
  const page = await extractFlowPage(order)
  const gp = gesturePageOf(page)
  const { flowCase, parts, columnBreak } = referenceOf(name, order)
  const drag = forward ? flowCase.forward : flowCase.reverse
  const start = flowPoints[drag[0]!]
  const end = flowPoints[drag[1]!]
  const hit = gp.hitAt(gp.pointOf(start.line, start.offset), gp.blockIdOf(start.line))
  expect(hit).not.toBeNull()
  const gesture = startFlowGesture(gp.reading, hit!)
  expect(gesture.snapshot().useFlowRange).toBe(false) // 未分侧正文块起拖=原块相
  gesture.onMoveHit(gp.hitAt(gp.pointOf(end.line, end.offset)))
  const snap = gesture.snapshot()
  expect(snap.useFlowRange).toBe(true)
  expect(snap.activeMember.key).toBe(pageFlowOf(gp.reading).memberOfBox.get(gp.boxOf(end.line))!.key)
  expect(snap.activeEndpoint.offset).toBe(end.offset)
  expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint), parts, page.raw, flowCase.quote, columnBreak)
}

describe('P5 手势内核：S1/S5 同栏正反（按栏与交错）', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    for (const name of ['S1', 'S5-D-E'] as const) {
      for (const forward of [true, false]) {
        it(`${order} ${name} ${forward ? 'forward' : 'reverse'}`, async () => {
          await dragCase(order, name, forward)
        })
      }
    }
  }
})

describe('P5 手势内核：S2 跨栏正反（按栏与交错）', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    for (const forward of [true, false]) {
      it(`${order} S2 ${forward ? 'forward' : 'reverse'}`, async () => {
        await dragCase(order, 'S2', forward)
      })
    }
  }
})

describe('P5 手势内核：S5-B-E 跨栏正反（按栏与交错）', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    for (const forward of [true, false]) {
      it(`${order} S5-B-E ${forward ? 'forward' : 'reverse'}`, async () => {
        await dragCase(order, 'S5-B-E', forward)
      })
    }
  }
})

describe('P5 手势内核：多段公式中间成员与不入图注', () => {
  it('A→公式内字界：活动成员=公式，范围=A 余文至公式内边界（多段连续）', async () => {
    const page = await extractFlowPage('columns')
    const gp = gesturePageOf(page)
    const gesture = startFlowGesture(gp.reading, gp.hitAt(gp.pointOf('A Spring water enters.', 12), gp.blockIdOf('A Spring water enters.'))!)
    gesture.onMoveHit(gp.hitAt(gp.pointOf('Q = A', 1)))
    const snap = gesture.snapshot()
    expect(snap.useFlowRange).toBe(true)
    expect(snap.activeMember.key).toBe(pageFlowOf(gp.reading).memberOfBox.get(gp.boxOf('Q = A'))!.key)
    expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint), [[28, 95]], page.raw,
      'er enters.L3 end.B Banks slope inward.As Fig. 2 shows, flow rises.Q')
  })

  it("A→公式第二字界（= 前）：与 @1 对照，区间含 'Q '，quote 以 'Q ' 结尾", async () => {
    const page = await extractFlowPage('columns')
    const gp = gesturePageOf(page)
    const gesture = startFlowGesture(gp.reading, gp.hitAt(gp.pointOf('A Spring water enters.', 12), gp.blockIdOf('A Spring water enters.'))!)
    gesture.onMoveHit(gp.hitAt(gp.pointOf('Q = A', 2)))
    const snap = gesture.snapshot()
    expect(snap.useFlowRange).toBe(true)
    expect(snap.activeMember.key).toBe(pageFlowOf(gp.reading).memberOfBox.get(gp.boxOf('Q = A'))!.key)
    expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint), [[28, 96]], page.raw,
      'er enters.L3 end.B Banks slope inward.As Fig. 2 shows, flow rises.Q ')
  })

  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order} S5 中途入图注：不命中不换不丢，随后至 E 仍为 D→E`, async () => {
      const page = await extractFlowPage(order)
      const gp = gesturePageOf(page)
      const gesture = startFlowGesture(gp.reading, gp.hitAt(gp.pointOf('D1 Drops feed the pool.', 11), gp.blockIdOf('D1 Drops feed the pool.'))!)
      expect(gp.hitAt(gp.pointOf('Fig. 2 Basin level', 5))).toBeNull()
      const kept = gesture.snapshot()
      gesture.onMoveHit(null)
      expect(gesture.snapshot().activeEndpoint.offset).toBe(kept.activeEndpoint.offset)
      expect(gesture.snapshot().activeEndpoint.box === kept.activeEndpoint.box).toBe(true)
      gesture.onMoveHit(gp.hitAt(gp.pointOf('Boats reach the coast.', 9)))
      const { flowCase, parts, columnBreak } = referenceOf('S5-D-E', order)
      const snap = gesture.snapshot()
      expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint), parts, page.raw, flowCase.quote, columnBreak)
    })
  }
})

describe('P5 手势内核：S3 序列（停缝、退缝收回、回起点、再入）', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order}：入栏→停缝不变→回 C2 按原起点收回→回起点原块相→再入可扩`, async () => {
      const page = await extractFlowPage(order)
      const gp = gesturePageOf(page)
      const gesture = startFlowGesture(gp.reading, gp.hitAt(gp.pointOf('B Banks slope inward.', 10), gp.blockIdOf('B Banks slope inward.'))!)
      const s3 = referenceOf('S3', order)
      gesture.onMoveHit(gp.hitAt(gp.pointOf('D2 Water turns north.', 12)))
      const snap = gesture.snapshot()
      expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint), s3.parts, page.raw, s3.flowCase.quote, s3.columnBreak)
      // 停缝：中缝点不命中，端点不变（不换不丢）
      const left = gp.boxOf('C2 Crests move slowly.')
      const right = gp.boxOf('D1 Drops feed the pool.')
      expect(gp.hitAt(gp.viewportAt((left.x + left.w + right.x) / 2, left.y + left.h / 2))).toBeNull()
      const kept = gesture.snapshot()
      gesture.onMoveHit(null)
      expect(gesture.snapshot().activeEndpoint.offset).toBe(kept.activeEndpoint.offset)
      expect(gesture.snapshot().activeEndpoint.box === kept.activeEndpoint.box).toBe(true)
      // 回起始栏非起始段（C2）：按原起点至当前端点收回，同栏范围
      gesture.onMoveHit(gp.hitAt(gp.pointOf('Runoff reaches the bay.', 10)))
      const back = referenceOf('S3-back-left', order)
      const snapBack = gesture.snapshot()
      expect(snapBack.useFlowRange).toBe(true)
      expectSlice(flowRangeOf(gp.reading, snapBack.startEndpoint, snapBack.activeEndpoint), back.parts, page.raw, back.flowCase.quote, back.columnBreak)
      // 回起点：回到起始成员（未分侧）恢复原块规则，不发新解释
      gesture.onMoveHit(gp.hitAt(gp.pointOf('B Banks slope inward.', 10)))
      expect(gesture.snapshot().useFlowRange).toBe(false)
      // 再入对栏可重新扩展
      gesture.onMoveHit(gp.hitAt(gp.pointOf('D2 Water turns north.', 12)))
      const again = gesture.snapshot()
      expectSlice(flowRangeOf(gp.reading, again.startEndpoint, again.activeEndpoint), s3.parts, page.raw, s3.flowCase.quote, s3.columnBreak)
    })
  }
})

describe('P5 手势内核：S3 反向序列（退缝、回起始栏收回）', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order}：D2 入栏→停缝不变→回 D1 按原起点收回（S3-back-right）`, async () => {
      const page = await extractFlowPage(order)
      const gp = gesturePageOf(page)
      const gesture = startFlowGesture(gp.reading, gp.hitAt(gp.pointOf('D2 Water turns north.', 12), gp.blockIdOf('D2 Water turns north.'))!)
      const s3 = referenceOf('S3', order)
      gesture.onMoveHit(gp.hitAt(gp.pointOf('B Banks slope inward.', 10)))
      const snap = gesture.snapshot()
      expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint), s3.parts, page.raw, s3.flowCase.quote, s3.columnBreak)
      // 退缝：中缝点不命中，端点不变（不换不丢）
      const left = gp.boxOf('C2 Crests move slowly.')
      const right = gp.boxOf('D1 Drops feed the pool.')
      expect(gp.hitAt(gp.viewportAt((left.x + left.w + right.x) / 2, left.y + left.h / 2))).toBeNull()
      const kept = gesture.snapshot()
      gesture.onMoveHit(null)
      expect(gesture.snapshot().activeEndpoint.offset).toBe(kept.activeEndpoint.offset)
      expect(gesture.snapshot().activeEndpoint.box === kept.activeEndpoint.box).toBe(true)
      // 回起始栏（右栏）非起始段（D1）：按原起点至当前端点收回，同栏范围
      gesture.onMoveHit(gp.hitAt(gp.pointOf('D1 Drops feed the pool.', 11)))
      const back = referenceOf('S3-back-right', order)
      const snapBack = gesture.snapshot()
      expect(snapBack.useFlowRange).toBe(true)
      expectSlice(flowRangeOf(gp.reading, snapBack.startEndpoint, snapBack.activeEndpoint), back.parts, page.raw, back.flowCase.quote, back.columnBreak)
    })
  }
})

describe('P5 手势内核：S4 同块分侧（right 变体实页）', () => {
  it('Fields 起拖即限本侧；行隙不换不丢；同板块 D2 切换；同块公式（另一板块）不借块号换侧；回起点可空', async () => {
    const page = await extractFlowPage('columns', 'right')
    const gp = gesturePageOf(page)
    const flow = pageFlowOf(gp.reading)
    const fieldsMember = flow.memberOfBox.get(gp.boxOf('Fields absorb the rain.'))!
    expect(fieldsMember.column).toBe('right')
    expect(flow.parts.filter((p) => p.blockId === fieldsMember.blockId).length).toBe(2)
    const hit = gp.hitAt(gp.pointOf('Fields absorb the rain.', 3), gp.blockIdOf('Fields absorb the rain.'))
    expect(hit?.member.key).toBe(fieldsMember.key)
    const gesture = startFlowGesture(gp.reading, hit!)
    expect(gesture.snapshot().useFlowRange).toBe(true)
    const rain = gp.boxOf('Rain ends before dawn.')
    expect(gp.hitAt(gp.viewportAt(rain.x + 40, rain.y + rain.h + 2))).toBeNull()
    const kept = gesture.snapshot()
    gesture.onMoveHit(null)
    expect(gesture.snapshot().activeEndpoint.offset).toBe(kept.activeEndpoint.offset)
    gesture.onMoveHit(gp.hitAt(gp.pointOf('D2 Water turns north.', 12)))
    const snap = gesture.snapshot()
    expect(snap.useFlowRange).toBe(true)
    expect(snap.activeMember.key).toBe(flow.memberOfBox.get(gp.boxOf('D2 Water turns north.'))!.key)
    expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint), [[243, 277]], page.raw,
      'ns north.Rain ends before dawn.Fie')
    gesture.onMoveHit(gp.hitAt(gp.pointOf('Q = A', 2)))
    expect(gesture.snapshot().activeMember.key).toBe(flow.memberOfBox.get(gp.boxOf('D2 Water turns north.'))!.key)
    gesture.onMoveHit(gp.hitAt(gp.pointOf('Fields absorb the rain.', 3)))
    const home = gesture.snapshot()
    expect(home.activeEndpoint.box === home.startEndpoint.box).toBe(true)
    expect(home.activeEndpoint.offset).toBe(home.startEndpoint.offset)
    expect(flowRangeOf(gp.reading, home.startEndpoint, home.activeEndpoint)).toEqual({ kind: 'empty' })
  })

  it('合成 sideSplit 页：同块另一侧（同板块）真命中即切换，分侧判据=flow.parts 同源候选', () => {
    const gp = makeGesturePage([
      { text: 'L one.', x: 10, y: 10, w: 80, h: 10 }, { text: 'R one.', x: 210, y: 10, w: 80, h: 10 },
      { text: 'L two.', x: 10, y: 24, w: 80, h: 10 }, { text: 'R two.', x: 210, y: 24, w: 80, h: 10 },
      { text: 'L three.', x: 10, y: 38, w: 80, h: 10 }, { text: 'R three.', x: 210, y: 38, w: 80, h: 10 },
      { text: 'L mid.', x: 10, y: 62, w: 80, h: 10 },
      { text: 'R mid a', x: 210, y: 62, w: 44, h: 10 },
      { text: ' ', x: 258, y: 62, w: 4, h: 10 },
      { text: 'R mid b', x: 266, y: 62, w: 24, h: 10 },
      { text: 'L four.', x: 10, y: 86, w: 80, h: 10 }, { text: 'R four.', x: 210, y: 86, w: 80, h: 10 },
      { text: 'L five.', x: 10, y: 100, w: 80, h: 10 }, { text: 'R five.', x: 210, y: 100, w: 80, h: 10 }
    ])
    const flow = pageFlowOf(gp.reading)
    const lmid = flow.memberOfBox.get(gp.boxOf('L mid.'))!
    const rmid = flow.memberOfBox.get(gp.boxOf('R mid a'))!
    expect(rmid.blockId).toBe(lmid.blockId)
    expect(rmid.key).not.toBe(lmid.key)
    expect(flow.parts.filter((p) => p.blockId === lmid.blockId).length).toBe(2)
    const hit = gp.hitAt(gp.pointOf('L mid.', 2), gp.blockIdOf('L mid.'))
    expect(hit?.member.key).toBe(lmid.key)
    const gesture = startFlowGesture(gp.reading, hit!)
    expect(gesture.snapshot().useFlowRange).toBe(true)
    gesture.onMoveHit(gp.hitAt(gp.pointOf('R mid b', 5)))
    const snap = gesture.snapshot()
    expect(snap.activeMember.key).toBe(rmid.key)
    expectSlice(flowRangeOf(gp.reading, snap.startEndpoint, snap.activeEndpoint),
      [[42, 46], [61, 68], [75, 82], [6, 12], [18, 24], [32, 40], [46, 59]],
      gp.raw, 'mid.L four.L five.R one.R two.R three.R mid a R mid', 3)
  })
})

describe('P5 手势内核：滚动按当前层原点换算', () => {
  it('滚动一行后原视口点落行隙不丢，新视口点命中下一行实字（陈旧原点会落空）', async () => {
    const page = await extractFlowPage('columns')
    const gp = gesturePageOf(page)
    const press = gp.pointOf('C1 Rain fills the basin.', 10)
    const gesture = startFlowGesture(gp.reading, gp.hitAt(press, gp.blockIdOf('C1 Rain fills the basin.'))!)
    gp.setLayerOrigin(0, 74)
    expect(gp.hitAt(press)).toBeNull()
    const kept = gesture.snapshot()
    gesture.onMoveHit(null)
    expect(gesture.snapshot().activeEndpoint.offset).toBe(kept.activeEndpoint.offset)
    expect(gesture.snapshot().activeEndpoint.box === kept.activeEndpoint.box).toBe(true)
    gesture.onMoveHit(gp.hitAt(gp.pointOf('Water passes the lock.', 7)))
    const snap = gesture.snapshot()
    // 水行与 C1 同成员（未分侧起始成员内）——不发新解释，原块相保持
    expect(snap.useFlowRange).toBe(false)
    expect(snap.phase).toBe('block')
    expect(snap.activeEndpoint.box === gp.boxOf('Water passes the lock.')).toBe(true)
    expect(snap.activeEndpoint.offset).toBe(7)
  })

  it('未分侧起始成员内移动不发新解释（原块相保持，端点仍记录）', async () => {
    const page = await extractFlowPage('columns')
    const gp = gesturePageOf(page)
    const gesture = startFlowGesture(gp.reading, gp.hitAt(gp.pointOf('B Banks slope inward.', 10), gp.blockIdOf('B Banks slope inward.'))!)
    gesture.onMoveHit(gp.hitAt(gp.pointOf('B Banks slope inward.', 18)))
    const snap = gesture.snapshot()
    expect(snap.useFlowRange).toBe(false)
    expect(snap.phase).toBe('block')
    expect(snap.activeEndpoint.offset).toBe(18)
  })
})
