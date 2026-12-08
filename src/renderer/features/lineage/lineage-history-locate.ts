/**
 * W8/S4：课题历史成功结算后的本图定位（Q5/R13）。原始图可回显≠界面仍显示它：
 * 仅当当前可见同图（图页挂载∧活动 registry 投影 ready）、代际/epoch/目标节点仍
 * 匹配时一次性通知，不缓存待切回目标；消失的节点、同图重建、错图晚回执不选
 * 替代节点/不滚/不切图（INV-88 归属约束）。selectHistoryNode=R13 双置位：
 * focusSet 幂等 add（addHistoryFocus）＋selectedNodeId 沿注册 sink 更新（显示
 * 卡片/详情；不强制切模式、不开收起的侧板）。ensureVisible 是独立可禁用的另
 * 一函数：由已挂 LineageTimeline 注册的本宿主经布局后 rAF 一次，在异步布局点
 * 再次核图/代际与节点存在，卸载（宿主注销）取消；卡从本宿主查
 * （.tl-card[data-node-id]，CSS.escape id，不全局搜），滚动只写 .timeline 越界
 * 轴（INV-34，ensure-node-visible 单源），不使用月框定位/drag-autoscroll/数据库
 * x/y/原生 scrollIntoView。
 */
import { lineageNodeMoveSchema } from '@shared/history/lineage-topic-contract'
import { slotRerouteResultSchema } from '@shared/history/lineage-slot-reroute-contract'
import { removeNodeResultSchema } from '@shared/history/lineage-remove-node-contract'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import type { LineageGraphIdentity } from './lineage-session-model'
import { lineageRegistry } from './lineage-session-registry'
import { isLineagePageMounted } from './lineage-page-presence'
import { useLineageViewStore } from './lineage-view.store'
import { ensureNodeVisible } from './ensure-node-visible'
// [W8 返工 r1] R11 定位资格谓词单源（topic-locate-eligibility 两域共用——不再
// 各写一份判读；负标记口径见该件头注）。
import { isLocateEligibleCommit } from '../../shared/history/topic-locate-eligibility'

/** [R13 双置位] selectedNodeId 更新 sink（LineagePageBody 注册——本件零组件 import）。 */
type SelectSink = (nodeId: string | null) => void
let selectSink: SelectSink | null = null
export function setLineageHistorySelectSink(sink: SelectSink | null): void {
  selectSink = sink
}

/** 时间线宿主 getter（LineageTimeline 注册 timelineRef——本件不查全局 DOM）。 */
type TimelineHost = () => HTMLDivElement | null
let timelineHost: TimelineHost | null = null
export function setLineageTimelineHost(host: TimelineHost | null): void {
  timelineHost = host
}

/** [R13] 滚动步独立装配点：翻案只关滚动不动选中（缺省开启）。 */
let ensureVisibleDisabled = false
export function setLineageEnsureVisibleDisabled(disabled: boolean): void {
  ensureVisibleDisabled = disabled
}

/**
 * 当前可见图身份（图页挂载∧活动 registry 投影 ready 的实际会话三键）。读口与
 * lineage.store 的键盘端口（lineageGlobalHistoryPort.captureVisibleGraph）同源
 * 同判；本件不 import lineage.store（lane→本件→store 会成模块环）——store 端口
 * 反向委托本函数，身份派生保持单源。
 */
export function captureVisibleGraphIdentity(): LineageGraphIdentity | undefined {
  if (!isLineagePageMounted()) return undefined
  const s = lineageRegistry.entry(lineageRegistry.activeFolder())?.data
  return s !== undefined && s.status === 'ready'
    ? { folderId: s.folderId, sessionGeneration: s.sessionGeneration, invalidationEpoch: s.invalidationEpoch }
    : undefined
}

/** 结算单元→目标图与节点（settledUnit.forward 实际本次终态；提取 folderId,nodeId）。
 *  [W9⑦] 拖放重排单元按载荷 nodeId=实际被拖卡定位（同图定位实际拖卡，不猜邻居）。
 *  [W9⑧] 删节点级联单元按载荷 nodeId 定位——恢复的原节点在场才定位（notify 的
 *  在场判读承担），不存在不假选邻居。 */
function targetOfSettledUnit(settledUnit: TopicHistoryUnit | undefined): { folderId: string; nodeId: string } | null {
  if (settledUnit === undefined) return null
  const move = lineageNodeMoveSchema.safeParse(settledUnit.forward)
  if (move.success) return { folderId: move.data.folderId, nodeId: move.data.nodeId }
  const reroute = slotRerouteResultSchema.safeParse(settledUnit.forward)
  if (reroute.success) return { folderId: reroute.data.folderId, nodeId: reroute.data.nodeId }
  const removed = removeNodeResultSchema.safeParse(settledUnit.forward)
  return removed.success ? { folderId: removed.data.folderId, nodeId: removed.data.nodeId } : null
}

/** 卡选择器 id 转义（Chromium=CSS.escape；无 CSS 命名空间的测试环境回退
 *  anchor-locate flashTarget 同款最小转义——只防属性选择器注入）。 */
function escapeNodeId(id: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(id)
  return id.replace(/(["\\])/g, '\\$1')
}

/**
 * 提交后定位的唯一派发口（图 lane 的 runReverse 成功回显后调用；资格=R11 判读
 * 单源 isLocateEligibleCommit——committed 且 reason 无零写标记）。只读 UI 效果：
 * 不合格式/不可见/目标消失全部静默跳过，不反改业务、不缓存待办。
 */
export function notifyLineageHistorySettled(
  response: { status: string; reason?: string; settledUnit?: TopicHistoryUnit },
  generation: number,
  epochAtFreeze: number | undefined
): void {
  if (!isLocateEligibleCommit(response)) return
  const target = targetOfSettledUnit(response.settledUnit)
  if (target === null) return
  if (!visibleIdentityMatches(target.folderId, generation, epochAtFreeze)) return
  // 消失的节点不选不滚（读活动会话现节点集；rAF 点再核一次——异步布局窗内的
  // 消失同样跳过）
  if (!lineageRegistry.entry(lineageRegistry.activeFolder())?.data.nodes.some((n) => n.id === target.nodeId)) return
  // R13 双置位：focusSet 幂等 add＋selectedNodeId 更新（各模式数据均读、置位无
  // 显示副作用——不切模式/不开侧板；无 sink（页面未注册）时只置 focusSet）
  useLineageViewStore.getState().addHistoryFocus(target.nodeId)
  selectSink?.(target.nodeId)
  if (ensureVisibleDisabled) return
  requestAnimationFrame(() => {
    // 异步布局点再核：可见身份/节点仍匹配才滚（目标消失/切图/换代不选替代、不滚）
    if (!visibleIdentityMatches(target.folderId, generation, epochAtFreeze)) return
    if (!lineageRegistry.entry(lineageRegistry.activeFolder())?.data.nodes.some((n) => n.id === target.nodeId)) return
    const scroller = timelineHost?.()
    if (scroller === null || scroller === undefined) return
    const card = scroller.querySelector<HTMLElement>(`.tl-card[data-node-id="${escapeNodeId(target.nodeId)}"]`)
    if (card === null) return
    ensureNodeVisible(scroller, card)
  })
}

/** 当前可见图身份与载荷一致（同图/同代际/epoch 未推进——captureVisibleGraphIdentity 单源）。 */
function visibleIdentityMatches(folderId: string, generation: number, epochAtFreeze: number | undefined): boolean {
  const identity = captureVisibleGraphIdentity()
  if (identity === undefined || identity.folderId !== folderId) return false
  if (identity.sessionGeneration !== generation) return false
  return !(epochAtFreeze !== undefined && identity.invalidationEpoch !== epochAtFreeze)
}
