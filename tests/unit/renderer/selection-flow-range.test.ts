/**
 * [P2c §3/§4/§5] selection-flow-range —— 已知合法逻辑端点 → 阅读序原段装配
 * （输入=同一 PageLayoutReading 与两原框+框内 UTF-16 逻辑边界；经 pageFlowOf
 * 的 memberOfBox 按 section/index 与成员本侧原框裁剪，不用 blockId/块 boxes；
 * 按同栏原文相邻合并、不跨栏合并，产出 §4 ReadingSlice（复用 TextInterval）；
 * empty 与 unresolved 严格区分，缺证（盒缺跨度或错长）不静默跳过、逆序/重叠/
 * 跨板块不截短。P5 前无手势调用此函数——纯范围级 API，不接手势、不给正式手
 * 势新增权限。S6 等数字对照用交错正文页实证（P0 四槽页每栏仅两行不足换栏，
 * 端点跨板块只能得 unresolved，不作 S6 载体）。）
 */
import { describe, expect, it } from 'vitest'
import { extractFlowPage, type FlowPage } from '../../utils/pdf-flow-page'
import { flowCases, flowPoints } from '../../utils/pdf-flow-reference'
import { pageFlowOf, type FlowMember } from '../../../src/renderer/features/reader/interact/selection-flow'
import { flowRangeOf, type FlowRangeResult } from '../../../src/renderer/features/reader/interact/selection-flow-range'
import { endpointAt, makeRangeReading, readingOf } from '../../utils/flow-range-fixture'

function pointOf(page: FlowPage, name: keyof typeof flowPoints) {
  return endpointAt(page, flowPoints[name]!.line, flowPoints[name]!.offset)
}

/** 断言切片的精确区间、columnBreak 与手标原字（parts 拼接=quote） */
function expectSlice(
  result: FlowRangeResult,
  parts: readonly (readonly [number, number])[],
  raw: string,
  quote: string,
  columnBreak?: number
): void {
  expect(result).toEqual({
    kind: 'slice',
    slice: {
      parts: parts.map(([start, end]) => ({ start, end })),
      ...(columnBreak === undefined ? {} : { columnBreak })
    }
  })
  const slice = (result as Extract<FlowRangeResult, { kind: 'slice' }>).slice
  expect(slice.parts.map(({ start, end }) => raw.slice(start, end)).join('')).toBe(quote)
}

describe('P2c 双流正反全体 flowCases：逐字核原段与合并后 columnBreak', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    for (const flowCase of flowCases) {
      for (const forward of [true, false]) {
        const drag = forward ? flowCase.forward : flowCase.reverse
        it(`${order} ${flowCase.name} ${forward ? 'forward' : 'reverse'}`, async () => {
          const page = await extractFlowPage(order)
          const reference = order === 'columns' ? flowCase.columns : flowCase.interleaved
          expectSlice(
            flowRangeOf(readingOf(page), pointOf(page, drag[0]!), pointOf(page, drag[1]!)),
            [...reference.left, ...reference.right], page.raw, flowCase.quote,
            reference.left.length > 0 && reference.right.length > 0 ? reference.left.length : undefined
          )
        })
      }
    }
  }
})

describe('P2c 单栏页与只一侧有字', () => {
  it('single：S1 同栏连续取至端点，无 columnBreak（单栏成员列）', async () => {
    const page = await extractFlowPage('columns', 'single')
    expectSlice(
      flowRangeOf(readingOf(page), pointOf(page, 'a'), pointOf(page, 'c2')),
      [[28, 185]], page.raw, flowCases[0]!.quote
    )
  })

  it('single：端点在成员界（本成员末字之后/次成员首字之前）为真正空选', async () => {
    const page = await extractFlowPage('columns', 'single')
    expect(flowRangeOf(
      readingOf(page),
      endpointAt(page, 'L3 end.', 7),
      endpointAt(page, 'B Banks slope inward.', 0)
    )).toEqual({ kind: 'empty' })
  })

  it('只一侧有字（跨栏两端）：左栏末字之后→D2 中仅右栏有字，无 columnBreak', async () => {
    for (const order of ['columns', 'interleaved'] as const) {
      const page = await extractFlowPage(order)
      const start = endpointAt(page, 'Runoff reaches the bay.', 23)
      const end = endpointAt(page, 'D2 Water turns north.', 12)
      expectSlice(
        flowRangeOf(readingOf(page), start, end),
        order === 'columns' ? [[198, 255]] : [[39, 62], [70, 92], [114, 126]],
        page.raw, 'D1 Drops feed the pool.Winds drive the waves.D2 Water tur'
      )
    }
  })

  it('只一侧有字（跨栏两端）：C1 中→右栏首字之前仅左栏有字，无 columnBreak', async () => {
    for (const order of ['columns', 'interleaved'] as const) {
      const page = await extractFlowPage(order)
      const result = flowRangeOf(
        readingOf(page),
        endpointAt(page, 'C1 Rain fills the basin.', 10),
        endpointAt(page, 'D1 Drops feed the pool.', 0)
      )
      expectSlice(result,
        order === 'columns'
          ? [[117, 198]]
          : [[209, 223], [242, 264], [277, 299], [321, 344]],
        page.raw, 'lls the basin.Water passes the lock.C2 Crests move slowly.Runoff reaches the bay.'
      )
    }
  })
})

describe('P2c 同成员裁剪（公式两个真实空格）', () => {
  it('公式成员内正反同段：区间一致、真实空格保留', async () => {
    const page = await extractFlowPage('columns')
    const reading = readingOf(page)
    const forward = flowRangeOf(reading, endpointAt(page, 'Q = A', 2), endpointAt(page, '(5)', 1))
    const reverse = flowRangeOf(reading, endpointAt(page, '(5)', 1), endpointAt(page, 'Q = A', 2))
    expectSlice(forward, [[96, 105]], page.raw, '= Ai v2 (')
    expect(reverse).toEqual(forward)
  })

  it('同框等偏移为空；同成员异框反向拖一致', async () => {
    const page = await extractFlowPage('columns')
    const reading = readingOf(page)
    expect(flowRangeOf(reading, endpointAt(page, 'Q = A', 2), endpointAt(page, 'Q = A', 2)))
      .toEqual({ kind: 'empty' })
    const forward = flowRangeOf(reading, endpointAt(page, 'C1 Rain fills the basin.', 10), endpointAt(page, 'Water passes the lock.', 14))
    const reverse = flowRangeOf(reading, endpointAt(page, 'Water passes the lock.', 14), endpointAt(page, 'C1 Rain fills the basin.', 10))
    expectSlice(forward, [[117, 145]], page.raw, 'lls the basin.Water passes t')
    expect(reverse).toEqual(forward)
  })
})

describe('P2c S6：等数字非空/真正空选（交错正文页实证）', () => {
  it('等数字非空：两端页内偏移同为 62，阅读序仍取 A 末行至右栏 D1 末界', async () => {
    const page = await extractFlowPage('interleaved')
    const result = flowRangeOf(
      readingOf(page),
      endpointAt(page, 'L3 end.', 0), // 'L3 end.'@[62,69) 起界
      endpointAt(page, 'D1 Drops feed the pool.', 23) // 末界同为页内偏移 62
    )
    expectSlice(result, [
      [62, 69], [92, 113], [135, 163], [186, 223], [242, 264], [277, 299], [321, 344],
      [39, 62]
    ], page.raw,
      'L3 end.B Banks slope inward.As Fig. 2 shows, flow rises.Q = Ai v2 (5)'
      + 'C1 Rain fills the basin.Water passes the lock.C2 Crests move slowly.'
      + 'Runoff reaches the bay.D1 Drops feed the pool.', 7)
  })

  it('等数字真正空选：公式末界与下段首界同为偏移 199', async () => {
    const page = await extractFlowPage('interleaved')
    expect(flowRangeOf(
      readingOf(page),
      endpointAt(page, '(5)', 3),
      endpointAt(page, 'C1 Rain fills the basin.', 0)
    )).toEqual({ kind: 'empty' })
  })

  it('数字倒置真正空选：左栏末字之后（344）到右栏首字之前（39）为空', async () => {
    const page = await extractFlowPage('interleaved')
    expect(flowRangeOf(
      readingOf(page),
      endpointAt(page, 'Runoff reaches the bay.', 23),
      endpointAt(page, 'D1 Drops feed the pool.', 0)
    )).toEqual({ kind: 'empty' })
  })
})

describe('P2c S4 分侧成员：端点、中间成员、同块异侧不带', () => {
  // 双流×双变体的手标偏移（block dump 实证）：D2 首行 @3 起均为 'Water turns north.'，
  // Fields 行长 23（端点 @23=整行末界）
  const s4Offsets = {
    right: {
      columns: { d2Parts: [[234, 297]], midParts: [[55, 117]], qParts: [[94, 117]] },
      interleaved: { d2Parts: [[105, 123], [152, 197]], midParts: [[90, 101], [123, 151], [197, 220]], qParts: [[197, 220]] }
    },
    'right-alone': {
      columns: { d2Parts: [[234, 297]], midParts: [[55, 117]], qParts: [[94, 117]] },
      interleaved: { d2Parts: [[103, 121], [150, 195]], midParts: [[88, 99], [121, 149], [195, 218]], qParts: [[195, 218]] }
    }
  } as const
  const fieldsQuote = 'Water turns north.Rain ends before dawn.Fields absorb the rain.'
  const midQuote = 'ope inward.As Fig. 2 shows, flow rises.Q = Ai v2 (5)C1 Rain fi'

  for (const variant of ['right', 'right-alone'] as const) {
    for (const order of ['columns', 'interleaved'] as const) {
      const offsets = s4Offsets[variant][order]
      it(`${order} ${variant}：D2→Fields 仅至链末，只带本侧原框（不取同块公式侧）`, async () => {
        const page = await extractFlowPage(order, variant)
        const flow = pageFlowOf(readingOf(page))
        // 所属栏与原框：Fields 与公式同块但分属两侧成员，公式整条含两个真实空格
        const fields = flow.memberOfBox.get(page.boxWithText('Fields absorb the rain.'))!
        const formula = flow.memberOfBox.get(page.boxWithText('Q = A'))!
        expect(fields.column).toBe('right')
        expect(formula.column).toBe('left')
        expect(formula.boxes.map((box) => page.textOf(box)).join('')).toBe('Q = Ai v2 (5)')
        expect(fields.boxes.some((box) => page.textOf(box) === 'Q = A')).toBe(false)
        expectSlice(
          flowRangeOf(readingOf(page), endpointAt(page, 'D2 Water turns north.', 3), endpointAt(page, 'Fields absorb the rain.', 23)),
          offsets.d2Parts, page.raw, fieldsQuote
        )
      })

      it(`${order} ${variant}：公式作中间成员（B→C1）与端点（Q→C1），原段含真实空格`, async () => {
        const page = await extractFlowPage(order, variant)
        const reading = readingOf(page)
        expectSlice(
          flowRangeOf(reading, endpointAt(page, 'B Banks slope inward.', 10), endpointAt(page, 'C1 Rain fills the basin.', 10)),
          offsets.midParts, page.raw, midQuote
        )
        expectSlice(
          flowRangeOf(reading, endpointAt(page, 'Q = A', 0), endpointAt(page, 'C1 Rain fills the basin.', 10)),
          offsets.qParts, page.raw, 'Q = Ai v2 (5)C1 Rain fi'
        )
      })

      it(`${order} ${variant}：Fields→E 跨板块 unresolved（不截短到单板块）`, async () => {
        const page = await extractFlowPage(order, variant)
        expect(flowRangeOf(
          readingOf(page),
          endpointAt(page, 'Fields absorb the rain.', 0),
          endpointAt(page, 'E Flood gates reopen.', 0)
        )).toEqual({ kind: 'unresolved' })
      })
    }
  }
})

describe('P2c 缺证与拒绝', () => {
  it('成员中段盒缺证：unresolved（不静默跳过、不回退包围范围）', async () => {
    const page = await extractFlowPage('columns')
    const reading = readingOf(page)
    const broken = { ...reading, offsets: new Map(reading.offsets) }
    broken.offsets.delete(page.boxWithText('Water passes the lock.'))
    const start = endpointAt(page, 'A Spring water enters.', 12)
    const end = endpointAt(page, 'Runoff reaches the bay.', 10)
    expect(flowRangeOf(broken, start, end)).toEqual({ kind: 'unresolved' })
    expectSlice(flowRangeOf(reading, start, end), [[28, 185]], page.raw, flowCases[0]!.quote)
  })

  it('端点偏移越出原框跨度（局部偏移<0 或>框长）：unresolved', async () => {
    const page = await extractFlowPage('columns')
    const reading = readingOf(page)
    const box = page.boxWithText('C1 Rain fills the basin.')
    const span = page.spanOf(box)
    const end = endpointAt(page, 'D2 Water turns north.', 5)
    expect(flowRangeOf(reading, { box, offset: span.end - span.start + 1 }, end)).toEqual({ kind: 'unresolved' })
    expect(flowRangeOf(reading, { box, offset: -1 }, end)).toEqual({ kind: 'unresolved' })
  })

  it('独立内容与未解块端点：unresolved（图注、标题、强分被拒块）', async () => {
    const page = await extractFlowPage('columns')
    const reading = readingOf(page)
    const anchor = endpointAt(page, 'A Spring water enters.', 12)
    for (const text of ['Fig. 2 Basin level', 'River flow study']) {
      expect(flowRangeOf(reading, anchor, endpointAt(page, text, 0))).toEqual({ kind: 'unresolved' })
    }
    const alone = await extractFlowPage('columns', 'left-alone')
    // 端点同页：anchor 取 alone 页自身的 A 成员实框，不以另一页对象冒充
    const aloneAnchor = endpointAt(alone, 'A Spring water enters.', 12)
    expect(flowRangeOf(readingOf(alone), aloneAnchor, endpointAt(alone, 'C1 Rain fills the basin.', 0)))
      .toEqual({ kind: 'unresolved' })
  })
})

describe('P2c 合法纯范围夹具：分侧中间成员与逆序拒绝', () => {
  // 分侧成立的独立样本：未分栏带两侧各有实字（同 real 页公式+Fields 机制），
  // 右侧行夹在两段右栏正文之间且带行内真实空格
  const sideSplit = () => makeRangeReading([
    { text: 'L one.', x: 10, y: 10, w: 80, h: 10 }, { text: 'R one.', x: 210, y: 10, w: 80, h: 10 },
    { text: 'L two.', x: 10, y: 24, w: 80, h: 10 }, { text: 'R two.', x: 210, y: 24, w: 80, h: 10 },
    { text: 'L three.', x: 10, y: 38, w: 80, h: 10 }, { text: 'R three.', x: 210, y: 38, w: 80, h: 10 },
    { text: 'L mid.', x: 10, y: 62, w: 80, h: 10 },
    { text: 'R mid a', x: 210, y: 62, w: 44, h: 10 },
    { text: ' ', x: 258, y: 62, w: 4, h: 10, blank: true },
    { text: 'R mid b', x: 266, y: 62, w: 24, h: 10 },
    { text: 'L four.', x: 10, y: 86, w: 80, h: 10 }, { text: 'R four.', x: 210, y: 86, w: 80, h: 10 },
    { text: 'L five.', x: 10, y: 100, w: 80, h: 10 }, { text: 'R five.', x: 210, y: 100, w: 80, h: 10 }
  ])

  it('分侧行作中间成员：只带本侧原框与真实空格，不带对侧文字', () => {
    const fixture = sideSplit()
    const flow = pageFlowOf(fixture.reading)
    const mid = flow.memberOfBox.get(fixture.boxOf('R mid a'))!
    const lmid = flow.memberOfBox.get(fixture.boxOf('L mid.'))!
    // 左右同源（同一未分栏块）但为两个不同成员，各带本侧原字
    expect(mid.blockId).toBe(lmid.blockId)
    expect(mid.key).not.toBe(lmid.key)
    expect(mid.column).toBe('right')
    expect(lmid.column).toBe('left')
    expect(memberRaw(fixture, mid)).toBe('R mid a R mid b')
    expect(memberRaw(fixture, lmid)).toBe('L mid.')
    expectSlice(
      flowRangeOf(fixture.reading, endpointLike(fixture, 'R one.', 3), endpointLike(fixture, 'R four.', 3)),
      [[9, 12], [18, 24], [32, 40], [46, 61], [68, 71]],
      fixture.raw, 'ne.' + 'R two.R three.R mid a R mid b' + 'R f'
    )
    // 尾端点裁前缀：L four. 取前三字 [61,64)，与前段有间隔
    expect(flowRangeOf(fixture.reading, endpointLike(fixture, 'L one.', 3), endpointLike(fixture, 'L four.', 3)))
      .toEqual({
        kind: 'slice', slice: { parts: [{ start: 3, end: 6 }, { start: 12, end: 18 }, { start: 24, end: 32 }, { start: 40, end: 46 }, { start: 61, end: 64 }] }
      })
  })

  it('分侧行作端点与首成员；换栏一次成立（columnBreak=左栏段数）', () => {
    const fixture = sideSplit()
    expectSlice(
      flowRangeOf(fixture.reading, endpointLike(fixture, 'R one.', 3), endpointLike(fixture, 'R mid b', 7)),
      [[9, 12], [18, 24], [32, 40], [46, 61]], fixture.raw, 'ne.R two.R three.R mid a R mid b'
    )
    // R four. 端点不带 R five.
    expectSlice(
      flowRangeOf(fixture.reading, endpointLike(fixture, 'R mid a', 0), endpointLike(fixture, 'R four.', 3)),
      [[46, 61], [68, 71]], fixture.raw, 'R mid a R mid bR f'
    )
    expectSlice(
      flowRangeOf(fixture.reading, endpointLike(fixture, 'L one.', 3), endpointLike(fixture, 'R one.', 3)),
      [[3, 6], [12, 18], [24, 32], [40, 46], [61, 68], [75, 82], [6, 9]],
      fixture.raw, 'ne.L two.L three.L mid.L four.L five.R o', 6
    )
  })

  it('成员内栏内逆序：unresolved 不截短；顺序有间隔：按两段表示', () => {
    const reversed = makeRangeReading([
      { text: 'X one.', x: 10, y: 10, w: 80, h: 10, span: [10, 16] },
      { text: 'X two.', x: 10, y: 24, w: 80, h: 10, span: [0, 6] }
    ])
    expect(flowRangeOf(
      reversed.reading,
      { box: reversed.boxOf('X one.'), offset: 0 },
      { box: reversed.boxOf('X two.'), offset: 6 }
    )).toEqual({ kind: 'unresolved' })
    const ordered = makeRangeReading([
      { text: 'Y one.', x: 10, y: 10, w: 80, h: 10, span: [0, 6] },
      { text: 'Y two.', x: 10, y: 24, w: 80, h: 10, span: [10, 16] }
    ])
    expect(flowRangeOf(
      ordered.reading,
      { box: ordered.boxOf('Y one.'), offset: 0 },
      { box: ordered.boxOf('Y two.'), offset: 6 }
    )).toEqual({ kind: 'slice', slice: { parts: [{ start: 0, end: 6 }, { start: 10, end: 16 }] } })
  })

  it('栏内跨成员重叠：unresolved（两段正文手标偏移互相压盖，长度与原文一致）', () => {
    const fixture = makeRangeReading([
      { text: 'P one.', x: 10, y: 10, w: 80, h: 10, span: [0, 6] },
      { text: 'P two.', x: 10, y: 34, w: 80, h: 10, span: [3, 9] }
    ])
    expect(flowRangeOf(
      fixture.reading,
      endpointLike(fixture, 'P one.', 0),
      endpointLike(fixture, 'P two.', 5)
    )).toEqual({ kind: 'unresolved' })
  })

  it('原框跨度长度与原文不符：unresolved（错长=缺证，不按错长截取）', () => {
    const fixture = makeRangeReading([
      { text: 'W one.', x: 10, y: 10, w: 80, h: 10, span: [0, 4] },
      { text: 'W two.', x: 10, y: 34, w: 80, h: 10, span: [6, 12] }
    ])
    expect(flowRangeOf(
      fixture.reading,
      endpointLike(fixture, 'W one.', 0),
      endpointLike(fixture, 'W two.', 6)
    )).toEqual({ kind: 'unresolved' })
  })

  it('跨组（左右栏）重叠：unresolved；跨组原文相邻：允许并保留分界', () => {
    const twoColumn = (spans: readonly (readonly [number, number])[]) => makeRangeReading([
      { text: 'C one.', x: 10, y: 10, w: 80, h: 10, span: spans[0] },
      { text: 'D one.', x: 210, y: 10, w: 80, h: 10, span: spans[1] },
      { text: 'C two.', x: 10, y: 24, w: 80, h: 10, span: spans[2] },
      { text: 'D two.', x: 210, y: 24, w: 80, h: 10, span: spans[3] },
      { text: 'C three.', x: 10, y: 38, w: 80, h: 10, span: spans[4] },
      { text: 'D three.', x: 210, y: 38, w: 80, h: 10, span: spans[5] }
    ])
    // 重叠样本：各框 span 长度与原文一致，右栏各段与左栏互相压盖
    const overlapping = twoColumn([[0, 6], [3, 9], [20, 26], [23, 29], [40, 48], [43, 51]])
    expect(flowRangeOf(
      overlapping.reading,
      endpointLike(overlapping, 'C one.', 0),
      endpointLike(overlapping, 'D three.', 5)
    )).toEqual({ kind: 'unresolved' })
    // 相邻样本：'C three.' 长 8、'D three.' 长 8；跨组相邻允许、组内升序有间隔
    const adjacent = twoColumn([[0, 6], [6, 12], [20, 26], [26, 32], [40, 48], [48, 56]])
    expect(flowRangeOf(
      adjacent.reading,
      endpointLike(adjacent, 'C one.', 0),
      endpointLike(adjacent, 'D three.', 3)
    )).toEqual({
      kind: 'slice',
      slice: {
        parts: [{ start: 0, end: 6 }, { start: 20, end: 26 }, { start: 40, end: 48 },
          { start: 6, end: 12 }, { start: 26, end: 32 }, { start: 48, end: 51 }],
        columnBreak: 3
      }
    })
  })
})

/** 夹具端点：框内局部偏移（与 endpointAt 同式，夹具无 FlowPage 壳） */
function endpointLike(fixture: ReturnType<typeof makeRangeReading>, text: string, offset: number) {
  return { box: fixture.boxOf(text), offset }
}

/** 成员本侧原字（逐盒原文拼接） */
function memberRaw(fixture: ReturnType<typeof makeRangeReading>, member: FlowMember): string {
  return member.boxes.map((box) => fixture.reading.offsets.get(box)!.node.data).join('')
}
