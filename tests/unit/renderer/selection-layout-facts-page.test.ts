// @vitest-environment jsdom
/**
 * [P2a 保留分割事实] selection-layout-facts-page —— 页层按原盒查询分割事实
 * （计划 §2.2：selection-page-layout 按原盒引用关联节点、文字和原始跨度；
 * 后续按原盒查原文偏移、节点与同次分割事实，不另分一次）。
 *
 * 用例面=读取口新增事实面：
 *  原文偏移——原盒 → 页内原文跨度（collectSpans 同口径：节点+半开区间）；
 *  事实查询——原盒 → 节点/偏移/块/带/栏/段界/所在行/主附归属，行对象与块内
 *  行事实同一（同一引用=查询不重跑分割）；
 *  附属编号与纯空白在页层样本中的归属；未知盒返回 null；复用期同一结果。
 *
 * 层桩形态与 selection-layout-readback.test.ts 同式（本仓既有 jsdom 页层桩，
 * 未入共享工厂——局部 make* 工厂按 tests/utils/geometry 命名规范）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { stubRectOf } from '../../utils/geometry'
import { boxFactsOf, readPageLayout } from '../../../src/renderer/features/reader/interact/selection-page-layout'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'

interface Spec {
  id: string
  text: string
  box: { left: number; right: number; top: number; bottom: number }
}

/** 页层桩：页根+文字层+span 序（层本地盒由 stubRectOf 给出）。
 *  成员合同=输入引用恒定：事实查询用的原盒取自 reading.items（按节点所在
 *  span 找回量测项的盒对象），不另造盒对象 */
function makeLayer(specs: readonly Spec[]): {
  layer: HTMLElement
  boxOf: (reading: { items: readonly { text: Text; box: LineBox }[] }, id: string) => LineBox
} {
  const page = document.createElement('div')
  page.dataset.pageRoot = '1'
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  stubRectOf(layer, { left: 0, top: 0, right: 300, bottom: 120 })
  const els = new Map<string, HTMLSpanElement>()
  for (const s of specs) {
    const el = document.createElement('span')
    el.textContent = s.text
    stubRectOf(el, s.box)
    layer.append(el)
    els.set(s.id, el)
  }
  page.append(layer)
  document.body.append(page)
  return {
    layer,
    boxOf: (reading, id) => {
      const el = els.get(id)!
      const item = reading.items.find((it) => it.text.parentElement === el)!
      return item.box
    }
  }
}

/** 双栏页层：左 3 行+纯空白+缝内编号+右 3 行（编号与空白同一行） */
const specs = (): Spec[] => [
  { id: 'L1', text: 'LEFT ONE', box: { left: 10, right: 90, top: 10, bottom: 20 } },
  { id: 'L2', text: 'LEFT TWO', box: { left: 10, right: 90, top: 26, bottom: 36 } },
  { id: 'L3', text: 'LEFT THREE', box: { left: 10, right: 90, top: 42, bottom: 52 } },
  { id: 'BLANK', text: ' ', box: { left: 96, right: 204, top: 10, bottom: 20 } },
  { id: 'NUM', text: '(5)', box: { left: 132, right: 148, top: 10, bottom: 20 } },
  { id: 'R1', text: 'RIGHT ONE', box: { left: 210, right: 290, top: 10, bottom: 20 } },
  { id: 'R2', text: 'RIGHT TWO', box: { left: 210, right: 290, top: 26, bottom: 36 } },
  { id: 'R3', text: 'RIGHT THREE', box: { left: 210, right: 290, top: 42, bottom: 52 } }
]

afterEach(() => {
  document.body.replaceChildren()
})

describe('P2a 页层按原盒查分割事实', () => {
  it('原文偏移：原盒 → 节点+半开区间（collectSpans 同口径），items 全覆盖可重建页内全文', () => {
    const f = makeLayer(specs())
    const reading = readPageLayout(f.layer)!
    expect(reading.offsets instanceof Map).toBe(true)
    expect(reading.offsets.size).toBe(reading.items.length)
    const l1 = f.boxOf(reading, 'L1')
    const span = reading.offsets.get(l1)!
    expect(span.start).toBe(0)
    expect(span.end).toBe(8)
    expect(span.node.data).toBe('LEFT ONE')
    // 节点与原文跨度同源：每个原盒的跨度=其节点全文长度
    let full = ''
    for (const it of reading.items) {
      const s = reading.offsets.get(it.box)!
      expect(s.end - s.start).toBe(it.text.data.length)
      expect(s.node === it.text).toBe(true)
      full += it.text.data
    }
    expect(full).toBe('LEFT ONELEFT TWOLEFT THREE (5)RIGHT ONERIGHT TWORIGHT THREE')
  })

  it('按原盒查事实：偏移+块+带+栏+段界+所在行，行对象与块内行同一（不重跑分割）', () => {
    const f = makeLayer(specs())
    const reading = readPageLayout(f.layer)!
    const l1 = f.boxOf(reading, 'L1')
    const facts = boxFactsOf(reading, l1)!
    expect(facts.span.start).toBe(0)
    expect(facts.block.id).toBe(reading.member.get(l1))
    expect(facts.band).toBe(0)
    expect(facts.column).toBe('left')
    expect(facts.boundary).toBeNull()
    // 行事实=同次分割保留的对象：身份同一，非查询重算
    const leftBlock = reading.layout.blocks[reading.member.get(l1)!]!
    expect(facts.row).toBe(leftBlock.rows![0])
    expect(facts.row!.members.includes(l1)).toBe(true)
    expect(facts.fragment).toBe(false)
    // 复用期再查同一结果（同一 reading 对象）
    expect(readPageLayout(f.layer) === reading).toBe(true)
    expect(boxFactsOf(readPageLayout(f.layer)!, l1)!.row).toBe(leftBlock.rows![0])
  })

  it('缝内编号：附属归属 fragment=true、无段内行；纯空白附行不进主成员', () => {
    const f = makeLayer(specs())
    const reading = readPageLayout(f.layer)!
    const num = f.boxOf(reading, 'NUM')
    const numFacts = boxFactsOf(reading, num)!
    expect(numFacts.fragment).toBe(true)
    expect(numFacts.column).toBe('left')
    expect(numFacts.row).toBeUndefined()
    // 编号原文跨度接在左栏行与右栏行之间的空白后
    expect(numFacts.span.start).toBe(27)
    expect(numFacts.span.end).toBe(30)
    expect(numFacts.span.node.data).toBe('(5)')
    const blank = f.boxOf(reading, 'BLANK')
    const blankFacts = boxFactsOf(reading, blank)!
    expect(blankFacts.fragment).toBe(false)
    expect(blankFacts.row!.members.includes(blank)).toBe(true)
    expect(blankFacts.row!.core.includes(blank)).toBe(false)
    expect(blankFacts.row!.core.length).toBeGreaterThan(0)
  })

  it('未知盒返回 null；右栏盒查得右栏事实', () => {
    const f = makeLayer(specs())
    const reading = readPageLayout(f.layer)!
    expect(boxFactsOf(reading, { x: 500, y: 500, w: 1, h: 1 })).toBeNull()
    const r1 = f.boxOf(reading, 'R1')
    const facts = boxFactsOf(reading, r1)!
    expect(facts.column).toBe('right')
    expect(facts.boundary).toBeNull()
    expect(facts.row!.members.includes(r1)).toBe(true)
  })
})
