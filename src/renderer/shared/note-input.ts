/**
 * [E1 D10/V08m] 三类笔记原框共用的原生输入读取口（readNoteInput 单源）：只在原
 * onChange 同步读取值与 InputEvent 判据，不缓存事件、不订阅全局按键、不依赖
 * isTrusted 判产品行为。isComposing 保留三态——InputEvent 显式携带 true/false，
 * 非 InputEvent 的程序化事件缺字段（undefined）；缺字段不作结束依据。本件在
 * renderer 内共享（非跨进程目录），不读业务 store。
 */
import type { ChangeEvent } from 'react'

export interface NoteInput {
  value: string
  inputType: string | undefined
  isComposing: boolean | undefined
}

/** 原框 onChange 同步读取（React 合成事件的 nativeEvent 只在处理当下可读） */
export function readNoteInput(e: ChangeEvent<HTMLTextAreaElement>): NoteInput {
  const raw = e.nativeEvent as Partial<InputEvent>
  return { value: e.currentTarget.value, inputType: raw.inputType, isComposing: raw.isComposing }
}

/** 原生撤销还原组词前值的窄判据（base=null=无组词前值——不判还原） */
export function restoredByNativeUndo(input: NoteInput, base: string | null): boolean {
  return base !== null && input.isComposing === false && input.inputType === 'historyUndo' && input.value === base
}
