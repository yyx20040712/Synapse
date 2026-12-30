// b3: T3-P7B
// F-VISFB-22: P2 闸②拆件
/**
 * [F-VISFB-22 P2 闸②] timeline-interactions —— LineageTimeline 交互域拆件
 * （组件 250 行红线拆件面；内容自 LineageTimeline 原样迁移，行为零变）：
 * - TimelineCallbacks —— 03 编辑层/04 侧板消费的节点交互回调契约（跨件
 *   单源：TimelineYears/LineageTimelineCard/LineageTimeline 三方消费，
 *   [F-VISFB-22] 自 LineageTimeline 迁驻——消费方 import 随迁）；
 * - useTimelineFocusIds —— P-8 聚焦集派生。[B5 设计稿 §4.2 第 2 条/§4.3——wave C 2026-11-25 断言翻转]
 *   原三派生（聚焦集／bright∪双向一度邻接集／dim 激活）随无 dim 退役：
 *   本 hook 只生成 focusIds、不依赖 edges、不计算 bright 邻接集与 dim 激活——每次渲染不再为 focus
 *   做 O(E) 一度邻接集，保留的 focusIds 为 O(N_focus) Set 构造（memo——selector 取稳定数组
 *   引用，派生 Set 不逐渲染新建）。集合内卡片直接显示描边。
 * - timelineClassOf —— 根容器类名装配（空白平移时显示抓取光标）；
 * - useTimelineCardHandlers —— 卡点击/星标点击分派工厂（hook：useMemo 包裹
 *   闭包，deps=nodes/onNodeClick——引用跨渲染恒定，memo 配套）。
 */
import { useMemo } from 'react'
import type { LineageNode } from '@shared/models/lineage'
import type { LineageLandingTarget } from './lineage-session-model'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'

/** [T3-P7B] 03 编辑层/04 侧板消费的节点交互回调（全可选——缺省即纯只读） */
export interface TimelineCallbacks {
  /** 单击选中（04 侧板消费面上抛；事件透传=拾取定位面） */
  onNodeClick?: (nodeId: string, ev: { clientX: number; clientY: number; stopPropagation(): void }) => void
  /** 右键节点开菜单（03 节点菜单锚点） */
  onNodeContextMenu?: (nodeId: string, position: { x: number; y: number }) => void
  /** [UI02] 卡身双击沿用详情的打开原文入口，原图归属由页面传入。 */
  onOpenPaper?: (paperId: string) => void
  /** [F-UIRES-03 B5①] 卡面两钮回调（onCardGotoLibrary/Reader）随迁移退役删除
   *  （消费面=SidePanel 操作行经 Page 直连——Board→Timeline→Years 传链同删） */
  /** [T3-P8] 月组槽位全序重排写路径（settle 落定后经 Board 接
   *  store.applyObstacleReroute——[F-LANEGRID-01 B3] 复合单元：slot=0..n-1
   *  透写+变化帧 manual 边 via 批清除〔一次拖放=一撤销单元〕；边界实现者定
   *  =申报；隔离档路由改经 store.reorderMonthSlots 冻结=W1 slot-reroute）。
   *  [W9⑦] draggedNodeId=实际被拖卡（定位/冻结身份透传——dragId 仍在 target）。
   *  [F-UIRES-03 C3] 改月回调 prop 随改链退役删除（INV-107）；
   *  [UI02] 新的双击只打开原文，不改月或触发聚焦。 */
  onReorderMonthSlots?: (nodeIds: string[], draggedNodeId: string, target: LineageLandingTarget) => void
}

/** [F-VISFB-22 P2 闸②→B5 设计稿 §4.2 第 2 条] 聚焦集派生（自 LineageTimeline 迁驻——[B5] 自三派生收敛为
 *  focusIds 单派生）：focusIds=P-8 accent 边框本集（=lineage-view.store focusSet 的 Set 投影）。 */
export function useTimelineFocusIds(): ReadonlySet<string> {
  // P-8 聚焦集（selector 取稳定数组引用——派生 Set 经 memo 防新引用死循环）
  const focusSet = useLineageViewStore((s) => s.focusSet)
  const focusIds = useMemo(() => new Set(focusSet), [focusSet])
  return focusIds
}

/** [F-VISFB-22 P2] 空白拖动越过阈值后再切换抓取光标。 */
export function timelineClassOf(panning: boolean): string {
  return panning ? 'timeline panning' : 'timeline'
}

/** [F-VISFB-22 P2 闸②、B3 §8] 点击回调保持引用稳定。UI02 的拖后抑制
 *  由 useTimelinePress 在事件抵达卡片前处理；选择线型不改变卡身与星标语义。 */
export function useTimelineCardHandlers(deps: {
  nodes: LineageNode[]
  onNodeClick?: TimelineCallbacks['onNodeClick']
}): {
  onCardClick: NonNullable<TimelineCallbacks['onNodeClick']>
  onCardStarClick(nodeId: string): void
} {
  const { nodes } = deps
  return useMemo(() => {
    const onCardClick = (
      nodeId: string,
      ev: { clientX: number; clientY: number; stopPropagation(): void }
    ): void => {
      // [UI02] 卡身只选中。聚焦由工具栏的专用按钮切换。
      deps.onNodeClick?.(nodeId, ev)
    }

    // [F-DBCAMP-01 DB-4 / F-STAR-01 A3 点亮] 星标区分派（卡内已 stopProp——星标域
    // 优先不触发卡身）：只切换星标，不触发选中或聚焦（P-11）。
    // 载荷=props 节点快照（store 节点面解耦——见 lineage.store toggleNodeStar）
    const onCardStarClick = (nodeId: string): void => {
      const node = nodes.find((n) => n.id === nodeId)
      if (node === undefined || node.paperId === null) return
      void useLineageStore
        .getState()
        .toggleNodeStar({ id: node.id, paperId: node.paperId, isStarred: node.isStarred })
    }

    return { onCardClick, onCardStarClick }
  }, [nodes, deps.onNodeClick])
}
