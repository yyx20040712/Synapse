// b3: P7-H
/**
 * [F-LGRAPH-01②U3] useDrawLine —— 画线子态机 hook（mockup §2.4 定案；
 * [F-UIRES-03 C1] anchor 维增补+per-kind 色——设计稿 v1.9 §2 C1）。
 *
 * ── 态空间（宪法状态纪律——[F-VISFB-66] 钉定模型 v1.2 §A.1 终裁版）──
 * [UI02] 所选线型（view.tool=draw-solid/draw-dashed）只提供样式，
 * 不占有画布。每笔 drag ∈ {idle, dragging}，按下起点由 useTimelinePress 分派。
 * × {from: 源锚, cursor: 指针 own 域点, snap: 吸附命中锚}。
 * from 按下钉定 {cardId, anchor:AnchorRef, pt} **恒定**（[F-ANCHFIX-01 批 1b
 * 规则锚 morph 面随「仅端点钉定，走线仍自动」裁定删除——裁决 D 翻案：
 * 两端锚用户钉定，预览不 morph）；snap=nearestAnchor 命中**他卡**锚（own 域
 * ≤DRAW_SNAP_R——snap 即所按的锚本身（不经路由规则选锚函数）；落边端点=按下锚/
 * 命中锚=所见即所得结构性成立）。[F-VISFB-66 裁定 2] 点两卡连边链（C1/C2·P5
 * 点两卡链锚态族与点卡路由）整体退役删除——唯一建边径=锚点显式拖拽。
 *
 * ── 迁移表（§2.4 逐条+C1 增补）──
 * - armed+pointerdown 近锚（12 锚/卡 ±12 own 单位——[lnfix1] 6→12 容差放宽）
 *   → dragging（预览线+吸附指示
 *   ——**document 级拖拽会话**（[回炉 R1①]
 *   pointermove/up/pointercancel+window blur——use-edge-edit runDragSession
 *   先例：指针离画布仍跟随，中断=取消无残留）
 * - dragging+pointerup 落另一卡近锚 → 建边（drawEdge：manual+dashed=
 *   (tool==='draw-dashed')+color=currentLineColor[kind] **提交时读**（C1
 *   latch delta-W4——在途 DrawPreview 跟随当前色，已落边不可变）+label=当前
 *   色行名快照 P-14）→ idle（**tool 保持 draw-X 连画**——[F-VISFB-21 C2]
 *   §2.4「建边后回 select」旧文偏差，任务书 21 票面裁 2026-10-16：与点两卡
 *   径一致；自环/查重拒绝路径同样不重置线型。选择按钮可主动取消线型。）
 *   [UI02] 卡身点击交给选中与详情，不进入建边流程。
 * - dragging+pointerup 空白/同卡 → 取消 → idle（**armed 保留**——tool 不动）；
 *   [lnfix1] 落空分层反馈：落点命中他卡 rect 外扩 DRAW_SNAP_R 膨胀圈（排除源
 *   卡——同卡面沿承静默）=error toast「落点未在连接点上」；空白=静默取消
 * - [lnfix1] armed 待机锚点指示（hint 通道）：armed+idle 时 document
 *   pointermove 数学命中最近锚（≤DRAW_SNAP_R——与可起拖判定同一数学，所见即
 *   可拖）驱动 DrawAnchorHint 渲染；卡片和月框内即时更新，只有跨全图的扫描节流。
 * - dragging 期 **Esc/pointercancel=取消会话且工具保持**（[回炉 R19 终裁]
 *   ——会话内一次性 keydown capture+IME 守卫+stopImmediatePropagation 封同
 *   目标 document 监听（S4——stopPropagation 不封同目标，防全局退工具）；
 *   原 F10「Esc 零监听」事实基础不完整〔全局 escapeStep 会退工具〕已翻案）。
 * - [回炉 R1②] 切换线型、回到选择或切图时取消正在拖的线，并拆除会话监听。
 * - UI 预检（现行语义沿承）：同卡近邻=自环不建；同端点对无向查重=toast 拒绝；
 *   环检测留 service 保存面（CONFLICT 丢弃+toast）
 * - [UI02] 手势后的 click/dblclick 抑制统一在 useTimelinePress，避免吞下一次单击。
 * - [回炉 R13] 近锚 pointerdown 消费即 stopPropagation（防 pan 等容器级
 *   并行激活）
 * - [RR 补批 RR17] 多指针重入 phase 闸：dragging 中第二 pointerdown（触屏
 *   二指/笔）忽略（已消费不覆盖会话）+document 会话事件 pointerId 绑定
 *   （他指 move/up/pointercancel 不驱动不收尾不取消本会话——首指 up 正常
 *   收尾；pid 缺省=鼠标/jsdom MouseEvent 型放行）
 *
 * 坐标域：own 域（指针 clientXY−content rect 原点后 ÷s_eff——[F-VISFB-31]
 * 00A 三域律；缩放正交。指针与卡 rect 同律换算=域内自洽保持）。纯几何单源
 * 复用 routing/anchors（anchorPoint+Pt/Rect）。jsdom/测试经 DOM rect mock 驱动。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { RefObject } from 'react'
import { flushSync } from 'react-dom'
import { LINE_TYPE_COLORS } from '@shared/models/lineage'
import { anchorPoint, type Pt, type Rect, type Side } from './routing/anchors'
import { clientToOwnPt, clientToOwnRect } from './timeline-zoom'
import { startAutoScroll, type AutoScrollHandle } from './drag-autoscroll'
import { showToast } from '../../shared/ui/toast-store'
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'
import { canEscapeCanvas } from './use-lineage-esc'
import { LOCAL_CONTROLS } from './use-timeline-press'
import { isSessionPointer } from './drag-session-model'

/** 吸附半径（own 单位——§2.4 近锚；[lnfix1] 6→12：±6 用户实检过严） */
export const DRAW_SNAP_R = 12

/** [lnfix1] armed 待机 hint 扫描节流窗（ms——leading 即时+窗口内丢弃；禁每
 *  move 全卡 rect 采集：50ms 上限采样，rect 近实时=「所见即可拖」偏差极小） */
const HINT_THROTTLE_MS = 50

export interface DrawAnchor {
  nodeId: string
  pt: Pt
  /** [F-VISFB-66] 命中锚身份（side/slot——拖拽双锚载荷源；hint/snap 同形） */
  anchor: { side: Side; slot: number }
}

export interface DrawLineState {
  phase: 'idle' | 'dragging'
  from: DrawAnchor | null
  cursor: Pt | null
  snap: DrawAnchor | null
}

/** 卡 rect 采集（.tl-card[data-node-id] getBoundingClientRect→own 域；
 *  [②U7→F-VISFB-31] 经 ÷s_eff 换算（视口 rect 含 z·u 双缩放——own 域与
 *  DRAW_SNAP_R/预览 SVG 用户单位同系；指针与 rect 同律换算=域内自洽保持
 *  〔00A B↔B 自消律的 C↔C 承接——单侧回退 ÷z 即破〕） */
function cardRects(content: HTMLElement, scope: Element = content): Array<{ nodeId: string; rect: Rect }> {
  const base = content.getBoundingClientRect()
  const out: Array<{ nodeId: string; rect: Rect }> = []
  for (const el of Array.from(scope.querySelectorAll<HTMLElement>('.tl-card[data-node-id]'))) {
    const r = el.getBoundingClientRect()
    out.push({ nodeId: el.dataset.nodeId ?? '', rect: clientToOwnRect(r, base) })
  }
  return out
}

/** 指针→own 域（[②U7→F-VISFB-31] ÷s_eff——与 cardRects 同律） */
function toContentPt(content: HTMLElement, clientX: number, clientY: number): Pt {
  const base = content.getBoundingClientRect()
  return clientToOwnPt(base, clientX, clientY)
}

/** 全图 12 锚最近命中（≤DRAW_SNAP_R）——[side,slot] 遍历取距离最近者 */
function nearestAnchor(
  cards: Array<{ nodeId: string; rect: Rect }>,
  p: Pt,
  excludeNodeId?: string
): DrawAnchor | null {
  let best: DrawAnchor | null = null
  let bestD = DRAW_SNAP_R
  const sides: Side[] = ['top', 'bottom', 'left', 'right']
  for (const { nodeId, rect } of cards) {
    if (excludeNodeId !== undefined && nodeId === excludeNodeId) continue
    for (const side of sides) {
      for (let slot = 0; slot <= 2; slot++) {
        const a = anchorPoint(rect, side, slot)
        const d = Math.hypot(a.x - p.x, a.y - p.y)
        if (d <= bestD) {
          bestD = d
          best = { nodeId, pt: a, anchor: { side, slot } }
        }
      }
    }
  }
  return best
}

export function useDrawLine(args: {
  contentRef: RefObject<HTMLDivElement | null>
}): {
  state: DrawLineState
  /** [lnfix1] armed 待机最近锚指示（idle 态 document move 数学命中——DrawAnchorHint 渲染源） */
  hint: DrawAnchor | null
  /** .tl-content pointerdown（draw 态消费；返回 true=已消费——容器不分发拖拽） */
  handlePointerDown(ev: ReactPointerEvent<HTMLDivElement>): boolean
} {
  const [state, setState] = useState<DrawLineState>({ phase: 'idle', from: null, cursor: null, snap: null })
  const [hint, renderHint] = useState<DrawAnchor | null>(null)
  const lastHint = useRef<DrawAnchor | null>(null)
  const setHint = useCallback((next: DrawAnchor | null, onPointerMove = false): void => {
    const prev = lastHint.current
    if (prev?.nodeId === next?.nodeId && prev?.pt.x === next?.pt.x && prev?.pt.y === next?.pt.y) return
    lastHint.current = next
    // [V08d] 紧随移动的按下可能早于 React 提交。只同步提交待机指针换点、进入或离开，
    // 同一点内的移动不重绘，缩放、计时补算与会话清理仍走普通更新。
    if (onPointerMove) flushSync(() => { renderHint(next) })
    else renderHint(next)
  }, [])
  const stateRef = useRef(state)
  stateRef.current = state
  /** 拖拽会话监听拆除句柄（下降沿/卸载清理共用——[回炉 R1②]） */
  const sessionCleanupRef = useRef<() => void>(() => undefined)

  const armed = (): boolean => useLineageViewStore.getState().tool !== 'select'

  const cancel = useCallback((): void => {
    setState({ phase: 'idle', from: null, cursor: null, snap: null })
  }, [])

  // [回炉 R1②] 下降沿清理：线型变化或切图（tool/folderId 任一变化）
  // =dragging 中止（取消无残留+会话监听拆除）
  const tool = useLineageViewStore((s) => s.tool)
  const folderId = useLineageStore((s) => s.folderId)
  const idleCursor = useRef<Pt | null>(null)
  useEffect(() => {
    if (stateRef.current.phase === 'dragging') {
      sessionCleanupRef.current()
      cancel()
      return
    }
  }, [tool, folderId, cancel])

  // [V08d] Ctrl+滚轮可能不产生 move 或 scroll。等内容层的 transform 提交后，
  // 用当前会话最后的屏幕坐标重算，不能把旧吸附点随画布一起放大。
  const zoom = useLineageViewStore((s) => s.zoom)
  const refreshAtCursor = useRef<(() => void) | null>(null)
  useLayoutEffect(() => { refreshAtCursor.current?.() }, [zoom])

  // [lnfix1 / RR1-2a] 待机和按下共用 nearestAnchor。只有无法缩小范围的全图扫描
  // 保留 50ms 节流和末次补算；进入月框或独立控件时，旧补算不再有效。
  useEffect(() => {
    if (tool === 'select' || state.phase === 'dragging') return
    let lastAt = -Infinity
    let pendingTimer: ReturnType<typeof setTimeout> | null = null
    const clearPending = (): void => {
      if (pendingTimer !== null) clearTimeout(pendingTimer)
      pendingTimer = null
    }
    const locate = (target: Element | null, at: Pt, source: 'move' | 'zoom'): void => {
      clearPending()
      const content = args.contentRef.current
      if (content === null || (target !== null && (!content.contains(target) || target.closest(LOCAL_CONTROLS)))) {
        setHint(null, source === 'move')
        return
      }
      // 卡外的可命中带仍在月框内。只量当前卡或当前月，不让快移换锚等下一次全图扫描。
      const scope = target?.closest<HTMLElement>('.tl-card[data-node-id], .month-frame')
      if (scope) {
        lastAt = -Infinity
        const nodeId = scope.dataset.nodeId
        const cards = nodeId === undefined
          ? cardRects(content, scope)
          : [{ nodeId, rect: clientToOwnRect(scope.getBoundingClientRect(), content.getBoundingClientRect()) }]
        setHint(nearestAnchor(cards, toContentPt(content, at.x, at.y)), source === 'move')
        return
      }
      const scan = (onPointerMove: boolean): void => {
        pendingTimer = null
        lastAt = performance.now()
        setHint(nearestAnchor(cardRects(content), toContentPt(content, at.x, at.y)), onPointerMove)
      }
      if (source === 'zoom' || performance.now() - lastAt >= HINT_THROTTLE_MS) scan(source === 'move')
      else pendingTimer = setTimeout(() => scan(false), HINT_THROTTLE_MS)
    }
    const onMove = (ev: PointerEvent | MouseEvent): void => {
      const cursor = ev.buttons === 0 ? { x: ev.clientX, y: ev.clientY } : null
      idleCursor.current = cursor
      if (cursor !== null) locate(ev.target instanceof Element ? ev.target : null, cursor, 'move')
      else {
        clearPending()
        setHint(null)
      }
    }
    const refresh = (): void => {
      const cursor = idleCursor.current
      if (cursor !== null) locate(document.elementFromPoint?.(cursor.x, cursor.y) ?? null, cursor, 'zoom')
    }
    refreshAtCursor.current = refresh
    document.addEventListener('pointermove', onMove)
    return () => {
      document.removeEventListener('pointermove', onMove)
      if (refreshAtCursor.current === refresh) refreshAtCursor.current = null
      clearPending()
      idleCursor.current = null
      setHint(null)
    }
  }, [tool, folderId, state.phase, args.contentRef, setHint])

  // 卸载清理（会话监听不越界驻留）
  useEffect(() => () => sessionCleanupRef.current(), [])

  /** 建边收尾（document pointerup——armed 闸+同卡/空白取消+查重预检） */
  const finish = useCallback(
    (clientX: number, clientY: number): void => {
      const from = stateRef.current.from
      setState({ phase: 'idle', from: null, cursor: null, snap: null })
      if (!armed()) return // [回炉 R1③/S6=U-DL-11] armed 闸：收尾时工具已非画线=不建边
      if (from === null) return
      const content = args.contentRef.current
      if (content === null) return
      const p = toContentPt(content, clientX, clientY)
      const cards = cardRects(content)
      const target = nearestAnchor(cards, p, from.nodeId)
      if (target === null) {
        // [lnfix1] 落空分层反馈：命中他卡 rect 外扩 DRAW_SNAP_R 膨胀圈（排除
        // 源卡——同卡面沿承静默）=error toast；空白=静默取消（负锚沿承）
        const nearCard = cards.some((c) => {
          if (c.nodeId === from.nodeId) return false
          const r = c.rect
          return (
            p.x >= r.x - DRAW_SNAP_R &&
            p.x <= r.x + r.w + DRAW_SNAP_R &&
            p.y >= r.y - DRAW_SNAP_R &&
            p.y <= r.y + r.h + DRAW_SNAP_R
          )
        })
        if (nearCard) showToast('落点未在连接点上，未创建连线', 'error')
        // [RR1-2b / V08d] 同卡松手取消时立即恢复锚点，也把松手位置交给待机态，
        // 否则只缩放不移动时还会显示旧锚。建边后仍等新指针移动，不继承端点。
        const restored = nearestAnchor(cards, p)
        idleCursor.current = restored === null ? null : { x: clientX, y: clientY }
        setHint(restored)
        return
      }
      // 同卡自环面已由 excludeNodeId 排除（target≠from 卡）；查重单点=store
      // drawEdge 结果枚举（§C.3——duplicate 由本层 toast）
      const view = useLineageViewStore.getState()
      // [F-UIRES-03 C1] per-kind 色：kind=当前工具维，color=currentLineColor[kind]
      // **提交时读**（latch delta-W4——在途预览跟随当前色，已落边不可变）
      const kind: 'solid' | 'dashed' = view.tool === 'draw-dashed' ? 'dashed' : 'solid'
      const color = view.currentLineColor[kind]
      const colorIndex = LINE_TYPE_COLORS.indexOf(color as (typeof LINE_TYPE_COLORS)[number])
      const label = useLineageStore.getState().lineTypeNames[colorIndex === -1 ? 0 : colorIndex] ?? ''
      const result = useLineageStore.getState().drawEdge(from.nodeId, target.nodeId, {
        dashed: kind === 'dashed',
        color,
        label,
        // [F-VISFB-66 裁定 ①] 双锚钉定载荷：按下锚=fromAnchor/落点锚=toAnchor
        fromAnchor: { side: from.anchor.side, slot: from.anchor.slot as 0 | 1 | 2 },
        toAnchor: { side: target.anchor.side, slot: target.anchor.slot as 0 | 1 | 2 }
      })
      // [回炉 S3] 三分支：duplicate=重复文案；busy=saving 窄窗静默（连画态
      //  立即重画即成——主控裁定，toast 噪声不值）
      if (!result.ok && result.reason === 'duplicate') showToast('两节点间已存在连线', 'error')
    },
    [args.contentRef, setHint]
  )

  const handlePointerDown = useCallback(
    (ev: ReactPointerEvent<HTMLDivElement>): boolean => {
      if (!armed() || ev.button !== 0) return false
      // [RR 补批 RR17] 多指针重入 phase 闸：dragging 中第二指忽略——返回
      // true=已消费（不覆盖会话不触发容器拖拽；首指 up 正常收尾）
      if (stateRef.current.phase === 'dragging') {
        ev.stopPropagation() // [RRB5] 消费即止泡（R13 先例对齐——防容器级并行激活）
        return true
      }
      const content = args.contentRef.current
      if (content === null) return false
      const p = toContentPt(content, ev.clientX, ev.clientY)
      // 静态点与高亮来自同张卡。按下时重新核实坐标，不以迟到的指示替代命中。
      if (hint === null) return false
      const hit = nearestAnchor(cardRects(content), p)
      if (hit === null || hit.nodeId !== hint.nodeId) return false
      ev.preventDefault()
      ev.stopPropagation() // [回炉 R13] 消费即止泡（防 pan 等并行激活）
      // [F-VISFB-66] from 按下钉定恒定（含锚身份——建边双锚载荷源）
      setState({ phase: 'dragging', from: hit, cursor: p, snap: null })
      // [RR 补批 RR17] 会话指针绑定：他指事件（pointerId 异于会话主指）不
      // 驱动不收尾不取消；pid 缺省（鼠标/jsdom MouseEvent 型）放行
      const pid = ev.pointerId
      const sameSession = (e: PointerEvent | MouseEvent): boolean => isSessionPointer((e as PointerEvent).pointerId, pid)
      // [回炉 R1①] document 级拖拽会话（runDragSession 先例）：move/up 在
      // document 派发（指针离画布仍跟随）；pointercancel/blur=中断取消无残留
      // [F-VISFB-66 裁定 4] 帧协议③④重算单源（move 与自动滚动 onScrollFrame
      // 同路——幂等：光标缓存 client→own 域重算+命中→预览）
      const recompute = (clientX: number, clientY: number): void => {
        const s = stateRef.current
        if (s.phase !== 'dragging') return
        const c = args.contentRef.current
        if (c === null) return
        const pt = toContentPt(c, clientX, clientY)
        const cards = cardRects(c)
        // snap=nearestAnchor 命中他卡锚（own 域——snap 即所按锚本身；未命中=
        // snap null（cursor 跟随沿承）；from 恒定不重算
        const snap = nearestAnchor(cards, pt, s.from?.nodeId)
        setState({ ...s, cursor: pt, snap })
      }
      let lastClient = { x: ev.clientX, y: ev.clientY }
      const move = (e: PointerEvent | MouseEvent): void => {
        if (!sameSession(e)) return // [RR17] 他指 move 忽略
        lastClient = { x: e.clientX, y: e.clientY }
        recompute(e.clientX, e.clientY)
      }
      const up = (e: PointerEvent | MouseEvent): void => {
        if (!sameSession(e)) return // [RR17] 他指 up 不收尾本会话
        cleanup()
        finish(e.clientX, e.clientY)
      }
      const abort = (e: Event): void => {
        if (!sameSession(e as PointerEvent | MouseEvent)) return // [RR17] 他指 cancel 不取消
        cleanup()
        cancel() // [回炉 R1④] 中断=取消无残留（不吞后续 click）
      }
      // [F-VISFB-66 裁定 4] 拖拽自动滚动（managed 泵——容器=.timeline 根；
      // onScrollFrame=帧协议③④重算：滚动时光标内容域坐标随滚动偏移，rAF 帧
      // 重算命中——getCursorClient 读缓存光标）
      // R26：容器获取统一 closest('.timeline')（滚动容器单源）
      const container = content.closest('.timeline') instanceof HTMLElement ? (content.closest('.timeline') as HTMLElement) : content
      const refresh = (): void => recompute(lastClient.x, lastClient.y)
      refreshAtCursor.current = refresh
      const autoScroll: AutoScrollHandle = startAutoScroll({
        container,
        getCursorClient: () => ({ clientX: lastClient.x, clientY: lastClient.y }), // 按下即真坐标采样（R1——恒有效）
        onScrollFrame: refresh
      })
      // [回炉 R19] 会话内一次性 Esc（capture 先于单口；IME 守卫；消费即
      // stopPropagation 防全局退工具——取消会话且 tool 保持）
      const onSessionEsc = (e: KeyboardEvent): void => {
        if (!canEscapeCanvas(e)) return
        e.preventDefault()
        // [回炉 S4] stopImmediatePropagation：封同目标 document 捕获监听
        // （stopPropagation 只断传播链，同节点后续监听仍触发）
        e.stopImmediatePropagation()
        cleanup()
        cancel()
      }
      const cleanup = (): void => {
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', up)
        document.removeEventListener('pointercancel', abort)
        window.removeEventListener('blur', abort)
        document.removeEventListener('keydown', onSessionEsc, { capture: true } as EventListenerOptions)
        if (refreshAtCursor.current === refresh) refreshAtCursor.current = null
        autoScroll.stop()
      }
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', up)
      document.addEventListener('pointercancel', abort)
      window.addEventListener('blur', abort)
      document.addEventListener('keydown', onSessionEsc, { capture: true } as EventListenerOptions)
      sessionCleanupRef.current = cleanup
      return true
    },
    [args.contentRef, finish, cancel, hint]
  )

  return { state, hint, handlePointerDown }
}
