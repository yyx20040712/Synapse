import { useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { useCardDrag } from './useCardDrag'
import type { useDrawLine } from './useDrawLine'

/** [UI02] 按下时先于卡片的冒泡监听判锚。普通卡身和空白分别交给卡片与滚动容器，
 *  命中层、星标及笔记保留各自的原生事件链。后续移动不会再次分派起点。 */
export const LOCAL_CONTROLS = '.c-star, .tl-note, .tl-edge-hit, .edge-handle, .month-tag, [role="menu"]'

export function useTimelinePress(draw: ReturnType<typeof useDrawLine>, drag: ReturnType<typeof useCardDrag>) {
  const pointer = useRef<number | null>(null)
  const fromAnchor = useRef(false)
  const skipDouble = useRef(false)
  /** [UI02] 本次按下落在星标上时记下星标所在的卡，否则为 null。 */
  const starCard = useRef<Element | null>(null)
  const consumeDragClick = drag.consumeClickSuppress

  useEffect(() => {
    const release = (e: PointerEvent): void => {
      if (e.pointerId === undefined || pointer.current === e.pointerId) pointer.current = null
    }
    const blur = (): void => {
      pointer.current = null
      fromAnchor.current = false
    }
    // [RR4] 松手后的 click 可能落在卡、祖先空白或工具栏。只消费这次手势，
    // 不阻止画布以外的控件；若浏览器又派发 dblclick，不能误开原文。
    // [UI02] 从星标按下、移回同一张卡松手时，浏览器把 click 派给两者的共同祖先
    // 卡片而不是星标。只消费这一次 click 和尾随 dblclick；落在星标上的 click 照常。
    const suppress = (e: MouseEvent): void => {
      const slidOffStar =
        starCard.current !== null && e.target instanceof Element && e.target.closest('.c-star') === null &&
        e.target.closest('.tl-card') === starCard.current
      const skip = fromAnchor.current || consumeDragClick() || slidOffStar || (e.type === 'dblclick' && skipDouble.current)
      starCard.current = null
      fromAnchor.current = false
      skipDouble.current = skip && e.type === 'click'
      if (skip && e.target instanceof Element && e.target.closest('.tl-content') !== null) e.stopPropagation()
    }
    document.addEventListener('pointerup', release, true)
    document.addEventListener('pointercancel', release, true)
    window.addEventListener('blur', blur)
    document.addEventListener('click', suppress, true)
    document.addEventListener('dblclick', suppress, true)
    return () => {
      document.removeEventListener('pointerup', release, true)
      document.removeEventListener('pointercancel', release, true)
      window.removeEventListener('blur', blur)
      document.removeEventListener('click', suppress, true)
      document.removeEventListener('dblclick', suppress, true)
    }
  }, [consumeDragClick])

  return (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    if (pointer.current !== null && e.pointerId !== pointer.current) {
      e.stopPropagation()
      return
    }
    pointer.current = e.pointerId ?? null
    fromAnchor.current = false
    skipDouble.current = false
    starCard.current = e.target instanceof Element && e.target.closest('.c-star') !== null ? e.target.closest('.tl-card') : null
    consumeDragClick()
    if (!(e.target instanceof Element) || e.target.closest(LOCAL_CONTROLS) !== null) return
    if (drag.phase !== 'idle' || drag.isSuspended() || e.target.closest('.tl-content') === null) return
    fromAnchor.current = draw.handlePointerDown(e)
  }
}
