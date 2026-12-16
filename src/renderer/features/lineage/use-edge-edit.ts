/**
 * [F-LGRAPH-01②U5] useEdgeEdit —— 手动调线编辑态状态机（mockup §2.5/§3.6；
 * 编辑代数=edge-edit.ts 纯函数单源）。
 *
 * ── 态空间（宪法状态纪律）──
 * idle → selected（单击线）→ dragging{vertex|segment}（pointerdown 手柄/段）
 * → selected（pointerup 落定=一编辑单元——[R2-C3] via 写入统一经提交门
 * commitEdgeVia，非法即回弹零单元）；selected → reconnect
 * （拖端点圆柄——[F-VISFB-66 裁定 3] 换端=清 via 重算自动路径+重钉锚，move
 * 期预览=直线〔固定端锚 pt→cursor/snap——L 重正交端点代数已退役
 * 删除〕）→ selected（换端/换锚 reconnectEdge——分层表见 onEndDown）；
 * 点空白/Esc/切模式/切图=idle（收尾转移 W-5）。
 *
 * - dragging 中断（pointercancel/指针移出画布失焦）=abort：via 回拖前定态
 *   不入撤销栈（[RR2] pointercancel 接 abort——§2.5 定案中断=不成立）；
 *   reconnect 中断=端点回原锚（不入撤销栈=无快照提交）。
 * - [RR 补批 RR13] no-op 短路对称语义（R19 先例）：reconnect 落点==拖始锚
 *   =零编辑单元（不 beginUnit 不 dirty 不入队；本端卡同锚格并入）。
 * - 右键反馈：pointerdown(button=2) 命中对象瞬选（线=selected 高亮+手柄集），
 *   菜单开期间保持、关闭即撤（selectedViaMenu → closeMenu 即 idle）。
 * - [F-EDGEDBL-01] 拆件：状态/端口类型=edge-edit-session-model.ts；工作折线
 *   与 via 的双击/顶点/段手势=use-edge-via-gestures.ts（宿主仍持原状态机、
 *   坐标 ref、会话解绑/重连）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Pt, Rect } from './routing/anchors'
import type { RoutedPath } from './lineage-routing'
import {
  classifyReconnectDrop,
  crossCardSegments,
  type EditPolyline,
  type LaneLines
} from './edge-edit'
import { laneLinesOf } from './edge-edit-geom'
import { buildSnapshot } from './edge-overlay-geom'
import { DRAW_SNAP_R } from './useDrawLine'
import { runDocDragSession } from './edge-drag-session'
import { useBlockedEdgeEdit } from './use-blocked-edge-edit'
import type { AutoScrollHandle } from './drag-autoscroll'
import { useLineageStore } from './lineage.store'
import { showToast } from '../../shared/ui/toast-store'
import { clientToOwnPt, clientToOwnRect } from './timeline-zoom'
import { attachReconnectAutoscroll, type EdgeEditState } from './edge-edit-session-model'
import { useEdgeViaGestures } from './use-edge-via-gestures'
import { useEdgeHitGestures, type EdgeDblSource, type EdgeDblVerdict } from './use-edge-hit-gestures'

export type { EdgeEditState } from './edge-edit-session-model'

/** 分类执行面：第三卡命中 id（act.reconnect 分支——anchor 非空域）；膨胀圈
 *  命中已迁 classifyReconnectDrop（[回炉 R16]——纯函数单源） */
const hitNodeId = (a: { nodeId: string }): string => a.nodeId
import type { EdgeMenuTarget } from './EdgeMenu'

export function useEdgeEdit(args: {
  enabled: boolean
  pathsRef: React.MutableRefObject<RoutedPath[]>
  /** 宿主元素（svg——parentElement=.tl-content；卡 rect 采集+坐标换算锚） */
  hostRef: React.RefObject<SVGSVGElement | null>
  /** [RR8] 卡 rect/换算器重采集键（布局/路由变化信号——deps 收敛：原无 deps
   *  逐渲染采集，拖拽会话期每次 move 重查全卡 rect） */
  recomputeKey: unknown
}): {
  state: EdgeEditState
  menu: EdgeMenuTarget | null
  /** 警示命中段（全链段序——selected/dragging 态；INV-79 手动分句零持久化） */
  warnSegs: number[]
  /** 磁吸指示线（null=无） */
  snapLine: { axis: 'h' | 'v'; line: number } | null
  /** 手柄几何（working via——dragging/reconnect=liveVia；selected=库 via） */
  handlesPl: EditPolyline | null
  /** 拖动中虚影（拖前 via 链——前后对照） */
  ghostPl: EditPolyline | null
  /** 磁吸锚点（指示线中心=被拖手柄位） */
  snapAt: Pt | null
  /** [回炉 R19] 被拖顶点序号（.magnet 实心仅被拖柄——null=非 vertex 拖拽） */
  activeVertexIdx: number | null
  select(edgeId: string): void
  closeMenu(): void
  onEdgeHitClick(edgeId: string): void
  /** [F-EDGEDBL-01] 命中层 svg 局部事件层唯一双击入口（按原生实际 target
   *  裁决三格；返回 verdict 供事件层决定消费preventDefault面） */
  onEdgeSurfaceDbl(source: EdgeDblSource, pt: Pt): EdgeDblVerdict
  /** [P2 返工 B3] svg 层 mousedown 串证人（命中层转发——见 onEdgeChordBeat 实现） */
  onEdgeChordBeat(detail: number): void
  onEdgeHitDown(edgeId: string, pt: Pt, button: number, clientX: number, clientY: number): void
  onVertexDown(idx: number, button: number, pt: Pt): void
  onVertexContext(idx: number, clientX: number, clientY: number): void
  onEndDown(end: 'from' | 'to', button: number): void
  onSegDown(pt: Pt, button: number): void
  /** 视口→own 域坐标注入（EdgeOverlay 挂载置入——÷s_eff timeline-zoom 单源） */
  setPointConverter(fn: (clientX: number, clientY: number) => Pt): void
} {
  const [state, setState] = useState<EdgeEditState>({ phase: 'idle' })
  const [menu, setMenu] = useState<EdgeMenuTarget | null>(null)
  // [②U5/RR8] 仅卡与车道本地几何驻 host 随键缓存（采集键=布局/路由变化，避免逐渲染
  // 采集）；内容层原点与换算器 z/u 在换算时读（缩放后不滞留）。
  // [F-VISFB-31] 采集/换算÷s_eff=own 域——与路由快照（pathsRef pts）及
  // SNAP_R/PAD 常量族同系（旧 ÷z 与 own 域路由 pts 混算=u≠1 档调线错位）
  // [F-LANEGRID-01 B3b] 车道格线集随同键采集（buildSnapshot→laneLinesOf——
  // 与路由同源同参；磁吸预览与提交门校验共用=所见即所得）
  const cardsRef = useRef<Array<{ nodeId: string; rect: Rect }>>([])
  const linesRef = useRef<LaneLines>({ v: [], h: [] })
  useEffect(() => {
    const content = args.hostRef.current?.parentElement
    if (!(content instanceof HTMLElement)) return
    const base = content.getBoundingClientRect()
    cardsRef.current = Array.from(content.querySelectorAll<HTMLElement>('.tl-card[data-node-id]')).map((el) => {
      const r = el.getBoundingClientRect()
      return { nodeId: el.dataset.nodeId ?? '', rect: clientToOwnRect(r, base) }
    })
    linesRef.current = laneLinesOf(buildSnapshot(content))
    // [INV-154③] 原点按次现读：卡 rect 缓存的是相对内容层的 own 域几何，滚动/定稿
    // 结果行使画布整体位移时不变；内容层的 client 域原点却随之改变，闭包采集时的
    // base 会让光标 own 域滞后该位移（E-RC-01：下移 24→锚 left/2）
    setPointConverter((cx, cy) => clientToOwnPt(content.getBoundingClientRect(), cx, cy))
  }, [args.hostRef, args.recomputeKey])
  const stateRef = useRef(state)
  stateRef.current = state
  const menuRef = useRef(menu)
  menuRef.current = menu
  /** [RR7] transient 菜单开前选中（null=idle）——关闭撤瞬态高亮时恢复 */
  const priorSelRef = useRef<string | null>(null)

  const store = useLineageStore.getState
  const enabledRef = useRef(args.enabled)
  enabledRef.current = args.enabled

  // ── 拖拽会话基建：document 级 move/up+中断 abort（edge-drag-session 拆件）──
  // （[F-EDGEDBL-01] 块位上移至 via 手势装配之前——宿主持有坐标 ref 与会话
  // 解绑，纯位置迁移零行为变）
  const ptHook = useRef<(x: number, y: number) => Pt>(() => ({ x: 0, y: 0 }))
  const setPointConverter = useCallback((fn: (clientX: number, clientY: number) => Pt): void => {
    ptHook.current = fn
  }, [])
  /** 中断收尾（[RR2] pointercancel/blur 同路——§2.5 定案中断=不成立） */
  const abortDrag = useCallback((): void => {
    setState((s) => (s.phase === 'selected' ? s : { phase: 'idle' }))
  }, [])
  /** [P8 返工] 活跃会话拆除钩（Esc 终止用——runDocDragSession 返回的纯
   *  监听移除；会话正常 up/abort 自清） */
  const sessionCleanupRef = useRef<(() => void) | null>(null)
  const runDragSession = (onMove: (ev: PointerEvent | MouseEvent) => void, onUp: () => void): void => {
    const fin = (): void => { sessionCleanupRef.current = null }
    sessionCleanupRef.current = runDocDragSession({ onMove, onUp: () => { fin(); onUp() }, onAbort: () => { fin(); abortDrag() } })
  }

  // [F-EDGEDBL-01] 手势短时凭据实例（首拍线身建立→svg 层 dblclick 裁决→
  // 会话收尾清空；store 端口=回执确认读权威经由——[E2 回炉 r1-F3]）
  const gestures = useEdgeHitGestures(store)

  // [F-EDGEDBL-01] 工作折线+via 双击/顶点/段手势（use-edge-via-gestures 拆件
  // ——等价迁移；端点重连/选择/菜单仍驻宿主）
  const { polylineOf, onEdgeHitDbl, onVertexDown, onVertexContext, onSegDown } = useEdgeViaGestures({
    enabledRef,
    stateRef,
    store,
    cardsRef,
    pathsRef: args.pathsRef,
    linesRef,
    ptHook,
    hostRef: args.hostRef,
    setState,
    runDragSession,
    setMenu,
    gestures
  })

  /** [F-EDGEDBL-01] 命中层 svg 局部事件层的唯一双击入口：按原生实际 target
   *  归类来源→手势凭据三格裁决（①普通线身=既有 onEdgeHitDbl 最近段加点一次；
   *  ②同手势已提交=采纳该结果不再写；③无确证来源=不接管）。一个原生事件只
   *  消费一次；verdict 非 ignore 即已消费（事件层 preventDefault） */
  const onEdgeSurfaceDbl = useCallback(
    (source: EdgeDblSource, pt: Pt): EdgeDblVerdict => {
      if (!enabledRef.current) return { action: 'ignore' }
      const verdict = gestures.resolveDbl(source)
      if (verdict.action === 'add') onEdgeHitDbl(verdict.edgeId, pt)
      return verdict
    },
    [gestures, onEdgeHitDbl, enabledRef]
  )

  /** [P2 返工 B3] svg 层 mousedown 串证人转发（detail=1 新串／d≥2 同串第二拍——
   *  P2-0 实测 pointerdown detail 恒 0 不可用；暂存/恢复在手势件侧 noteChordBeat） */
  const onEdgeChordBeat = useCallback((detail: number): void => gestures.noteChordBeat(detail), [gestures])

  // [F-EDGEDBL-01] 手势凭据随会话收尾清空：Esc/中断 abort/点空白/切模式切
  // 工具/边失效全部汇入 idle（单 seam）；卸载=ref 随宿主销毁
  useEffect(() => {
    if (state.phase === 'idle') gestures.clear()
  }, [state.phase, gestures])

  const select = useCallback((edgeId: string): void => {
    if (!enabledRef.current) return
    setState({ phase: 'selected', edgeId })
  }, [])

  const closeMenu = useCallback((): void => {
    const m = menuRef.current
    setMenu(null)
    // 右键线身来源（瞬选：按下即高亮）随菜单关闭撤销；[回炉 R19 来源标记]
    // 左键选中/顶点菜单来源=选中先于菜单在场，关闭保 selected。
    // [RR7] 撤瞬态高亮仅当选中仍是瞬态目标：恢复菜单开前选中（prior——
    // 先在选中不随关闭清空）；菜单开着点另一线=换选落定（不撤）。函数式
    // updater 取队列后最新态（外点关菜单与换选 setState 同批——直读
    // stateRef 恒见换选前旧态误撤）
    if (m !== null && m.kind === 'edge' && m.transient === true) {
      setState((s) => {
        if (s.phase !== 'selected' || s.edgeId !== m.edgeId) return s
        const prior = priorSelRef.current
        return prior === null ? { phase: 'idle' } : { phase: 'selected', edgeId: prior }
      })
    }
  }, [])

  const onEdgeHitClick = useCallback(
    (edgeId: string): void => {
      if (!enabledRef.current) return
      const cur = stateRef.current
      // [回炉 R11③] 选中态左键点另一线=换选；同边=no-op（原 phase!==idle
      // return 使换选不可达）
      if (cur.phase === 'selected') {
        if (cur.edgeId !== edgeId) select(edgeId)
        return
      }
      if (cur.phase !== 'idle') return
      select(edgeId)
    },
    [select, enabledRef]
  )

  /** 右键 pointerdown（button=2）瞬态高亮=瞬选（mockup §3.6 二轮批复④）；
   *  transient=true=瞬选来源标记（closeMenu 撤高亮——[回炉 R19]）；
   *  [RR7] 开菜单记录 priorSelected（关闭撤瞬态高亮但保先在选中） */
  const onEdgeHitDown = useCallback(
    (edgeId: string, _pt: Pt, button: number, clientX: number, clientY: number): void => {
      if (!enabledRef.current || button !== 2) return
      priorSelRef.current = stateRef.current.phase === 'selected' ? stateRef.current.edgeId : null
      select(edgeId)
      const e = store().edges.find((x) => x.id === edgeId)
      setMenu({ kind: 'edge', edgeId, label: e?.label ?? '', x: clientX, y: clientY, transient: true })
    },
    [select, store, enabledRef, stateRef]
  )

  /** 端点圆柄 pointerdown——reconnect 拖拽（换锚/跨卡换端） */
  const onEndDown = useCallback(
    (end: 'from' | 'to', button: number): void => {
      const cur = stateRef.current
      if (cur.phase !== 'selected' || button !== 0) return
      const e = store().edges.find((x) => x.id === cur.edgeId)
      const pl = polylineOf(cur.edgeId, e?.via)
      if (e === undefined || pl === null) return
      const startVia = pl.via
      // [F-VISFB-66 裁定 4+回炉 R1/R16] 自动滚动（managed 泵）+解锚/直线预览
      // 重算=attachReconnectAutoscroll 单源（null=未采样——首 move 前不施滚；
      // 容器=closest('.timeline')——R26；解锚=全卡锚域 DRAW_SNAP_R own 域）
      const { auto, onMove } = attachReconnectAutoscroll({
        host: args.hostRef.current,
        ptHook,
        cardsRef,
        setState,
        session: { edgeId: cur.edgeId, end, startVia },
        autoRef
      })
      runDragSession(onMove, () => {
        auto?.stop()
        if (autoRef.current === auto) autoRef.current = null
        const s = stateRef.current
        if (s.phase !== 'reconnect') {
          setState({ phase: 'selected', edgeId: cur.edgeId }) // 中断=回原锚
          return
        }
        const edge = store().edges.find((x) => x.id === cur.edgeId)
        if (edge === undefined) return
        // [回炉 R16] 落点分类=classifyReconnectDrop 纯函数单源（§C.3 终裁
        // 修正分层表——UI 仅执行；R24=self-loop 与 duplicate toast 文案分立）
        const ownNode = s.end === 'from' ? edge.fromNode : edge.toNode
        const otherNode = s.end === 'from' ? edge.toNode : edge.fromNode
        const ownHomePt = s.end === 'from' ? pl.anchorA : pl.anchorB
        const act = classifyReconnectDrop({
          anchorHit:
            s.anchor === null
              ? null
              : { nodeId: s.anchor.nodeId, anchor: { side: s.anchor.side, slot: s.anchor.slot as 0 | 1 | 2 }, pt: s.anchor.pt },
          cursor: s.cursor,
          ownNode,
          otherNode,
          ownHomePt,
          cards: cardsRef.current,
          snapR: DRAW_SNAP_R
        })
        const finishSelected = (): void => setState({ phase: 'selected', edgeId: cur.edgeId })
        if (act.kind === 'no-op' || act.kind === 'self-loop-silent' || act.kind === 'silent') {
          finishSelected()
          return
        }
        if (act.kind === 'toast-blank') {
          showToast('落点未在连接点上，未创建连线', 'error')
          finishSelected()
          return
        }
        // re-anchor（本端卡异锚）=端点身份变更；reconnect（第三卡锚）=换端
        const result =
          act.kind === 're-anchor'
            ? store().reconnectEdge(cur.edgeId, {
                end: s.end,
                from: edge.fromNode,
                to: edge.toNode,
                anchor: act.anchor
              })
            : store().reconnectEdge(cur.edgeId, {
                end: s.end,
                from: s.end === 'from' ? hitNodeId(s.anchor!) : edge.fromNode,
                to: s.end === 'to' ? hitNodeId(s.anchor!) : edge.toNode,
                anchor: act.anchor
              })
        if (!result.ok && result.reason !== 'busy') {
          // [R24+S3] 三分支：duplicate=已存在；self-loop=自环；busy=静默
          showToast(result.reason === 'self-loop' ? '不能创建自环连线' : '两节点间已存在连线', 'error')
        }
        finishSelected()
      })
    },
    [store, polylineOf, stateRef]
  )

  // [回炉 R28] 换端拖拽自动滚动卸载 teardown：停泵并清引用，防卸载后复活。
  const autoRef = useRef<AutoScrollHandle | null>(null)
  useEffect(() => () => { autoRef.current?.stop(); autoRef.current = null }, [])

  // Esc/点空白：selected/dragging 收尾+菜单关闭；切模式=态清空（W-5）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (menuRef.current !== null) {
        closeMenu()
        return
      }
      // [P8 返工] 活跃拖拽会话=Esc 先终止（移除 document move/up 监听——
      // 此后尾随 move/up 零反应，中断=不成立 RR2/W-5）再 idle（INV-80）
      sessionCleanupRef.current?.()
      // [P8 返工②] reconnect 自动滚动泵随会话终止（停泵+清引用——与卸载
      // teardown 同型；否则 managed rAF 泄漏至卸载且 scroll 帧可复活 reconnect）
      autoRef.current?.stop()
      autoRef.current = null
      setState({ phase: 'idle' })
    }
    const onDown = (e: PointerEvent | MouseEvent): void => {
      const t = e.target
      // 空白去选守卫：连线两 svg（可见 .tl-edges+命中 .tl-edge-hits——②批拆
      // 双层后类名分立，旧守卫漏命中层=选中态被每次 pointerdown 误清）与菜单
      // 域外才算空白
      if (t instanceof Element && (t.closest('svg') !== null || t.closest('[data-testid="edge-menu"]') !== null)) return
      if (stateRef.current.phase !== 'idle') setState({ phase: 'idle' })
      if (menuRef.current !== null) closeMenu()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [closeMenu])

  // 非 edit/非 select 工具=收尾转移（W-5：切模式/切图中止）
  useEffect(() => {
    if (!args.enabled) setState({ phase: 'idle' })
  }, [args.enabled])

  // 边消失（删除/切图）=selected 失效防御；[RR8] 响应式订阅驱动即时清理。
  const selId = state.phase === 'idle' ? null : state.edgeId
  const storeEdges = useLineageStore((s) => s.edges)
  useBlockedEdgeEdit(args.pathsRef, selId, stateRef, sessionCleanupRef, autoRef, setMenu, setState)
  useEffect(() => {
    if (selId === null) return
    if (!storeEdges.some((e) => e.id === selId)) setState({ phase: 'idle' })
  }, [selId, storeEdges])

  // 穿卡警示命中段（selected/dragging 态渲染——零持久化）
  const warnSegs =
    selId === null
      ? []
      : (() => {
          const s = stateRef.current
          if (s.phase === 'reconnect') return [] // 直线预览零持久化——不参与穿卡警示
          const via = s.phase === 'dragging' ? s.liveVia : store().edges.find((e) => e.id === selId)?.via
          const pl = polylineOf(selId, via)
          if (pl === null) return []
          const e = store().edges.find((x) => x.id === selId)
          if (e === undefined) return []
          const cards = cardsRef.current
          const src = cards.find((c) => c.nodeId === e.fromNode)?.rect
          const tgt = cards.find((c) => c.nodeId === e.toNode)?.rect
          const excl = [src, tgt].filter((r): r is Rect => r !== undefined)
          return crossCardSegments(pl, cards.map((c) => c.rect), excl)
        })()

  const snapLine =
    state.phase === 'dragging' && state.snap !== null ? { axis: state.snap.axis, line: state.snap.line } : null

  // 手柄/虚影几何（render 期由 state+库 via 派生）
  const ghostPl =
    state.phase === 'dragging' || state.phase === 'reconnect'
      ? polylineOf(state.edgeId, state.startVia)
      : null
  /** [F-VISFB-66] reconnect 固定端锚 pt（虚影全链锚端——直线预览不动端） */
  const ghostAnchorA = (): Pt | null => ghostPl?.anchorA ?? null
  const ghostAnchorB = (): Pt | null => ghostPl?.anchorB ?? null
  const handlesPl = (() => {
    if (selId === null) return null
    const s = stateRef.current
    if (s.phase === 'reconnect') {
      // 直线预览合成形：固定端锚 pt→cursor/snap（EdgeHandles 端柄跟手——
      // anchorA/B 即两端点、via 空数组）
      const fixed = s.end === 'from' ? ghostAnchorB() : ghostAnchorA()
      const live = s.anchor?.pt ?? s.cursor
      if (fixed === null) return null
      return s.end === 'from'
        ? { anchorA: live, anchorB: fixed, via: [] }
        : { anchorA: fixed, anchorB: live, via: [] }
    }
    const via = s.phase === 'dragging' ? s.liveVia : store().edges.find((e) => e.id === selId)?.via
    return polylineOf(selId, via)
  })()
  const snapAt =
    state.phase === 'dragging' && state.snap !== null ? (state.liveVia[state.idx] ?? state.startPt) : null
  /** [回炉 R19] 磁吸实心（.magnet）仅被拖柄：dragging-vertex 拖动序号 */
  const activeVertexIdx = state.phase === 'dragging' && state.kind === 'vertex' ? state.idx : null

  return {
    state,
    menu,
    warnSegs,
    snapLine,
    handlesPl,
    ghostPl,
    snapAt,
    activeVertexIdx,
    select,
    closeMenu,
    onEdgeHitClick,
    onEdgeSurfaceDbl,
    onEdgeChordBeat,
    onEdgeHitDown,
    onVertexDown,
    onVertexContext,
    onEndDown,
    onSegDown,
    setPointConverter
  }
}
