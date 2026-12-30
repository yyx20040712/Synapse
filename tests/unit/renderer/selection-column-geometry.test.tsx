// @vitest-environment jsdom
/**
 * [P4b②] selection-column-geometry —— 分栏求解与绘制（显式 columnBreak 分组）。
 *
 * 生产消费点：solveSelection（selection-result 统一求解，显式分组输入=明确
 * columnBreak 的原段，P5 手势接线前的同一入口）产出灰块帧，SelectionPaint 按
 * BoundRect 渲染；AnnotationLayer 重开经 annotation-resolve-layered 分流版本 2
 * → 分栏编排。要求：按显式组界分两组，各组只调用一次现有项几何核心（实测调用
 * 次数与逐组传参）；逐段核文、逐段有有效项盒且两组健康才整体可用；校准用同一
 * 次页层量测并按来源偏移隔离（交错对栏 span、栏间空白项不串组）；每组 matchBand
 * 后按阅读序连接 BoundRect；灰块与重开标注共用绑定与横向钳制；无可靠带用矩形
 * 自身。重开组不完整仍走①存量回退（矩形自身四边、无 item 域标记）。
 *
 * 手算口径见 selection-column-geometry-fixture 头注（tallRight=丁与乙同基线
 * 672 而字高 16≠10，丁块顶 107.2 高于乙块 112——首块仍在左下）。断言只取标量
 * （矩形四边像素、带端点像素、渲染百分比串与域标记），不展开 DOM/React 对象。
 * 拒绝各例（无盒/错文）先做同入口健康对照，拒绝出于该例病因而非一律拒绝。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation, AnnotationRect } from '@shared/models/annotation'
import { makeApiStub } from '../../utils/api-client-mock'
import { stubRangeGBCR } from '../../utils/geometry'
import * as geometry from '../../../src/renderer/features/reader/anchors/pdf-item-geometry'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { SelectionPaint } from '../../../src/renderer/features/reader/interact/selection-paint'
import { solveSelection, type SelectionSolved } from '../../../src/renderer/features/reader/interact/selection-result'
import { readSelectionPage } from '../../../src/renderer/features/reader/interact/selection-page-context'
import { blockBox } from './annotation-parts-fixture'
import { clearInterleavedPages, makePage, type InterleavedPage } from './selection-interleaved-fixture'
import { columnSlots, crossRow, PAGE_H, PAGE_W, type ColumnPageOptions } from './selection-column-geometry-fixture'

makeApiStub({ reader: {} })

/** jsdom 无布局：选区 Range 盒给固定非零值（零宽守卫通过；盒宽超出全部 span
 *  右界+1——measureSelectionIn 的包含窗必拒绝，部分字走字素比例，确定性成立） */
const RANGE_RECT = { x: 40, y: 84, width: 380, height: 38 }

type Ready = Extract<SelectionSolved, { kind: 'ready' }>

function readyOf(solved: SelectionSolved): Ready | null {
  return solved.kind === 'ready' ? solved : null
}

/** 归一化矩形 → 页像素四边 [x, y, w, h]。 */
function expectBox(rect: AnnotationRect | undefined, want: [number, number, number, number]): void {
  const got = [rect!.x * PAGE_W, rect!.y * PAGE_H, rect!.w * PAGE_W, rect!.h * PAGE_H]
  got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 3))
}

/** 绑定带端点 → 页像素（top/bottom×页高，x0/x1×页宽）。 */
function expectBand(
  band: { top: number; bottom: number; x0?: number; x1?: number } | undefined,
  want: { top: number; bottom: number; x0: number; x1: number }
): void {
  expect(band!.top * PAGE_H).toBeCloseTo(want.top, 3)
  expect(band!.bottom * PAGE_H).toBeCloseTo(want.bottom, 3)
  expect(band!.x0! * PAGE_W).toBeCloseTo(want.x0, 3)
  expect(band!.x1! * PAGE_W).toBeCloseTo(want.x1, 3)
}

/** 渲染块四边（百分比 → 页像素）。 */
function expectBlock(el: Element, want: { left: number; top: number; width: number; height: number }): void {
  const box = blockBox(el)
  expect((box.left / 100) * PAGE_W).toBeCloseTo(want.left, 3)
  expect((box.top / 100) * PAGE_H).toBeCloseTo(want.top, 3)
  expect((box.width / 100) * PAGE_W).toBeCloseTo(want.width, 3)
  expect((box.height / 100) * PAGE_H).toBeCloseTo(want.height, 3)
}

/** solveSelection 显式分组输入（页层上下文取真实页根与就绪文字层）。 */
function solve(page: InterleavedPage, select: [string, number, string, number], grouped: { parts: Array<{ start: number; end: number }>; columnBreak: number }): SelectionSolved {
  const sel = window.getSelection()!
  sel.setBaseAndExtent(page.spans.get(select[0])!, select[1], page.spans.get(select[2])!, select[3])
  return solveSelection({ sel, page: readSelectionPage(page.layer)!, paperId: 'p-1', mountRoot: page.root, grouped })
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let rangeStub: { restore(): void } | null = null

beforeEach(() => {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  rangeStub = stubRangeGBCR(() => RANGE_RECT)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  rangeStub?.restore()
  clearInterleavedPages()
  vi.restoreAllMocks()
})

/** 挂载前清场并重挂（同一用例可先后挂两页——对照/变体各一）。 */
async function mount(view: JSX.Element, blocks: () => NodeList): Promise<HTMLElement[]> {
  await act(async () => {
    root?.unmount()
  })
  host?.remove()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(view)
  })
  return Array.from(blocks() as NodeList) as HTMLElement[]
}

/** 灰块绘制（生产消费点 SelectionPaint：绑定帧按 paintOf 分栏形状整装传入）。 */
async function mountPaint(page: InterleavedPage, ready: Ready): Promise<HTMLElement[]> {
  return mount(
    <SelectionPaint root={page.root} rects={ready.item.rects} bands={[]} bound={ready.bound} />,
    () => page.root.querySelectorAll('[data-testid="selection-rect"]')
  )
}

/** 标注层挂载（生产消费点 AnnotationLayer：重锚编排经 useEffect 同步跑首轮）。 */
async function mountLayer(page: InterleavedPage, rows: Annotation[]): Promise<HTMLElement[]> {
  return mount(<AnnotationLayer annotations={rows} page={0} pageRoot={page.root} onChanged={() => undefined} />, () => host!.querySelectorAll('[data-testid="annotation-rect"]'))
}

describe('分栏求解与灰块绘制（solveSelection 显式分组输入）', () => {
  const CANON_PARTS = [{ start: 3, end: 4 }, { start: 2, end: 3 }]

  it.each([
    {
      name: '交错实字',
      flow: 'interleaved' as const,
      select: ['乙', 1, '丁', 0] as [string, number, string, number],
      parts: CANON_PARTS,
      anchor: { start: 3, end: 4, quote: '乙丁', prefix: '甲 丁', suffix: '戊丙' },
      row: [
        { startOffset: 3, endOffset: 4, quoteText: '乙', prefixText: '甲 丁', suffixText: '戊丙' },
        { startOffset: 2, endOffset: 3, quoteText: '丁', prefixText: '甲 ', suffixText: '乙戊丙' }
      ]
    },
    {
      name: '按栏内容流',
      flow: 'ordered' as const,
      select: ['乙', 0, '丁', 1] as [string, number, string, number],
      parts: [{ start: 1, end: 2 }, { start: 3, end: 4 }],
      anchor: { start: 1, end: 2, quote: '乙丁', prefix: '甲', suffix: '丙丁戊' },
      row: [
        { startOffset: 1, endOffset: 2, quoteText: '乙', prefixText: '甲', suffixText: '丙丁戊' },
        { startOffset: 3, endOffset: 4, quoteText: '丁', prefixText: '甲乙丙', suffixText: '戊' }
      ]
    }
  ])('$name：两组各一次项核心，阅读首矩形在左下，绑定带与灰块四边成立', async ({ flow, select, parts, anchor, row }) => {
    const page = makePage(flow === 'interleaved', { slots: columnSlots({ flow }) })
    // 项几何核心调用面实测：恰两次（左、右各一），各用本组首尾与升序区间
    const geometryOf = vi.spyOn(geometry, 'itemSelectionGeometry')
    const ready = readyOf(solve(page, select, { parts, columnBreak: 1 }))
    expect(geometryOf.mock.calls.length).toBe(2)
    const args = geometryOf.mock.calls.map(([call]) => call!)
    expect(args[0]!.parts).toEqual([parts[0]])
    expect(args[1]!.parts).toEqual([parts[1]])
    expect([args[0]!.start, args[0]!.end]).toEqual([parts[0]!.start, parts[0]!.end])
    expect([args[1]!.start, args[1]!.end]).toEqual([parts[1]!.start, parts[1]!.end])
    // 逐段真实偏移、原文与上下文的版本 2 锚（顶层取阅读首段）
    expect(ready?.anchor).toMatchObject(anchor)
    expect(ready?.anchor.multiAnchor).toStrictEqual({ version: 2, columnBreak: 1, parts: row })
    // 阅读序连接：首矩形=左下（乙 y=112），不是按 y 排序的右上丁
    expect(ready?.bound).toHaveLength(2)
    expect(ready!.item.partBoxCounts).toEqual([1, 1])
    expectBox(ready!.item.rects[0], [40, 112, 10, 10])
    expectBox(ready!.item.rects[1], [320, 84, 10, 10])
    // 每组 matchBand 后连接：带=本组校准域（span 量测盒=项盒上移 2px）
    expectBand(ready!.bound![0]!.band, { top: 110, bottom: 120, x0: 40, x1: 50 })
    expectBand(ready!.bound![1]!.band, { top: 82, bottom: 92, x0: 320, x1: 330 })
    // 灰块四边（生产消费点）：垂直=绑定带，横向=钳制域
    const blocks = await mountPaint(page, ready!)
    expect(blocks).toHaveLength(2)
    expectBlock(blocks[0]!, { left: 40, top: 110, width: 10, height: 10 })
    expectBlock(blocks[1]!, { left: 320, top: 82, width: 10, height: 10 })
  })

  it('部分字：段内按字素比例细分，横向范围与绑定带逐项核对', async () => {
    const page = makePage(true, { slots: columnSlots({ wideChars: true }) })
    // 乙乙 的第二字 → 丁丁 的第一字
    const ready = readyOf(solve(page, ['乙', 2, '丁', 1], { parts: [{ start: 5, end: 6 }, { start: 2, end: 3 }], columnBreak: 1 }))
    expect(ready?.anchor.quote).toBe('乙丁')
    expect(ready?.bound).toHaveLength(2)
    expectBox(ready!.item.rects[0], [50, 112, 10, 10])
    expectBox(ready!.item.rects[1], [320, 84, 10, 10])
    expectBand(ready!.bound![0]!.band, { top: 110, bottom: 120, x0: 50, x1: 60 })
    expectBand(ready!.bound![1]!.band, { top: 82, bottom: 92, x0: 320, x1: 330 })
    const blocks = await mountPaint(page, ready!)
    expect(blocks).toHaveLength(2)
    expectBlock(blocks[0]!, { left: 50, top: 110, width: 10, height: 10 })
    expectBlock(blocks[1]!, { left: 320, top: 82, width: 10, height: 10 })
  })

  it('同基线不同字高：右栏用自己的带高，不借左栏，首块仍在左下', async () => {
    const page = makePage(true, { slots: columnSlots({ tallRight: true }) })
    // 乙（基线 672、字高 10）→ 丁（同基线 672、字高 16）：乙块顶 112 高于丁块顶 107.2
    const ready = readyOf(solve(page, ['乙', 1, '丁', 0], { parts: CANON_PARTS, columnBreak: 1 }))
    expect(ready?.bound).toHaveLength(2)
    expectBox(ready!.item.rects[0], [40, 112, 10, 10])
    expectBox(ready!.item.rects[1], [320, 107.2, 16, 16])
    expectBand(ready!.bound![0]!.band, { top: 110, bottom: 120, x0: 40, x1: 50 })
    expectBand(ready!.bound![1]!.band, { top: 105.2, bottom: 121.2, x0: 320, x1: 336 })
    const blocks = await mountPaint(page, ready!)
    expect(blocks).toHaveLength(2)
    expectBlock(blocks[0]!, { left: 40, top: 110, width: 10, height: 10 })
    // 右栏字高 16（顶 105.2），不是左栏的 10；首块仍是左下乙
    expectBlock(blocks[1]!, { left: 320, top: 105.2, width: 16, height: 16 })
  })

  it('紧缝：同基线两栏不成一块，空白项偏移不污染右栏校准带', async () => {
    const page = makePage(true, { slots: columnSlots({ tight: true }) })
    // 甲[0,1) → 丁[2,3)：同基线 92，右栏 x=65（缝 15px 恰等行内断段阈值）
    const ready = readyOf(solve(page, ['甲', 0, '丁', 1], { parts: [{ start: 0, end: 1 }, { start: 2, end: 3 }], columnBreak: 1 }))
    expect(ready?.anchor.quote).toBe('甲丁')
    expect(ready?.item.rects).toHaveLength(2)
    expectBox(ready!.item.rects[0], [40, 84, 10, 10])
    expectBox(ready!.item.rects[1], [65, 84, 10, 10])
    // 空白项偏移 [1,2) 不入右栏组：校准仍取丁 span 盒（82..92），不是空白盒（80..94）
    expectBand(ready!.bound![1]!.band, { top: 82, bottom: 92, x0: 65, x1: 75 })
    const blocks = await mountPaint(page, ready!)
    expect(blocks).toHaveLength(2)
    expectBlock(blocks[0]!, { left: 40, top: 82, width: 10, height: 10 })
    expectBlock(blocks[1]!, { left: 65, top: 82, width: 10, height: 10 })
  })

  it('任一段无盒：整体不可用（同入口健康对照可解），不出版本 2 锚', () => {
    const healthy = makePage(true, { slots: columnSlots() })
    const ok = readyOf(solve(healthy, ['乙', 1, '丁', 0], { parts: CANON_PARTS, columnBreak: 1 }))
    expect(ok?.bound).toHaveLength(2)
    // 变体：右栏丁声明宽 0——该段无有效项盒，两组不齐即整体拒绝，不保存部分几何
    const page = makePage(true, { slots: columnSlots({ zeroRight: true }) })
    expect(solve(page, ['乙', 1, '丁', 0], { parts: CANON_PARTS, columnBreak: 1 })).toMatchObject({ kind: 'unreliable', reason: 'parts' })
  })
})

describe('标注重开分栏绘制与回退（AnnotationLayer）', () => {
  const BOUND_BLOCKS = [
    { left: 40, top: 110, width: 10, height: 10 },
    { left: 40, top: 138, width: 10, height: 10 },
    { left: 320, top: 82, width: 10, height: 10 }
  ]

  it('逐段核文通过：按栏重画三段，阅读首块在左下，四边=绑定校准带', async () => {
    const page = makePage(true, { slots: columnSlots() })
    const blocks = await mountLayer(page, [crossRow()])
    expect(blocks).toHaveLength(3)
    expect(blocks.map((b) => b.getAttribute('data-source'))).toEqual(['item', 'item', 'item'])
    expect(blocks[0]!.getAttribute('aria-label')).toBe('标注：乙丙丁')
    // 阅读序乙（左下）→丙→丁（右上最后），不是按 y 排序把丁提前
    expectBlock(blocks[0]!, BOUND_BLOCKS[0]!)
    expectBlock(blocks[1]!, BOUND_BLOCKS[1]!)
    expectBlock(blocks[2]!, BOUND_BLOCKS[2]!)
  })

  it('下划线：贴绑定带下缘 2px，不回退分数收边', async () => {
    const page = makePage(true, { slots: columnSlots() })
    const blocks = await mountLayer(page, [crossRow('underline')])
    expect(blocks).toHaveLength(3)
    // 垂直=带底 120/148/92（pct 4 位小数）；横向=clampedHorizontal（与自绘灰块
    // 同约定，不经 pct 舍入——左缘 40/612、320/612 的浮点原样百分比）
    expect(blocks.map((b) => [b.style.left, b.style.top, b.style.height])).toEqual([
      [`${(40 / 612) * 100}%`, 'calc(15.1515% - 2px)', '2px'],
      [`${(40 / 612) * 100}%`, 'calc(18.6869% - 2px)', '2px'],
      [`${(320 / 612) * 100}%`, 'calc(11.6162% - 2px)', '2px']
    ])
  })

  it.each([
    { name: '同基线不同字高', options: { tallRight: true } as ColumnPageOptions, right: { left: 320, top: 105.2, width: 16, height: 16 } },
    { name: '紧缝', options: { tight: true } as ColumnPageOptions, right: { left: 65, top: 82, width: 10, height: 10 } }
  ])('重开变体（$name）：左右同基线对照下右栏块按本组绑定显示，首块仍在左下', async ({ options, right }) => {
    const page = makePage(true, { slots: columnSlots(options) })
    const blocks = await mountLayer(page, [crossRow()])
    expect(blocks.map((b) => b.getAttribute('data-source'))).toEqual(['item', 'item', 'item'])
    expectBlock(blocks[0]!, BOUND_BLOCKS[0]!)
    expectBlock(blocks[1]!, BOUND_BLOCKS[1]!)
    expectBlock(blocks[2]!, right)
  })

  it.each([
    { name: '中段错文（丙位换 X）', options: { middleWrong: true } as ColumnPageOptions },
    { name: '右栏无有效盒', options: { zeroRight: true } as ColumnPageOptions }
  ])('%s：重开组不完整仍走①存量回退，不拿部分几何保存', async ({ options }) => {
    // 对照：健康页同一行按栏重画（拒绝出于该例病因，不是一律回退）
    const control = makePage(true, { slots: columnSlots() })
    expect((await mountLayer(control, [crossRow()])).map((b) => b.getAttribute('data-source'))).toEqual(['item', 'item', 'item'])
    const page = makePage(true, { slots: columnSlots(options) })
    const blocks = await mountLayer(page, [crossRow()])
    expect(blocks).toHaveLength(3)
    expect(blocks.map((b) => b.getAttribute('data-source'))).toEqual([null, null, null])
    // 四边=存量矩形自身（旧粗值原样，不并块、不贴带）
    expect(blocks.map((b) => [b.style.left, b.style.top])).toEqual([['10%', '80%'], ['60%', '10%'], ['30%', '50%']])
    expect(blocks.map((b) => [b.style.width, b.style.height])).toEqual([['20%', '2%'], ['20%', '2%'], ['10%', '2%']])
  })
})
