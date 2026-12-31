/**
 * [E1 D10/V08m] 三类笔记原框共用的原生输入事件助手（reader-native-undo /
 * annotation-native-undo 共用）。act 与既有夹具同源（'react'）；value 用原型
 * setter 直改——与既有夹具同型，触发受控 onChange。
 */
import { act } from 'react'

/** 原生 input 事件：inputType/isComposing 显式可指。E1 用形：
 * - insertCompositionText + true = 组词片段（终值 input 先于 compositionend 的
 *   Chromium 序）
 * - historyUndo + false = 原生撤销还原组词前值（不派发 compositionend 的平台分支）
 * - insertText + false = 明确非组词的普通续写 */
export function nativeInput(el: HTMLTextAreaElement, text: string, inputType: string, isComposing: boolean): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text)
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, isComposing }))
  })
}

/** 缺字段负例专用：普通 Event 只补 inputType（isComposing 缺席；inputType 在
 *  InputEvent 上只读——TS2540，defineProperty 补自有属性）。 */
export function inputNoComposingField(el: HTMLTextAreaElement, text: string, inputType: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text)
    const ev = new Event('input', { bubbles: true })
    Object.defineProperty(ev, 'inputType', { value: inputType })
    el.dispatchEvent(ev)
  })
}

/** compositionstart（组词开始——组词前值由宿主在事件当下记录） */
export function start(el: HTMLTextAreaElement): void {
  act(() => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  })
}

/** compositionend（组词结束；迟到重复 end 的显式派发用同一口） */
export function end(el: HTMLTextAreaElement, final = ''): void {
  act(() => {
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: final }))
  })
}
