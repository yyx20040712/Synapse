/**
 * [P2c §3/§4/§5] selection-flow-range —— 已授权同页选择的阅读序原段装配
 * （docs/superpowers/plans/2026-12-28-pdf-selection.md §3「原段生成」、§4.1
 * ReadingSlice、§5 分组表示。输入=同一 PageLayoutReading 与两原框+框内局部
 * UTF-16 字符偏移（与 DOM Text 端点同口径；全局位置由本件按本次 NodeSpan.start
 * 换算）。直接经 pageFlowOf 的 memberOfBox 反查成员，按 section/index 与成员
 * 本侧原框裁剪，不用 blockId/来源 block.boxes 替代；按同栏原文相邻合并、不跨
 * 栏合并；memberSpans 的静默缺证面不采用——所需原框逐盒核对跨度与长度（跨度
 * 缺失或长度与节点原文不符=缺证），缺证即 unresolved。栏内逆序、任意重叠、跨
 * 组重叠、跨板块端点一律 unresolved，不排序修补、不截短。empty=裁剪后两栏都
 * 无字（含端点恰在左栏末字之后/右栏首字之前的真正空选）；unresolved=同页已
 * 授权但无法核实，绝不补字、不回退原生包围范围。P5 前无手势调用此函数——纯
 * 范围级 API，不接手势、不给正式手势新增权限。）
 *
 * ── 行为层 ──
 * - flowRangeOf(reading, a, b)：
 *   ①端点核证：原框须在 memberOfBox 内（独立/不明/未分解块查不到→unresolved），
 *     局部偏移须落在 [0,框长]。
 *   ②定序：同板块按成员 index→框序→框内偏移；两端完全同界=empty；异板块=
 *     unresolved（无已成立的接续，不假造跨板块范围）。
 *   ③逐成员装配：本侧原框按 DOM 序（=原字符序）产出连续原段；blank 盒以
 *     flow.parts 中 member.key 对应的本侧 rows 调 isInlineBlank——行内真实
 *     空格属成员原文（含公式两个空格），行末/栏间空白排除；首成员自端点裁头、
 *     末成员裁尾（局部偏移经 NodeSpan.start 换算全局），中间成员全取。
 *   ④合并与检验：同栏相邻原段（前段末=后段首）合并为一；组内升序有间隔，重
 *     叠/逆序→unresolved；左右两组都有字时 parts=[左…,右…] 且 columnBreak=
 *     左栏段数（§5：一次由左到右的换栏，不跨栏合并），只一栏有字按该栏；跨组
 *     （任意左×右段）重叠→unresolved；single 栏与左右栏混出→unresolved。
 *
 * ── 接口层 ──
 * - export ReadingSlice/FlowRangeEndpoint/FlowRangeResult/flowRangeOf。
 *   结果三态：empty / unresolved / {kind:'slice',slice}。
 *
 * ── 架构层 ──
 * - 依赖单向：本件→selection-flow（pageFlowOf/isInlineBlank/类型）→
 *   selection-page-layout、selection-block-role（类型）→anchors/geometry-types
 *   （TextInterval 类型）；纯函数零 React/DOM 依赖、零模块状态（复用
 *   pageFlowOf 的 WeakMap 缓存）。
 * - 测试=tests/unit/renderer/selection-flow-range.test.ts（双流全体 flowCases、
 *   S6 等数字、S4 分侧成员、缺证拒绝与合法纯范围夹具）。
 */
import type { TextInterval } from '../anchors/geometry-types'
import type { LineBox } from './selection-column-layout'
import type { RowLine } from './selection-row-lines'
import type { PageLayoutReading } from './selection-page-layout'
import type { PartFacts } from './selection-block-role'
import { isInlineBlank, pageFlowOf, type FlowMember, type PageFlow } from './selection-flow'

/** 阅读序原段组（§4.1）：parts=原始页内半开区间（阅读序）；两栏都有字时
 *  columnBreak=右栏首段下标（=合并后左栏原段数） */
export interface ReadingSlice {
  parts: readonly TextInterval[]
  columnBreak?: number
}

/** 范围端点：原框+框内局部 UTF-16 字符偏移（[0,框长]；全局位置由本件换算） */
export interface FlowRangeEndpoint {
  readonly box: LineBox
  readonly offset: number
}

/** 装配结果：empty=已核实的真空；unresolved=同页已授权但无法核实（不补字、
 *  不回退原生包围范围）；slice=可表示的阅读序原段组 */
export type FlowRangeResult =
  | { readonly kind: 'empty' }
  | { readonly kind: 'unresolved' }
  | { readonly kind: 'slice'; readonly slice: ReadingSlice }

/** 核证后的端点：boxIndex=框在成员本侧原框中的序；local=框内偏移 */
interface EndpointFacts {
  readonly member: FlowMember
  readonly boxIndex: number
  readonly local: number
}

/** 带所属栏的合并原段（装配中间态） */
interface ColumnRun {
  readonly column: FlowMember['column']
  readonly interval: TextInterval
}

const EMPTY: FlowRangeResult = { kind: 'empty' }
const UNRESOLVED: FlowRangeResult = { kind: 'unresolved' }

/** 跨度长度与节点原文一致（错长=缺证，不按错长截取） */
function spanLengthMatches(span: { node: Text; start: number; end: number }): boolean {
  return span.end - span.start === span.node.data.length
}

/** 端点核证：成员反查+框内偏移界与跨度长度（memberSpans 的静默缺证面不采用） */
function resolveEndpoint(reading: PageLayoutReading, flow: PageFlow, endpoint: FlowRangeEndpoint): EndpointFacts | null {
  const member = flow.memberOfBox.get(endpoint.box)
  if (member === undefined) return null
  const boxIndex = member.boxes.indexOf(endpoint.box)
  if (boxIndex === -1) return null
  const span = reading.offsets.get(endpoint.box)
  if (span === undefined || !spanLengthMatches(span)) return null
  if (endpoint.offset < 0 || endpoint.offset > span.end - span.start) return null
  return { member, boxIndex, local: endpoint.offset }
}

/** 一个成员的连续原段（DOM 序=原字符序）。null=缺证或逆序/重叠；空数组=全部
 *  被端点裁掉。head/tail=端点落在本成员时的裁界（其余成员为 null=全取） */
function memberRuns(
  reading: PageLayoutReading,
  member: FlowMember,
  part: PartFacts | undefined,
  head: EndpointFacts | null,
  tail: EndpointFacts | null
): TextInterval[] | null {
  if (part === undefined) return null
  const runs: TextInterval[] = []
  let current: TextInterval | null = null
  for (const [index, box] of member.boxes.entries()) {
    if (head !== null && index < head.boxIndex) continue
    if (tail !== null && index > tail.boxIndex) continue
    if (box.blank === true) {
      // 行内真实空格属成员原文；行末/栏间空白（及无行事实的空白）不入选
      const row: RowLine<LineBox> | undefined = part.rows.find((line) => line.members.includes(box))
      if (row === undefined || !isInlineBlank(box, row)) continue
    }
    const span = reading.offsets.get(box)
    if (span === undefined || !spanLengthMatches(span)) return null
    let from = span.start
    let to = span.end
    if (head !== null && index === head.boxIndex) from = Math.max(from, span.start + head.local)
    if (tail !== null && index === tail.boxIndex) to = Math.min(to, span.start + tail.local)
    if (from >= to) continue
    if (current !== null) {
      if (span.start < current.end) return null
      if (span.start > current.end) {
        runs.push(current)
        current = null
      }
    }
    current = { start: current === null ? from : current.start, end: to }
  }
  if (current !== null) runs.push(current)
  return runs
}

/** 跨组重叠检验（§5：跨组允许原文相邻或前后倒置，任意两段不得重叠）。
 *  前序同栏合并与升序检验已保证两组各自升序且组内不重叠（相邻段已合并，
 *  组内严格有间隔），双指针各只前进线性完成：相交即重叠；不相交时起点较小
 *  的一侧前进（贴边相邻 l.end≤r.start 同样只前进该侧，仍允许相邻）；交错
 *  倒置与交叠的判定结果与逐对比较一致。 */
function overlap(left: readonly TextInterval[], right: readonly TextInterval[]): boolean {
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    const l = left[i]!
    const r = right[j]!
    if (l.start < r.end && r.start < l.end) return true
    if (l.end <= r.start) i += 1
    else j += 1
  }
  return false
}

/**
 * 已授权同页选择的阅读序原段装配（行为层①–④）。a/b 无向（反拖同果）。
 */
export function flowRangeOf(
  reading: PageLayoutReading,
  a: FlowRangeEndpoint,
  b: FlowRangeEndpoint
): FlowRangeResult {
  const flow = pageFlowOf(reading)
  const first = resolveEndpoint(reading, flow, a)
  const second = resolveEndpoint(reading, flow, b)
  if (first === null || second === null) return UNRESOLVED
  if (first.member.section !== second.member.section) return UNRESOLVED
  const byOrder = first.member.index - second.member.index
    || first.boxIndex - second.boxIndex
    || first.local - second.local
  if (byOrder === 0) return EMPTY
  const start = byOrder < 0 ? first : second
  const end = byOrder < 0 ? second : first
  const section = flow.sections[start.member.section]!
  const partOf = new Map(flow.parts.map((part) => [part.key, part]))
  const merged: ColumnRun[] = []
  for (const member of section.members.slice(start.member.index, end.member.index + 1)) {
    const head = member === start.member ? start : null
    const tail = member === end.member ? end : null
    const runs = memberRuns(reading, member, partOf.get(member.key), head, tail)
    if (runs === null) return UNRESOLVED
    for (const run of runs) {
      const last = merged.at(-1)
      if (last !== undefined && last.column === member.column) {
        // 组内重叠/逆序→unresolved；同栏原文相邻→合并（跨栏永不合并）
        if (run.start < last.interval.end) return UNRESOLVED
        if (run.start === last.interval.end) {
          merged[merged.length - 1] = {
            column: last.column,
            interval: { start: last.interval.start, end: run.end }
          }
          continue
        }
      }
      merged.push({ column: member.column, interval: run })
    }
  }
  const single: TextInterval[] = []
  const left: TextInterval[] = []
  const right: TextInterval[] = []
  for (const run of merged) {
    if (run.column === 'single') single.push(run.interval)
    else if (run.column === 'left') left.push(run.interval)
    else right.push(run.interval)
  }
  if (single.length > 0 && (left.length > 0 || right.length > 0)) return UNRESOLVED
  let parts: readonly TextInterval[]
  let columnBreak: number | undefined
  if (left.length > 0 && right.length > 0) {
    if (overlap(left, right)) return UNRESOLVED
    parts = [...left, ...right]
    columnBreak = left.length
  } else if (single.length > 0) {
    parts = single
  } else {
    parts = left.length > 0 ? left : right
  }
  if (parts.length === 0) return EMPTY
  return {
    kind: 'slice',
    slice: columnBreak === undefined ? { parts } : { parts, columnBreak }
  }
}
