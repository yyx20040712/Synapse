/**
 * [F-VISFB-51] selection-column-layout —— 栏几何纯函数（视检反馈战役 B2·选区
 * 泳道 B1 波次补跑；§0-4 裁决「选区语义=鼠标位置+栏布局判定；跨双栏需指针
 * 明确入栏授权」的几何判定基元——52 指针授权手势票接线消费，本票零改现有件）。
 * [RW2 栏间边界] 修订：行判据迁 selection-row-lines 单源；中缝改为「持续
 * 水平净空」证据。修前两栏的行只要上下错开半个行距，就被 y 重叠传递链并成
 * 一条行带——单带不出中缝证据，整页两栏成一块，拖到短行缝处的焦点退回首行。
 *
 * ── 行为层 ──
 * - detectColumnLayout(boxes)：文本行盒纯数据 → 栏划分（视觉左右序）+中缝
 *   量测+跨栏行/旋转盒分流，三段式：
 *   ①旋转盒分流：方向证据优先——vertical=true 判竖排，vertical=false 判横排
 *     （PDF.js 写入 span 的方向：独立窄字 i、标点高大于 3 倍宽，却不是竖排）；
 *     无证据的裸盒沿用 h > 3×w 形态比（阈值 3 校准不变：单字形行不误伤，
 *     真竖排 run 锁住，恰 3 不锁）。旋转盒入 rotated，不参与行聚类与中缝。
 *   ②中缝=持续水平净空：每个有正文宽度（≥2×典型字高）的盒，取其右侧第一个
 *     与之 y 正重叠的同类盒，二者之间的净空宽 ≥ 紧凑下限（与栏缝下限同一
 *     公式、字高折 2/3：max(1.0×典型字高, 2%×盒集宽度)）即为一条证据；两端
 *     盒宽都 ≥ 8×典型字高的证据记为成段正文。证据按行去重（行锚相近的左端
 *     盒算同一行，只留最宽一条）；扫描线统计每个 x 位置被多少不同行的净空
 *     覆盖，取覆盖行数最多的连续区间（行数并列取更宽者）。区间成立为中缝
 *     须满足其一：
 *       a. 净空 ≥ 栏缝下限（与行内断段阈值同源：max(1.5×典型字高, 2%×盒集
 *          宽度)）且 ≥ MIN_GUTTER_BANDS 行支持（单带两段=词隙级偶发不立缝）；
 *       b. 紧凑栏缝——净空不足栏缝下限但 ≥ 紧凑下限，且有 ≥ COMPACT_GUTTER_ROWS
 *          行成段正文证据在纵向上相连（相邻行锚距 ≤ 3×典型字高）。反复出现
 *          的窄词隙不足紧凑下限；公式片段间距两端不是成段正文；只有两行、
 *          两簇只重合一小段或纵向断开的证据都不满足 b。
 *     左右两栏的行不必对齐——证据只要求两盒 y 正重叠；行内另有间隙的少数
 *     行、没有正文宽度的短行只是不出证据或净空更宽，都不否决其余行的缝。
 *     缝两端的盒即两栏正文，双栏态左右栏恒非空。
 *   ③x 区间归栏：跨中缝开区间的行=全宽带（不并入任何栏）；缝左侧整体落
 *     左栏、右侧落右栏。盒伸入缝内不超过行锚容差（max(2, 0.5×典型字高)）
 *     视为贴边相切，归所在侧（公式略超出栏边不致成全宽带）。纯空白标记
 *     （blank：PDF.js 在两项之间补出的间隔项，可横跨两栏）不作全宽带，归
 *     输入序中前一个有字形盒所在的栏（层首的取后一个）。栏按 x0 视觉左右序输出；栏内 boxes
 *     保持输入（DOM）序、成员=输入引用恒定（52 消费合同）；栏包络只计有
 *     字形的盒。
 * - 授权判定已迁出本件：[F-SELBLK-01] 起授权合同=selection-block-layout
 *   authorizeBlockPoint（INV-178——块级授权判定序：rotated/full-span 伪块盒级
 *   命中→flow 包络→带内中缝 in-gutter 不授权→最近块回退→零块 no-blocks）。
 * - 语义校准：与 0C 双栏 fixture（tests/utils/pdf-factory createTwoColumnPdf）
 *   结构对齐——全宽标题带+左右栏（左 x=54/右 x=318）+中缝 24pt（[294,318]）
 *   形态；纯函数零 fixture 文件依赖（测试直构行盒）。全宽带判定=x 跨缝信号、
 *   y 隔离不参与。
 *
 * ── 接口层 ── / ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - [P2a §2.2] 保留分割事实：ColumnLayout.supportRows=本带已验证栏缝的支持行
 *   （GutterSupportRow：行锚+strong+实际端盒引用）——中缝判定中间态随结果
 *   输出，判定语义零变；单栏/零盒为空。
 * - 全纯函数零 React/DOM 依赖（输入=行盒纯数据 {x,y,w,h,vertical?,blank?}
 *   ——selection-geometry 同域先例：几何域函数导出直测）。常量自
 *   anchors/geometry-types（纯常量件，置底）。测试=tests/unit/renderer/
 *   selection-column-layout.test.ts（always-active，不经 guardedDescribe）
 *   +selection-layout-gutter.test.ts。
 * - 消费面=selection-block-layout（块分割）与 52（selection-evaluate 接线）。
 */
import { COLUMN_GAP_H_FACTOR, COLUMN_GAP_PAGE_RATIO } from '../anchors/geometry-types'
import {
  groupIntoLines,
  lineAnchorOf,
  lineToleranceOf,
  medianOf,
  yOverlapOf
} from './selection-row-lines'

/** 竖排形态阈值：h > 3×w 判旋转盒（transform 后几何——行高主导的竖排 run）。
 *  [F-SELBLK-01] 起导出：块分割件（selection-block-layout）L0 分流复用同一阈值。 */
export const ROTATED_ASPECT = 3
/** 中缝法定行数：≥2 行支持同一条净空才立缝（单带两段=词隙级偶发） */
const MIN_GUTTER_BANDS = 2
/** 净空两端的盒须有正文宽度：盒宽 ≥ 典型字高的倍数。
 *  [V08i] 起导出：块组装的半缝附属文字窄盒判据（selection-block-layout）复用同一倍数 */
export const GUTTER_BODY_WIDTH_RATIO = 2
/** 紧凑栏缝：净空下限沿用栏缝下限公式、字高折此比例（=max(1.0×字高, 2%×宽度)） */
const COMPACT_GAP_HEIGHT_RATIO = 2 / 3
/** 紧凑栏缝两端的盒须是成段正文：盒宽 ≥ 典型字高的倍数 */
const COMPACT_BODY_WIDTH_RATIO = 8
/** 紧凑栏缝的最少支持行数 */
const COMPACT_GUTTER_ROWS = 3
/** 紧凑栏缝的纵向相连：相邻支持行的行锚距 ≤ 典型字高的倍数（中间一行不出
 *  证据仍算相连） */
const COMPACT_ROW_PITCH_RATIO = 3

/** 文本行盒（纯数据——调用方自 DOM/项几何量测后传入；坐标域由调用方定） */
export interface LineBox {
  x: number
  y: number
  w: number
  h: number
  /** 方向证据：true=确证竖排；false=确证横排；缺省=无证据，按形态比判定 */
  vertical?: boolean
  /** 纯空白标记（无可见字形）：不出中缝证据、不作全宽带、不撑包络 */
  blank?: boolean
}

/** 栏标识（视觉序：left/right=双栏两栏；single=单栏唯一栏） */
export type ColumnId = 'left' | 'right' | 'single'

/** 中缝带（开区间语义：跨缝=lo < right && hi > left，贴边相切不算跨） */
export interface GutterBand {
  left: number
  right: number
}

/** 栏带：x0/x1=有字形成员行盒的水平包络；boxes=输入（DOM）序成员、成员=输入引用 */
export interface ColumnBand {
  id: ColumnId
  x0: number
  x1: number
  boxes: LineBox[]
}

/** 栏划分形态：none=零盒/全竖排；single=无中缝；two-column=中缝成立 */
export type ColumnLayoutKind = 'none' | 'single' | 'two-column'

/** 栏划分结果（fullSpan=跨缝行、rotated=竖排行——本件初分均不并入任何栏；
 *  双栏带内的 fullSpan 有字形窄盒可由块组装按同排同侧实字归栏，初分语义零变
 *  ——[V08i] selection-block-layout 附属文字复核）。
 *  [P2a §2.2] 起随栏划分保留本带已验证栏缝的支持行（supportRows——实际端盒
 *  引用，每行至多一条证据；单栏/零盒为空）。 */
export interface ColumnLayout {
  kind: ColumnLayoutKind
  columns: ColumnBand[]
  fullSpan: LineBox[]
  rotated: LineBox[]
  gutter: GutterBand | null
  supportRows: readonly GutterSupportRow[]
}

/** [P2a §2.2] 栏缝支持行：本带已验证栏缝的一条净空证据的端盒（行锚相近的
 *  证据已按行去重，每行至多一条）。anchor=该证据所在行的行锚；strong=两端盒
 *  均为成段正文（紧凑栏缝只采信这类证据）；left/right=实际提供净空的端盒
 *  引用（错行带内左右端盒可属不同视觉行对）。 */
export interface GutterSupportRow {
  anchor: number
  strong: boolean
  left: LineBox
  right: LineBox
}

/** 旋转盒判定：方向证据优先，无证据按形态比（头注行为层①） */
export function isRotatedBox(box: LineBox): boolean {
  if (box.vertical === true) return true
  if (box.vertical === false) return false
  return box.h > box.w * ROTATED_ASPECT
}

/** 栏缝下限（与行内断段阈值同源）：净空窄于此只是行内间隙，不是栏缝 */
export function gutterGapThreshold(height: number, width: number): number {
  return Math.max(COLUMN_GAP_H_FACTOR * height, COLUMN_GAP_PAGE_RATIO * width)
}

/** 行带聚类（行判据单源=selection-row-lines：行锚比距限制传递连锁，高项与
 *  空白标记只附着不桥接）。行序=行锚升序，行内成员=输入序。
 *  [F-SELBLK-01] 起导出：块分割件（selection-block-layout）L1/L3 的水平带聚类
 *  与本函数同式——导出复用，禁抄第二份。 */
export function rowBands(boxes: LineBox[]): LineBox[][] {
  return groupIntoLines(boxes, (b) => b).map((line) => line.members)
}

/** 栏划分：旋转分流 → 中缝证据 → x 区间归栏（头注行为层三段式） */
export function detectColumnLayout(boxes: readonly LineBox[]): ColumnLayout {
  const rotated: LineBox[] = []
  const flat: LineBox[] = []
  for (const b of boxes) {
    if (isRotatedBox(b)) rotated.push(b)
    else flat.push(b)
  }
  if (flat.length === 0) {
    return { kind: 'none', columns: [], fullSpan: [], rotated, gutter: null, supportRows: [] }
  }
  const gutter = detectGutter(flat)
  if (gutter === null) {
    return {
      kind: 'single',
      columns: [bandOf('single', flat)],
      fullSpan: [],
      rotated,
      gutter: null,
      supportRows: []
    }
  }
  const { left, right, fullSpan } = assignColumns(flat, gutter.band)
  return {
    kind: 'two-column',
    columns: [bandOf('left', left), bandOf('right', right)],
    fullSpan,
    rotated,
    gutter: gutter.band,
    supportRows: gutter.support
  }
}

/** 一条净空证据：[left,right] 为区间，anchor 为左端盒的行锚（按行去重用）；
 *  strong=两端盒都是成段正文（紧凑栏缝只采信这类证据）。
 *  [P2a §2.2] leftBox/rightBox=实际提供净空的端盒引用（支持行事实用） */
interface Clearance {
  left: number
  right: number
  anchor: number
  strong: boolean
  leftBox: LineBox
  rightBox: LineBox
}

/** 紧凑栏缝判据参数（头注行为层②·b） */
interface CompactRule {
  /** 净空下限 */
  limit: number
  /** 成段正文证据的端点盒宽下限 */
  bodyWidth: number
  /** 纵向相连的相邻行锚距上限 */
  pitch: number
}

/** 中缝=被最多行覆盖的净空区间（头注行为层②）；随结果返回支持行事实 */
function detectGutter(flat: LineBox[]): { band: GutterBand; rows: number; support: GutterSupportRow[] } | null {
  const solid = flat.filter((b) => b.blank !== true)
  const typical = medianOf(solid.map((b) => b.h))
  if (solid.length < 2 || !(typical > 0)) return null
  const span = spanWidthOf(solid)
  const minWidth = gutterGapThreshold(typical, span)
  const bodyWidth = GUTTER_BODY_WIDTH_RATIO * typical
  const compact: CompactRule = {
    limit: gutterGapThreshold(COMPACT_GAP_HEIGHT_RATIO * typical, span),
    bodyWidth: COMPACT_BODY_WIDTH_RATIO * typical,
    pitch: COMPACT_ROW_PITCH_RATIO * typical
  }
  const byX = [...solid].sort((p, q) => p.x - q.x)
  const isBody = (b: LineBox): boolean => b.w >= bodyWidth
  const clearances: Clearance[] = []
  for (let i = 0; i < byX.length; i += 1) {
    const a = byX[i]!
    if (!isBody(a)) continue
    // 左侧有同类盒伸过 a 的右缘（叠压行）：a 的右侧不是净空
    let covered = false
    for (let k = 0; k < i && !covered; k += 1) {
      const c = byX[k]!
      covered = isBody(c) && c.x + c.w > a.x + a.w && yOverlapOf(a, c) > 0
    }
    if (covered) continue
    for (let j = i + 1; j < byX.length; j += 1) {
      const b = byX[j]!
      if (!isBody(b) || yOverlapOf(a, b) <= 0) continue
      if (b.x - (a.x + a.w) >= compact.limit) {
        clearances.push({
          left: a.x + a.w,
          right: b.x,
          anchor: lineAnchorOf(a),
          strong: a.w >= compact.bodyWidth && b.w >= compact.bodyWidth,
          leftBox: a,
          rightBox: b
        })
      }
      break
    }
  }
  // 按行去重：行锚相近的左端盒算同一行，只留该行最宽的净空
  const perRow: Clearance[] = []
  let row: Clearance[] = []
  const widest = (c: Clearance, widestSoFar: Clearance): Clearance => (
    c.right - c.left > widestSoFar.right - widestSoFar.left ? c : widestSoFar
  )
  const flushRow = (): void => {
    if (row.length > 0) perRow.push(row.reduce(widest))
    row = []
  }
  for (const c of [...clearances].sort((p, q) => p.anchor - q.anchor)) {
    if (row.length > 0 && c.anchor - row[0]!.anchor > lineToleranceOf(typical)) flushRow()
    row.push(c)
  }
  flushRow()
  return widestCoveredBand(perRow, minWidth, compact)
}

/** 净空证据及其量化后的区间端点（扫描线与区间覆盖判断共用同一量化） */
interface ClearanceEdge {
  clearance: Clearance
  left: number
  right: number
}

/** 扫描线上的一个等覆盖区间 */
interface ScanSpan {
  edges: readonly ClearanceEdge[]
  from: number
  at: number
  width: number
  rows: number
}

/** 中缝判定结果：band=缝开区间；rows=覆盖行数；support=覆盖该缝的净空证据
 *  端盒（[P2a §2.2] 支持行事实） */
interface GutterVerdict {
  band: GutterBand
  rows: number
  support: GutterSupportRow[]
}

/** 扫描线取中缝（头注行为层②）：原规则只在净空 ≥ 栏缝下限的证据上扫描，
 *  较窄的证据不参与——区间划分与结果同引入紧凑栏缝之前一致（较窄的净空若
 *  落在某条宽缝内部，不会把宽缝切成两段不足下限的小段）。紧凑栏缝只在净空
 *  不足栏缝下限的区间上另判（compactSpan）。两者按覆盖行数取多，并列取宽者
 *  （原规则的区间恒更宽）。 */
function widestCoveredBand(clearances: readonly Clearance[], minWidth: number, compact: CompactRule): GutterVerdict | null {
  const regular = scanWidest(
    clearances.filter((c) => c.right - c.left >= minWidth),
    (span) => span.width >= minWidth && span.rows >= MIN_GUTTER_BANDS
  )
  const compactHit = scanWidest(
    clearances,
    (span) => span.width >= compact.limit && span.width < minWidth && compactSpan(span, compact)
  )
  if (compactHit !== null && (regular === null || compactHit.rows > regular.rows)) return compactHit
  return regular
}

/** 扫描线：每条净空在自己的区间上记一行，区间相接不叠算；同一位置被最多行
 *  覆盖且满足成立条件的连续区间胜出（行数并列取更宽者）。全交集为空不否决
 *  ——少数行更宽的净空只是少覆盖几段，不把多数行的缝冲掉。支持行只按最终
 *  胜者导出（候选比较不为每个临时缝归集证据）。 */
function scanWidest(clearances: readonly Clearance[], accepts: (span: ScanSpan) => boolean): GutterVerdict | null {
  const quantize = (v: number): number => Math.round(v * 1e6) / 1e6
  const edges: ClearanceEdge[] = clearances.map((c) => ({ clearance: c, left: quantize(c.left), right: quantize(c.right) }))
  const deltas = new Map<number, number>()
  for (const e of edges) {
    deltas.set(e.left, (deltas.get(e.left) ?? 0) + 1)
    deltas.set(e.right, (deltas.get(e.right) ?? 0) - 1)
  }
  const stops = [...deltas.entries()].sort((p, q) => p[0] - q[0])
  const first = stops[0]
  if (first === undefined) return null
  let rows = 0
  let from = first[0]
  let best: { band: GutterBand; rows: number; from: number; at: number } | null = null
  for (const [at, delta] of stops) {
    if (delta === 0) continue
    const width = at - from
    if (accepts({ edges, from, at, width, rows }) && (best === null || rows > best.rows || (rows === best.rows && width > best.band.right - best.band.left))) {
      best = { band: { left: from, right: at }, rows, from, at }
    }
    rows += delta
    from = at
  }
  const winner = best
  if (winner === null) return null
  return {
    band: winner.band,
    rows: winner.rows,
    // [P2a §2.2] 支持行=覆盖最终胜出缝的净空证据端盒（覆盖判据与 compactSpan
    // 同式：e.left ≤ 缝左界 && e.right ≥ 缝右界）
    support: edges
      .filter((e) => e.left <= winner.from && e.right >= winner.at)
      .map((e) => ({ anchor: e.clearance.anchor, strong: e.clearance.strong, left: e.clearance.leftBox, right: e.clearance.rightBox }))
  }
}

/** 紧凑栏缝区间（头注行为层②·b）：覆盖该区间的成段正文证据纵向相连
 *  （相邻行锚距 ≤ compact.pitch）且不少于 COMPACT_GUTTER_ROWS 行 */
function compactSpan(span: ScanSpan, compact: CompactRule): boolean {
  if (span.rows < COMPACT_GUTTER_ROWS) return false
  const anchors: number[] = []
  for (const e of span.edges) {
    if (e.clearance.strong && e.left <= span.from && e.right >= span.at) anchors.push(e.clearance.anchor)
  }
  return longestRunOf(anchors, compact.pitch) >= COMPACT_GUTTER_ROWS
}

/** 行锚序列里相邻间距不超过 pitch 的最长连续游程长度 */
function longestRunOf(anchors: readonly number[], pitch: number): number {
  let best = 0
  let run = 0
  let prev = Number.NaN
  for (const a of [...anchors].sort((p, q) => p - q)) {
    run = run > 0 && a - prev <= pitch ? run + 1 : 1
    prev = a
    best = Math.max(best, run)
  }
  return best
}

/** x 区间归栏（头注行为层③）：有字形的盒按缝归位，空白标记跟随相邻有字形的盒 */
function assignColumns(flat: LineBox[], gutter: GutterBand): { left: LineBox[]; right: LineBox[]; fullSpan: LineBox[] } {
  const typical = medianOf(flat.filter((b) => b.blank !== true).map((b) => b.h))
  const bleed = lineToleranceOf(typical)
  const side = new Map<LineBox, 'left' | 'right' | 'span'>()
  const place = (b: LineBox): 'left' | 'right' | 'span' => {
    if (b.x < gutter.right - bleed && b.x + b.w > gutter.left + bleed) return 'span'
    return b.x + b.w <= gutter.left + bleed ? 'left' : 'right'
  }
  const middle = (gutter.left + gutter.right) / 2
  const nearest = (b: LineBox): 'left' | 'right' => (b.x + b.w / 2 < middle ? 'left' : 'right')
  let previous: 'left' | 'right' | 'span' | undefined
  let first: 'left' | 'right' | 'span' | undefined
  const leading: LineBox[] = []
  for (const b of flat) {
    if (b.blank === true) {
      if (previous === undefined) leading.push(b)
      else side.set(b, previous === 'span' ? nearest(b) : previous)
      continue
    }
    previous = place(b)
    first ??= previous
    side.set(b, previous)
  }
  // 层首的空白标记没有前驱：取第一个有字形盒所在的栏
  for (const b of leading) side.set(b, first === undefined || first === 'span' ? nearest(b) : first)
  const left: LineBox[] = []
  const right: LineBox[] = []
  const fullSpan: LineBox[] = []
  for (const b of flat) {
    if (side.get(b) === 'left') left.push(b)
    else if (side.get(b) === 'right') right.push(b)
    else fullSpan.push(b)
  }
  return { left, right, fullSpan }
}

/** 有字形盒的水平包络宽度（全空白时为 0） */
function spanWidthOf(boxes: readonly LineBox[]): number {
  if (boxes.length === 0) return 0
  let minX = Infinity
  let maxX = -Infinity
  for (const b of boxes) {
    minX = Math.min(minX, b.x)
    maxX = Math.max(maxX, b.x + b.w)
  }
  return maxX - minX
}

/** 栏带装配：有字形成员的水平包络+输入序成员（引用恒定——52 消费合同） */
function bandOf(id: ColumnId, boxes: LineBox[]): ColumnBand {
  const solid = boxes.filter((b) => b.blank !== true)
  const members = solid.length > 0 ? solid : boxes
  return {
    id,
    x0: Math.min(...members.map((b) => b.x)),
    x1: Math.max(...members.map((b) => b.x + b.w)),
    boxes
  }
}
