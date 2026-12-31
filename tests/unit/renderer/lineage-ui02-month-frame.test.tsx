// @vitest-environment jsdom
/**
 * [UI02 第 6 项「月内落槽」] 月框稀疏排布与拖动预览的渲染合约（先红后绿）。
 * 依据：需求 UI02「月内落槽」与专项验收第 2 条（docs/design/2026-12-14_folder-workflow-requirements.md）、
 * 实施计划第 6 项；INV-75、98、100、140、145、185、186、INV-SLOTGRID-01。写入、历史与撤销重做见
 * lineage-ui02-slot-history.test.ts；指针→目标格、下拉带与回弹的会话几何由 card-drag-grid／
 * drag-session-geometry 各件承担；577 地板、横滚、行距与 padding 回落的既有锁不在本件重复。本件只锁
 * 渲染面的行为：格号→行列投射、实态槽的在流位置、候选格、扩框整行、拖卡保育与会话接线。
 *
 * 投射方式：真实 TimelineYears 直挂 dragSlot（insertIdx=目标格号，grid=拖前分布冻结）；末组用真实
 * LineageTimeline 走指针会话，核对会话→月框→settle 的接线。期望一律写字面：行内格位序列里卡=节点号、
 * 空洞=·、实态槽=其真实文字「置 入」（在流，占在对应行列）；候选格坐标=（12＋奇行 100＋200×列，
 * 38＋144×行）；528=3/2（格 0–2 第一行、3–4 第二行），728=4/3（0–3、4–6）。
 * always-active 裸 describe。
 */
import { act } from 'react'
import type { ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageNode } from '../../../src/shared/models/lineage'
import type { LineageLandingTarget } from '../../../src/renderer/features/lineage/lineage-session-model'
import type { DragSlotPreview } from '../../../src/renderer/features/lineage/drag-session-model'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { groupTimeline } from '../../../src/renderer/features/lineage/lineage-timeline'
import { TimelineYears } from '../../../src/renderer/features/lineage/TimelineYears'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 实态槽的真实文字（行内格位序列用它记实态槽） */
const MARK = '置 入'

function node(id: string, slot: number | null, slotWidth: number | null, month = 9): LineageNode {
  return {
    id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022, x: null, y: null, month, slot, slotWidth,
    folderId: '__main__', createdAt: 't', updatedAt: 't'
  }
}
/** 手调组：格号 cells 与同一规范宽 width */
const manual = (width: number, cells: number[], month = 9): LineageNode[] =>
  cells.map((cell, i) => node('甲乙丙丁戊'[i]!, cell, width, month))
/** 自动排布的甲乙丙（slot=紧凑格号、无规范宽）——预览例与指针会话用 */
const plain = (count: number): LineageNode[] => Array.from({ length: count }, (_, i) => node('甲乙丙'[i]!, i, null))
/** 自动组 A–E：无规范宽（slots 可给旧版遗留序号） */
const auto = (count: number, month = 9, slots?: number[]): LineageNode[] =>
  Array.from({ length: count }, (_, i) => node('ABCDE'[i]!, slots?.[i] ?? null, null, month))

let root: Root | null = null
let host: HTMLDivElement | null = null
let rafs: FrameRequestCallback[] = []
const reorder = vi.fn()

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}
const cardOf = (id: string): HTMLElement => req(`.tl-card[data-node-id="${id}"]`) as HTMLElement
const frames = (): HTMLElement[] => Array.from(host?.querySelectorAll('.month-frame') ?? []) as HTMLElement[]
const render = (el: ReactElement): void => {
  act(() => {
    root?.render(el)
  })
}
function mount(el: ReactElement): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  render(el)
}
const years = (nodes: LineageNode[], frameW: number, dragSlot: DragSlotPreview | null = null): ReactElement => (
  <TimelineYears
    groups={groupTimeline(nodes)}
    pubNos={new Map()}
    paperMetrics={{}}
    selectedNodeId={null}
    frameW={frameW}
    dragSlot={dragSlot}
    onCardClick={() => undefined}
  />
)
const timelineEl = (nodes: LineageNode[]): ReactElement => (
  <LineageTimeline nodes={nodes} edges={[]} onNodeClick={() => undefined} onReorderMonthSlots={reorder} />
)

/** 各 .tl-row 的在流子元素（离流拖卡不计——它挂在保育行末位） */
const rowsOf = (frame: HTMLElement): Element[][] =>
  Array.from(frame.querySelectorAll(':scope > .tl-row')).map((row) =>
    Array.from(row.children).filter((el) => !el.classList.contains('dragging'))
  )
/** 行列投射：卡=节点号、空洞=·、实态槽=真实文字「置 入」；行末空洞无元素不记 */
const layoutOf = (frame: HTMLElement): string[][] =>
  rowsOf(frame).map((cells) => {
    const out = cells.map((el) =>
      el.classList.contains('tl-card')
        ? ((el as HTMLElement).dataset.nodeId ?? '?')
        : el.classList.contains('drag-slot')
          ? MARK
          : '·'
    )
    while (out[out.length - 1] === '·') out.pop()
    return out
  })
/** 候选槽坐标（inline left/top 字面——.cand 绝对定位），按文档序 */
const slotSpots = (frame: HTMLElement, sel: string): string[] =>
  Array.from(frame.querySelectorAll<HTMLElement>(sel)).map((el) => `${el.style.left},${el.style.top}`)
/** 格 (行,列) 的坐标字面——候选定位与在流格位同一算式 */
const SPOT = (row: number, col: number): string => `${12 + (row % 2) * 100 + 200 * col}px,${38 + 144 * row}px`
const cardSpots = (frame: HTMLElement): string[] =>
  layoutOf(frame).flatMap((cells, r) => cells.flatMap((c, k) => (c !== '·' && c !== MARK ? [SPOT(r, k)] : [])))
const markSpots = (frame: HTMLElement): string[] =>
  rowsOf(frame).flatMap((cells, r) =>
    cells.flatMap((el, k) => (el.classList.contains('drag-slot') ? [SPOT(r, k)] : []))
  )
/** 空洞只是占位：不是卡、无节点号、无文字；静态不画任何槽位 */
const holesBare = (frame: HTMLElement): void => {
  for (const hole of Array.from(frame.querySelectorAll<HTMLElement>('.tl-row > :not(.tl-card)'))) {
    expect(hole.hasAttribute('data-node-id'), '空洞不带节点号').toBe(false)
    expect(hole.textContent, '空洞无文字').toBe('')
  }
  expect(frame.querySelector('.drag-slot'), '静态不画槽位').toBeNull()
}
/** 唯一加深目标：恰一个 .drag-slot.target、真实文字「置 入」、在流占在 (行,列) 格位（对应兄弟之间）。
 *  DOM 引用比较先提成布尔再断言（失败报告不展开节点） */
const target = (frame: HTMLElement, row: number, col: number): void => {
  const marks = frame.querySelectorAll('.drag-slot.target')
  expect(marks).toHaveLength(1)
  expect(marks[0]?.textContent).toBe('置 入')
  expect(rowsOf(frame)[row]?.[col] === marks[0], `实态槽在 (${row},${col})`).toBe(true)
}
/** 候选与在流卡、实态槽零重叠（非扩框候选 mask 沿承） */
function disjoint(frame: HTMLElement): void {
  const taken = new Set(cardSpots(frame))
  const marks = markSpots(frame)
  const cands = slotSpots(frame, '.drag-slot.cand')
  expect(marks.every((s) => !taken.has(s)), '实态槽不压在流卡').toBe(true)
  expect(cands.every((s) => !taken.has(s) && !marks.includes(s)), '候选不压在流卡、不与实态槽重复').toBe(true)
}
/** 拖卡离流驻保育行：.dragging 且挂该行末位（INV-140 同父保育）——DOM 引用比较先提成布尔 */
const fostered = (frame: HTMLElement, id: string, row: number): void => {
  const card = cardOf(id)
  expect(card.classList.contains('dragging')).toBe(true)
  expect(card.parentElement === frame.querySelectorAll(':scope > .tl-row')[row], `拖卡驻保育行 ${row}`).toBe(true)
  expect(card.parentElement?.lastElementChild === card, '拖卡挂保育行末位').toBe(true)
}

const pointer = (type: string, x: number, y: number, el: Element | Document = document): void => {
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }))
  })
}
const flushRaf = (): void => {
  act(() => {
    rafs.splice(0).forEach((cb) => cb(performance.now()))
  })
}
const fireEnd = (el: Element): void => {
  act(() => {
    el.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'translate' }))
  })
}

beforeEach(() => {
  reorder.mockClear()
  useLineageViewStore.setState({ focusSet: [], navCollapsed: false, navWidth: 208 })
  rafs = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    rafs.push(cb)
    return rafs.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
})
afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('UI02-6 静态稀疏排布（真实 TimelineYears 投射 slot/slotWidth）', () => {
  it('同序 [甲0,乙1,丙4]@528（3/2）：丙格 4=第二行右，甲乙仍在第一行，DOM 序甲乙丙；空洞不伪装成实卡', () => {
    mount(years(manual(528, [0, 1, 4]), 549.8))
    const frame = frames()[0]!
    expect(layoutOf(frame)).toEqual([['甲', '乙'], ['·', '丙']])
    expect(Array.from(frame.querySelectorAll(':scope > .tl-row')).map((r) => r.classList.contains('odd'))).toEqual([false, true])
    expect(Array.from(frame.querySelectorAll<HTMLElement>('.tl-card')).map((c) => c.dataset.nodeId)).toEqual(['甲', '乙', '丙'])
    holesBare(frame)
  })

  it('同图各组各按其则：手调组按格投射，自动组按框宽分行', () => {
    mount(years([...manual(528, [0, 1, 4]), ...auto(2, 10)], 549.8))
    expect(frames().map((f) => layoutOf(f))).toEqual([[['甲', '乙'], ['·', '丙']], [['A', 'B']]])
  })

  it('整行空位保留不压紧：[0,1,2,6]@528→三行，第二行无卡仍占一行', () => {
    mount(years(manual(528, [0, 1, 2, 6]), 549.8))
    const frame = frames()[0]!
    expect(layoutOf(frame)).toEqual([['甲', '乙', '丙'], [], ['·', '丁']])
    expect(frame.querySelectorAll('.tl-card')).toHaveLength(4)
    holesBare(frame)
  })

  it('@728（4/3）：[0,1,2,3,5]→第一行四卡，戊格 5=第二行中槽', () => {
    mount(years(manual(728, [0, 1, 2, 3, 5]), 728))
    expect(layoutOf(frames()[0]!)).toEqual([['甲', '乙', '丙', '丁'], ['·', '戊']])
  })

  it('可视宽变化不改手调行列：528 组与 728 组在 frameW 549.8／900／400／0 下投射相同（收放侧栏、窄窗横滚不改写）', () => {
    const nodes = [...manual(528, [0, 1, 4]), ...manual(728, [0, 1, 2, 3, 5], 10)]
    for (const w of [549.8, 900, 400, 0]) {
      if (root === null) mount(years(nodes, w))
      else render(years(nodes, w))
      expect(frames()).toHaveLength(2)
      expect(layoutOf(frames()[0]!), `528 组 frameW=${w}`).toEqual([['甲', '乙'], ['·', '丙']])
      expect(layoutOf(frames()[1]!), `728 组 frameW=${w}`).toEqual([['甲', '乙', '丙', '丁'], ['·', '戊']])
    }
  })

  it('[现状守卫＋同月切换] 自动组仍自排（按框宽分行、旧版序号空缺 [5,6,7] 非手调空槽）；同月组手调⇄自动切换时行列随数据切换', () => {
    const dense = auto(5)
    mount(years(dense, 570.4))
    expect(layoutOf(frames()[0]!)).toEqual([['A', 'B', 'C'], ['D', 'E']])
    render(years(dense, 400))
    expect(layoutOf(frames()[0]!)).toEqual([['A', 'B'], ['C'], ['D', 'E']])
    render(years(manual(528, [0, 1, 4]), 570.4))
    expect(layoutOf(frames()[0]!), '同月转手调').toEqual([['甲', '乙'], ['·', '丙']])
    render(years(plain(3), 570.4))
    expect(layoutOf(frames()[0]!), '同月转回自动').toEqual([['甲', '乙', '丙']])
    render(years(manual(528, [0, 1, 4]), 570.4))
    expect(layoutOf(frames()[0]!), '同月再转手调').toEqual([['甲', '乙'], ['·', '丙']])
    render(years(auto(3, 9, [5, 6, 7]), 570.4))
    expect(layoutOf(frames()[0]!), '旧版序号空缺按自动紧凑排').toEqual([['A', 'B', 'C']])
  })

  it('最大手调宽撑 .tl-content 与各框同宽：728 手调组的宽交到内容层；换 528 组、换自动组后不残留', () => {
    const contentStyle = (): string => req('.tl-content').getAttribute('style') ?? ''
    mount(timelineEl(manual(728, [0, 1, 2, 5])))
    // jsdom 无量测（frameW=0）：手调组仍按格投射，不塌成自排单行
    expect(layoutOf(frames()[0]!)).toEqual([['甲', '乙', '丙'], ['·', '丁']])
    expect(contentStyle()).toContain('728px')
    render(timelineEl(manual(528, [0, 1, 4])))
    expect(contentStyle()).not.toContain('728px')
    render(timelineEl(auto(3)))
    expect(contentStyle()).not.toMatch(/528px/)
  })
})

describe('UI02-6 拖动预览（dragSlot 投射：insertIdx=目标格号，grid=拖前分布）', () => {
  const drag = (nodeId: string, insertIdx: number, slots: number[], patch: Partial<DragSlotPreview> = {}): DragSlotPreview => ({
    srcKey: '2022|9', nodeId, insertIdx, active: true, overFrame: true, grid: { width: 528, slots }, ...patch
  })

  it('相邻让位：[现状守卫] 密排 [甲0,乙1,丙2] 拖甲→格 2 乙丙左移、唯一加深实态槽在流跟在其后、行满零候选；稀疏 [甲0,乙1,丙4] 拖丙→格 1 让位止于既有空格', () => {
    mount(years(plain(3), 528, drag('甲', 2, [0, 1, 2])))
    const frame = frames()[0]!
    expect(layoutOf(frame), '密排让位').toEqual([['乙', '丙', MARK]])
    target(frame, 0, 2)
    expect(slotSpots(frame, '.drag-slot.cand')).toEqual([])
    fostered(frame, '甲', 0)
    disjoint(frame)
    // 稀疏（与写入同则）：乙让到既有空格 2 即止，实态槽在甲乙之间，丙原位格 4 保留为候选
    render(years(manual(528, [0, 1, 4]), 528, drag('丙', 1, [0, 1, 4])))
    expect(layoutOf(frame), '稀疏让位止于空格').toEqual([['甲', MARK, '乙'], []])
    target(frame, 0, 1)
    expect(slotSpots(frame, '.drag-slot.cand')).toEqual(['112px,182px', '312px,182px'])
    disjoint(frame)
  })

  it('内部空位=目标，源位与未占格=候选：[甲0,乙1,丙4] 拖丙→格 2：目标不重复，候选=格 3、4（源位保留）', () => {
    mount(years(manual(528, [0, 1, 4]), 528, drag('丙', 2, [0, 1, 4])))
    const frame = frames()[0]!
    expect(layoutOf(frame)).toEqual([['甲', '乙', MARK], []])
    target(frame, 0, 2)
    expect(slotSpots(frame, '.drag-slot.cand')).toEqual(['112px,182px', '312px,182px'])
    fostered(frame, '丙', 1)
    disjoint(frame)
  })

  it('扩框=恰增一整行（末行已满）：[甲0,乙1,丙2] 拖丙→新行右槽格 4：.stretch、真实新行恰一行、实态槽在右槽、源位与新行左槽为候选', () => {
    mount(years(plain(3), 528, drag('丙', 4, [0, 1, 2], { extend: true })))
    const frame = frames()[0]!
    expect(frame.classList.contains('stretch')).toBe(true)
    expect(layoutOf(frame)).toEqual([['甲', '乙'], ['·', MARK]])
    target(frame, 1, 1)
    expect(slotSpots(frame, '.drag-slot.cand')).toEqual(['412px,38px', '112px,182px'])
    fostered(frame, '丙', 0)
    disjoint(frame)
  })

  it('扩框=恰增一整行（末行未满）：[甲0,乙1] 拖乙→新行左槽格 3：原末行空格 1（源位）、2 与新行右槽 4 同现', () => {
    mount(years(plain(2), 528, drag('乙', 3, [0, 1], { extend: true })))
    const frame = frames()[0]!
    expect(frame.classList.contains('stretch')).toBe(true)
    expect(layoutOf(frame)).toEqual([['甲'], [MARK]])
    target(frame, 1, 0)
    expect(slotSpots(frame, '.drag-slot.cand')).toEqual(['212px,38px', '412px,38px', '312px,182px'])
    disjoint(frame)
  })

  it('框外零加深目标、淡化实态槽留在目标格；settle 卡回流入目标实位，槽与扩框全撤', () => {
    const nodes = plain(3)
    mount(years(nodes, 528, drag('丙', 4, [0, 1, 2], { extend: true, overFrame: false })))
    const frame = frames()[0]!
    expect(q('.drag-slot.target') === null).toBe(true)
    expect(layoutOf(frame)).toEqual([['甲', '乙'], ['·', MARK]])
    const ph = req('.drag-slot:not(.cand)')
    expect(ph.classList.contains('faded')).toBe(true)
    expect(rowsOf(frame)[1]?.[1] === ph, '淡化实态槽留在新行右槽').toBe(true)
    render(years(nodes, 528, drag('丙', 4, [0, 1, 2], { active: false })))
    expect(layoutOf(frame)).toEqual([['甲', '乙'], ['·', '丙']])
    expect(frame.querySelector('.drag-slot') === null).toBe(true)
    expect(frame.querySelector('.dragging') === null).toBe(true)
    expect(frame.classList.contains('stretch')).toBe(false)
  })
})

describe('UI02-6 真实会话接线（LineageTimeline＋指针：丙拖到新行右槽）', () => {
  /** 三卡同月＋内容宽 528（3/2）＋框定值 (0,0,552,200)：冻结底缘 200，下拉带 y∈(200,282]，新行带 y≥182 */
  async function session(): Promise<HTMLElement> {
    const nodes = plain(3)
    mount(timelineEl(nodes))
    const frame = frames()[0]!
    frame.setAttribute('style', 'width: 552px; padding-left: 12px; padding-right: 12px; border-left-width: 0px; border-right-width: 0px')
    await act(async () => {
      root?.render(timelineEl(nodes.map((n) => ({ ...n }))))
    })
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 552, bottom: 200, width: 552, height: 200, x: 0, y: 0, toJSON: () => ({})
    } as unknown as DOMRect)
    return frame
  }
  /** 在丙的格心（格 2：412–540×38–110，中心 476,74）按下并移过阈值激活：拖起保留原占位（实态槽=源格） */
  const grab = (frame: HTMLElement): void => {
    pointer('pointerdown', 476, 74, cardOf('丙'))
    pointer('pointermove', 480, 78)
    flushRaf()
    expect(layoutOf(frame)).toEqual([['甲', '乙', MARK]])
    target(frame, 0, 2)
  }

  it('预览=第二行右目标＋新行左候选；settle 后甲乙仍在第一行、第二行左槽留空、丙在右槽；同序异位仍写一次', async () => {
    const frame = await session()
    grab(frame)
    pointer('pointermove', 376, 220) // 下拉带内∧新行右槽中心
    flushRaf()
    expect(frame.classList.contains('stretch')).toBe(true)
    expect(layoutOf(frame)).toEqual([['甲', '乙'], ['·', MARK]])
    target(frame, 1, 1)
    expect(slotSpots(frame, '.drag-slot.cand')).toEqual(['412px,38px', '112px,182px'])
    disjoint(frame)
    pointer('pointerup', 376, 220)
    expect(frame.classList.contains('stretch')).toBe(false)
    expect(layoutOf(frame)).toEqual([['甲', '乙'], ['·', '丙']])
    fireEnd(cardOf('丙'))
    expect(reorder).toHaveBeenCalledTimes(1)
    expect(reorder).toHaveBeenCalledWith(
      ['甲', '乙', '丙'],
      '丙',
      expect.objectContaining({ landing: expect.objectContaining({ width: 528, slot: 4 }) })
    )
  })

  it('前一笔首次调线在拖卡激活之后才回显，落位仍携带拖前实卡而不是离流拖影', async () => {
    const frame = await session()
    const dragged = cardOf('丙')
    vi.spyOn(dragged, 'getBoundingClientRect').mockReturnValue(new DOMRect(412, 38, 128, 72))
    grab(frame)
    const edge = { id: 'e', fromNode: '甲', toNode: '乙', label: '', dashed: false, color: '#111111',
      createdAt: 't', updatedAt: 't', via: [{ x: 174, y: 74 }] }
    render(<LineageTimeline nodes={plain(3)} edges={[edge]} onReorderMonthSlots={reorder} />)
    pointer('pointermove', 376, 220)
    flushRaf()
    pointer('pointerup', 376, 220)
    fireEnd(cardOf('丙'))
    expect(reorder).toHaveBeenCalledTimes(1)
    const { landing } = reorder.mock.calls[0]![2] as LineageLandingTarget
    expect(landing.scene?.cards.find((c) => c.id === '丙')).toMatchObject({ x: 412, y: 38, w: 128, h: 72 })
  })

  it('拖卡跨目标帧保育（INV-140）：新行左右槽间换格，同一 DOM 节点、同一保育行末位、会话写入的 inline 键存续', async () => {
    const frame = await session()
    grab(frame)
    const pre = cardOf('丙')
    const row = pre.parentElement
    pointer('pointermove', 176, 220) // 新行左槽
    flushRaf()
    target(frame, 1, 0)
    pointer('pointermove', 376, 220) // 新行右槽
    flushRaf()
    target(frame, 1, 1)
    const post = cardOf('丙')
    expect(post === pre, '拖卡同一 DOM 节点').toBe(true)
    expect(post.parentElement === row, '拖卡同一保育行').toBe(true)
    expect(row?.lastElementChild === post, '拖卡挂保育行末位').toBe(true)
    expect(post.classList.contains('dragging')).toBe(true)
    expect(post.style.position).toBe('absolute')
  })

  it('取消零残留：扩框中 Esc→无临时行、槽位与扩框全撤、不写', async () => {
    const frame = await session()
    grab(frame)
    pointer('pointermove', 376, 220)
    flushRaf()
    target(frame, 1, 1)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(frame.classList.contains('stretch')).toBe(false)
    expect(layoutOf(frame)).toEqual([['甲', '乙', '丙']])
    expect(frame.querySelector('.drag-slot') === null).toBe(true)
    expect(reorder).not.toHaveBeenCalled()
  })
})
