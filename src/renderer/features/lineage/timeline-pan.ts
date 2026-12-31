// b3: P7-H
/**
 * [F-LGRAPH-01①U5→UI02] timeline-pan —— 画布空白平移小手：按下的位置在空白即平移
 * （mockup §2.1：滚动跟随 scrollLeft/scrollTop）。卡片、月标、线身、手柄和笔记各自接收按下。
 * - 指针位移反向滚动（内容随手指）；[F-VISFB-31] client 位移÷uiScale 才是滚动 own px
 *   （滚动盒读数=own 域——渲染位移=scrollΔ×u）；[R1·W-2] 激活阈=client 域屏幕反馈量（不换算）。
 * - [回炉 R12] 激活阈值 5px（DRAG_THRESHOLD 同值先例——微移不滚不进 grabbing 防误触）；
 *   [②U7/挂账⑦] 激活帧 re-base（阈值累积不瞬跳）。
 * - [UI02] 会话指针归属：move/up/cancel 只受理按下时的指针（pointerId 相同；无 pointerId 的事件放行），
 *   他指事件不驱动、不收尾本会话。会话在手时再按不另起会话（画布捕获另拦第二指并行起按）。
 * - [UI02] 收尾入口=松手、系统 pointercancel、窗口失焦（blur 后指针事件不再到达——会话不挂起）；
 *   激活后 Esc=停止本次平移（document 捕获期消费，先于全局单口；canEscapeCanvas 让路输入/组词/对话框/菜单/
 *   已消费的 Esc）；未激活（<5px）没有可停止的可见平移，Esc 归上层。
 * - 滚动容器默认 grab，平移时加 .panning 改为 grabbing。
 */
import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { uiScaleFactor } from './timeline-zoom'
import { isSessionPointer } from './drag-session-model'
import { canEscapeCanvas } from './use-lineage-esc'

/** 平移基础排除面（卡/工具条/月标——点选与编辑域不触发平移）。[F-UIRES-03 C3]
 *  月标 .c-ym 死条目随改月链退役清除（该 DOM 类已删——RR1-C 终态 grep 抓出）；
 *  [F-VISFB-21 N1] 图例 .tl-legend 死条目随图例删除清除（DOM 类已删） */
const PAN_EXCLUDE = '.tl-card, .lg-toolbar, .month-tag, .tl-edge-hit, .edge-handle, .tl-note'
/** 激活阈值 px（[R12]——DRAG_THRESHOLD 同值先例） */
const PAN_THRESHOLD = 5

export function useTimelinePan(args: {
  scrollerRef: RefObject<HTMLElement | null>
}): {
  panning: boolean
  onPointerDown(ev: ReactPointerEvent<HTMLElement>): void
} {
  const { scrollerRef } = args
  const [panning, setPanning] = useState(false)
  const armedRef = useRef(false) // [R12] 过阈值 armed（阈值内不滚不 grabbing）
  /** 在场会话的收尾句柄（null=无会话——卸载时经 effect 调用，拆除监听） */
  const endRef = useRef<(() => void) | null>(null)

  // 卸载收尾：先清 armed 再收尾——卸载路径只拆监听，不写 state
  useEffect(
    () => () => {
      armedRef.current = false
      endRef.current?.()
    },
    []
  )

  const onPointerDown = (ev: ReactPointerEvent<HTMLElement>): void => {
    if (ev.button !== 0) return
    if (endRef.current !== null) return // 会话在手：并行起按不覆盖本会话
    if ((ev.target as Element).closest(PAN_EXCLUDE) !== null) return
    const sc = scrollerRef.current
    if (sc === null) return
    const base = {
      startX: ev.clientX,
      startY: ev.clientY,
      scrollLeft: sc.scrollLeft,
      scrollTop: sc.scrollTop
    }
    const pid = ev.pointerId
    // [UI02] 会话指针归属（判定=isSessionPointer）：他指 move/up/cancel 不驱动、不收尾本会话
    const samePointer = (e: PointerEvent): boolean => isSessionPointer(e.pointerId, pid)
    const onMove = (e: PointerEvent): void => {
      if (!samePointer(e)) return // [UI02] 他指 move 不驱动
      // [R12] 阈值闸：位移 <5px 不滚不 grabbing；首次过阈值 armed+进 grabbing
      // [②U7/挂账⑦] 激活帧 re-base 起点至当前指针——阈值累积位移不瞬跳（≤5px 跳变消解）
      // [F-VISFB-31] 滚动映射=clientΔ÷u 入 own 域滚动量；[R1·W-2 主控裁定] 激活阈=client 域回退（阈与映射分立）
      const u = uiScaleFactor()
      if (!armedRef.current) {
        if (Math.hypot(e.clientX - base.startX, e.clientY - base.startY) < PAN_THRESHOLD) return
        armedRef.current = true
        base.startX = e.clientX
        base.startY = e.clientY
        setPanning(true)
      }
      sc.scrollLeft = base.scrollLeft - (e.clientX - base.startX) / u // 内容随手指（反向）
      sc.scrollTop = base.scrollTop - (e.clientY - base.startY) / u
    }
    const onUp = (e: PointerEvent): void => {
      if (samePointer(e)) end()
    }
    const onCancel = (e: PointerEvent): void => {
      if (samePointer(e)) end() // 系统 pointercancel：停止平移，滚动停在原处
    }
    // [UI02] 激活后 Esc=停止本次平移；未激活不消费。preventDefault 置已消费位，stopImmediatePropagation 封同目标
    // 后续监听（全局单口挂 window，截断后不叠退线型/选卡——一次 Esc 只处理最上一层）
    const onSessionEsc = (e: KeyboardEvent): void => {
      if (!armedRef.current || !canEscapeCanvas(e)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      end()
    }
    const onBlur = (): void => end()
    const end = (): void => {
      endRef.current = null
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', onCancel)
      document.removeEventListener('keydown', onSessionEsc, true)
      window.removeEventListener('blur', onBlur)
      if (armedRef.current) {
        armedRef.current = false
        setPanning(false)
      }
    }
    armedRef.current = false // [R12] 起步未激活（首次过阈值才进平移）
    endRef.current = end
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', onCancel)
    document.addEventListener('keydown', onSessionEsc, true)
    window.addEventListener('blur', onBlur)
  }

  return { panning, onPointerDown }
}
