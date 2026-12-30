/**
 * [P2b §2.3-1] selection-flow-region —— 栏界区域与分侧分解（区域机械）。
 * （计划 §2.3-1「确定栏界的适用范围」「只在阅读顺序中分侧」。职责：把同次
 * 分割的带装配成栏界区域（缝交集容忍逐带漂移、单侧带唯一归栏、回溯吸收、
 * 分侧带愈合），并按已核实栏界把混合块分解为分侧候选。作用判据引擎=
 * selection-flow-part；编排=selection-block-role；消费=selection-flow。
 * 纯函数零依赖模块状态。）
 *
 * ── 行为层 ──
 * - regionsOf：①双栏带：缝开区间相交、同侧起边容差内、主字高同簇→并入，
 *   区域栏缝=各带缝交集（交集空=断区域）；②单栏带：实字盒落入当前双栏区域
 *   某一侧→归侧；单栏区域按起边并带（左缘不越、右缘下游余量 3×主字高）；
 *   否则自成单栏区域；③新双栏区域回溯吸收紧邻可归侧前置单栏区域（首末项
 *   单侧带仍属本栏；横幅不落侧即止）；④分侧带愈合：上下均有相容已分栏
 *   区域、带内实字框全部唯一归侧且两侧均有→并入上方区域作双侧带（缺一侧
 *   栏界或有跨缝残余不强分，如 left-alone 末带与通栏横幅）；愈合后顺延吸收
 *   后续可并入区域。
 * - decomposeBlock：块内实字框按区域栏界分框（两侧均有→两侧候选；全部唯一
 *   归同一侧→该侧单候选；跨缝框→null 不强分）；blank 随侧、栏间空白不带入、
 *   不能切开单个框。
 * - splitAtBarriers（[P2b 返修·通栏分隔]）：区域内真实通栏/未解横幅的每一
 *   跨缝实字行按纵向范围分隔上下候选——跨缝行本身不作候选（占据阻断位置），
 *   其余行按所在纵向子区域分组；本侧行不因伪块总包络被整块阻断。
 * - 坐标合同：阅读序沿轴升序（顶边语义）。
 *
 * ── 架构层 ──
 * - 依赖单向=本件→selection-flow-part（包络与宽行判据）、selection-band-split
 *   （字号同簇判据）→selection-block-layout（类型）→selection-row-lines。
 *   消费面=selection-block-role（编排）。
 * - Range/FlowRegion 类型真源迁本件；selection-block-role 再导出旧路径。
 */
import type { BlockLayout } from './selection-block-layout'
import type { LineBox } from './selection-column-layout'
import { lineAnchorOf, lineToleranceOf, medianOf, type RowLine } from './selection-row-lines'
import { envelopeOfBoxes, wideRowSpanOf } from './selection-flow-part'
import { sameFontCluster } from './selection-band-split'
import type { TextBlock } from './selection-block-layout'

/** 水平区间（x 轴包络） */
export interface Range {
  min: number
  max: number
}

/** 栏界区域：bands=覆盖的全局带下标（升序）；two-column 带共同栏缝=各带缝
 *  交集；columns=左右栏 x 包络（并集）；bandColumn=归栏的单侧带 → 侧，
 *  'split'=双侧带（分侧带愈合） */
export interface FlowRegion {
  id: number
  bands: number[]
  kind: 'two-column' | 'single'
  gutter: { left: number; right: number } | null
  columns: { left: Range; right: Range } | null
  bodyH: number
  bodyW: number
  bandColumn: Map<number, 'left' | 'right' | 'split'>
}


function unionRange(a: Range | null, b: Range): Range {
  return a === null ? { ...b } : { min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) }
}

function columnRanges(band: BlockLayout['bands'][number]): { left: Range; right: Range } {
  return { left: envelopeOfBoxes(band.layout.columns[0]!.boxes), right: envelopeOfBoxes(band.layout.columns[1]!.boxes) }
}

/** 全部实字盒落入一侧栏界（含容差）→该侧；否则 null */
function fitSide(columns: { left: Range; right: Range }, boxes: readonly LineBox[], tol: number): 'left' | 'right' | null {
  const env = envelopeOfBoxes(boxes)
  if (!Number.isFinite(env.min)) return null
  if (env.min >= columns.left.min - tol && env.max <= columns.left.max + tol) return 'left'
  if (env.min >= columns.right.min - tol && env.max <= columns.right.max + tol) return 'right'
  return null
}

/** 带级主字高：该带各块的行事实（同一次分割的 rows，不重分行） */
function bandBodyH(layout: BlockLayout, index: number): number {
  const rows = layout.blocks
    .filter((b) => b.band === index && b.rows !== undefined)
    .flatMap((b) => b.rows!)
    .filter((row) => row.core.length > 0 && wideRowSpanOf(row) !== undefined)
  return medianOf(rows.map((row) => row.coreH))
}


/** 区域构建中间态 */
interface RegionBuild {
  bands: number[]
  kind: 'two-column' | 'single'
  gutter: { left: number; right: number } | null
  columns: { left: Range; right: Range } | null
  span: Range | null
  bandColumn: Map<number, 'left' | 'right' | 'split'>
}

/**
 * 栏界区域：带序扫描（①②）+回溯吸收（③）+分侧带愈合（§2.3-1 中间带未能
 * 分栏时先看上下相容的已分栏带）。返回列表按区域首带升序，id=列表下标。
 */
export function regionsOf(layout: BlockLayout): FlowRegion[] {
  const builds: RegionBuild[] = []
  const bandH = new Map<number, number>()
  for (const band of layout.bands) {
    if (band.layout.kind === 'none') continue
    const h = bandBodyH(layout, band.index)
    bandH.set(band.index, h)
    if (band.layout.kind === 'two-column' && band.layout.gutter !== null) {
      const cols = columnRanges(band)
      const cur = builds.at(-1)
      const tol = lineToleranceOf(h || 1)
      const prevH = medianOf((cur?.bands ?? []).map((index) => bandH.get(index) ?? 0).filter((v) => v > 0))
      const joinable = cur !== undefined && cur.kind === 'two-column' && cur.gutter !== null
        && cur.gutter.left < band.layout.gutter.right && band.layout.gutter.left < cur.gutter.right
        && Math.abs(cols.left.min - cur.columns!.left.min) <= tol
        && Math.abs(cols.right.min - cur.columns!.right.min) <= tol
        && sameFontCluster(h, prevH)
      if (joinable) {
        cur.bands.push(band.index)
        cur.gutter = {
          left: Math.max(cur.gutter!.left, band.layout.gutter.left),
          right: Math.min(cur.gutter!.right, band.layout.gutter.right)
        }
        cur.columns = {
          left: unionRange(cur.columns!.left, cols.left),
          right: unionRange(cur.columns!.right, cols.right)
        }
        continue
      }
      builds.push({ bands: [band.index], kind: 'two-column', gutter: { ...band.layout.gutter }, columns: cols, span: null, bandColumn: new Map() })
      continue
    }
    // 单栏带：优先并入当前区域（双栏=唯一归侧；单栏=起边准则）
    const boxes = band.layout.columns[0]?.boxes ?? []
    const cur = builds.at(-1)
    const tol = lineToleranceOf(h || 1)
    if (cur?.kind === 'two-column') {
      const side = fitSide(cur.columns!, boxes, tol)
      if (side !== null) {
        cur.bands.push(band.index)
        cur.bandColumn.set(band.index, side)
        continue
      }
    } else if (cur?.kind === 'single' && cur.span !== null) {
      const env = envelopeOfBoxes(boxes)
      const indent = 3 * (h || 1)
      if (Number.isFinite(env.min) && env.min >= cur.span.min - tol && env.min <= cur.span.max
        && env.max <= cur.span.max + indent) {
        cur.bands.push(band.index)
        cur.span = unionRange(cur.span, env)
        continue
      }
    }
    builds.push({ bands: [band.index], kind: 'single', gutter: null, columns: null, span: envelopeOfBoxes(boxes), bandColumn: new Map() })
  }
  // ③回溯吸收
  for (let i = 0; i < builds.length; i += 1) {
    const region = builds[i]!
    if (region.kind !== 'two-column') continue
    let j = i - 1
    while (j >= 0 && builds[j]!.kind === 'single') {
      const boxes = builds[j]!.bands.flatMap((index) => layout.bands[index]!.layout.columns[0]?.boxes ?? [])
      const side = fitSide(region.columns!, boxes, lineToleranceOf(bandH.get(region.bands[0]!) || 1))
      if (side === null) break
      for (const index of builds[j]!.bands) region.bandColumn.set(index, side)
      region.bands = [...builds[j]!.bands, ...region.bands].sort((p, q) => p - q)
      builds.splice(j, 1)
      i -= 1
      j -= 1
    }
  }
  healSplitBands(layout, builds, bandH)
  return builds.map((build, id) => ({
    id,
    bands: build.bands,
    kind: build.kind,
    gutter: build.gutter,
    columns: build.columns,
    bodyH: 0,
    bodyW: 0,
    bandColumn: build.bandColumn
  }))
}

/** 分侧带愈合：上下均有相容已分栏区域、带内实字框全部唯一归侧且两侧均有
 *  （无跨缝残余）的未分栏单栏区域 → 并入上方区域作双侧带。缺失任一侧栏界
 *  或有跨缝残余（如通栏横幅）不强分。 */
function healSplitBands(
  layout: BlockLayout,
  builds: RegionBuild[],
  bandH: ReadonlyMap<number, number>
): void {
  for (let i = 0; i < builds.length; i += 1) {
    const region = builds[i]!
    if (region.kind !== 'single' || region.span === null) continue
    const above = builds.slice(0, i).reverse().find((r) => r.kind === 'two-column')
    const below = builds.slice(i + 1).find((r) => r.kind === 'two-column')
    if (above === undefined || below === undefined || above.columns === null || below.columns === null) continue
    const tol = lineToleranceOf(bandH.get(region.bands[0]!) || 1)
    if (Math.abs(above.columns.left.min - below.columns.left.min) > tol
      || Math.abs(above.columns.right.min - below.columns.right.min) > tol) continue
    const common = {
      left: unionRange(unionRange(null, above.columns.left), below.columns.left),
      right: unionRange(unionRange(null, above.columns.right), below.columns.right)
    }
    const boxes = region.bands.flatMap((index) => layout.bands[index]!.layout.columns[0]?.boxes ?? [])
    const sides = boxSidesOf(boxes, common, tol)
    if (sides === null || sides.left.length === 0 || sides.right.length === 0) continue
    for (const index of region.bands) above.bandColumn.set(index, 'split')
    above.bands = [...region.bands, ...above.bands].sort((p, q) => p - q)
    above.columns = {
      left: unionRange(above.columns.left, common.left),
      right: unionRange(above.columns.right, common.right)
    }
    builds.splice(i, 1)
    i -= 1
    // 愈合后顺延：后续区域按原规则并入上方区域（恢复带序连续的栏内链——
    // 单侧带按 fitSide 归侧；双栏带按缝交集/起边/主字高相容并入）
    for (let k = i + 1; k < builds.length;) {
      const nextRegion = builds[k]!
      const nextTol = lineToleranceOf(bandH.get(nextRegion.bands[0]!) || 1)
      if (nextRegion.kind === 'single') {
        const nextBoxes = nextRegion.bands.flatMap((index) => layout.bands[index]!.layout.columns[0]?.boxes ?? [])
        const side = fitSide(above.columns!, nextBoxes, nextTol)
        if (side === null) break
        for (const index of nextRegion.bands) above.bandColumn.set(index, side)
        above.bands = [...above.bands, ...nextRegion.bands].sort((p, q) => p - q)
        builds.splice(k, 1)
        continue
      }
      const nextGutter = nextRegion.gutter
      const joinable = nextGutter !== null && above.gutter !== null
        && above.gutter.left < nextGutter.right && nextGutter.left < above.gutter.right
        && Math.abs(nextRegion.columns!.left.min - above.columns!.left.min) <= nextTol
        && Math.abs(nextRegion.columns!.right.min - above.columns!.right.min) <= nextTol
      if (!joinable) break
      above.bands = [...above.bands, ...nextRegion.bands].sort((p, q) => p - q)
      above.gutter = {
        left: Math.max(above.gutter!.left, nextGutter.left),
        right: Math.min(above.gutter!.right, nextGutter.right)
      }
      above.columns = {
        left: unionRange(above.columns!.left, nextRegion.columns!.left),
        right: unionRange(above.columns!.right, nextRegion.columns!.right)
      }
      builds.splice(k, 1)
    }
  }
}

/** 按栏界分框：实字框各自完整归侧（blank 随前一实字框，首个随后一实字框）；
 *  存在跨缝框 → null（不强分） */
function boxSidesOf(
  boxes: readonly LineBox[],
  columns: { left: Range; right: Range },
  tol: number
): { left: LineBox[]; right: LineBox[] } | null {
  const sideOfBox = (box: LineBox): 'left' | 'right' | null => {
    const env = envelopeOfBoxes([box])
    if (!Number.isFinite(env.min)) return null
    if (env.min >= columns.left.min - tol && env.max <= columns.left.max + tol) return 'left'
    if (env.min >= columns.right.min - tol && env.max <= columns.right.max + tol) return 'right'
    return null
  }
  const solid = boxes.map((box) => ({ box, side: box.blank === true ? null : sideOfBox(box) }))
  if (solid.some((entry) => entry.box.blank !== true && entry.side === null)) return null
  // blank 归属：随前一实字框；层首实字框之前的随其后实字框
  let previous: 'left' | 'right' | null = null
  for (const entry of solid) {
    if (entry.side !== null) {
      previous = entry.side
      continue
    }
    entry.side = previous
  }
  previous = null
  for (const entry of [...solid].reverse()) {
    if (entry.side !== null) {
      previous = entry.side
      continue
    }
    entry.side = previous
  }
  const left: LineBox[] = []
  const right: LineBox[] = []
  for (const entry of solid) {
    if (entry.side === 'left') left.push(entry.box)
    else if (entry.side === 'right') right.push(entry.box)
  }
  return { left, right }
}


/** 分侧分解：块内实字框按区域栏界分框（两侧均有→两侧候选；全部唯一归同一
 *  侧→该侧单候选；有跨缝框→null 不强分）。blank 随侧，栏间空白不带入。 */
export function decomposeBlock(
  block: TextBlock,
  region: FlowRegion,
  place: ReadonlyMap<number, { region: number; column?: 'left' | 'right' | 'single' }>
): { column: 'left' | 'right'; boxes: LineBox[]; rows: RowLine<LineBox>[] }[] | null {
  if (region.kind !== 'two-column' || region.columns === null) return null
  const assigned = place.get(block.id)?.column
  if (assigned === 'left' || assigned === 'right') {
    const env = envelopeOfBoxes(block.boxes)
    const range = region.columns[assigned]
    const tol = lineToleranceOf(region.bodyH || 1)
    if (env.min >= range.min - tol && env.max <= range.max + tol) return null
  }
  const sides = boxSidesOf(block.boxes, region.columns, lineToleranceOf(region.bodyH || 1))
  if (sides === null) return null
  const parts: { column: 'left' | 'right'; boxes: LineBox[]; rows: RowLine<LineBox>[] }[] = []
  for (const [side, sideBoxes] of [['left', sides.left], ['right', sides.right]] as const) {
    if (sideBoxes.length === 0) continue
    const set = new Set(sideBoxes)
    const rows = (block.rows ?? [])
      .map((row) => ({
        members: row.members.filter((m) => set.has(m)),
        core: row.core.filter((m) => set.has(m))
      }))
      .filter((row) => row.core.length > 0)
      .map((row) => ({
        members: row.members,
        core: row.core,
        anchor: Math.max(...row.core.map((m) => lineAnchorOf(m))),
        coreH: Math.max(...row.core.map((m) => m.h)),
        top: Math.min(...row.core.map((m) => m.y)),
        bottom: Math.max(...row.core.map((m) => m.y + m.h))
      }))
    parts.push({ column: side, boxes: [...sideBoxes], rows })
  }
  return parts.length >= 1 ? parts : null
}

/** 通栏分隔行：区域内跨越栏缝的实字行纵向范围（每行一条） */
export interface BarrierSpan {
  top: number
  bottom: number
}

/** 通栏分隔行组：一组=一个纵向子区域的行事实与本侧原框（成员盒） */
export interface RowGroup {
  rows: RowLine<LineBox>[]
  boxes: LineBox[]
  top: number
  bottom: number
}

/** 行是否为通栏分隔行：行主成员跨越区域栏缝（真实通栏实字） */
function crossesGutter(row: RowLine<LineBox>, gutter: { left: number; right: number }): boolean {
  const span = envelopeOfBoxes(row.core)
  return span.min < gutter.left && span.max > gutter.right
}

/**
 * [P2b 返修·通栏分隔] 按区域内真实通栏/未解横幅的每一跨缝实字行的纵向
 * 范围，把块的行事实（连同本侧原框）分成上下各组：跨缝行本身排除（占据
 * 阻断位置，不作候选），其余行按所在纵向子区域分组（原框随行，DOM 序）。
 * 无横幅或单栏区域→单组（整块，行为不变）。
 */
export function splitAtBarriers(
  block: { boxes: readonly LineBox[]; rows?: RowLine<LineBox>[] },
  gutter: { left: number; right: number } | null,
  barriers: readonly BarrierSpan[]
): RowGroup[] {
  const rows = [...(block.rows ?? [])].filter((row) => row.core.length > 0)
  if (gutter === null || barriers.length === 0) {
    const env = envelopeOfBoxes(rows.flatMap((r) => r.members))
    return [{ rows, boxes: [...block.boxes], top: env.min, bottom: env.max }]
  }
  const sorted = [...rows].sort((a, b) => envelopeOfBoxes(a.core).min - envelopeOfBoxes(b.core).min)
  const groups: { rows: RowLine<LineBox>[]; boxes: Set<LineBox> }[] = [{ rows: [], boxes: new Set() }]
  let curSpan = 0
  for (const row of sorted) {
    if (crossesGutter(row, gutter)) {
      // 通栏分隔行：排除并另起一组（按其行纵向范围分隔上下）
      if (groups.at(-1)!.rows.length > 0) groups.push({ rows: [], boxes: new Set() })
      continue
    }
    const top = envelopeOfBoxes(row.core).min
    const s = barriers.filter((b) => b.bottom <= top).length
    const last = groups.at(-1)!
    if (s > curSpan && last.rows.length > 0) groups.push({ rows: [], boxes: new Set() })
    const g = groups.at(-1)!
    g.rows.push(row)
    for (const m of row.members) g.boxes.add(m)
    curSpan = Math.max(curSpan, s)
  }
  const result: RowGroup[] = groups.map((g) => {
    const env = envelopeOfBoxes(g.rows.flatMap((r) => r.members))
    return { rows: g.rows, boxes: [], top: env.min, bottom: env.max }
  })
  // 每盒归属：行成员盒随行归组；非行成员盒（附属、空白）按 y 中点归入所在
  // 纵向子区域——不丢盒、不越组
  const ownerSets = groups.map((g) => g.boxes)
  for (const box of block.boxes) {
    const owner = ownerSets.findIndex((set) => set.has(box))
    if (owner !== -1) {
      result[owner]!.boxes.push(box)
      continue
    }
    const mid = box.y + box.h / 2
    const target = result.find((g) => mid >= g.top && mid <= g.bottom)
      ?? (mid < result[0]!.top ? result[0] : result.at(-1))
    target!.boxes.push(box)
  }
  // 本侧原框恢复块内 DOM 序
  const order = new Map(block.boxes.map((b, i) => [b, i]))
  for (const g of result) g.boxes.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
  return result
}
