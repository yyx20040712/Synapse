/**
 * [P5 §3 手势状态] selection-flow-gesture —— 读序手势状态内核（固定的是起点，
 * 不是活动段。docs/superpowers/plans/2026-12-28-pdf-selection.md §3 状态表：
 * 记录固定起点、板块、活动成员/最近有效端点；不拼引文、不写 DOM。行间槽位
 * 校正与会话生命周期由后续接线复用原逻辑，本件不投影、不授权。）
 *
 * ── 行为层 ──
 * - startFlowGesture(reading, start)：start=同一次 textHitOf 的按下命中（已过
 *   实字资格与按下块授权）。记固定起点（起始成员+逻辑端点）与板块；分侧判定
 *   以 flow.parts 同源块候选为准（另一侧可能独立项，不计入 membersOfBlock）
 *   ——起始块另有同源候选=已分侧，起拖即限本侧（flow 相）；未分侧起拖为原块
 *   相（原块规则，旧投影由后续接线承接）。
 * - onMoveHit(hit)：hit=同一次读取的 textHitOf 移动命中（null=空白/图注/行隙/
 *   其它层——不换不丢）。
 *   ·其它板块（section 不同）：不切换——即使块号相同（分侧两侧分属不同板块时
 *     不得借块号换侧）。
 *   ·同板块另一成员（含同块另一侧）：真命中才切换——活动成员/最近有效端点更新
 *     为该命中，允许略过中间段直接到达；若所属栏改变按阅读序确定左右两组，
 *     不改变原起点。
 *   ·回到起始成员：未分侧=回原块，恢复原块规则（不发新解释）；已分侧=仍限本
 *     侧成员（投影与取字只用本侧原框）。
 *   ·对栏折回：端点回落起始栏非起始段=按原起点至当前端点收回（flowRangeOf 按
 *     成员序与栏归属自然裁出）；回起点两端相等可空；再入对栏重新扩展。
 * - snapshot()：当前投影域/成员（flow 相=活动成员——投影域取其本侧原框；
 *   原块相=起始成员——投影域取其整块）、固定起点与最近有效端点（FlowRange-
 *   Endpoint 对——与 flowRangeOf/意图绑定同口径，无损交接）及是否应走
 *   flowRangeOf。
 *
 * ── 接口层 ──
 * - export type FlowGesturePhase / interface FlowGestureSnapshot /
 *   interface FlowGesture / function startFlowGesture。
 *
 * ── 架构层 ──
 * - 依赖单向：本件→selection-flow（pageFlowOf/parts 分侧判据）→selection-
 *   flow-range（端点类型）、selection-page-layout（类型）、selection-text-hit
 *   （命中类型）。纯状态零 DOM 写、零事件监听；板块与成员身份全部引用同一次
 *   读取的查询结果，不复制块表。
 * - 测试=tests/unit/renderer/selection-cross-column.test.ts（S1–S5 场景级，
 *   真实页+真实 jsdom Text）。
 */
import { pageFlowOf, type FlowMember } from './selection-flow'
import type { FlowRangeEndpoint } from './selection-flow-range'
import type { PageLayoutReading } from './selection-page-layout'
import type { TextHit } from './selection-text-hit'

/** 手势相：block=原块规则（起始块未分侧且当前在起始成员内——旧投影承接）；
 *  flow=读序解释（分侧限本侧或已跨成员——走 flowRangeOf） */
export type FlowGesturePhase = 'block' | 'flow'

/** 供后续控制器的快照：投影域成员、逻辑端点对与是否应走 flowRangeOf */
export interface FlowGestureSnapshot {
  readonly phase: FlowGesturePhase
  readonly section: number
  /** 固定起点成员（原块相投影域=其 blockId 整块；flow 相投影域=activeMember 本侧原框） */
  readonly startMember: FlowMember
  readonly startEndpoint: FlowRangeEndpoint
  /** 当前投影域成员（原块相=起始成员；flow 相=活动成员） */
  readonly activeMember: FlowMember
  /** 最近有效端点（无命中保持不变——不换不丢；回起点可与起点相等=空） */
  readonly activeEndpoint: FlowRangeEndpoint
  /** 是否应走 flowRangeOf（false=原块相——沿用原块校正与 P2/P3 规则） */
  readonly useFlowRange: boolean
}

export interface FlowGesture {
  onMoveHit(hit: TextHit | null): void
  snapshot(): FlowGestureSnapshot
}

/** 起始读序手势：start 须为同一次 textHitOf 的按下命中（按下块授权的下游） */
export function startFlowGesture(reading: PageLayoutReading, start: TextHit): FlowGesture {
  const flow = pageFlowOf(reading)
  const section = start.member.section
  const startEndpoint: FlowRangeEndpoint = { box: start.box, offset: start.offset }
  // 分侧判定=flow.parts 同源块候选（另一侧可能独立项，不计入 membersOfBlock）
  const sideSplit = flow.parts.some((part) => part.blockId === start.member.blockId
    && part.key !== start.member.key)
  let activeMember = start.member
  let activeEndpoint = startEndpoint
  let phase: FlowGesturePhase = sideSplit ? 'flow' : 'block'
  return {
    onMoveHit(hit: TextHit | null): void {
      if (hit === null) return // 空白/图注/行隙/其它层：不换不丢
      if (hit.member.section !== section) return // 其它板块不切换——块号相同也不借
      activeMember = hit.member
      activeEndpoint = { box: hit.box, offset: hit.offset }
      // 回起始成员：未分侧=回原块恢复原块规则（不发新解释）；已分侧=仍限本侧
      phase = hit.member === start.member && !sideSplit ? 'block' : 'flow'
    },
    snapshot(): FlowGestureSnapshot {
      return {
        phase,
        section,
        startMember: start.member,
        startEndpoint,
        activeMember,
        activeEndpoint,
        useFlowRange: phase === 'flow'
      }
    }
  }
}
