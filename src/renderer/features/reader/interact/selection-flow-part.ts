/**
 * [P2b §2.2/§2.3] selection-flow-part —— 阅读成员的角色判据引擎（分侧成员
 * 与整块单元共用；计划 docs/superpowers/plans/2026-12-28-pdf-selection.md
 * §2.2 作用表、§2.3-1 分侧条件。消费行事实与几何标量，纯函数无模块状态；
 * 编排=selection-block-role（块级与分侧装配）、消费=selection-flow。）
 *
 * ── 行为层（判定序=先特殊后一般；公式上下文两段判定由编排方完成）──
 * - classifyUnit(kind='flow', band, rows, column, bodyH, bodyW, edge,
 *   bandUnitCount, pageH, pageW, textOf)：
 *   无主行或主行无字母→unclear/evidence（纯空白、纯数字）；行首题签+编号
 *   （Fig./Figure/Tab./Table/图/表+数字，§2.2 例举）且非正文形态→independent
 *   /caption（题签范围明确=无异簇正文行；两条题签并块、题签嵌中部或题签+
 *   正文同块→unclear/mixed）；公式候选（唯一主行+行尾编号+上下标附着——
 *   单靠居中或出现数字不够）拟判 unclear/context（编排方按上下正文改判
 *   formula）；栏内独占单元（该带该栏仅此一单元）且主字高异于页级正文簇
 *   或行首独立编号标题→independent/heading（突出或独立编号标题，同字号
 *   编号标题不判正文）；行内并列正文组（净空 ≥1.5×主字高分组，除最宽组外
 *   合计宽 ≥0.4×页级主行宽）或 ≥2 行各占稳定异起边→unclear/competition；
 *   有常规主行→body（短末行随块保留）；其余→unclear/evidence。常规行=
 *   跨度 ≥0.5×主行宽、起边在容差内、同簇、含字母。
 * - 坐标合同：阅读序沿轴升序，调用方传阅读向（顶边语义）坐标。
 *
 * ── 架构层 ──
 * - 纯函数零模块状态；判据无样本专词。字号同簇判据复用 selection-band-split
 *   （FONT_CLUSTER_TOL 阈值单源）；宽行阈值 WIDE_ROW_RATIO 本件单源，编排方
 *   区域统计与 region 带级主字高共用 wideRowSpanOf。单元=整块或分侧候选，
 *   行事实由调用方按框归属过滤。
 */
import type { LineBox } from './selection-column-layout'
import { lineToleranceOf, type RowLine } from './selection-row-lines'
import { sameFontCluster } from './selection-band-split'
import type { BlockRoleVerdict, Range } from './selection-block-role'

/** 行内并列组净空阈值（×主字高） */
const COMPETITION_GAP_RATIO = 1.5
/** 并列组宽度阈值（×页级主行宽，除最宽组外合计） */
const COMPETITION_GROUP_RATIO = 0.4
/** 异起边竞争：每个不同起边至少的行数 */
const EDGE_COMPETITION_ROWS = 2
/** RW0：同栏段首最多内缩两个正文字高，还须有齐右且回到正文起边的下一行。 */
const MAX_INDENT_RATIO = 2
/** 常规行宽下限（×主行宽） */
const BODY_ROW_WIDTH_RATIO = 0.5

/** 行首题签+编号（§2.2 例举形态及可确定的子图编号） */
const LABEL_PATTERN = /^\s*(?:fig(?:ure)?|tab(?:le)?|图|表)\s*\.?\s*\d+[a-z]?\b/i

/** 行尾公式编号 */
const TRAILING_NUMBER_PATTERN = /^[（(]\d+[a-z]?[)）]\s*[.。:：]?$/

/** 行首独立编号标题（§2.2「独立编号标题」：数字层级开头，如 2 Methods、3.1 X） */
const NUMBERED_HEADING_PATTERN = /^\s*\d+(?:\.\d+)*[.、。]?\s+\S/

/** 实字盒水平包络 */
export function envelopeOfBoxes(boxes: readonly LineBox[]): Range {
  let min = Infinity
  let max = -Infinity
  for (const b of boxes) {
    if (b.blank === true) continue
    min = Math.min(min, b.x)
    max = Math.max(max, b.x + b.w)
  }
  return { min, max }
}

export function coreSpanOf(row: RowLine<LineBox>): Range {
  return envelopeOfBoxes(row.core)
}

/** 宽行阈值：行主成员跨度 ≥ 2×主字高（区域主字高/主行宽统计与带级主字高
 *  共用，阈值单源——原 selection-block-role/selection-flow-region 双份） */
export const WIDE_ROW_RATIO = 2

/** 宽行的主成员包络，非宽行=undefined（同一行只算一次 envelope） */
export function wideRowSpanOf(row: RowLine<LineBox>): Range | undefined {
  const span = envelopeOfBoxes(row.core)
  return span.max - span.min >= WIDE_ROW_RATIO * row.coreH ? span : undefined
}

function firstCoreText(row: RowLine<LineBox>, textOf: (box: LineBox) => string): string {
  const core = [...row.core].sort((p, q) => p.x - q.x)
  return core.length === 0 ? '' : textOf(core[0]!).trim()
}

function hasLetters(text: string): boolean {
  return /\p{L}/u.test(text)
}

/** 单元分类上下文（标量化：不携带区域对象与块表） */
export interface UnitContext {
  textOf: (box: LineBox) => string
}

/** 单元角色判定（整块或分侧候选；kind 恒 'flow'——分侧后不再按伪块名判定） */
export function classifyUnit(
  rows: readonly RowLine<LineBox>[],
  column: 'left' | 'right' | 'single',
  band: number | undefined,
  bandUnitCount: number,
  bodyH: number,
  bodyW: number,
  edge: number,
  pageH: number,
  pageW: number,
  ctx: UnitContext
): { verdict: BlockRoleVerdict; regular: number; formulaLike: boolean } {
  const mainRows = rows.filter((row) => row.core.length > 0)
  if (mainRows.length === 0 || !mainRows.some((row) => row.core.some((b) => hasLetters(ctx.textOf(b).trim())))) {
    return { verdict: { role: 'unclear', cause: 'evidence' }, regular: 0, formulaLike: false }
  }
  const tol = lineToleranceOf(bodyH || 1)
  const bodyLine = (row: RowLine<LineBox>): boolean => {
    const span = coreSpanOf(row)
    return span.max - span.min >= BODY_ROW_WIDTH_RATIO * bodyW
      && sameFontCluster(row.coreH, bodyH)
      && row.core.some((b) => hasLetters(ctx.textOf(b).trim()))
  }
  const regular = mainRows.filter(row => bodyLine(row) && Math.abs(Math.min(...row.core.map(b => b.x)) - edge) <= tol)
  const labeled = mainRows.filter((row) => LABEL_PATTERN.test(firstCoreText(row, ctx.textOf)))
  const formulaLike = isFormulaLike(mainRows, ctx)
  if (labeled.length >= 2 || (labeled.length === 1 && mainRows.indexOf(labeled[0]!) !== 0) || (labeled.length === 1 && regular.length > 0)) {
    return { verdict: { role: 'unclear', cause: 'mixed' }, regular: regular.length, formulaLike }
  }
  if (labeled.length === 1) return { verdict: { role: 'independent', cause: 'caption' }, regular: regular.length, formulaLike }
  // 公式候选先于标题：拟判 unclear/context，编排方按上下正文改判 formula
  if (formulaLike) return { verdict: { role: 'unclear', cause: 'context' }, regular: regular.length, formulaLike: true }
  // 突出标题：栏内独占单元且主字高异于页级正文簇；独立编号标题：单主行
  // 行首编号层级（同字号不判正文，§2.2「独立编号标题」）
  if (mainRows.length === 1 && NUMBERED_HEADING_PATTERN.test(firstCoreText(mainRows[0]!, ctx.textOf))) {
    return { verdict: { role: 'independent', cause: 'heading' }, regular: regular.length, formulaLike }
  }
  if (bandUnitCount === 1 && !sameFontCluster(mainRows[0]!.coreH, pageH)) {
    return { verdict: { role: 'independent', cause: 'heading' }, regular: regular.length, formulaLike }
  }
  // 只消除段首造成的第二起边，不把内缩行追加为换栏所需的常规行。
  const isIndent = (index: number): boolean => {
    const row = mainRows[index]!
    const next = mainRows[index + 1]
    if (regular.length < EDGE_COMPETITION_ROWS || !next || !regular.includes(next) || !bodyLine(row)) return false
    const span = coreSpanOf(row)
    const inset = span.min - edge
    return inset > tol && inset <= MAX_INDENT_RATIO * bodyH && Math.abs(span.max - coreSpanOf(next).max) <= tol
  }
  if (isCompetitive(mainRows, bodyH, pageW, tol, isIndent, ctx)) {
    return { verdict: { role: 'unclear', cause: 'competition' }, regular: regular.length, formulaLike }
  }
  if (regular.length > 0) return { verdict: { role: 'body', cause: 'rows' }, regular: regular.length, formulaLike }
  return { verdict: { role: 'unclear', cause: 'evidence' }, regular: regular.length, formulaLike }
}

/** 公式候选（局部证据）：唯一主行+行尾编号+上下标附着（单靠居中或数字不够） */
function isFormulaLike(mainRows: readonly RowLine<LineBox>[], ctx: UnitContext): boolean {
  if (mainRows.length !== 1) return false
  const row = mainRows[0]!
  const core = [...row.core].sort((p, q) => p.x - q.x)
  if (!TRAILING_NUMBER_PATTERN.test(ctx.textOf(core.at(-1)!).trim())) return false
  return row.members.some((m) => m.blank !== true && !row.core.includes(m) && m.h > 0 && m.h < row.coreH)
}

/** 编排方的第二段查询：候选是否公式样（行事实+原文读取器） */
export function unitFormulaLike(rows: readonly RowLine<LineBox>[], ctx: UnitContext): boolean {
  return isFormulaLike(rows.filter((row) => row.core.length > 0), ctx)
}

/** RW0：主字之间可能排着上下标。小字只用于核实这段是否净空，不独立成组或扩大组的外缘。 */
function inlineConnected(row: RowLine<LineBox>, left: number, right: number, gap: number, ctx: UnitContext): boolean {
  if (right - left < gap) return true
  const small = row.members.filter(b => b.blank !== true && b.h < row.coreH && !row.core.includes(b)
    && b.y < row.bottom && b.y + b.h > row.top && b.x < right && b.x + b.w > left && ctx.textOf(b).trim() !== '')
  let edge = left
  for (const b of small.sort((a, b) => a.x - b.x)) {
    if (b.x - edge >= gap) return false
    edge = Math.max(edge, b.x + b.w)
  }
  return right - edge < gap
}

/** 行内并列正文组或异起边并列（归栏/后继竞争） */
function isCompetitive(
  mainRows: readonly RowLine<LineBox>[],
  bodyH: number,
  pageW: number,
  tol: number,
  isIndent: (index: number) => boolean,
  ctx: UnitContext
): boolean {
  for (const row of mainRows) {
    const core = [...row.core].sort((p, q) => p.x - q.x)
    const groups: Range[] = []
    for (const box of core) {
      const last = groups.at(-1)
      if (last !== undefined && inlineConnected(row, last.max, box.x, COMPETITION_GAP_RATIO * bodyH, ctx)) {
        last.max = Math.max(last.max, box.x + box.w)
      } else {
        groups.push({ min: box.x, max: box.x + box.w })
      }
    }
    // 除最宽组外，其余组（含公式编号随行小组）合计仍具正文宽度即竞争
    const widths = groups.map((g) => g.max - g.min).sort((p, q) => q - p)
    const rest = widths.slice(1).reduce((sum, w) => sum + w, 0)
    if (widths.length >= 2 && rest >= COMPETITION_GROUP_RATIO * pageW) return true
  }
  const edges: { start: number; lines: number[] }[] = []
  for (const [i, row] of mainRows.entries()) {
    const start = Math.min(...row.core.map((b) => b.x))
    const group = edges.find(e => Math.abs(e.start - start) <= tol)
    if (group) group.lines.push(i)
    else edges.push({ start, lines: [i] })
  }
  // 同起边的每一行都要有段首证据；连续错位的一组文字仍按竞争处理。
  return edges.filter(({ lines }) => lines.length >= EDGE_COMPETITION_ROWS && !lines.every(isIndent)).length >= 2
}
