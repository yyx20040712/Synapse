/** P0 只验参照页：真 PDF.js 页项、图形和手标原段。不是手势、阅读顺序或保存验收。 */
import { describe, expect, it } from 'vitest'
import { createFlowPdf, type FlowOrder, type FlowVariant } from '../../utils/pdf-flow'
import { flowCases, flowItems, flowPoints, interleavedGaps } from '../../utils/pdf-flow-reference'

async function extract(order: FlowOrder, variant: FlowVariant = 'body') {
  const { getDocument, OPS } = await import('pdfjs-dist')
  const pdf = await getDocument({ data: createFlowPdf(order, variant), useSystemFonts: true }).promise
  try {
    const page = await pdf.getPage(2)
    const content = await page.getTextContent()
    const ops = await page.getOperatorList()
    const paths = ops.fnArray.flatMap((fn, i) => fn === OPS.constructPath ? [String(ops.argsArray[i][1])] : [])
    let raw = ''
    const items = content.items.flatMap((item) => {
      if (!('str' in item)) return []
      if (!item.str) {
        expect(item.hasEOL && item.width === 0).toBe(true)
        return []
      }
      const start = raw.length
      raw += item.str
      return [{
        str: item.str, start, x: item.transform[4]!, y: item.transform[5]!,
        size: item.transform[0]!, width: item.width, dir: item.dir
      }]
    })
    return { items, raw, paths }
  } finally {
    await pdf.destroy()
  }
}

type Sample = Awaited<ReturnType<typeof extract>>
const glyphs = (page: Sample) => page.items.filter((t) => t.str.trim())
function row(page: Sample, line: string) {
  const item = page.items.find((t) => t.str === line)
  if (!item) throw new Error(`缺少页项：${line}`)
  return item
}

function checkItems(page: Sample, order: FlowOrder, single = false) {
  const expected: { str: string; start: number }[] = flowItems.filter(([, start]) => !single || start < 198)
    .map(([str, col, inter]) => ({ str, start: order === 'columns' ? col : inter }))
  if (order === 'interleaved') {
    for (const start of interleavedGaps) expected.push({ str: ' ', start })
  }
  expected.sort((a, b) => a.start - b.start)
  // 不 trim、不消空白，不把空串换行标记算作字符。比较有限的字符串而非 PDF 对象。
  const signature = ({ str, start }: { str: string; start: number }) => `${start}:${str}`
  expect(page.items.map(signature)).toEqual(expected.map(signature))
  expect(page.raw.length).toBe(single ? 198 : order === 'columns' ? 359 : 367)
}

function checkQuote(page: Sample, order: FlowOrder, ref: (typeof flowCases)[number]) {
  const { left, right } = ref[order]
  const parts = [...left, ...right]
  const quote = parts.map(([start, end]) => page.raw.slice(start, end)).join('')
  expect(quote, `${order} ${ref.name}`).toBe(ref.quote)
  for (const text of ref.exclude) expect(quote).not.toContain(text)
  const start = parts[0]![0]
  const end = parts.at(-1)![1]
  for (const reverse of [false, true]) {
    const points = reverse ? ref.reverse : ref.forward
    const actual = points.map((key) => {
      const { line, offset } = flowPoints[key]
      return row(page, line).start + offset
    })
    expect(actual).toEqual(reverse ? [end, start] : [start, end])
  }
}

describe('P0 错行正文的两种 PDF 内容流', () => {
  for (const order of ['columns', 'interleaved'] as const) {
    it(`${order}：逐项核实原文、空白和半开偏移`, async () => {
      checkItems(await extract(order), order)
    })
  }

  it('同视觉：错行双栏、分段、公式上下标及编号、无字插图和图注位置一致', async () => {
    const cols = await extract('columns')
    const inter = await extract('interleaved')
    const visual = (page: Sample) => glyphs(page).map(({ str, x, y, size, width, dir }) =>
      `${str}:${x},${y},${size},${width},${dir}`).sort()
    expect(visual(inter)).toEqual(visual(cols))
    expect(cols.paths).toEqual(['168,242,194,256,225,246,265,259'])
    expect(inter.paths).toEqual(cols.paths)
    const at = (line: string) => row(cols, line)
    expect(at('River flow study').y).toBeGreaterThan(at(flowPoints.a.line).y)
    for (const [line, x, y, size] of [
      [flowPoints.a.line, 12, 330, 10], [flowPoints.b.line, 12, 292, 10],
      ['Q = A', 46, 254, 10], ['i', 72, 251, 7], ['v', 80, 254, 10], ['2', 85, 258, 7], ['(5)', 107, 254, 10],
      [flowPoints.c1.line, 12, 230, 10], ['C2 Crests move slowly.', 12, 192, 10],
      [flowPoints.d1.line, 162, 324, 10], [flowPoints.d2.line, 162, 286, 10],
      [flowPoints.caption.line, 162, 224, 8], ['at the weir.', 162, 212, 8], ['E Flood gates reopen.', 162, 186, 10]
    ] as const) {
      const item = at(line)
      expect([item.x, item.y, item.size], line).toEqual([x, y, size])
    }
    for (const start of interleavedGaps) {
      const gap = inter.items.find((t) => t.start === start)!
      expect(gap.str).toBe(' ')
      expect(gap.x + gap.width).toBeCloseTo(162, 3)
    }
  })

  it('S1 单栏：保留 A 至 C2 及完整公式，不含对栏', async () => {
    const single = await extract('columns', 'single')
    expect(single.items.some((t) => t.str === flowPoints.d1.line)).toBe(false)
    checkItems(single, 'columns', true)
    checkQuote(single, 'columns', flowCases.find((ref) => ref.name === 'S1')!)
  })

  for (const ref of flowCases) {
    it(`${ref.name}：双流按正反端点核对实字和排除项`, async () => {
      for (const order of ['columns', 'interleaved'] as const) checkQuote(await extract(order), order, ref)
    })
  }
})

describe('P0 独立内容与证据对照', () => {
  for (const side of ['left', 'right'] as const) {
    it(`S4 ${side}：多行题签替换换栏边界正文，并可移到单侧独占的水平带`, async () => {
      for (const alone of [false, true]) {
        const page = await extract('columns', alone ? `${side}-alone` : side)
        const left = side === 'left'
        const caption = glyphs(page).filter((t) => t.str === 'Fig. 2 Side channel' || t.str === 'fed by runoff.')
        expect(caption.map((t) => t.str)).toEqual(['Fig. 2 Side channel', 'fed by runoff.'])
        expect(caption.every((t) => t.x === (left ? 12 : 162))).toBe(true)
        expect(caption[0]!.y - caption[1]!.y).toBe(12)
        expect(page.raw).not.toContain(left ? 'C2 Crests' : 'D1 Drops')
        expect(page.raw).toContain(left ? flowPoints.c1.line : flowPoints.d2.line)
        const other = glyphs(page).filter((t) => t.x === (left ? 162 : 12))
        const distance = left ? Math.min(...other.map((t) => t.y)) - caption[0]!.y
          : caption[1]!.y - Math.max(...other.map((t) => t.y))
        expect(distance > 20).toBe(alone)
      }
    })
  }

  it('S4 通栏标题横跨中缝，上下各有两栏正文', async () => {
    const page = await extract('interleaved', 'divider')
    expect(page.raw).toContain('Seasonal flow changes')
    const heading = row(page, 'Seasonal flow changes')
    expect(heading.x < 120 && heading.x + heading.width > 162).toBe(true)
    for (const x of [12, 162]) {
      const side = glyphs(page).filter((t) => t.x === x && t.size === 10)
      expect(side.filter((t) => t.y > heading.y).length).toBeGreaterThanOrEqual(3)
      expect(side.filter((t) => t.y < heading.y).length).toBeGreaterThanOrEqual(3)
    }
  })

  it('S5 空白：D 与 E 保留原位，去掉题签、说明和图形', async () => {
    const page = await extract('columns', 'blank')
    expect(page.raw).not.toContain(flowPoints.caption.line)
    expect(page.paths.length).toBe(0)
    expect(row(page, 'Rain ends before dawn.').y).toBe(272)
    expect(row(page, 'E Flood gates reopen.').y).toBe(186)
    expect(glyphs(page).some((t) => t.x === 162 && t.y < 272 && t.y > 186)).toBe(false)
  })

  it('S5 混排：题签与 E 同字号、同起边、等行距，不留明确分界', async () => {
    const page = await extract('columns', 'mixed')
    const rows = [flowPoints.caption.line, 'at the weir.', 'E Flood gates reopen.'].map((t) => row(page, t))
    expect(rows.map((t) => `${t.x}/${t.size}/${t.y}`)).toEqual(['162/10/214', '162/10/200', '162/10/186'])
  })

  it('S5 竞争：同一说明下方并列两组文字，不能预设唯一后继', async () => {
    const page = await extract('interleaved', 'fork')
    expect(page.raw).toContain(flowPoints.caption.line)
    for (const y of [186, 172]) {
      const rows = glyphs(page).filter((t) => t.y === y && t.x >= 162)
      expect(rows.map((t) => t.x)).toEqual([162, 232])
      expect(rows[0]!.x + rows[0]!.width).toBeLessThan(rows[1]!.x)
    }
  })

  it('S6 重开对照：只换 S2 中段的等长词，两端原文及偏移不动', async () => {
    const before = await extract('interleaved')
    const after = await extract('interleaved', 'revised')
    expect(after.raw.slice(70, 92)).toBe('Winds raise the waves.')
    expect(after.raw.slice(0, 70)).toBe(before.raw.slice(0, 70))
    expect(after.raw.slice(92)).toBe(before.raw.slice(92))
  })
})
