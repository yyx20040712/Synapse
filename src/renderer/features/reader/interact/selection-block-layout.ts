/**
 * [F-SELBLK-01] selection-block-layout —— PDF 文本块分割与锚块授权纯函数
 * （用户 2026-11-20 提报「页眉页脚/双栏/不同段块的拖选误卷其他文字块」；
 * 51 号栏几何件之上补水平带与段块级，52 号手势层消费本件块表）。
 *
 * ── 行为层 ──
 * - detectBlockLayout(boxes)：文本行盒纯数据 → 块表+中缝表，三级分割：
 *   [RW2 栏间边界] 修订：L0 方向证据优先；L1/L3 行带改走 51 号 rowBands
 *   （行判据单源 selection-row-lines——行锚比距限制 y 传递连锁，高项与空白
 *   标记只附着不桥接）；包络只计有字形的盒。
 *   L0 旋转分流（51 号 isRotatedBox：方向证据优先，裸盒 h > ROTATED_ASPECT×w）：
 *     旋转盒不入带聚类，全页聚为一枚 rotated 伪块；
 *   L1 全局水平带：平盒走 51 号 rowBands 得行带序，相邻行带按双规则分裂
 *     （判据、阈值与切分理由保留迁 selection-band-split——[P2a] 拆件，语义
 *     零变；medianH=全部平盒高中位数，比值阈值对 zoom 不变）；
 *   L2 带内竖栏：每带独立跑 51 号 detectColumnLayout（带内中缝识别与跨缝行
 *     归位复用）；带内 fullSpan 盒先经 L2.5 归栏复核，其余聚为一枚 full-span
 *     伪块；
 *   L2.5 半缝附属文字归栏 [V08i]：组装期复核带内初判 fullSpan 的有字形盒——
 *     窄盒（宽 <2H，H=带内非空盒高中位数）整体严格落在单侧开半缝
 *     ((gutter.left+t,mid) 或 (mid,gutter.right-t)，t=行锚容差)，其 rowBands
 *     同排中该侧已归栏普通实字（非空、非异常高盒）的最近横边距 d近+t 小于
 *     对侧缝远界与另一栏同排实字取较近的 d远，且唯一指向该侧一个 flow 段时
 *     并入该段；等距、无同排支持、骑缝中线、宽盒不归，仍留 full-span 伪块。
 *     L3 先按普通成员分段并确定包络，附属文字按 DOM 序并入对应段的 boxes。
 *     没有剩余跨栏文字时不建伪块，块 id 仍按最终块表的下标分配；
 *   L3 栏内块：每栏盒集再走行带聚类+同一双规则（medianH 取该栏中位数；
 *     双规则实现同 selection-band-split），每段=一枚 flow 块（连续同字号正文
 *     不裂、段前距/图注净空/字号变裂）。
 *   输出合同：TextBlock { id, kind, x0,y0,x1,y1, boxes }；块内 boxes=输入
 *   （DOM）序、成员=输入引用恒定（52 号回映合同）；包络只计有字形的盒
 *   （纯空白标记可在缝里，不撑大块界）；flow 块包络两两无交
 *   （带 y 不交+带内栏 x 不交+栏内段 y 不交），伪块包络可与 flow 相交。
 *   块表 id=表下标，块序=带序→栏左右序→栏内段序（等距回退的阅读序单源）；
 *   伪块在所属带内先于栏块、rotated 伪块居表末。
 * - authorizeBlockPoint(layout, point)：授权判定序（先命中先得）——
 *   ①rotated 成员盒含点 ②full-span 成员盒含点（伪块用盒级精确命中）③flow
 *     主包络含点，或附属文字自身实框含点（[V08i] 非空成员盒级命中；包络无
 *     交=唯一）④y 落某中缝带 y 包络且 x 落缝内开区间 →
 *     不授权 in-gutter（沿 52 号「缝带无指针明确入栏授权」）⑤其余零文本区
 *     （页边距/带间净空/图表区）→ 授权欧氏距离最近的块包络，等距取块表在前
 *     ⑥零块 → 不授权 no-blocks。
 * - 几何域与方向无关：全部判定只依赖排序轴上的间隙与重叠，不依赖坐标
 *   y-up/y-down 语义（fixture 用 PDF 用户空间 y-up，控制器用 DOM 视口 y-down）。
 *
 * ── 接口层 ──
 * - export detectBlockLayout(boxes) → { blocks, gutters, bands }；gutters=各带
 *   detectColumnLayout 的中缝带连同该带 y 包络 {left,right,y0,y1}（授权
 *   in-gutter 判定用）；bands=各全局带事实（[P2a §2.2]：带包络、本带栏划分
 *   含栏缝支持行、与上一带的切分理由）。
 * - [P2a §2.2] 同一次分割保留只读事实：TextBlock.band=所属带、boundary=段界
 *   依据（BoundaryReason：clearance/font-cluster，L1/L3 同判据——单源=
 *   selection-band-split，本件 re-export）、rows=段内
 *   行事实（RowLine：核心行锚/主字高/主成员；full-span=各实际行位置）、
 *   fragments=附属文字引用——原块序、授权优先级、成员与包络零变。
 * - export detectGlobalBands(flatBoxes) → 全局水平带（每带=输入序平盒数组）
 *   ——L1 单源，测试与诊断直读。
 * - export authorizeBlockPoint(layout, {x,y}) → {authorized:true,blockId} |
 *   {authorized:false,reason:'in-gutter'|'no-blocks'}。
 * - export TextBlock/BlockGutter/BlockLayout/BlockAuthorization 类型。TextBlock
 *   .column（可选）=双栏带内 flow 块所属列，供同栏判定直接读取。
 *
 * ── 架构层 ──
 * - 全纯函数零 React/DOM 依赖；依赖单向=本件→selection-band-split（[P2a]
 *   L1/L3 分段判据、切分理由与段/带装配单源——extentOf/globalBandGroups/
 *   pickMembers/splitColumn 导出复用，禁抄第二份）→selection-column-layout
 *   （51 号 isRotatedBox/rowBands/detectColumnLayout 导出复用，禁抄第二份）
 *   →selection-row-lines（medianOf 单源）。
 *   消费面=52 号 selection-drag-controller（mousedown 授权+违例投影）。
 *
 * ── 生命周期层 ──
 * - 无状态：每次 mousedown 由调用方重新量测+调用；无缓存、无副作用。
 *
 * ── 文化层 ──
 * - 测试=tests/unit/renderer/selection-block-layout.test.ts（always-active）；
 *   阈值校准与 fixture 几何=设计稿 docs/design/2026-11-21_f-selblk01-design.md
 *   §5/§6。
 */
import {
  detectColumnLayout,
  GUTTER_BODY_WIDTH_RATIO,
  isRotatedBox,
  rowBands,
  type ColumnId,
  type ColumnLayout,
  type LineBox
} from './selection-column-layout'
import {
  lineToleranceOf,
  groupIntoLines,
  medianOf,
  TALL_ITEM_RATIO,
  type RowLine
} from './selection-row-lines'
import {
  extentOf,
  globalBandGroups,
  pickMembers,
  splitColumn,
  type BoundaryReason
} from './selection-band-split'

// [P2a] L1/L3 共用分段判据、切分理由与段/带装配已迁 selection-band-split
// （独立分割职责拆件；生产调用仍经本件入口，类型路径保持）。
export type { BoundaryReason }

/** 文本块（kind 三态：flow 段落块/full-span 跨缝伪块/rotated 竖排伪块）。
 *  [P2a §2.2] 起随块表保留只读分割事实：band=所属全局带；boundary=段界依据；
 *  rows=段内行事实（full-span=各实际行位置）；fragments=附属文字引用——
 *  包络、boxes 成员与块序语义零变。 */
export interface TextBlock {
  /** 块表下标（会话锚块标识；equiv 于 blocks 数组位置） */
  id: number
  kind: 'flow' | 'full-span' | 'rotated'
  x0: number
  y0: number
  x1: number
  y1: number
  /** 成员=输入（DOM）序、引用恒定（52 号回映合同）；flow 块可含半缝附属
   *  文字 [V08i]——包络只计主成员，附属文字仅经自身实框授权与 member 回映 */
  boxes: LineBox[]
  /** [RW2] 双栏带内 flow 块所属列；单栏带的块与伪块不带（同栏判定不依赖
   *  盒右缘与缝左界的严格比较——贴边容差内的盒仍在本列） */
  column?: Exclude<ColumnId, 'single'>
  /** [P2a §2.2] 所属全局带下标（bands 数组下标；rotated 伪块不带） */
  band?: number
  /** [P2a §2.2] 段界依据：本段与同栏流上一段的切分理由（L1/L3 同判据）；
   *  null=本段非纵向切分所生（带 0 首段，或带内栏首段——栏间由缝分隔，
   *  跨带接续归阅读顺序判定） */
  boundary?: { scope: 'band' | 'column'; reason: BoundaryReason } | null
  /** [P2a §2.2] 段内行事实（同次分割：核心行锚 anchor/主字高 coreH/主成员
   *  core，成员=输入引用）。flow=栏内实际行；full-span=同带跨缝文字的各实际
   *  行位置（阻断判断按行，不用总包络）；rotated 不带 */
  rows?: RowLine<LineBox>[]
  /** [P2a §2.2] 附属文字引用（[V08i] 归栏编号等，DOM 序）。flow 恒带（可为
   *  空）；主成员=rows 各行成员全集，附属只在 boxes 与 fragments */
  fragments?: LineBox[]
}

/** [P2a §2.2] 全局带事实（同次分割保留）：index=带序；y0/y1=带内成员纵向
 *  包络；layout=本带栏划分（含栏缝与支持行）；fromPrev=与上一带之间的切分
 *  理由（首带 null）。下标与 TextBlock.band 对应 */
export interface BandFacts {
  index: number
  y0: number
  y1: number
  layout: ColumnLayout
  fromPrev: BoundaryReason | null
}

/** 中缝带+所属全局带 y 包络（授权 in-gutter 判定用） */
export interface BlockGutter {
  left: number
  right: number
  y0: number
  y1: number
}

/** 块布局：块表+中缝表+带事实 */
export interface BlockLayout {
  blocks: TextBlock[]
  gutters: BlockGutter[]
  /** [P2a §2.2] 各全局带事实（下标=带序） */
  bands: BandFacts[]
}

/** 授权判定结果（未授权态携带 reason） */
export type BlockAuthorization =
  | { authorized: true; blockId: number }
  | { authorized: false; reason: 'in-gutter' | 'no-blocks' }

/**
 * 全局水平带（L1 单源）：平盒 → 行带聚类 → 双规则切分（判据实现=
 * selection-band-split，本件为对外入口，消费其行事实+切分理由）。
 * 旋转盒在此处剔除（L0 分流由 detectBlockLayout 持有，调用方传入平盒亦可）。
 */
export function detectGlobalBands(flatBoxes: readonly LineBox[]): LineBox[][] {
  const flat = flatBoxes.filter((b) => !isRotatedBox(b))
  return globalBandGroups(flat).map((group) => pickMembers(flat, group.rows.flatMap((row) => row.members)))
}

/** 块包络（x/y 四向）：只计有字形的盒——纯空白标记可在缝里，不撑大块界
 *  （块界是投影二值路径与授权包络的依据）；成员全是空白标记时退回全体 */
function envelopeOf(all: readonly LineBox[]): { x0: number; y0: number; x1: number; y1: number } {
  const solid = all.filter((b) => b.blank !== true)
  const members = solid.length > 0 ? solid : all
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const b of members) {
    x0 = Math.min(x0, b.x)
    y0 = Math.min(y0, b.y)
    x1 = Math.max(x1, b.x + b.w)
    y1 = Math.max(y1, b.y + b.h)
  }
  return { x0, y0, x1, y1 }
}

/** 双栏段扁平表示（L3 段块与 L2.5 归栏共用）：column=所属列；boxes=主成员
 *  （DOM 序、引用恒定）。[P2a §2.2] rows=段内行事实、boundary=段界依据——
 *  随同次分割保留，入块时一并写入块表。附属文字归栏的目标即此对象 */
interface ColumnSegment {
  column: TextBlock['column']
  boxes: LineBox[]
  rows: RowLine<LineBox>[]
  boundary: TextBlock['boundary']
}

/**
 * [V08i] 半缝附属文字归栏（组装期复核，51 号初分不变）：初判 fullSpan 的有字形
 * 窄盒若整体严格落在单侧开半缝、其 rowBands 同排该侧已归栏普通实字足够近
 * （d近+t<d远，d远=对侧缝远界与另一栏同排实字取较近）且唯一指向该侧一个
 * flow 段，则归入该段。返回 附属盒 → 目标段。
 * 等距、无同排支持、骑缝中线、宽盒、空白与异常高盒均不归，仍留 full-span。
 */
function attachGutterFragments(
  group: readonly LineBox[],
  layout: ColumnLayout,
  segments: readonly ColumnSegment[]
): Map<LineBox, ColumnSegment> {
  const attached = new Map<LineBox, ColumnSegment>()
  const gutter = layout.gutter
  const candidates = layout.fullSpan.filter((b) => b.blank !== true)
  // 空 fullSpan 不对全带分行
  if (gutter === null || candidates.length === 0) return attached
  const h = medianOf(group.filter((b) => b.blank !== true).map((b) => b.h))
  if (!(h > 0)) return attached
  const tol = lineToleranceOf(h)
  const tallLimit = TALL_ITEM_RATIO * h
  const mid = (gutter.left + gutter.right) / 2
  const lineOf = new Map<LineBox, readonly LineBox[]>()
  for (const line of rowBands([...group])) {
    for (const member of line) lineOf.set(member, line)
  }
  const segmentOf = new Map<LineBox, ColumnSegment>()
  for (const segment of segments) {
    for (const member of segment.boxes) segmentOf.set(member, segment)
  }
  const isGlyph = (b: LineBox): boolean => b.blank !== true && b.h <= tallLimit
  const xGap = (a: LineBox, b: LineBox): number =>
    a.x + a.w <= b.x ? b.x - (a.x + a.w) : b.x + b.w <= a.x ? a.x - (b.x + b.w) : 0
  for (const candidate of candidates) {
    if (!isGlyph(candidate) || candidate.w >= GUTTER_BODY_WIDTH_RATIO * h) continue
    const inLeft = candidate.x > gutter.left + tol && candidate.x + candidate.w < mid
    const inRight = candidate.x > mid && candidate.x + candidate.w < gutter.right - tol
    if (!inLeft && !inRight) continue
    const columnId = inLeft ? 'left' : 'right'
    const line = lineOf.get(candidate)
    if (line === undefined) continue
    const supports = line.filter((b) => isGlyph(b) && segmentOf.get(b)?.column === columnId)
    if (supports.length === 0) continue
    const others = line.filter((b) => isGlyph(b) && segmentOf.get(b)?.column === (inLeft ? 'right' : 'left'))
    const dNear = Math.min(...supports.map((b) => xGap(candidate, b)))
    const farEdge = inLeft ? gutter.right : gutter.left
    const dBoundary = Math.max(farEdge - (candidate.x + candidate.w), candidate.x - farEdge, 0)
    const dFar = Math.min(dBoundary, ...others.map((b) => xGap(candidate, b)))
    if (!(dNear + tol < dFar)) continue
    const target = segmentOf.get(supports[0]!)
    if (target === undefined || !supports.every((b) => segmentOf.get(b) === target)) continue
    attached.set(candidate, target)
  }
  return attached
}

/** 块布局：L0 旋转分流 → L1 全局带（行事实+切分理由随带保留）→ L2 带内竖栏
 *  → L2.5 附属文字归栏 → L3 栏内段块+伪块（带/栏/段界/行/附属随块表保留） */
export function detectBlockLayout(boxes: readonly LineBox[]): BlockLayout {
  const rotated: LineBox[] = []
  const flat: LineBox[] = []
  for (const b of boxes) {
    if (isRotatedBox(b)) rotated.push(b)
    else flat.push(b)
  }
  const blocks: TextBlock[] = []
  const gutters: BlockGutter[] = []
  const bands: BandFacts[] = []
  const pushBlock = (
    kind: TextBlock['kind'],
    main: LineBox[],
    facts: {
      column?: TextBlock['column']
      band?: number
      boundary?: TextBlock['boundary']
      rows?: RowLine<LineBox>[]
      fragments?: LineBox[]
      boxes?: LineBox[]
    } = {}
  ): void => {
    const boxes = facts.boxes ?? main
    if (boxes.length === 0) return
    // 包络恒按主成员：附属文字不外扩块界
    const env = envelopeOf(main)
    blocks.push({
      id: blocks.length,
      kind,
      ...env,
      boxes,
      ...(facts.column === undefined ? {} : { column: facts.column }),
      ...(facts.band === undefined ? {} : { band: facts.band }),
      ...(facts.boundary === undefined ? {} : { boundary: facts.boundary }),
      ...(facts.rows === undefined ? {} : { rows: facts.rows }),
      ...(facts.fragments === undefined ? {} : { fragments: facts.fragments })
    })
  }
  for (const [index, band] of globalBandGroups(flat).entries()) {
    const group = pickMembers(flat, band.rows.flatMap((row) => row.members))
    const layout = detectColumnLayout(group)
    const ext = extentOf(group)
    bands.push({ index, y0: ext.y0, y1: ext.y1, layout, fromPrev: band.fromPrev })
    if (layout.gutter !== null) {
      gutters.push({ left: layout.gutter.left, right: layout.gutter.right, y0: ext.y0, y1: ext.y1 })
    }
    // [P2a §2.2] 段界依据：首段沿本带来由（带 0 无），其余沿栏内切分来由
    const boundaryOf = (segIndex: number, fromPrev: BoundaryReason | null): TextBlock['boundary'] =>
      segIndex === 0
        ? index === 0 ? null : { scope: 'band', reason: band.fromPrev! }
        : { scope: 'column', reason: fromPrev! }
    if (layout.kind === 'two-column') {
      // 每栏只分行一次：L3 段块与附属文字归栏共用同一份扁平段（避免重复分行）
      const segments: ColumnSegment[] = []
      for (const col of layout.columns) {
        for (const [segIndex, split] of splitColumn(col.boxes).entries()) {
          segments.push({
            column: col.id === 'left' || col.id === 'right' ? col.id : undefined,
            boxes: split.boxes,
            rows: split.rows,
            boundary: boundaryOf(segIndex, split.fromPrev)
          })
        }
      }
      const attached = attachGutterFragments(group, layout, segments)
      // 未被归栏的 fullSpan 盒按带聚为一枚伪块（盒级精确命中可锚定）；
      // [P2a §2.2] 行事实=各实际行位置（阻断判断按行不用总包络）
      const spanBoxes = pickMembers(group, layout.fullSpan.filter((b) => !attached.has(b)))
      pushBlock('full-span', spanBoxes, { band: index, rows: groupIntoLines([...spanBoxes], (b) => b) })
      // 附属文字按 group DOM 序并入目标段 boxes，不静默丢弃
      const fragmentsOf = new Map<ColumnSegment, LineBox[]>()
      for (const [candidate, segment] of attached) {
        const fragments = fragmentsOf.get(segment)
        if (fragments === undefined) fragmentsOf.set(segment, [candidate])
        else fragments.push(candidate)
      }
      for (const segment of segments) {
        const fragments = fragmentsOf.get(segment)
        pushBlock(
          'flow',
          segment.boxes,
          {
            column: segment.column,
            band: index,
            boundary: segment.boundary,
            rows: segment.rows,
            fragments: fragments === undefined ? [] : pickMembers(group, fragments),
            boxes: fragments === undefined ? segment.boxes : pickMembers(group, [...segment.boxes, ...fragments])
          }
        )
      }
    } else if (layout.kind === 'single') {
      for (const [segIndex, split] of splitColumn(layout.columns[0]!.boxes).entries()) {
        pushBlock('flow', split.boxes, {
          band: index,
          boundary: boundaryOf(segIndex, split.fromPrev),
          rows: split.rows,
          fragments: []
        })
      }
    }
  }
  // 全页旋转盒一枚伪块（表末——等距回退时常规文本优先）
  pushBlock('rotated', rotated)
  return { blocks, gutters, bands }
}

/**
 * 授权判定（判定序见头注行为层）：rotated→full-span→flow 主包络或附属文字
 * 自身实框→in-gutter→最近块回退→no-blocks。指针形零宽点=调用方传 {x,y}。
 */
export function authorizeBlockPoint(
  layout: BlockLayout,
  point: { x: number; y: number }
): BlockAuthorization {
  if (layout.blocks.length === 0) return { authorized: false, reason: 'no-blocks' }
  const { x, y } = point
  const contains = (b: LineBox): boolean => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h
  for (const kind of ['rotated', 'full-span'] as const) {
    for (const block of layout.blocks) {
      if (block.kind === kind && block.boxes.some(contains)) {
        return { authorized: true, blockId: block.id }
      }
    }
  }
  for (const block of layout.blocks) {
    if (block.kind !== 'flow') continue
    const inEnvelope = x >= block.x0 && x <= block.x1 && y >= block.y0 && y <= block.y1
    // [V08i] 附属文字只按自身实框授权——空白标记与包络外扩都进不来
    const inFragment = block.boxes.some((b) => b.blank !== true && contains(b))
    if (inEnvelope || inFragment) {
      return { authorized: true, blockId: block.id }
    }
  }
  for (const g of layout.gutters) {
    if (y >= g.y0 && y <= g.y1 && x > g.left && x < g.right) {
      return { authorized: false, reason: 'in-gutter' }
    }
  }
  // 最近块回退：矩形包络欧氏距离（平方保序），等距取块表在前
  let bestId = 0
  let bestDist = Infinity
  for (const block of layout.blocks) {
    const dx = Math.max(block.x0 - x, 0, x - block.x1)
    const dy = Math.max(block.y0 - y, 0, y - block.y1)
    const dist = dx * dx + dy * dy
    if (dist < bestDist) {
      bestDist = dist
      bestId = block.id
    }
  }
  return { authorized: true, blockId: bestId }
}
