/**
 * [F-EDGEDBL-01] use-edge-via-gestures —— 工作折线与 via 的双击/顶点/段手势
 * （use-edge-edit 拆件——文件 ≤500 物理行门）：按职责迁出的调线 via 域手势段，
 * 纯搬移零行为变（等价迁移后原边族测试全绿再接凭据分派）。
 *
 * - 自动线（无 via）拖段=[ln-C3] 本地物化段中点进段拖会话（不写库）：同手势
 *   可拖（法向投影+轴过滤磁吸沿承段拖口径），pointerup 恒写一 via 提交
 *   （[R2-C3] 提交门）=一撤销单元（零位移=物化中点=按下即松手转换末态保形）；
 *   中断（cancel/blur/Esc）不写=不转换（RR2/W-5）；双击加点=即写沿承。
 * - [F-LANEGRID-01 B3b §11-1 甲] 磁吸=车道格（顶点拖=最近车道交点/段拖=
 *   法向单轴线，容差 8px；物化与加点=无条件最近交点）。
 * - 宿主（use-edge-edit）仍持原状态机、坐标 ref、会话解绑/重连与选择/菜单/
 *   端点重连域；本件经 args 端口取共享 ref 与会话基建。
 */
import { useCallback } from 'react'
import type { LineageEdge, LineageViaPoint } from '@shared/models/lineage'
import type { Pt, Rect } from './routing/anchors'
import { anchorPoint, selectAnchor } from './routing/anchors'
import type { RoutedPath } from './lineage-routing'
import { addPointOnSegment, dragVertex, laneSnapPoint, materializedSegDrag, nearestLaneIntersection, segmentDrag, segmentViaIdx, viaEquals, type EditPolyline, type LaneLines } from './edge-edit'
import { nearestSegmentIdx } from './edge-edit-geom'
import { commitEdgeVia } from './edge-via-commit'
import type { EdgeMenuTarget } from './EdgeMenu'
import type { EdgeEditState } from './edge-edit-session-model'
import type { EdgeHitGestureApi } from './use-edge-hit-gestures'

/** store 读面端口（迁移段只消费 edges——宿主传 useLineageStore.getState） */
type EdgeLookup = () => { edges: LineageEdge[] }

export function useEdgeViaGestures(args: {
  enabledRef: React.MutableRefObject<boolean>
  stateRef: React.MutableRefObject<EdgeEditState>
  store: EdgeLookup
  /** [②U5/RR8] 卡 rect 采集面（宿主持有，本件只读） */
  cardsRef: React.MutableRefObject<Array<{ nodeId: string; rect: Rect }>>
  pathsRef: React.MutableRefObject<RoutedPath[]>
  linesRef: React.MutableRefObject<LaneLines>
  ptHook: React.MutableRefObject<(x: number, y: number) => Pt>
  hostRef: React.RefObject<SVGSVGElement | null>
  setState: React.Dispatch<React.SetStateAction<EdgeEditState>>
  /** document 级 move/up 会话基建（宿主持有——会话解绑/中断单源） */
  runDragSession(onMove: (ev: PointerEvent | MouseEvent) => void, onUp: () => void): void
  setMenu: React.Dispatch<React.SetStateAction<EdgeMenuTarget | null>>
  /** [F-EDGEDBL-01] 线身双击手势短时凭据（宿主实例——本件只挂建立/作废/提交记账点） */
  gestures: EdgeHitGestureApi
}): {
  /** 当前边工作形（selected/dragging 通用：锚=selectAnchor 派生自卡 rect） */
  polylineOf(edgeId: string, via: LineageViaPoint[] | undefined): EditPolyline | null
  /** 点到全链最近段序（dblclick 加点/段拖拽命中） */
  nearestSegment(pl: EditPolyline, p: Pt): number
  /** 加点/物化（双击段；插入点=无条件最近车道交点——[F-LANEGRID-01 B3b]） */
  onEdgeHitDbl(edgeId: string, pt: Pt): void
  onVertexDown(idx: number, button: number, pt: Pt): void
  onVertexContext(idx: number, clientX: number, clientY: number): void
  onSegDown(pt: Pt, button: number): void
} {
  const { enabledRef, store, stateRef, cardsRef, pathsRef, linesRef, ptHook, hostRef, setState, runDragSession, setMenu, gestures } = args

  /** 当前边工作形（selected/dragging 通用：锚=selectAnchor 派生自卡 rect） */
  const polylineOf = useCallback(
    (edgeId: string, via: LineageViaPoint[] | undefined): EditPolyline | null => {
      const e = store().edges.find((x) => x.id === edgeId)
      if (e === undefined) return null
      const cards = cardsRef.current
      const src = cards.find((c) => c.nodeId === e.fromNode)
      const tgt = cards.find((c) => c.nodeId === e.toNode)
      const routed = pathsRef.current.find((x) => x.edgeId === edgeId)
      if (routed?.clearance === 'blocked') return null
      if (via === undefined || via.length === 0 || src === undefined || tgt === undefined) {
        // 自动线/端点缺席：取路由骨架（routed pts——物化与手柄几何源）
        const p = routed
        if (p === undefined || p.pts.length < 2) return null
        return { anchorA: p.pts[0]!, anchorB: p.pts[p.pts.length - 1]!, via: p.pts.slice(1, -1) as LineageViaPoint[] }
      }
      const first = via[0]
      const last = via[via.length - 1]
      if (first === undefined || last === undefined) return null
      // [回炉 R28] 端锚钉定优先：边记录锚→anchorPoint 直取（手柄位置=钉定锚）；
      // 未钉定端沿承 selectAnchor 派生（manual 分支同优先级——chain W-04）
      const a = e.fromAnchor !== undefined ? anchorPoint(src.rect, e.fromAnchor.side, e.fromAnchor.slot) : selectAnchor(src.rect, first).pt
      const b = e.toAnchor !== undefined ? anchorPoint(tgt.rect, e.toAnchor.side, e.toAnchor.slot) : selectAnchor(tgt.rect, last).pt
      return { anchorA: a, anchorB: b, via: via.map((v) => ({ ...v })) }
    },
    [store, cardsRef, pathsRef]
  )

  /** 点到全链最近段序（dblclick 加点/段拖拽命中） */
  const nearestSegment = useCallback((pl: EditPolyline, p: Pt): number => nearestSegmentIdx(pl, p), [])

  /** 加点/物化（双击段——§2.3-3；自动线=首 via 落位转 manual-override）；
   *  [F-LANEGRID-01 B3b] 插入点=无条件最近车道交点（段中点未必在格上） */
  const onEdgeHitDbl = useCallback(
    (edgeId: string, pt: Pt): void => {
      if (!enabledRef.current) return
      const e = store().edges.find((x) => x.id === edgeId)
      const pl = polylineOf(edgeId, e?.via)
      if (e === undefined || pl === null) return
      const seg = nearestSegment(pl, pt)
      const out = addPointOnSegment(pl, seg, (mid) => nearestLaneIntersection(mid, linesRef.current))
      // [R2-C3] 统一提交门（非法 via 回弹：零写零单元零 dirty+toast）
      commitEdgeVia({ host: hostRef.current, edge: e, via: out.via })
      setState({ phase: 'selected', edgeId })
    },
    [store, polylineOf, nearestSegment, enabledRef, linesRef, hostRef, setState]
  )

  const onVertexContext = useCallback((idx: number, clientX: number, clientY: number): void => {
    if (stateRef.current.phase !== 'selected') return
    setMenu({ kind: 'vertex', edgeId: stateRef.current.edgeId, idx, x: clientX, y: clientY })
  }, [stateRef, setMenu])

  /** 手柄/段/端点 pointerdown——document 级 move/up 会话（中断=abort 回拖前态） */
  const onVertexDown = useCallback(
    (idx: number, button: number, pt: Pt): void => {
      const cur = stateRef.current
      if (cur.phase !== 'selected' || button !== 0) return
      const e = store().edges.find((x) => x.id === cur.edgeId)
      const pl = polylineOf(cur.edgeId, e?.via)
      if (e === undefined || pl === null) return
      const startVia = pl.via
      if (startVia.length === 0) return
      // 物化面：自动线选中拖顶点不达（无手柄）；拖段路径见 onEdgeHitDown 外的
      // segment 面（下方 move 内判定）
      const onMove = (ev: PointerEvent | MouseEvent): void => {
        // [F-EDGEDBL-01] 真实拖动=凭据 committed 声明作废（不冒充已提交）
        gestures.markMoved()
        // 落点=own 域（EdgeOverlay 注入换算器——÷s_eff）
        const target = ptHook.current(ev.clientX, ev.clientY)
        // [F-LANEGRID-01 B3b] 车道格磁吸：最近交点（≤8px 才吸，带外自由——
        // 提交门兜底）；锚端被动钳制坐标本身在格上（锚道），与吸附正交组合
        const snap = laneSnapPoint(target, linesRef.current)
        const aim = snap.snapped ? snap.p : target
        const work = dragVertex({ anchorA: pl.anchorA, anchorB: pl.anchorB, via: startVia }, idx, aim)
        let snapInfo: { axis: 'h' | 'v'; line: number } | null = null
        if (snap.snapped) {
          // 指示线=主修正轴（并列取横——先横沿承）
          const dx = Math.abs(snap.p.x - target.x)
          const dy = Math.abs(snap.p.y - target.y)
          snapInfo = dy >= dx ? { axis: 'h', line: snap.p.y } : { axis: 'v', line: snap.p.x }
        }
        setState({
          phase: 'dragging',
          edgeId: cur.edgeId,
          kind: 'vertex',
          idx,
          startVia,
          liveVia: work.via,
          startPt: pt,
          snap: snapInfo
        })
      }
      runDragSession(onMove, () => {
        // pointerup=落定提交（一编辑单元）；中断=abort 不提交（W-5）
        const s = stateRef.current
        if (s.phase !== 'dragging' || s.kind !== 'vertex') {
          setState({ phase: 'selected', edgeId: cur.edgeId })
          return
        }
        // [RR 补批 RR13] via 等值短路：拖放回原位=no-op（不 beginUnit 不 dirty
        // 不入队——R19「重置 no-op 不入栈」对称语义）
        if (!viaEquals(s.startVia, s.liveVia)) {
          // [R2-C3] 统一提交门（非法 via 回弹；空链归一 null=清除回自动——
          // 门内单源，[F-VISFB-66] null 约定沿承）
          commitEdgeVia({ host: hostRef.current, edge: e, via: s.liveVia })
        }
        setState({ phase: 'selected', edgeId: cur.edgeId })
      })
    },
    [store, polylineOf, stateRef, ptHook, linesRef, setState, runDragSession, hostRef, gestures]
  )

  /** 段拖拽（selected 态按住命中层拖动——kind=segment；自动线=[ln-C3] 本地
   *  物化段中点进会话，up 恒写一单元——一次拖段=一 via 提交（[R2-C3] 提交
   *  门）=一步撤销） */
  const onSegDown = useCallback(
    (pt: Pt, button: number): void => {
      const cur = stateRef.current
      if (cur.phase !== 'selected' || button !== 0) return
      const e = store().edges.find((x) => x.id === cur.edgeId)
      const pl = polylineOf(cur.edgeId, e?.via)
      if (e === undefined || pl === null) return
      // [F-EDGEDBL-01] 首拍来自已选线身=手势凭据建立点（记录边+起始 via；
      // committed 只在零位移提交路被门接受且 store 实际前进时记账）
      gestures.armSegBeat(cur.edgeId, pl.via)
      const segIdx = nearestSegment(pl, pt)
      // [ln-C3] 自动线（无 via=锚到锚直线骨架）拖段=本地物化段中点（§2.5
      // 转换条款）不写库：同手势可拖+中断不转换（旧=按下即写拆两步且拖不动）；
      // [F-LANEGRID-01 B3b] 物化点=最近车道交点（新点必须落格）
      const mat =
        pl.via.length === 0
          ? addPointOnSegment(pl, segIdx, (mid) => nearestLaneIntersection(mid, linesRef.current))
          : null
      // [回炉 R4] 全链段序→via 内点对序：锚 A 短桩（0）/锚 B 短桩（末）均
      // 不参与（return——原 Math.min 钳位使锚 B 短桩误拖末对）；物化链=单点
      const vi = mat !== null ? 0 : segmentViaIdx(pl, segIdx)
      if (vi === null) return
      const base = mat ?? { anchorA: pl.anchorA, anchorB: pl.anchorB, via: pl.via }
      const startVia = mat !== null ? [] : pl.via
      const startPt = pt
      const onMove = (ev: PointerEvent | MouseEvent): void => {
        // [F-EDGEDBL-01] 真实拖动=凭据 committed 声明作废（不冒充已提交）
        gestures.markMoved()
        const target = ptHook.current(ev.clientX, ev.clientY)
        // [回炉 R3] 法向投影（水平段仅 dy/竖直段仅 dx——斜段零位移）+磁吸
        // 输入点=被拖段几何（段中点）+吸附位移=snap 点对段原位差（单源代数）；
        // [ln-C3] 物化链=单点无条件落格（materializedSegDrag——无 via 内点对）
        const work =
          mat !== null
            ? materializedSegDrag(base, startPt, target, linesRef.current)
            : segmentDrag(base, vi, target.x - startPt.x, target.y - startPt.y, linesRef.current)
        setState({ phase: 'dragging', edgeId: cur.edgeId, kind: 'segment', idx: vi, startVia, liveVia: work.via, startPt, snap: work.snap })
      }
      runDragSession(onMove, () => {
        const s = stateRef.current
        // [P8 返工] 会话未正常落定（Esc/切模式等已置 idle 的中断残余 up）：
        // 不写不复活 selected——保持中断末态 idle（INV-80/RR2·W-5）
        if (s.phase !== 'dragging' && s.phase !== 'selected') return
        if (s.phase === 'dragging' && s.kind === 'segment') {
          // [RR 补批 RR13] via 等值短路（vertex 同式——回原位=no-op 零单元）；
          // [ln-C3] 物化链恒写（绕过短路——零位移=物化中点=现行转换末态保形）
          if (mat !== null || !viaEquals(s.startVia, s.liveVia)) {
            commitEdgeVia({ host: hostRef.current, edge: e, via: s.liveVia })
          }
        } else if (mat !== null) {
          // [ln-C3] 零位移（无 move 即松手）=物化转换恒写（经 [R2-C3] 提交门）
          const ok = commitEdgeVia({ host: hostRef.current, edge: e, via: base.via })
          // [F-EDGEDBL-01] 凭据只在提交门接受且 store 实际前进时给一次局部
          // 结果（不能只看 commitEdgeVia 的非拒绝返回——门后仍有 store 闸）
          if (ok) {
            gestures.noteZeroMoveCommit(
              e.id,
              base.via,
              store().edges.find((x) => x.id === e.id)?.via ?? []
            )
          }
        }
        setState({ phase: 'selected', edgeId: cur.edgeId })
      })
    },
    [store, polylineOf, nearestSegment, stateRef, ptHook, linesRef, setState, runDragSession, hostRef, gestures]
  )

  return { polylineOf, nearestSegment, onEdgeHitDbl, onVertexDown, onVertexContext, onSegDown }
}
