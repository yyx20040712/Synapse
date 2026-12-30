/**
 * [P2b §2.3] selection-flow —— 页内阅读顺序（板块、成员序、接续/拒绝依据）
 * （计划 §2.3：只在相邻关系可确定时连接；每个成员至多一个直接前驱/后继；
 * 不能确定的位置中断，其余已证实的接续保留；不做全页强制排序。消费
 * selection-block-role 的分侧候选与栏界区域，不改块表、不改页内偏移、
 * 不接手势。）
 *
 * ── 行为层 ──
 * - buildPageFlow(layout, textOf)：
 *   ①逐区域逐栏（候选序列=带序→块序→块内分侧序）检查相邻候选：正文→正文
 *     或经已核公式（正文附属中间成员，两侧分别核间距）→段距 ≤ 2×区域主字高
 *     即接续（reason rows/formula）；角色不可越（role）或段距超限（gap）拒绝，
 *     中断后各自成链；独立与不明候选保留位置（本栏断开，另一栏连续）。
 *   ②图注跳连（D7/S5）：题注前后紧邻均为同栏正文、题注在该带该栏的区间内
 *     独占（无其他候选）、上下文之间无横跨公共缝的实际行（按行核，不按整枚
 *     伪块包络）与旋转块 → 上下接续（reason caption），题注不进链。
 *   ③换栏（§2.3-3）：每个双栏区域只考察一次——左栏真实末候选到右栏真实首
 *     候选，两端须 body/formula（否则 switch-endpoint），所在链连续常规正文
 *     行各 ≥3（独立公式不计行；不足 switch-rows），成功合并链（reason switch）。
 *     单栏区域不做换栏。
 *   ④板块=一条链；成员=分侧候选：保留来源段块、本侧原框（boxes）、分侧角色
 *     （role）、栏与序号；按原框反查唯一成员（memberOfBox），同块异侧不互相
 *     带入；块级查询经 membersOfBlock。跨页/换版按调用方新的读取重建。
 * - pageFlowOf：按同一次 PageLayoutReading 复用同一结果（WeakMap 弱键——
 *   页层回收随之回收，不持有用户全文），换 reading 对象即重建。
 * - 真实空格与栏间空白：成员跨度按本侧原框逐盒给出（memberSpans，DOM 序）；
 *   行内空格（blank 盒位于所在行主成员水平跨度内）属成员原文，行末/栏间
 *   空白不入选——isInlineBlank 供范围装配区分。
 * - 坐标合同：阅读序沿轴升序，调用方传阅读向（顶边语义）坐标——生产
 *   readPageLayout 即 DOM 盒（y 向下）。段距=后块轴向起点−前块轴向终点
 *   （重叠按 0 计）。
 *
 * ── 接口层 ──
 * - export buildPageFlow/pageFlowOf/memberSpans/isInlineBlank 与 PageFlow/
 *   FlowSection/FlowMember/FlowLink/FlowLinkReason。接续 reason：rows/
 *   formula/caption/switch；拒绝 reason：role/gap/switch-endpoint/switch-rows。
 *
 * ── 架构层 ── / ── 生命周期层 ── / ── 文化层 ──
 * - 纯函数零 React/DOM 依赖；依赖单向=本件→selection-block-role（候选/
 *   区域）→selection-block-layout（类型）；PageLayoutReading/NodeSpan 仅
 *   类型引用。缓存=生命周期层唯一模块状态（WeakMap，键随页层回收）。
 * - 测试=selection-flow.test.ts（真实双流与查询面）、selection-flow-region
 *   .test.ts（换栏行数/段距阈值/编号标题/阻断）、selection-flow-variants
 *   .test.ts（S4/S5 对照）、selection-flow-reading.test.ts（复用与跨度）。
 */
import {
  PARAGRAPH_GAP_RATIO,
  SWITCH_MIN_ROWS,
  analyzeBlocks,
  columnSequence,
  type BlockRoleFacts,
  type BlockRoleVerdict,
  type FlowRegion,
  type PartFacts,
  type BarrierSpan
} from './selection-block-role'
import type { BlockLayout, TextBlock } from './selection-block-layout'
import type { LineBox } from './selection-column-layout'
import type { RowLine } from './selection-row-lines'
import type { PageLayoutReading } from './selection-page-layout'
import type { NodeSpan } from '../anchors/annotation-anchor'

/** 阅读成员：来源段块+本侧原框+分侧角色+栏+板块内序号（P2c 按原框反查） */
export interface FlowMember {
  section: number
  index: number
  key: string
  blockId: number
  block: TextBlock
  /** 本侧原框（DOM 序=原字符序；同块另一侧的原框不在其中） */
  boxes: LineBox[]
  role: BlockRoleVerdict
  column: 'left' | 'right' | 'single'
}

/** 板块：按已成立接续从头到尾的成员序 */
export interface FlowSection {
  id: number
  members: FlowMember[]
}

/** 接续与拒绝理由（§2.3 拒绝位置用于局部测试，不新增用户文字日志） */
export type FlowLinkReason =
  | 'rows'
  | 'formula'
  | 'caption'
  | 'switch'
  | 'barrier'
  | 'role'
  | 'gap'
  | 'switch-endpoint'
  | 'switch-rows'

export interface FlowLink {
  fromKey: string
  toKey: string
  connected: boolean
  reason: FlowLinkReason
}

/** 页内阅读顺序事实：板块、原框反查、相邻检查记录、候选与区域 */
export interface PageFlow {
  sections: FlowSection[]
  links: FlowLink[]
  /** 块级整块判定（分侧角色在成员与 parts 上） */
  roles: Map<number, BlockRoleVerdict>
  /** 分侧候选全集（含独立/不明——占据首末或阻断位置） */
  parts: PartFacts[]
  regions: FlowRegion[]
  /** 原框 → 成员唯一反查（未解整块的原框查不到） */
  memberOfBox: Map<LineBox, FlowMember>
  /** 块 → 成员（分侧块可有多个成员） */
  membersOfBlock: Map<number, FlowMember[]>
}

/** 链的中间态（换栏合并前） */
interface Chain {
  members: PartFacts[]
  regular: number
  region: number
  column: 'left' | 'right' | 'single'
  mergedInto: Chain | null
}

/** 轴向段距：后候选起点 − 前候选终点（重叠按 0；阅读向坐标） */
function axisGap(prev: PartFacts, next: PartFacts): number {
  const prevBottom = Math.max(...prev.boxes.map((b) => b.y + b.h))
  const nextTop = Math.min(...next.boxes.map((b) => b.y))
  return Math.max(0, nextTop - prevBottom)
}

function partBottom(part: PartFacts): number {
  return Math.max(...part.boxes.map((b) => b.y + b.h))
}

function partTop(part: PartFacts): number {
  return Math.min(...part.boxes.map((b) => b.y))
}

/** 题注跳连条件（D7/S5）：题注在该带该栏、上下文开区间内独占（无其他候选） */
function captionAloneInInterval(
  caption: PartFacts,
  above: PartFacts,
  below: PartFacts,
  parts: readonly PartFacts[]
): boolean {
  const lo = partBottom(above)
  const hi = partTop(below)
  return !parts.some((part) => part !== caption && part.band === caption.band
    && part.column === caption.column && partTop(part) < hi && partBottom(part) > lo)
}

/** 上下文之间存在旋转块或已核定的通栏分隔行：按每一分隔行的纵向范围核
 *  整个前后文间隔（含图注范围）；同伪块远处的行、伪块总包络不代替当前
 *  位置的实字。旋转块无行可核，按其占据位置阻断（原合同保留）。 */
function crossGapBlocking(
  above: PartFacts,
  below: PartFacts,
  layout: BlockLayout,
  region: FlowRegion,
  barriers: readonly BarrierSpan[]
): boolean {
  const lo = partBottom(above)
  const hi = partTop(below)
  if (layout.blocks.some((block) => block.kind === 'rotated' && block.band !== undefined
    && region.bands.includes(block.band) && block.y0 < hi && block.y1 > lo)) return true
  return barriers.some((barrier) => barrier.top < hi && barrier.bottom > lo)
}

/** 单栏相邻检查：接续或拒绝，产出链（§2.3-2；题注跳连见 ②） */
function chainColumn(
  seq: readonly PartFacts[],
  facts: BlockRoleFacts,
  layout: BlockLayout,
  gapLimit: number,
  region: FlowRegion,
  column: 'left' | 'right' | 'single',
  barriers: readonly BarrierSpan[],
  links: FlowLink[],
  chains: Chain[]
): void {
  // 通栏分隔行的纵隔：barrier 区间与前后候选之间的空档重叠 → 不接续
  const barrierBetween = (prev: PartFacts, next: PartFacts): boolean =>
    barriers.some((b) => b.top < partTop(next) && b.bottom > partBottom(prev))
  let cur: PartFacts[] = []
  let curRegular = 0
  let skipTarget: PartFacts | null = null
  const close = (): void => {
    if (cur.length > 0) chains.push({ members: cur, regular: curRegular, region: region.id, column, mergedInto: null })
    cur = []
    curRegular = 0
  }
  for (const [i, part] of seq.entries()) {
    const role = part.verdict
    const member = role.role === 'body' || role.role === 'formula'
    if (!member) {
      const prev = cur.at(-1)
      if (prev !== undefined) {
        links.push({ fromKey: prev.key, toKey: part.key, connected: false, reason: 'role' })
        const next = seq.at(i + 1)
        const nextRole = next?.verdict
        const prevRole = prev.verdict
        if (role.role === 'independent' && role.cause === 'caption'
          && prevRole.role === 'body' && nextRole?.role === 'body'
          && captionAloneInInterval(part, prev, next!, facts.parts)
          && !crossGapBlocking(prev, next!, layout, region, facts.barriers.get(region.id) ?? [])
          && !barrierBetween(prev, part) && !barrierBetween(part, next!)) {
          links.push({ fromKey: prev.key, toKey: next!.key, connected: true, reason: 'caption' })
          // 跳连成立：链保持不断，后文并入本链（题注不进链）
          skipTarget = next!
          continue
        }
      }
      close()
      continue
    }
    if (skipTarget === part) {
      cur.push(part)
      curRegular += part.regular
      skipTarget = null
      continue
    }
    const prev = cur.at(-1)
    if (prev === undefined) {
      cur = [part]
      curRegular = part.regular
      continue
    }
    const viaFormula = prev.verdict.role === 'formula' || role.role === 'formula'
    if (barrierBetween(prev, part)) {
      links.push({ fromKey: prev.key, toKey: part.key, connected: false, reason: 'barrier' })
      close()
      cur = [part]
      curRegular = part.regular
    } else if (axisGap(prev, part) <= gapLimit) {
      links.push({ fromKey: prev.key, toKey: part.key, connected: true, reason: viaFormula ? 'formula' : 'rows' })
      cur.push(part)
      curRegular += part.regular
    } else {
      links.push({ fromKey: prev.key, toKey: part.key, connected: false, reason: 'gap' })
      close()
      cur = [part]
      curRegular = part.regular
    }
  }
  close()
}

/** 换栏（§2.3-3）：只考察左栏真实末候选到右栏真实首候选，一次；独立公式
 *  不计常规行（候选 regular 已按 0 计） */
function trySwitch(
  region: FlowRegion,
  layout: BlockLayout,
  facts: BlockRoleFacts,
  leftSeq: readonly PartFacts[],
  rightSeq: readonly PartFacts[],
  leftChains: readonly Chain[],
  rightChains: readonly Chain[],
  links: FlowLink[]
): void {
  // 端点=本子区域序列的真实末/首候选（不得回退到全区域序列——跨通栏串接）
  const leftEnd = leftSeq.at(-1)
  const rightHead = rightSeq.at(0)
  if (leftEnd === undefined || rightHead === undefined) return
  const member = (part: PartFacts): boolean => part.verdict.role === 'body' || part.verdict.role === 'formula'
  if (!member(leftEnd) || !member(rightHead)) {
    links.push({ fromKey: leftEnd.key, toKey: rightHead.key, connected: false, reason: 'switch-endpoint' })
    return
  }
  const chainOf = new Map<PartFacts, Chain>()
  for (const chain of [...leftChains, ...rightChains]) {
    for (const part of chain.members) chainOf.set(part, chain)
  }
  const leftChain = chainOf.get(leftEnd)
  const rightChain = chainOf.get(rightHead)
  if (leftChain === undefined || rightChain === undefined
    || leftChain.regular < SWITCH_MIN_ROWS || rightChain.regular < SWITCH_MIN_ROWS) {
    links.push({ fromKey: leftEnd.key, toKey: rightHead.key, connected: false, reason: 'switch-rows' })
    return
  }
  links.push({ fromKey: leftEnd.key, toKey: rightHead.key, connected: true, reason: 'switch' })
  rightChain.mergedInto = leftChain
  leftChain.members = [...leftChain.members, ...rightChain.members]
  leftChain.regular += rightChain.regular
}

/**
 * 页内阅读顺序（行为层①–④）。纯函数：同一次分割事实+原文读取器 → 板块。
 */
export function buildPageFlow(layout: BlockLayout, textOf: (box: LineBox) => string): PageFlow {
  const facts = analyzeBlocks(layout, textOf)
  const links: FlowLink[] = []
  const chains: Chain[] = []
  const leftByRegion = new Map<number, Chain[]>()
  const rightByRegion = new Map<number, Chain[]>()
  for (const region of facts.regions) {
    const gapLimit = PARAGRAPH_GAP_RATIO * (region.bodyH > 0 ? region.bodyH : 1)
    const regionBarriers = [...(facts.barriers.get(region.id) ?? [])].sort((a, b) => a.top - b.top)
    // 区域内按通栏分隔行的纵向范围分成上下子区域（子区域数=分隔行数+1）：
    // 候选所属子区域=已闭合于其顶之上的分隔行数；先分开，再逐子区域处理
    const spanOf = (part: PartFacts): number => regionBarriers.filter((b) => b.bottom <= partTop(part)).length
    const columns: readonly ('left' | 'right' | 'single')[] = region.kind === 'two-column' ? ['left', 'right'] : ['single']
    // 先按栏做整列相邻：chainColumn 内按通栏分隔行拒绝并断链（每行纵向
    // 范围分隔上下；跨横幅不串接）
    for (const column of columns) {
      const seq = columnSequence(facts.parts, region, column)
      const before = chains.length
      chainColumn(seq, facts, layout, gapLimit, region, column, regionBarriers, links, chains)
      if (region.kind === 'two-column') {
        if (column === 'left') leftByRegion.set(region.id, chains.slice(before))
        if (column === 'right') rightByRegion.set(region.id, chains.slice(before))
      }
    }
    // 再逐子区域换栏（每个子区域至多一次；跨横幅不串接）：左末/右首候选取
    // 本子区域序列
    if (region.kind === 'two-column') {
      const leftSeq = columnSequence(facts.parts, region, 'left')
      const rightSeq = columnSequence(facts.parts, region, 'right')
      const leftBySpan = new Map<number, PartFacts[]>()
      const rightBySpan = new Map<number, PartFacts[]>()
      for (const part of leftSeq) {
        const s = spanOf(part)
        leftBySpan.set(s, [...(leftBySpan.get(s) ?? []), part])
      }
      for (const part of rightSeq) {
        const s = spanOf(part)
        rightBySpan.set(s, [...(rightBySpan.get(s) ?? []), part])
      }
      const allChainsL = leftByRegion.get(region.id) ?? []
      const allChainsR = rightByRegion.get(region.id) ?? []
      for (const span of [...leftBySpan.keys()].sort((a, b) => a - b)) {
        const leftParts = leftBySpan.get(span)!
        const rightParts = rightBySpan.get(span)
        if (rightParts === undefined || rightParts.length === 0) continue
        const chainsL = allChainsL.filter((chain) => spanOf(chain.members[0]!) === span)
        const chainsR = allChainsR.filter((chain) => spanOf(chain.members[0]!) === span)
        trySwitch(region, layout, facts, leftParts, rightParts, chainsL, chainsR, links)
      }
    }
  }
  const final: Chain[] = []
  for (const chain of chains) {
    if (chain.mergedInto !== null) continue
    final.push(chain)
  }
  final.sort((p, q) => {
    const first = (c: Chain): PartFacts => c.members[0]!
    return first(p).band - first(q).band || first(p).blockId - first(q).blockId
  })
  const sections: FlowSection[] = []
  const memberOfBox = new Map<LineBox, FlowMember>()
  const membersOfBlock = new Map<number, FlowMember[]>()
  for (const [id, chain] of final.entries()) {
    const members: FlowMember[] = chain.members.map((part, index) => ({
      section: id,
      index,
      key: part.key,
      blockId: part.blockId,
      block: layout.blocks[part.blockId]!,
      boxes: part.boxes,
      role: part.verdict,
      // 成员栏取各自归栏（换栏合并后左右成员同板块不同栏）
      column: part.column
    }))
    sections.push({ id, members })
    for (const member of members) {
      for (const box of member.boxes) memberOfBox.set(box, member)
      const list = membersOfBlock.get(member.blockId) ?? []
      list.push(member)
      membersOfBlock.set(member.blockId, list)
    }
  }
  return { sections, links, roles: facts.roles, parts: facts.parts, regions: facts.regions, memberOfBox, membersOfBlock }
}

const flowCache = new WeakMap<PageLayoutReading, PageFlow>()

/** 按同一次 PageLayoutReading 复用（同一 reading 同一结果；换版/换对象重建。
 *  弱键随页层回收，不持有用户全文）。 */
export function pageFlowOf(reading: PageLayoutReading): PageFlow {
  const cached = flowCache.get(reading)
  if (cached !== undefined) return cached
  const flow = buildPageFlow(reading.layout, (box) => {
    const span = reading.offsets.get(box)
    // 盒原文=节点全文（NodeSpan.start/end 是页内全局偏移，供范围装配）
    return span === undefined ? '' : span.node.data
  })
  flowCache.set(reading, flow)
  return flow
}

/** 成员原始跨度：本侧原框逐盒的页内原文半开区间（成员内 DOM 序=原字符序） */
export function memberSpans(reading: PageLayoutReading, member: FlowMember): NodeSpan[] {
  const spans: NodeSpan[] = []
  for (const box of member.boxes) {
    const span = reading.offsets.get(box)
    if (span !== undefined) spans.push(span)
  }
  return spans
}

/** 行内空格判别：blank 盒落在所在行主成员水平跨度内=成员原文的真实空格；
 *  跨度之外（行末/栏间）=不入选的空白 */
export function isInlineBlank(box: LineBox, row: RowLine<LineBox>): boolean {
  if (box.blank !== true) return false
  let min = Infinity
  let max = -Infinity
  for (const core of row.core) {
    min = Math.min(min, core.x)
    max = Math.max(max, core.x + core.w)
  }
  return Number.isFinite(min) && box.x >= min && box.x + box.w <= max
}
