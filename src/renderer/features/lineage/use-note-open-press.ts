// b3: P7-H
/**
 * [F-NOTECLICK-01] useNoteOpenPress —— 既有笔记正文首按手势 ref（P2 提交①；供
 * LineageFloatingNotes 容器消费）。
 *
 * ── 缺陷与修法 ── 完整单击已落库笔记：pointerdown@正文开编辑（textarea 挂载+聚焦）后，
 * 浏览器对同一次按下派发的 mousedown 重新命中（正文已被 textarea 替换，命中对象=壳体
 * .tl-note）；壳体非可聚焦，mousedown 默认动作把初始焦点移走（active→body）→textarea
 * blur→收口——单击后编辑器即消失（TA=0）。修法：只在这次 pointerdown 确实从展示态开了
 * 本笔记时记待消费的按下；在按键后仍存活的 .tl-note 根处理紧随的可取消 mousedown，只对
 * 同笔记左键、正文/壳体造成的默认移焦 preventDefault 一次。
 *
 * ── 边界 ── ①浏览器实际 target 已是 textarea（命中输入框）→放行原生 caret/选区，不拦；
 * ②已在编辑态的按下（textarea pointerdown 止于自身〔S4〕）、拖柄（stopPropagation 不开
 * 编辑）、右/中键、禁用态（组件 interactive 闸）、他笔记（noteId 不匹配）均不接纳/不消费；
 * ③清理点：新的按下（supersede——容器与拖柄两入口）、主键 up/cancel（settle——触屏/笔无
 * 兼容鼠标事件时不污染下次鼠标输入）、消费即清；关编辑后的残留按下经 shellMouseDown 的
 * editOpen 判据只清不拦；卸载=ref 随组件消亡（本件不挂 effect/订阅）；④真实鼠标的同步
 * mousedown 之前不能由重渲染提前清空：纯事件路径驱动，无渲染期清态；⑤不绑定已消失的
 * .tl-note-text；不用 stopPropagation 冒充取消默认；不吞 document 事件；⑥不用延迟聚焦或
 * 「忽略下一次 blur」——blur 提交/空稿回收语义不动（INV-149）。
 *
 * ── 接口/架构层 ── export function useNoteOpenPress(): NoteOpenPress；零 store/React 类型依赖（结构类型参数），纯 ref 手势态
 */
import { useRef } from 'react'

/** 待消费按下：接纳时记笔记 id（消费匹配键） */
type OpenPress = { noteId: string }

/** 结构类型参数（不 import React 类型——零 React 依赖面） */
interface PressPointerSettle {
  type: string; button: number
}
/** mousedown 消费面所需字段（React 合成事件结构兼容） */
interface PressMouseDown {
  button: number
  cancelable: boolean
  defaultPrevented: boolean
  preventDefault(): void
  target: EventTarget | null
}

export interface NoteOpenPress {
  /** 容器/拖柄 pointerdown 开头调用：新的按下使残留手势失效 */
  supersede(): void
  /** beginEdit 返回确实从展示态开了本笔记后调用：记待消费按下 */
  accept(noteId: string): void
  /** 容器 pointerup/pointercancel：主键松手/取消清残留 */
  settle(e: PressPointerSettle): void
  /** .tl-note 根 mousedown：匹配则对默认移焦 preventDefault 一次并消费；返回=是否消费 */
  shellMouseDown(e: PressMouseDown, noteId: string, editOpen: boolean): boolean
}

export function useNoteOpenPress(): NoteOpenPress {
  const pressRef = useRef<OpenPress | null>(null)
  const supersede = (): void => {
    pressRef.current = null
  }
  const accept = (noteId: string): void => {
    pressRef.current = { noteId }
  }
  const settle = (e: PressPointerSettle): void => {
    if (pressRef.current === null) return
    if (e.type === 'pointercancel' || e.button === 0) pressRef.current = null
  }
  const shellMouseDown = (e: PressMouseDown, noteId: string, editOpen: boolean): boolean => {
    const press = pressRef.current
    if (press === null || press.noteId !== noteId || e.button !== 0) return false
    pressRef.current = null // 本次按下已终结：无论后续分支，手势态到此清空（消费至多一次）
    const target = e.target
    if (target instanceof Element && target.closest('textarea') !== null) return false // 已命中输入框：放行原生 caret/选区
    if (target instanceof Element && target.closest('.tl-note-grip') !== null) return false // 拖柄不在消费域
    if (!editOpen) return false // 会话已关（异常序列）：只清残留不拦
    if (e.defaultPrevented || !e.cancelable) return false // 已被前置取消/不可取消：不重复拦
    e.preventDefault() // 只拦这一次壳体默认移焦
    return true
  }
  return { supersede, accept, settle, shellMouseDown }
}
