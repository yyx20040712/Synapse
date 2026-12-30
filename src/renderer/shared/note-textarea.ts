/**
 * [SA1 E2] note-textarea —— 总评、批注、悬浮笔记三类原框（textarea）共享的
 * 选区换算与焦点判断纯运算。CRLF 归一换算算法单源在 note-formula-edit；共享
 * 函数不执行写、不激活输入框、不改焦点。
 */
import { fromTextareaSpan, toTextareaSpan, type Insertion } from './note-formula-edit'

/** 原框控件选区→原串范围：逐原文单位换算（CRLF 算一个控件位置），不改原串。 */
export function sourceSelection(source: string, field: HTMLTextAreaElement): Insertion['selection'] {
  return fromTextareaSpan(source, { start: field.selectionStart, end: field.selectionEnd })
}

/** 原串插入结果→控件坐标：Insertion 作为整体输入复用 toTextareaSpan。 */
export function controlSpan(insertion: Insertion): Insertion['selection'] {
  return toTextareaSpan(insertion.value, insertion.selection)
}

/** 下一焦点仍落在容器内：框内移焦（输入框↔公式工具）不算离框。 */
export function staysInside(root: HTMLElement, next: EventTarget | null): boolean {
  return next instanceof Node && root.contains(next)
}
