// b3: P7-H
/**
 * [F-LGRAPH-01②U5] EdgeHitLayer —— 连线命中层（EdgeOverlay 拆件——组件
 * 250 行红线）：z4 层透明命中 path 集（.timeline .tl-edge-hit 直开
 * pointer-events:stroke——CSS 面）+点击/双击/右键/按下分派+[回炉 R2] 悬停联动
 * （hoveredEdgeId 上浮可见层挂同键类）+手柄集驻层内最上（EdgeHandles）。
 * [UI02 第 8 项] 线型和聚焦不限制调线。悬停时显示线名和高亮，选中态优先。
 * pointermove 每帧只处理最新点，实际命中或投影命中后上报 EdgeHover（真实
 * label 和指针的视口坐标）。按下、离线、路径变更和卸载时清理；已有拖动
 * 不再安排悬停帧。命中层 pointerover/out 与扫描共用同一个 hoveredEdgeId。
 * [UI02 R4] 重合边：最新指针事件直接落在本层命中 path 上（浏览器命中取最上层）
 * 时，该帧以实际命中边为准；未直接落在线身的帧仍走真投影选择，带内等距取
 * DOM 末位（后遍历者=叠在上面的手动边），判定带与 blocked 排除不变。
 */
import { useEffect, useRef } from 'react'
import type { LineageEdge } from '@shared/models/lineage'
import type { RoutedPath } from './lineage-routing'
import { clientToOwnPt } from './timeline-zoom'
import { hasDragSession } from './drag-autoscroll'
import type { useEdgeEdit } from './use-edge-edit'
import { onSurfaceDbl } from './use-edge-hit-gestures'
import { EdgeHandles } from './EdgeHandles'

type EditApi = ReturnType<typeof useEdgeEdit>

/** 悬停扫描半径（own 域 px——命中层 stroke 8 半宽对齐；
 *  [F-VISFB-31] 指针换算÷s_eff=own 域与 path.pts 同系） */
const SCAN_HOVER_R = 4

/** [F-VISFB-23] 悬停载荷（edgeId+真实 label+指针 client 域坐标；空串渲染门在宿主） */
export interface EdgeHover {
  edgeId: string
  label: string
  x: number
  y: number
}

export function EdgeHitLayer(props: {
  paths: RoutedPath[]
  edgeById: Map<string, LineageEdge>
  edit: EditApi
  /** 可见层 svg ref（parentElement=.tl-content——坐标换算锚） */
  hostRef: React.RefObject<SVGSVGElement | null>
  onEdgeHitClick?: (edgeId: string, ev: { clientX: number; clientY: number; stopPropagation(): void }) => void
  /** [R2] 悬停联动（entering=false 撤同键——仅当前键）——命中层 pointerover/out 源 */
  onHoverChange(edgeId: string, entering: boolean): void
  /** 边悬停扫描上报（null=离线/清场；坐标=指针 client 域） */
  onEdgeHover(hover: EdgeHover | null): void
}): JSX.Element {
  const { edit } = props
  const svgRef = useRef<SVGSVGElement | null>(null)

  // 边悬停扫描：pointermove 只记最新点+挂单帧 rAF（每帧至多一次扫描——
  // 事件合并）+pointerleave 即清
  useEffect(() => {
    const timeline = svgRef.current?.closest<HTMLElement>('.timeline')
    let raf = 0
    let pending: { x: number; y: number; hitId: string | null } | null = null
    let hoverId: string | null = null
    const clear = (): void => {
      if (hoverId === null) return
      hoverId = null
      props.onEdgeHover(null)
    }
    const run = (): void => {
      raf = 0
      const pt = pending
      pending = null
      if (pt === null) return
      const content = props.hostRef.current?.parentElement
      if (!(content instanceof HTMLElement)) {
        clear()
        return
      }
      // [UI02 R4] 该帧最新事件直接命中本层线身（最上层）——以实际命中边为准，
      // 重合边不再由投影等距落到遍历序在前的自动边
      const hitId = pt.hitId
      const direct = hitId === null ? undefined : props.paths.find((p) => p.edgeId === hitId && p.clearance !== 'blocked')
      let bestId: string | null = direct?.edgeId ?? null
      if (direct === undefined) {
        const p = clientToOwnPt(content.getBoundingClientRect(), pt.x, pt.y)
        let bestD = SCAN_HOVER_R
        for (const path of props.paths) {
          if (path.clearance === 'blocked') continue
          for (let i = 0; i < path.pts.length - 1; i++) {
            const a = path.pts[i]!
            const b = path.pts[i + 1]!
            // [回炉1 B-1] 真点到线段投影距离（t=clamp 投影比→最近点→hypot；
            // 零长段 lenSq=0 → t=0=到点距离）——包围盒独立 clamp 在斜段下误命中
            const abx = b.x - a.x
            const aby = b.y - a.y
            const lenSq = abx * abx + aby * aby
            const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq))
            const qx = a.x + abx * t
            const qy = a.y + aby * t
            const d = Math.hypot(p.x - qx, p.y - qy)
            // 判定带不放宽（d<R 才命中）；带内等距取 DOM 末位（[UI02 R4]）
            if (d < SCAN_HOVER_R && (bestId === null || d <= bestD)) {
              bestD = d
              bestId = path.edgeId
            }
          }
        }
      }
      if (bestId === null) {
        clear()
        return
      }
      hoverId = bestId
      props.onEdgeHover({ edgeId: bestId, label: props.edgeById.get(bestId)?.label ?? '', x: pt.x, y: pt.y })
    }
    const onMove = (ev: PointerEvent | MouseEvent): void => {
      // [INV-154、B3 F3] 拖动期间由原手势安排读写，悬停不能在拖影写入后再量一次画布。
      if (ev.buttons !== 0 || (timeline && hasDragSession(timeline))) return
      // [UI02 R4] 事件目标是本层命中 path=真实命中边（他层/柄/卡等其他目标不记）
      const hit = ev.target instanceof Element ? ev.target.closest('.tl-edge-hit[data-edge-id]') : null
      const hitId = hit !== null && svgRef.current?.contains(hit) === true ? hit.getAttribute('data-edge-id') : null
      pending = { x: ev.clientX, y: ev.clientY, hitId }
      if (raf === 0) raf = requestAnimationFrame(run)
    }
    const onLeave = (): void => {
      pending = null
      if (raf !== 0) {
        cancelAnimationFrame(raf)
        raf = 0
      }
      clear()
    }
    // 本次按下之前排队的悬停也到此结束。锚点或手柄可能在捕获阶段消费按下。
    document.addEventListener('pointerdown', onLeave, true)
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerleave', onLeave)
    return () => {
      document.removeEventListener('pointerdown', onLeave, true)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', onLeave)
      onLeave()
    }
  }, [props.paths, props.hostRef, props.onEdgeHover, props.edgeById])

  return (
    // [P2 返工 B3] onMouseDown 串证人：mousedown detail=双击第二拍=2（P2-0 实测 pointerdown detail 恒 0）
    <svg className="tl-edge-hits" data-testid="tl-edge-hits" ref={svgRef}
      onMouseDown={(ev) => edit.onEdgeChordBeat(ev.detail)}
      onDoubleClick={(ev) => {
        // [F-EDGEDBL-01] 唯一双击分派=稳定命中 svg 局部事件层（首拍零位移
        // 物化后第二拍换靶落新增顶点柄——path 旧分派不在冒泡路径=漏消费面）；
        // 来源归类+三格裁决+消费面驻 use-edge-hit-gestures，path 不再重复分派
        onSurfaceDbl(ev, edit, props.hostRef)
      }}
    >
      {props.paths.map((p) => {
        if (p.clearance === 'blocked') return null
        const e = props.edgeById.get(p.edgeId)
        if (e === undefined) return null
        return (
          <path
            key={p.edgeId}
            className="tl-edge-hit"
            data-edge-id={p.edgeId}
            d={p.d}
            onClick={(ev) => {
              props.onEdgeHitClick?.(p.edgeId, ev)
              edit.onEdgeHitClick(p.edgeId)
            }}
            onPointerDown={(ev) => {
              // [②U5] 右键按下即高亮=瞬选（菜单随 contextmenu 事件开——两拍）
              if (ev.button === 2) edit.select(p.edgeId)
              else if (ev.button === 0 && edit.state.phase === 'selected' && edit.state.edgeId === p.edgeId) {
                const content = props.hostRef.current?.parentElement
                if (content instanceof HTMLElement) {
                  edit.onSegDown(clientToOwnPt(content.getBoundingClientRect(), ev.clientX, ev.clientY), 0)
                }
              }
            }}
            onContextMenu={(ev) => {
              ev.preventDefault()
              // 菜单开=选中+目标标识（标题行「线「名」● 命中」——onEdgeHitDown 承载）
              edit.onEdgeHitDown(p.edgeId, { x: 0, y: 0 }, 2, ev.clientX, ev.clientY)
            }}
            onPointerOver={() => props.onHoverChange(p.edgeId, true)}
            onPointerOut={() => props.onHoverChange(p.edgeId, false)}
          />
        )
      })}
      {/* [②U5] 手柄集（驻命中层最上——selected/dragging/reconnect：via 方柄+
          端点圆柄+虚影+磁吸指示+穿卡警示；零持久化） */}
      {edit.handlesPl !== null && (
        <EdgeHandles
          pl={edit.handlesPl}
          ghost={edit.ghostPl}
          snap={edit.snapLine !== null && edit.snapAt !== null ? { ...edit.snapLine, at: edit.snapAt } : null}
          activeVertexIdx={edit.activeVertexIdx}
          warnSegs={edit.warnSegs}
          draggingEnd={edit.state.phase === 'reconnect' ? edit.state.end : null}
          onVertexDown={edit.onVertexDown}
          onVertexContext={(idx, ev) => edit.onVertexContext(idx, ev.clientX, ev.clientY)}
          onEndDown={edit.onEndDown}
        />
      )}
    </svg>
  )
}
