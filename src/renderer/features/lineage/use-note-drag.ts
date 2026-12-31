// b3: P7-H
/**
 * [F-VISFB-62] use-note-drag —— 悬浮笔记书签柄拖动会话 hook（组件 250 行
 * 红线拆件面；card-drag-session 先例组织法：document 级监听+up/cancel 同径
 * 落定）。会话坐标族全 own 域（lineage-note-geom 单源换算）：
 * - 抓取帧记 p0（指针 own 点）+start（笔记现值）；live=start+指针 own 差，
 *   逐 move 经 clampToContent 钳内容域（防拖出域外不可寻回）；
 * - pointerup/pointercancel：**live!==start 才提交** updateFloatingNote
 *   (id,{x,y})（44 号零位移先例——同值 up 不入队不 dirty 零撤销单元）；
 * - [S6] 会话指针绑定（useDrawLine RR17 先例同型）：他指 move/up 不驱动
 *   不收尾本会话（pointerId 缺省=鼠标/jsdom MouseEvent 型放行）+window
 *   blur=中止丢弃（回弹 store 现值零写）；
 * - [UI02] 拖动中主动 Esc=中止（与 window blur 同径：丢弃 live 回弹零写）。只在会话
 *   在场且本次 Esc 属画布时消费（canEscapeCanvas——输入焦点/组词/对话框/菜单/已被前层
 *   消费的不碰）；preventDefault 即消费标记，全局单口与其他层据 defaultPrevented 不再
 *   处理同一次 Esc。监听挂 document 捕获段，在手手势先于选线等层。pointercancel 合约
 *   不变（仍与 pointerup 同径，位移才提交）；
 * - [S1②] saving 进入=中止在飞会话丢弃 live（与零位移同族=不提交回弹）；
 * - [R3] pointerup 异步落点写前核在场（他径已删=静默丢弃）；
 * - 渲染面窄读：drag={id,live}（拖动中笔记 left/top=live）。
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { FloatingNote } from '@shared/models/lineage'
import type { Pt } from './routing/anchors'
import { useLineageStore } from './lineage.store'
import { lineageIoInFlight } from './lineage-session-model'
import { clampToContent, NOTE_H, NOTE_W, toOwnPt } from './lineage-note-geom'
import { runWithNoteWriteSource } from './lineage-note-draft-identity'
import { canEscapeCanvas } from './use-lineage-esc'
import { startAutoScroll, type AutoScrollHandle } from './drag-autoscroll'

interface DragState {
  id: string
  /** 提交基准（笔记现值——live!==start 判别面） */
  start: Pt
  /** 抓取帧指针 own 点（位移量=p−p0） */
  p0: Pt
  live: Pt
  w: number
  h: number
  /** [S6] 会话主指 pointerId（缺省=鼠标/jsdom MouseEvent 型——全放行） */
  pid: number | undefined
  /** [回炉 R1] 按下真坐标（自动滚动首采样——pointerdown 即有效） */
  downClient: { x: number; y: number }
}

/** 渲染面消费形（live=钳后现位——拖动中笔记 left/top 源） */
export interface NoteDragView {
  id: string
  live: Pt
}

/** [S6] 会话指针判定（useDrawLine sameSession 先例同型） */
const sameSession = (e: PointerEvent, pid: number | undefined): boolean => {
  const id = (e as { pointerId?: number }).pointerId
  return id === undefined || id === pid
}

export function useNoteDrag(contentRef: RefObject<HTMLDivElement | null>): {
  drag: NoteDragView | null
  onGripDown(n: FloatingNote, e: ReactPointerEvent<HTMLElement>): void
} {
  const [state, setState] = useState<DragState | null>(null)
  const stateRef = useRef<DragState | null>(null)
  stateRef.current = state
  /** [回炉 R1] 最近指针采样（null=未采样——模块 hasClient 闸） */
  const lastClientRef = useRef<{ x: number; y: number } | null>(null)
  // [S1②] saving 进入=中止在飞会话（丢弃 live 回弹 store 现值——不提交）
  // [B4 L1 INV-149/W2] saving 判据=活动会话 IO 在途（单图期=本图 IO）
  const saving = useLineageStore(lineageIoInFlight)
  useEffect(() => {
    if (!saving) return
    stateRef.current = null
    setState(null)
  }, [saving])

  const dragging = state !== null
  useEffect(() => {
    if (!dragging) return
    // [F-VISFB-66 裁定 4+回炉 R1] 自动滚动（managed 泵——笔记柄拖会话共享
    // 机制）；lastClient=**pointerdown 真坐标初始化**（R1——首个有效采样前
    // 模块 hasClient 闸不施滚；onGripDown 已置首采样）；onScrollFrame=帧协
    // 议③④幂等重算（光标缓存 client→钳域 live 跟随）
    const recompute = (clientX: number, clientY: number): void => {
      const d = stateRef.current
      if (d === null) return
      const p = toOwnPt(contentRef, clientX, clientY)
      const next = clampToContent(
        contentRef,
        { x: d.start.x + (p.x - d.p0.x), y: d.start.y + (p.y - d.p0.y) },
        d.w,
        d.h
      )
      if (next.x !== d.live.x || next.y !== d.live.y) setState({ ...d, live: next })
    }
    // R26：容器获取统一 closest('.timeline')
    const contentEl = contentRef.current
    const container = contentEl?.closest('.timeline') instanceof HTMLElement ? (contentEl.closest('.timeline') as HTMLElement) : null
    const first = stateRef.current
    const auto: AutoScrollHandle | null =
      container !== null
        ? startAutoScroll({
            container,
            // [回炉 S2] 光标真跟随：读 lastClientRef.current（downClient=首采样
            //  初值（R1 防 (0,0)），move 持续更新——读取恒最新指针位）
            getCursorClient: () => {
              const cur = lastClientRef.current
              if (cur !== null) return { clientX: cur.x, clientY: cur.y }
              return first === null ? null : { clientX: first.downClient.x, clientY: first.downClient.y }
            },
            onScrollFrame: () => {
              const cur = lastClientRef.current
              if (cur !== null) recompute(cur.x, cur.y)
            }
          })
        : null
    const onMove = (e: PointerEvent): void => {
      const d = stateRef.current
      if (d === null || !sameSession(e, d.pid)) return
      lastClientRef.current = { x: e.clientX, y: e.clientY }
      recompute(e.clientX, e.clientY)
    }
    const onUp = (e: PointerEvent): void => {
      if (!sameSession(e, stateRef.current?.pid)) return
      const d = stateRef.current
      stateRef.current = null
      lastClientRef.current = null
      setState(null)
      if (d === null) return
      // [44 号先例] 零位移守卫：live!==start 才提交（同值 up 不入队不 dirty）；
      // [R3] 幽灵写防御：pointerup 为异步落点——写前核该笔记仍在 store
      //（拖动中他径删除/undo），不在=静默丢弃会话不抛不写
      if (d.live.x !== d.start.x || d.live.y !== d.start.y) {
        const store = useLineageStore.getState()
        if (store.floatingNotes.some((f) => f.id === d.id)) {
          // [W9⑥] 拖动落点=用户移动来源语境（隔离接纳段乐观投影）
          runWithNoteWriteSource({ source: 'user' }, () => store.updateFloatingNote(d.id, { x: d.live.x, y: d.live.y }))
        }
      }
    }
    // [S6] blur=中止丢弃（useDrawLine abort 同型：回弹零写无残留）
    const onAbort = (): void => {
      stateRef.current = null
      lastClientRef.current = null
      setState(null)
    }
    // [UI02] 拖动中主动 Esc=中止（与 blur 同径）。挂在 document 捕获段（useDrawLine 会话
    // Esc 同段）：在手手势先于同层的选线等监听与 window 上的全局单口。会话不在场或非画布
    // Esc 不消费，留给输入框/对话框/菜单/其他层
    const onEsc = (e: KeyboardEvent): void => {
      if (stateRef.current === null || !canEscapeCanvas(e)) return
      e.preventDefault()
      onAbort()
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onUp)
    window.addEventListener('blur', onAbort)
    document.addEventListener('keydown', onEsc, true)
    return () => {
      auto?.stop()
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', onAbort)
      document.removeEventListener('keydown', onEsc, true)
    }
  }, [dragging, contentRef])

  /** 书签柄 pointerdown 开会话（button 0；会话中忽略；宿主收口编辑态后笔记
   *  可能已被回收〔空稿收口=remove〕——在场核不过不开会话；[S6] 记会话主指
   *  pointerId；占位读笔记元素 offsetWidth/Height——own 域，0=未量测回落
   *  NOTE_W/H 基值） */
  const onGripDown = (n: FloatingNote, e: ReactPointerEvent<HTMLElement>): void => {
    if (e.button !== 0 || stateRef.current !== null) return
    if (!useLineageStore.getState().floatingNotes.some((f) => f.id === n.id)) return
    const noteEl = e.currentTarget.closest('.tl-note') as HTMLElement | null
    const w = noteEl !== null && noteEl.offsetWidth > 0 ? noteEl.offsetWidth : NOTE_W
    const h = noteEl !== null && noteEl.offsetHeight > 0 ? noteEl.offsetHeight : NOTE_H
    const start = { x: n.x, y: n.y }
    lastClientRef.current = { x: e.clientX, y: e.clientY } // R1：按下真坐标=首采样
    setState({ id: n.id, start, p0: toOwnPt(contentRef, e.clientX, e.clientY), live: start, w, h, pid: e.pointerId, downClient: { x: e.clientX, y: e.clientY } })
  }

  return { drag: state === null ? null : { id: state.id, live: state.live }, onGripDown }
}
