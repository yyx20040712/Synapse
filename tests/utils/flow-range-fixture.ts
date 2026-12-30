/**
 * P2c 测试辅助：为 selection-flow-range 组装同一次 PageLayoutReading 形状的
 * 纯数据输入。两类来源：
 * ①真实 PDF.js 页项（pdf-flow-page.FlowPage）→ 补齐 offsets/member 映射——
 *   selection-flow 的 pageFlowOf 经 span.node.data 读原文，测试用只含 data 的
 *   Text 替身（被测件不触 node 的其他属性）；
 * ②合法纯范围夹具（手标几何+手标偏移的 LineBox）→ detectBlockLayout 同一次
 *   分割，偏移按盒序连续编号或逐盒手标（栏内逆序夹具用）。
 */
import type { NodeSpan } from '../../src/renderer/features/reader/anchors/annotation-anchor'
import { detectBlockLayout, type BlockLayout } from '../../src/renderer/features/reader/interact/selection-block-layout'
import type { LineBox } from '../../src/renderer/features/reader/interact/selection-column-layout'
import type { PageLayoutReading } from '../../src/renderer/features/reader/interact/selection-page-layout'
import type { FlowRangeEndpoint } from '../../src/renderer/features/reader/interact/selection-flow-range'
import type { FlowPage } from './pdf-flow-page'

/** 只含 data 的 Text 替身（纯数据，不挂 DOM） */
function fakeNode(data: string): Text {
  return { data } as unknown as Text
}

/** 真实页项 → 同一次读取：offsets/member 与块表引用同一批盒对象 */
export function readingOf(page: FlowPage): PageLayoutReading {
  const offsets = new Map<LineBox, NodeSpan>()
  const member = new Map<LineBox, number>()
  for (const block of page.layout.blocks) {
    for (const box of block.boxes) {
      const { start, end } = page.spanOf(box)
      offsets.set(box, { node: fakeNode(page.textOf(box)), start, end })
      member.set(box, block.id)
    }
  }
  return { items: [], layout: page.layout, member, offsets }
}

/** 端点：原框+框内局部 UTF-16 字符偏移（与 flowPoints/DOM Text 端点同口径；
 * 全局位置由被测函数按本次 NodeSpan.start 换算） */
export function endpointAt(page: FlowPage, line: string, offset: number): FlowRangeEndpoint {
  return { box: page.boxWithText(line), offset }
}

/** 夹具盒：text/x/y/w/h 必填；span 缺省按盒序连续编号，手标时给 [start,end) */
export interface RangeBox {
  text: string
  x: number
  y: number
  w: number
  h: number
  blank?: boolean
  span?: readonly [number, number]
}

export interface RangeFixture {
  reading: PageLayoutReading
  layout: BlockLayout
  /** 缺省编号下的页内原文（手标偏移的夹具不保证与 raw 对应，改用 offsets 断言） */
  raw: string
  boxOf: (text: string) => LineBox
}

/** 手标几何+偏移 → 同一次分割与读取（合法纯范围夹具，无 DOM/PDF 依赖） */
export function makeRangeReading(boxes: readonly RangeBox[]): RangeFixture {
  const lineBoxes: LineBox[] = boxes.map((b) => ({
    x: b.x, y: b.y, w: b.w, h: b.h,
    ...(b.blank === true ? { blank: true as const } : {})
  }))
  const layout = detectBlockLayout(lineBoxes)
  const offsets = new Map<LineBox, NodeSpan>()
  const member = new Map<LineBox, number>()
  let raw = ''
  const textByBox = new Map<LineBox, string>()
  for (const [i, b] of boxes.entries()) {
    const box = lineBoxes[i]!
    const span = b.span ?? [raw.length, raw.length + b.text.length]
    raw += b.text
    textByBox.set(box, b.text)
    offsets.set(box, { node: fakeNode(b.text), start: span[0]!, end: span[1]! })
  }
  for (const block of layout.blocks) {
    for (const box of block.boxes) member.set(box, block.id)
  }
  return {
    reading: { items: [], layout, member, offsets },
    layout,
    raw,
    boxOf: (text) => {
      const box = lineBoxes.find((b) => textByBox.get(b) === text)
      if (box === undefined) throw new Error(`夹具缺少盒：${text}`)
      return box
    }
  }
}
