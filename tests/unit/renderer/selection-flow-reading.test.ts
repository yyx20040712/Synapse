// @vitest-environment jsdom
/**
 * [P2b §2.3] selection-flow-reading —— 按本次 PageLayoutReading 复用（P2c 接口面）
 * （pageFlowOf 以页层 offsets 作原文读取器；memberSpans 按成员盒逐盒给原始
 * 跨度；isInlineBlank 区分行内真实空格与行末/栏间空白。层桩形态与
 * selection-layout-facts-page.test.ts 同式。）
 */
import { afterEach, describe, expect, it } from 'vitest'
import { stubRectOf } from '../../utils/geometry'
import { readPageLayout } from '../../../src/renderer/features/reader/interact/selection-page-layout'
import { pageFlowOf, memberSpans, isInlineBlank } from '../../../src/renderer/features/reader/interact/selection-flow'

interface Spec {
  text: string
  box: { left: number; right: number; top: number; bottom: number }
}

function makeLayer(specs: readonly Spec[]): HTMLElement {
  const page = document.createElement('div')
  page.dataset.pageRoot = '1'
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  stubRectOf(layer, { left: 0, top: 0, right: 320, bottom: 120 })
  for (const s of specs) {
    const el = document.createElement('span')
    el.textContent = s.text
    stubRectOf(el, s.box)
    layer.append(el)
  }
  page.append(layer)
  document.body.append(page)
  return layer
}

/** 双栏页层：左栏首行拆三段（含行内空格），右栏首行后附行末空白 */
const specs: Spec[] = [
  { text: 'LEFT', box: { left: 10, right: 40, top: 10, bottom: 20 } },
  { text: ' ', box: { left: 44, right: 48, top: 10, bottom: 20 } },
  { text: 'ONE', box: { left: 52, right: 90, top: 10, bottom: 20 } },
  { text: 'LEFT TWO', box: { left: 10, right: 90, top: 26, bottom: 36 } },
  { text: 'LEFT THREE', box: { left: 10, right: 90, top: 42, bottom: 52 } },
  { text: 'RIGHT ONE', box: { left: 210, right: 290, top: 10, bottom: 20 } },
  { text: 'RIGHT TWO', box: { left: 210, right: 290, top: 26, bottom: 36 } },
  { text: 'RIGHT THREE', box: { left: 210, right: 290, top: 42, bottom: 52 } },
  { text: ' ', box: { left: 294, right: 302, top: 10, bottom: 20 } }
]

afterEach(() => {
  document.body.replaceChildren()
})

describe('P2b 按本次读取复用：板块成员与原始跨度', () => {
  it('pageFlowOf：同栏三行接续并换栏合并；成员跨度逐盒还原成员原文', () => {
    const layer = makeLayer(specs)
    const reading = readPageLayout(layer)!
    const flow = pageFlowOf(reading)
    expect(flow.sections).toHaveLength(1)
    expect(flow.sections[0]!.members.map((m) => m.column)).toEqual(['left', 'right'])
    const left = flow.sections[0]!.members[0]!
    expect(left.index).toBe(0)
    const spans = memberSpans(reading, left)
    expect(spans.map((span) => span.node.data)).toEqual(['LEFT', ' ', 'ONE', 'LEFT TWO', 'LEFT THREE'])
    expect(spans.map((span) => span.end - span.start)).toEqual([4, 1, 3, 8, 10])
    expect(readPageLayout(layer) === reading).toBe(true)
  })

  it('pageFlowOf：同一 PageLayoutReading 复用同一结果，另一 reading 对象重建', () => {
    const layer = makeLayer(specs)
    const reading = readPageLayout(layer)!
    const first = pageFlowOf(reading)
    const second = pageFlowOf(reading)
    expect(second === first).toBe(true)
    expect(first.sections).toHaveLength(1)
    // 换版：另一 reading 对象（同几何新层）重建——结果等价、对象身份不同
    const rebuilt = pageFlowOf(readPageLayout(makeLayer(specs))!)
    expect(rebuilt === first).toBe(false)
    expect(rebuilt.sections).toHaveLength(first.sections.length)
    expect(rebuilt.sections[0]!.members).toHaveLength(first.sections[0]!.members.length)
  })

  it('isInlineBlank：行内空格属成员原文；行末/栏间空白不入选', () => {
    const layer = makeLayer(specs)
    const reading = readPageLayout(layer)!
    const flow = pageFlowOf(reading)
    const left = flow.sections[0]!.members[0]!
    const right = flow.sections[0]!.members[1]!
    const inline = left.boxes.find((box) => box.blank === true)!
    const inlineRow = left.block.rows!.find((row) => row.members.includes(inline))!
    expect(isInlineBlank(inline, inlineRow)).toBe(true)
    const edge = right.boxes.filter((box) => box.blank === true)
    expect(edge.length).toBeGreaterThan(0)
    for (const blank of edge) {
      const row = right.block.rows!.find((r) => r.members.includes(blank))!
      expect(isInlineBlank(blank, row)).toBe(false)
    }
  })
})
