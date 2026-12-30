/**
 * [P2a 保留分割事实] selection-layout-facts —— 同一次分割只读事实的直测
 * （计划 docs/superpowers/plans/2026-12-28-pdf-selection.md §2.2：带、栏、行、
 * 段界、主成员与附属引用、full-span 各实际行位置在同次分割中保留；原块序、
 * 授权优先级、成员和包络不变——旧契约由 selection-{column-layout,block-layout,
 * layout-gutter,gutter-fragment}.test.ts 继续锁定，本件只锁新增事实面）。
 *
 * 用例面=同次分割的事实可查：
 *  行事实——核心行锚、主字高、主成员（附着成员与纯空白不进主成员、不外扩判定范围）；
 *  带栏段对应——块的所属带下标、栏、段界理由（clearance/font-cluster，带界与栏内界）；
 *  栏缝支持行——已验证栏缝的实际支持行端盒引用（错行配对、紧凑栏缝逐行、
 *  短词隙不立缝、纯空白不出证据）；
 *  公式编号——附属引用单列 fragments、不进段内行，同位置其他行空缝仍 in-gutter；
 *  full-span——同带伪块的各实际行位置（不用总包络）。
 *
 * 几何与旧样本同构（错行/词隙/紧凑缝取 selection-layout-gutter 的形态；编号取
 * selection-gutter-fragment 的形态）；断言取标量与引用同一性，不整对象展开。
 */
import { describe, expect, it } from 'vitest'
import {
  authorizeBlockPoint,
  detectBlockLayout,
  type TextBlock
} from '../../../src/renderer/features/reader/interact/selection-block-layout'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'
import { groupIntoLines } from '../../../src/renderer/features/reader/interact/selection-row-lines'

/** 行盒工厂（h 缺省 10） */
const row = (x: number, y: number, w: number, h = 10): LineBox => ({ x, y, w, h })
/** flow 块（排除伪块） */
const flows = (blocks: readonly TextBlock[]): TextBlock[] => blocks.filter((b) => b.kind === 'flow')

describe('P2a 行事实：核心行锚、主字高与主成员', () => {
  it('同一行：主成员=核心盒引用；上下标、高项与纯空白只附着，不进主成员、不外扩判定范围', () => {
    const core = row(54, 100, 67)
    const sup = row(121, 104, 8, 4)
    const tall = row(54, 96, 20, 30)
    const blank: LineBox = { x: 130, y: 100, w: 12, h: 10, blank: true }
    const lines = groupIntoLines([core, sup, tall, blank], (b) => b)
    expect(lines).toHaveLength(1)
    const line = lines[0]!
    // 主成员：核心行锚取行内最高核心成员（y+0.8×h），主字高=核心高度
    expect(line.core).toHaveLength(1)
    expect(line.core[0] === core).toBe(true)
    expect(line.coreH).toBe(10)
    expect(line.anchor).toBe(108)
    // 附着成员全在 members（输入序），但不进主成员
    expect(line.members).toHaveLength(4)
    expect(line.members.map((m) => m === core || m === sup || m === tall || m === blank).every(Boolean)).toBe(true)
    // 行的判定范围只由核心成员决定：高项不外扩
    expect(line.top).toBe(100)
    expect(line.bottom).toBe(110)
  })

  it('纯空白自成一行的退化形态：主成员为空、成员只有空白盒', () => {
    const blank: LineBox = { x: 54, y: 90, w: 40, h: 10, blank: true }
    const lines = groupIntoLines([blank], (b) => b)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.core).toHaveLength(0)
    expect(lines[0]!.members).toHaveLength(1)
    expect(lines[0]!.members[0] === blank).toBe(true)
  })
})

describe('P2a 带栏段对应：所属带、栏、段界理由与段内行', () => {
  it('单栏三段：块带下标递进，段界理由=clearance（band 侧），段内行=同次分割的行事实', () => {
    const boxes = [
      row(54, 100, 374),
      row(54, 130, 374),
      row(54, 146, 374),
      row(54, 162, 374),
      row(54, 200, 374)
    ]
    const layout = detectBlockLayout(boxes)
    expect(layout.bands).toHaveLength(3)
    // 带事实：首带无来由，后两带按净空分裂；带包络与栏形态一并保留
    expect(layout.bands[0]!.fromPrev).toBeNull()
    expect(layout.bands[1]!.fromPrev).toBe('clearance')
    expect(layout.bands[2]!.fromPrev).toBe('clearance')
    expect(layout.bands[1]!.y0).toBe(130)
    expect(layout.bands[1]!.y1).toBe(172)
    expect(layout.bands[0]!.layout.kind).toBe('single')
    expect(layout.bands[0]!.layout.gutter).toBeNull()
    expect(layout.bands[0]!.layout.supportRows).toHaveLength(0)
    // 块侧：带下标与段界理由对应
    expect(layout.blocks.map((b) => b.band)).toEqual([0, 1, 2])
    expect(layout.blocks[0]!.boundary).toBeNull()
    expect(layout.blocks[1]!.boundary).toEqual({ scope: 'band', reason: 'clearance' })
    expect(layout.blocks[2]!.boundary).toEqual({ scope: 'band', reason: 'clearance' })
    // 段内行：成员=输入引用；行锚可查
    expect(layout.blocks[1]!.rows).toHaveLength(3)
    expect(layout.blocks[1]!.rows![0]!.members[0] === boxes[1]).toBe(true)
    expect(layout.blocks[1]!.rows![1]!.anchor).toBe(154)
  })

  it('栏内段界：双栏带左栏两段记 scope=column 的 clearance，右栏首段无段界', () => {
    const L = [100, 116, 132, 162, 178].map((y) => row(54, y, 67))
    const R = [100, 116, 132, 148, 164, 180].map((y) => row(318, y, 69))
    const layout = detectBlockLayout([...L, ...R])
    expect(layout.bands).toHaveLength(1)
    expect(layout.bands[0]!.layout.kind).toBe('two-column')
    const flowsOnly = flows(layout.blocks)
    expect(flowsOnly).toHaveLength(3)
    expect(flowsOnly[0]!.boundary).toBeNull()
    expect(flowsOnly[1]!.boundary).toEqual({ scope: 'column', reason: 'clearance' })
    expect(flowsOnly[2]!.boundary).toBeNull()
    // 段内行=栏内实际行：左段各行只含本栏成员
    expect(flowsOnly[0]!.rows).toHaveLength(3)
    expect(flowsOnly[1]!.rows).toHaveLength(2)
    const members = flowsOnly[0]!.rows!.flatMap((r) => r.members)
    expect(members.every((m) => L.includes(m as LineBox))).toBe(true)
    expect(members).toHaveLength(3)
  })

  it('段界理由两侧：0.76×字高净空记 clearance、字号簇变记 font-cluster；同簇小间隙不分', () => {
    const cleared = detectBlockLayout([row(54, 100, 200), row(54, 117.6, 200)])
    expect(cleared.bands).toHaveLength(2)
    expect(cleared.bands[1]!.fromPrev).toBe('clearance')
    const clustered = detectBlockLayout([row(54, 100, 200), row(54, 113, 200, 8)])
    expect(clustered.bands).toHaveLength(2)
    expect(clustered.bands[1]!.fromPrev).toBe('font-cluster')
    expect(clustered.blocks[1]!.boundary).toEqual({ scope: 'band', reason: 'font-cluster' })
    const same = detectBlockLayout([row(54, 100, 200), row(54, 113, 200, 10.5)])
    expect(same.bands).toHaveLength(1)
    expect(same.blocks[0]!.boundary).toBeNull()
  })
})

describe('P2a 栏缝支持行：已验证栏缝的实际端盒引用', () => {
  it('错行双栏：左右行上下错开时，支持行按实际重叠的行对保留（逐行端盒引用）', () => {
    const L = [10, 26, 42].map((y) => row(54, y, 100))
    const R = [18, 34, 50].map((y) => row(318, y, 100))
    const layout = detectBlockLayout([...L, ...R])
    const band = layout.bands[0]!
    expect(band.layout.gutter).toEqual({ left: 154, right: 318 })
    const supports = band.layout.supportRows
    expect(supports).toHaveLength(3)
    // 错行配对：L0→R0、L1→R0、L2→R1（支持行=实际提供净空证据的那对盒）
    expect(supports[0]!.left === L[0] && supports[0]!.right === R[0]).toBe(true)
    expect(supports[1]!.left === L[1] && supports[1]!.right === R[0]).toBe(true)
    expect(supports[2]!.left === L[2] && supports[2]!.right === R[1]).toBe(true)
    expect(supports.every((s) => s.strong)).toBe(true)
  })

  it('短词隙：多行 4px 对齐词隙不立缝——single、支持行为空，行事实仍完整', () => {
    const boxes = Array.from({ length: 5 }, (_, i) => [row(54, 10 + i * 16, 130), row(188, 10 + i * 16, 130)]).flat()
    const layout = detectBlockLayout(boxes)
    expect(layout.bands).toHaveLength(1)
    expect(layout.bands[0]!.layout.kind).toBe('single')
    expect(layout.bands[0]!.layout.gutter).toBeNull()
    expect(layout.bands[0]!.layout.supportRows).toHaveLength(0)
    const block = layout.blocks[0]!
    expect(block.rows).toHaveLength(5)
    expect(block.rows![0]!.members).toHaveLength(2)
    expect(block.rows![0]!.core).toHaveLength(2)
  })

  it('紧凑栏缝：12px 缝五行成段正文支持——支持行逐行保留；纯空白不出证据、不进主成员、不撑包络', () => {
    const L = [10, 26, 42, 58, 74].map((y) => row(54, y, 200))
    const R = [10, 26, 42, 58, 74].map((y) => row(266, y, 200))
    const blank: LineBox = { x: 54, y: 90, w: 412, h: 10, blank: true }
    const layout = detectBlockLayout([...L, blank, ...R])
    const band = layout.bands[0]!
    expect(band.layout.gutter).toEqual({ left: 254, right: 266 })
    const supports = band.layout.supportRows
    expect(supports).toHaveLength(5)
    expect(supports.every((s) => s.strong && s.left.blank !== true && s.right.blank !== true)).toBe(true)
    expect(supports[4]!.left === L[4] && supports[4]!.right === R[4]).toBe(true)
    // 纯空白：成员里有（跟随前一个有字形盒所在栏），主成员与包络都没有它
    const left = layout.blocks[0]!
    expect(left.column).toBe('left')
    expect(left.boxes.includes(blank)).toBe(true)
    const lastRow = left.rows![5]!
    expect(lastRow.core).toHaveLength(0)
    expect(lastRow.members).toHaveLength(1)
    expect(lastRow.members[0] === blank).toBe(true)
    expect(left.x1).toBe(254)
  })
})

describe('P2a 附属引用与 full-span 实际行位置', () => {
  it('公式编号：附属引用单列 fragments、不进段内行；编号实框授权本栏，同位置其他行空缝仍 in-gutter', () => {
    const L = [10, 26, 42].map((y) => row(54, y, 67))
    const num = row(130, 10, 18)
    const R = [10, 26, 42].map((y) => row(318, y, 69))
    const layout = detectBlockLayout([...L, num, ...R])
    const left = layout.blocks[0]!
    expect(left.kind).toBe('flow')
    // 附属引用：fragments 保留原盒引用，boxes 含它，段内行不含它
    expect(left.fragments).toHaveLength(1)
    expect(left.fragments![0] === num).toBe(true)
    expect(left.boxes[3] === num).toBe(true)
    expect(left.rows!.flatMap((r) => r.members).includes(num)).toBe(false)
    // 支持行不是编号：缝证据来自实际成对正文行
    expect(layout.bands[0]!.layout.supportRows).toHaveLength(3)
    expect(layout.bands[0]!.layout.supportRows.every((s) => s.left !== num && s.right !== num)).toBe(true)
    // 授权边界不变：编号实框内授权左栏块，同 x 落在其他行的空缝不授权
    expect(authorizeBlockPoint(layout, { x: 140, y: 15 })).toEqual({ authorized: true, blockId: left.id })
    expect(authorizeBlockPoint(layout, { x: 140, y: 31 })).toEqual({ authorized: false, reason: 'in-gutter' })
  })

  it('同带 full-span 各实际行位置：一枚伪块两行的事实行位置各自成立，不用总包络', () => {
    const c1 = row(10, 2, 280)
    const c2 = row(10, 20, 280)
    const L = [10, 26, 42, 58].map((y) => row(10, y, 80))
    const R = [10, 26, 42, 58].map((y) => row(210, y, 80))
    const layout = detectBlockLayout([c1, c2, ...L, ...R])
    const span = layout.blocks.find((b) => b.kind === 'full-span')!
    expect(span.rows).toHaveLength(2)
    // 各实际行位置：两行的事实行范围分别成立（总包络 2..30 不替代行位置）
    expect(span.rows![0]!.members[0] === c1).toBe(true)
    expect(span.rows![0]!.top).toBe(2)
    expect(span.rows![0]!.bottom).toBe(12)
    expect(span.rows![1]!.members[0] === c2).toBe(true)
    expect(span.rows![1]!.top).toBe(20)
    expect(span.rows![1]!.bottom).toBe(30)
    expect(span.y0).toBe(2)
    expect(span.y1).toBe(30)
    expect(span.band).toBe(0)
    // 同带栏缝与栏块照常成立
    expect(layout.bands[0]!.layout.gutter).toEqual({ left: 90, right: 210 })
    expect(flows(layout.blocks)).toHaveLength(2)
  })
})
