import { act } from 'react'

/** [UI02] jsdom 不会像鼠标一样在按下前发移近事件。只补这一拍，仍由画布判断是否命中。 */
export function approachAnchor(el: Element, x: number, y: number): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }))
  })
}

export const pDown = (el: Element, x: number, y: number): void => {
  act(() => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }))
  })
}
