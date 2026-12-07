/**
 * [F-EDGEDBL-01] edge-edit-session-model —— 调线编辑会话模型件（use-edge-edit
 * 拆件——文件 ≤500 物理行门）：编辑态状态类型单源 + 换端会话端口装配。
 *
 * - EdgeEditState=态空间类型（idle/selected/dragging{vertex|segment}/reconnect
 *   ——态机转移语义与宿主仍驻 use-edge-edit；本件只持类型声明，use-edge-edit
 *   re-export 保持既有 `from './use-edge-edit'` 导入面兼容，不保留两份声明）。
 * - attachReconnectAutoscroll=[回炉 R16] 换端拖拽自动滚动+解锚重算装配（自
 *   onEndDown 拆出的行数债段——reconnect 会话的指针端口与滚动泵装配；重连
 *   代数 classifyReconnectDrop/reconnectEdge 仍在宿主，本件不迁语义只迁装配）。
 */
import type { LineageViaPoint } from '@shared/models/lineage'
import type { Pt, Rect, Side } from './routing/anchors'
import { startAutoScroll, type AutoScrollHandle } from './drag-autoscroll'
import { DRAW_SNAP_R } from './useDrawLine'
import { nearestAnchorCard } from './edge-edit-geom'

export type EdgeEditState =
  | { phase: 'idle' }
  | { phase: 'selected'; edgeId: string }
  | {
      phase: 'dragging'
      edgeId: string
      kind: 'vertex' | 'segment'
      idx: number
      startVia: LineageViaPoint[]
      liveVia: LineageViaPoint[]
      startPt: Pt
      snap: { axis: 'h' | 'v'; line: number } | null
    }
  | {
      phase: 'reconnect'
      edgeId: string
      end: 'from' | 'to'
      /** 拖前 via（虚影对照——ghostPl 派生源） */
      startVia: LineageViaPoint[]
      /** 解锚命中（全卡锚域 DRAW_SNAP_R——含 side/slot 身分） */
      anchor: { nodeId: string; pt: Pt; side: Side; slot: number } | null
      /** 指针 own 域点（未解锚=直线预览终点） */
      cursor: Pt
    }

/**
 * [回炉 R16] 换端拖拽自动滚动+解锚重算装配（自 onEndDown 拆出——行数债）：
 * 返回 {auto, onMove}——onMove=指针采样（首采样前 hasClient 闸不施滚）；
 * onScrollFrame=帧协议③④幂等重算（直线预览 A3a 同形）。
 */
export function attachReconnectAutoscroll(args: {
  host: SVGSVGElement | null
  ptHook: React.MutableRefObject<(x: number, y: number) => Pt>
  cardsRef: React.MutableRefObject<Array<{ nodeId: string; rect: Rect }>>
  setState: React.Dispatch<React.SetStateAction<EdgeEditState>>
  session: { edgeId: string; end: 'from' | 'to'; startVia: LineageViaPoint[] }
  autoRef: React.MutableRefObject<AutoScrollHandle | null>
}): { auto: AutoScrollHandle | null; onMove: (ev: PointerEvent | MouseEvent) => void } {
  let lastClient: { x: number; y: number } | null = null
  const container = args.host?.closest('.timeline') instanceof HTMLElement ? (args.host.closest('.timeline') as HTMLElement) : null
  const recompute = (clientX: number, clientY: number): void => {
    const target = args.ptHook.current(clientX, clientY)
    const anchor = nearestAnchorCard(args.cardsRef.current, target, DRAW_SNAP_R)
    args.setState({
      phase: 'reconnect',
      edgeId: args.session.edgeId,
      end: args.session.end,
      startVia: args.session.startVia,
      anchor,
      cursor: target
    })
  }
  const auto: AutoScrollHandle | null =
    container !== null
      ? startAutoScroll({
          container,
          getCursorClient: () => (lastClient === null ? null : { clientX: lastClient.x, clientY: lastClient.y }),
          onScrollFrame: () => {
            if (lastClient !== null) recompute(lastClient.x, lastClient.y)
          }
        })
      : null
  args.autoRef.current = auto
  return {
    auto,
    onMove: (ev: PointerEvent | MouseEvent): void => {
      lastClient = { x: ev.clientX, y: ev.clientY }
      recompute(ev.clientX, ev.clientY)
    }
  }
}
