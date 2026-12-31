/**
 * note-formula-edit —— 公式插入与 textarea 选区换算。
 *
 * [F-FOLDERFLOW-01 RW6.1] 插入只计算一次替换，返回新串与选区，不改 store、
 * 不依赖 DOM。范围与已有界符的关系复用 note-formula 的唯一迭代判定：选区
 * 完全在内串（两端光标含）时，分式不再套界符，行内与独立不嵌套；选区跨越
 * 界符或光标在反斜杠与括号之间时，保留原值和原选区，不拆坏已有界符；紧邻
 * 界符外照常插入。textarea 把 CRLF 归一成一个换行位置，单独 CR 与 LF 各占
 * 一个位置；两个换算只转换坐标，不改原串。
 */
import { formulaRelationAt } from './note-formula'
import type { Span } from './note-formula'

export type Insertion = { value: string; selection: Span }

const DELIMS: Record<'inline' | 'block', [string, string]> = {
  inline: ['\\(', '\\)'],
  block: ['\\[', '\\]']
}

/** 行内、独立或分式：按范围与已有界符的关系只计算一次替换。 */
export function insertFormula(
  source: string,
  range: Span,
  kind: 'inline' | 'block' | 'fraction'
): Insertion {
  const relation = formulaRelationAt(source, range)
  if (relation === 'conflict') {
    // 原样返回：任何插入都会拆坏已有界符
    return { value: source, selection: { start: range.start, end: range.end } }
  }
  if (kind === 'fraction') return insertFraction(source, range, relation === 'inside')
  if (relation === 'inside') {
    // 内串（含两端光标）内不再套第二层行内或独立界符
    return { value: source, selection: { start: range.start, end: range.end } }
  }
  const [open, close] = DELIMS[kind]
  const selected = source.slice(range.start, range.end)
  const value =
    source.slice(0, range.start) + open + selected + close + source.slice(range.end)
  return {
    value,
    selection: { start: range.start + open.length, end: range.end + open.length }
  }
}

/**
 * 分式：式内只加 `\frac{…}{…}`，普通正文外包行内界符。选区文字进分子、
 * 光标落分母；空选区先填分子，光标在分子花括号内。
 */
function insertFraction(source: string, range: Span, inFormula: boolean): Insertion {
  const [open, close]: [string, string] = inFormula ? ['', ''] : DELIMS.inline
  const numerator = source.slice(range.start, range.end)
  const frac = `\\frac{${numerator}}{}`
  const value = source.slice(0, range.start) + open + frac + close + source.slice(range.end)
  // frac 末尾是 `{}`：倒数第 1 个字符是分母闭花括号，倒数第 3 个是分子闭花括号
  const cursor =
    range.start + open.length + frac.length - (range.start < range.end ? 1 : 3)
  return { value, selection: { start: cursor, end: cursor } }
}

/** 原串 pos 之前成对的 CRLF 在控件里各归一成一个换行位置。 */
function crlfCountBefore(source: string, pos: number): number {
  let count = 0
  for (let i = 0; i + 1 < pos; i += 1) {
    if (source.charAt(i) === '\r' && source.charAt(i + 1) === '\n') count += 1
  }
  return count
}

/** 原串范围 → 控件选区：只按 CRLF 归一换算坐标，不按预览文本长度换算。 */
export function toTextareaSpan(source: string, span: Span): Span {
  return {
    start: span.start - crlfCountBefore(source, span.start),
    end: span.end - crlfCountBefore(source, span.end)
  }
}

/** 控件坐标 → 原串位置：逐个原文单位前进，CRLF 算一个控件位置。 */
function controlToSource(source: string, pos: number): number {
  let i = 0
  for (let unit = 0; unit < pos && i < source.length; unit += 1) {
    i += source.charAt(i) === '\r' && source.charAt(i + 1) === '\n' ? 2 : 1
  }
  return i
}

/** 控件选区 → 原串范围：连续换行两侧的光标不跨行。 */
export function fromTextareaSpan(source: string, span: Span): Span {
  return { start: controlToSource(source, span.start), end: controlToSource(source, span.end) }
}
