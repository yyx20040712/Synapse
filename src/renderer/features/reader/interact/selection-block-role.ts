/**
 * [P2b §2.2/§2.3] selection-block-role —— 栏界区域、分侧候选与段块作用
 * （计划 docs/superpowers/plans/2026-12-28-pdf-selection.md §2.2 作用表、
 * §2.3-1「确定栏界的适用范围」「只在阅读顺序中分侧」。不改块表、不改分割
 * 判据；判据引擎=selection-flow-part（本件编排块级与分侧两级判定）；
 * 接续组装=selection-flow。校准样本=V08i 页及 S4/S5 变体（真实 PDF.js 页项），
 * 判据为工程几何+题签模式，不含样本专词。）
 *
 * ── 行为层 ──
 * - 栏界区域 regionsOf：①双栏带：与当前双栏区域相容（缝开区间相交、同侧
 *   起边容差内、主字高同簇）则并入，区域栏缝=各带缝交集（交集空=断区域，
 *   容忍逐带漂移）；②单栏带：全部实字盒落入当前双栏区域某一侧→归该侧；
 *   单栏区域按起边并带（起点不越区域左缘容差、落区域现有跨度内、右缘下游
 *   余量 3×主字高——异侧带拒纳，不吞并未解双栏）；否则自成单栏区域。
 *   ③新双栏区域回溯吸收紧邻的可归侧前置单栏区域（首末项单侧带仍属本栏，
 *   不寻候补；横幅不落侧即止）。
 * - 分侧带愈合（§2.3-1「中间带未能分栏时，先看上下相容的已分栏带」）：
 *   上下均有相容已分栏区域、且带内实字框按两侧栏界各自完整归侧（两侧均有、
 *   无跨缝残余）的未分栏带，并入上方区域作双侧带（bandColumn 记 'split'）；
 *   缺一侧栏界（如 left-alone 末带）或有跨缝残余（如通栏横幅）不强分。
 * - 分侧候选（只在阅读顺序中）：双栏区域的块按区域栏界分框——全部实字框
 *   唯一归同一侧（含局部 full-span）→该侧单候选；两侧各有实字框→按原框
 *   分成两侧候选，行成员/主成员按框归属过滤，栏内空格随侧、栏间空白不带入；
 *   不能切开单个框、重排原文、改分段阈值或改变原块表；跨缝残余不得强分
 *   （整块保持，占据阻断位置）。
 * - 作用（判定序见 selection-flow-part.classifyUnit；块级=整块判定，分侧
 *   候选=逐侧判定；公式候选第二段按同栏序列上下紧邻正文改判 formula，
 *   缺上下文=归属不明 unclear）。块级 roles 保留整块判定（分侧块的整块
 *   竞争/混合为 advisory），分侧候选的 role 随 PartFacts 供板块消费。
 * - 区域主字高/主行宽=宽行（跨度≥2×主字高）中位数；带级主字高取同次分割
 *   的 block.rows，不重分行。
 *
 * ── 接口层 ──
 * - export analyzeBlocks（BlockRoleFacts{roles,parts,place,
 *   regularRows,regions}）/ columnSequence(parts,region,column)。
 *   PartFacts{key,blockId,band,column,boxes,rows,verdict,regular}为阅读成员
 *   候选：key=原块内唯一序（原框→成员经 key 反查，不用块号代替成员身份）。
 *   textOf 由页层 offsets 提供。坐标合同：阅读序沿轴升序（顶边语义）。
 * - regionsOf 与分侧分解（decomposeBlock）迁 selection-flow-region.ts（本件
 *   编排调用；区域机械职责拆件——[P2b 返修]）。
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 纯函数零 React/DOM 依赖、无模块级状态；依赖单向=本件→selection-flow-region
 *   （区域机械，[P2b 返修] 物理行预算拆件）→selection-flow-part（判据引擎）
 *   →selection-block-layout（类型与行事实）→selection-row-lines。
 *   消费面=selection-flow。测试=selection-block-role.test.ts（角色与区域）。
 */
import type { BlockLayout } from './selection-block-layout'
import type { LineBox } from './selection-column-layout'
import { medianOf, type RowLine } from './selection-row-lines'
import { classifyUnit, envelopeOfBoxes, unitFormulaLike, wideRowSpanOf, type UnitContext } from './selection-flow-part'
import {
  regionsOf,
  decomposeBlock,
  splitAtBarriers,
  type FlowRegion,
  type Range,
  type BarrierSpan
} from './selection-flow-region'

export type { FlowRegion, Range, BarrierSpan }

/** 段块作用（§2.2 作用表四态） */
export type BlockRole = 'body' | 'formula' | 'independent' | 'unclear'

/** 判定依据（拒绝/接续解释与局部测试用，不新增用户文字日志） */
export type RoleCause =
  | 'rows'
  | 'formula'
  | 'caption'
  | 'heading'
  | 'rotated'
  | 'mixed'
  | 'competition'
  | 'context'
  | 'span'
  | 'evidence'

export interface BlockRoleVerdict {
  role: BlockRole
  cause: RoleCause
}

/** 分侧候选（阅读成员候选）：key=原块内唯一序（`块id#序`）；ordinal=块内
 *  分侧序；boxes=本侧原框（DOM 序，栏间空白不带入）；rows=行成员按框归属
 *  过滤后的行事实。独立/不明候选也在列（占据首末或阻断位置），阅读成员只
 *  取 body/formula。 */
export interface PartFacts {
  key: string
  blockId: number
  ordinal: number
  band: number
  column: 'left' | 'right' | 'single'
  boxes: LineBox[]
  rows: RowLine<LineBox>[]
  verdict: BlockRoleVerdict
  regular: number
}

/** 作用与归栏事实（flow 消费面）；通栏分隔行类型=selection-flow-region.BarrierSpan */
export interface BlockRoleFacts {
  /** 块级整块判定（分侧块的整块竞争/混合为 advisory；分侧角色看 parts） */
  roles: Map<number, BlockRoleVerdict>
  parts: PartFacts[]
  regions: FlowRegion[]
  /** region id → 该区域内通栏分隔行的纵向范围（按行；flow 据此分隔上下） */
  barriers: Map<number, BarrierSpan[]>
  /** blockId → 归栏（分侧带块不带栏） */
  place: Map<number, { region: number; column?: 'left' | 'right' | 'single' }>
  /** blockId → 常规正文行数（独立公式恒 0——换栏行数只按常规正文行累计） */
  regularRows: Map<number, number>
}

export const PARAGRAPH_GAP_RATIO = 2
export const SWITCH_MIN_ROWS = 3

/**
 * 栏界区域 + 分侧候选 + 块级作用。两段判定：分侧候选的局部证据先行（公式
 * 候选拟判 unclear/context），随后按同栏序列上下紧邻正文改判 formula。
 */
export function analyzeBlocks(
  layout: BlockLayout,
  textOf: (box: LineBox) => string
): BlockRoleFacts {
  const regions = regionsOf(layout)
  const place = new Map<number, { region: number; column?: 'left' | 'right' | 'single' }>()
  for (const block of layout.blocks) {
    const bandIndex = block.band
    if (bandIndex === undefined) continue
    const region = regions.find((r) => r.bands.includes(bandIndex))
    if (region === undefined) continue
    const marked = region.bandColumn.get(bandIndex)
    const column = marked === 'split' ? undefined
      : block.column ?? (marked === undefined ? undefined : marked) ?? (region.kind === 'single' ? 'single' : undefined)
    place.set(block.id, column === undefined ? { region: region.id } : { region: region.id, column })
  }
  // 区域统计：宽行主字高/主行宽、各栏起边中位数
  const stats = new Map<number, { heights: number[]; widths: number[]; edges: Map<string, number[]> }>()
  for (const region of regions) {
    stats.set(region.id, { heights: [], widths: [], edges: new Map([['left', []], ['right', []], ['single', []]]) })
  }
  const regionOfBlock = new Map<number, FlowRegion>()
  for (const block of layout.blocks) {
    const p = place.get(block.id)
    if (p === undefined) continue
    const region = regions[p.region]!
    regionOfBlock.set(block.id, region)
    if (block.kind !== 'flow' || p.column === undefined) continue
    for (const row of block.rows ?? []) {
      if (row.core.length === 0) continue
      const span = wideRowSpanOf(row)
      if (span === undefined) continue
      const s = stats.get(p.region)!
      s.heights.push(row.coreH)
      s.widths.push(span.max - span.min)
      s.edges.get(p.column)!.push(span.min)
    }
  }
  const pageH = medianOf([...stats.values()].flatMap((s) => s.heights))
  const pageW = medianOf([...stats.values()].flatMap((s) => s.widths))
  for (const region of regions) {
    const s = stats.get(region.id)!
    region.bodyH = s.heights.length > 0 ? medianOf(s.heights) : pageH
    region.bodyW = s.widths.length > 0 ? medianOf(s.widths) : pageW
  }
  const edgeOf = (region: FlowRegion, column: string): number => {
    const values = stats.get(region.id)!.edges.get(column) ?? []
    return values.length > 0 ? medianOf(values) : Number.NaN
  }
  // 通栏分隔行：区域内未解伪块中真正跨缝的每一实字行（按行纵向范围，
  // 不按伪块总包络）
  const barriers = new Map<number, BarrierSpan[]>()
  for (const block of layout.blocks) {
    const p = place.get(block.id)
    if (p === undefined || block.kind !== 'full-span') continue
    const region = regions[p.region]!
    const gutter = region.kind === 'two-column' ? region.gutter : null
    if (gutter === null) continue
    for (const row of block.rows ?? []) {
      if (row.core.length === 0) continue
      const span = envelopeOfBoxes(row.core)
      if (!(span.min < gutter.left && span.max > gutter.right)) continue
      const list = barriers.get(region.id) ?? []
      const top = Math.min(...row.core.map((b) => b.y))
      const bottom = Math.max(...row.core.map((b) => b.y + b.h))
      if (!list.some((existing) => existing.top === top && existing.bottom === bottom)) list.push({ top, bottom })
      barriers.set(region.id, list)
    }
  }
  const ctx: UnitContext = { textOf }
  // 候选装配：未分侧块=整块候选；分侧块=按框归属的两侧候选；各候选再按
  // 区域内通栏分隔行分上下组（[P2b 返修] 每行纵向范围分隔，先分开再邻接）
  const parts: PartFacts[] = []
  const roles = new Map<number, BlockRoleVerdict>()
  const regularRows = new Map<number, number>()
  for (const block of layout.blocks) {
    if (block.kind === 'rotated') {
      roles.set(block.id, { role: 'independent', cause: 'rotated' })
      regularRows.set(block.id, 0)
      continue
    }
    const band = block.band
    const region = band === undefined ? undefined : regionOfBlock.get(block.id)
    if (region === undefined || band === undefined) continue
    const gutter = region.kind === 'two-column' ? region.gutter : null
    const regionBarriers = barriers.get(region.id) ?? []
    // 块级 advisory：整块行事实的判定（分侧块的整块竞争/混合为查询面，
    // 板块成员资格仍由分侧候选决定）；full-span 未分解=跨缝残余 unclear/span
    const advisory = block.kind === 'full-span'
      ? { verdict: { role: 'unclear', cause: 'span' } as BlockRoleVerdict, regular: 0 }
      : (() => {
        const column = place.get(block.id)?.column ?? 'single'
        return classifyUnit(block.rows ?? [], column, band,
          unitCountOf(layout, place, region, band, column),
          region.bodyH, region.bodyW, edgeOf(region, column), pageH, pageW, ctx)
      })()
    roles.set(block.id, advisory.verdict)
    regularRows.set(block.id, advisory.regular)
    // 分侧候选（或整块单候选）
    const candidates = decomposeBlock(block, region, place)
      ?? [{ column: place.get(block.id)?.column ?? 'single', boxes: [...block.boxes], rows: block.rows ?? [] }]
    let ordinal = 0
    for (const candidate of candidates) {
      for (const group of splitAtBarriers(candidate, gutter, regionBarriers)) {
        const outcome = classifyUnit(group.rows, candidate.column, band, 1, region.bodyH, region.bodyW,
          edgeOf(region, candidate.column), pageH, pageW, ctx)
        parts.push(partOf(block.id, band, ordinal, candidate.column, group.boxes, group.rows, outcome))
        ordinal += 1
      }
    }
  }
  // 第二段：公式候选按同栏序列上下紧邻正文改判 formula（邻据取第一段结果）
  const resolved = parts.map((part) => ({
    part,
    formulaLike: part.verdict.role === 'unclear' && part.verdict.cause === 'context'
      && unitFormulaLike(part.rows, ctx)
  }))
  for (const entry of resolved) {
    if (!entry.formulaLike) continue
    const { part } = entry
    const region = regions[place.get(part.blockId)?.region ?? -1]
    if (region === undefined) continue
    const seq = columnSequence(resolved.map((e) => e.part), region, part.column)
    const at = seq.findIndex((candidate) => candidate.key === part.key)
    if (at <= 0 || at === seq.length - 1) continue
    if (seq[at - 1]!.verdict.role === 'body' && seq[at + 1]!.verdict.role === 'body') {
      part.verdict = { role: 'formula', cause: 'formula' }
      part.regular = 0
      // 整块候选（未分侧）同步块级判定——块级 roles 即该块唯一候选的角色
      const siblings = parts.filter((candidate) => candidate.blockId === part.blockId)
      if (siblings.length === 1 && siblings[0]!.key === part.key) {
        roles.set(part.blockId, part.verdict)
        regularRows.set(part.blockId, 0)
      }
    }
  }
  return { roles, parts, regions, barriers, place, regularRows }
}

function partOf(
  blockId: number,
  band: number,
  ordinal: number,
  column: 'left' | 'right' | 'single',
  boxes: LineBox[],
  rows: RowLine<LineBox>[],
  outcome: { verdict: BlockRoleVerdict; regular: number }
): PartFacts {
  return {
    key: `${blockId}#${ordinal}`,
    blockId,
    band,
    ordinal,
    column,
    boxes,
    rows,
    verdict: outcome.verdict,
    regular: outcome.verdict.role === 'formula' ? 0 : outcome.regular
  }
}

/** 该带该栏的整块候选数（栏内独占判定用；分侧候选的独占性由分解保证） */
function unitCountOf(
  layout: BlockLayout,
  place: ReadonlyMap<number, { region: number; column?: 'left' | 'right' | 'single' }>,
  region: FlowRegion,
  band: number,
  column: 'left' | 'right' | 'single'
): number {
  return layout.blocks.filter((b) => b.kind === 'flow' && b.band === band && region.bands.includes(band)
    && (place.get(b.id)?.column ?? 'single') === column).length
}

/** 区域+栏的候选序列（带序→块序→块内分侧序=阅读序） */
export function columnSequence(
  parts: readonly PartFacts[],
  region: FlowRegion,
  column: 'left' | 'right' | 'single'
): PartFacts[] {
  return parts
    .filter((part) => part.column === column && region.bands.includes(part.band))
    .sort((p, q) => p.band - q.band || p.blockId - q.blockId || p.ordinal - q.ordinal)
}
