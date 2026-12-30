/** D7：只处理已选原文的行界。复制不增删原段，也不把排版字符带回锚点。 */
import type { TextInterval } from '../anchors/geometry-types'
import { splitReasonOf } from './selection-band-split'
import type { LineBox } from './selection-column-layout'
import { pageFlowOf, type FlowMember } from './selection-flow'
import type { PageLayoutReading } from './selection-page-layout'
import { lineToleranceOf, type RowLine } from './selection-row-lines'

interface CopyLine {
  member: FlowMember
  row: RowLine<LineBox>
}

/** 伸展括号和组合符的文字盒可能高出正文，自成一行。只有原文两侧的实字能证实
 *  它夹在同一正文行内时，才改本次复制的行归属；真实逆行仍让整笔退回原串。 */
function alignInlineSymbols(reading: PageLayoutReading, lines: Map<LineBox, CopyLine>, symbols: Set<LineBox>): void {
  let left: LineBox | undefined
  let middle: LineBox | undefined
  let end = 0
  for (const [right, span] of reading.offsets) {
    if (span.start !== end) left = middle = undefined
    end = span.end
    if (right.blank) continue
    if (left && middle && symbols.has(middle) && !symbols.has(left) && !symbols.has(right)) {
      const a = lines.get(left)
      const mark = lines.get(middle)
      const b = lines.get(right)
      // 组合符可以贴住基字，不要求三个盒之间有净空。
      const x = middle.x + middle.w / 2
      if (a && mark && b && a.member === mark.member && a.member === b.member && a.row === b.row
        && mark.row.anchor < a.row.anchor && a.row.top - mark.row.bottom <= lineToleranceOf(a.row.coreH)
        && left.w > 0 && right.w > 0 && left.x + left.w / 2 < x && x < right.x + right.w / 2) {
        lines.set(middle, a)
      }
    }
    left = middle
    middle = right
  }
}

/** 取分侧后的行，不能用整页同高的横带，也不能把公式的上下标和附属编号拆成行。 */
function linesOf(reading: PageLayoutReading): Map<LineBox, CopyLine> {
  const flow = pageFlowOf(reading)
  const lines = new Map<LineBox, CopyLine>()
  const symbols = new Set<LineBox>()
  for (const part of flow.parts) {
    for (const row of part.rows) {
      const symbolsOnly = part.verdict.role === 'body' && row.members.every(box =>
        box.blank || /^[\p{Ps}\p{Pe}\p{M}]+$/u.test(reading.offsets.get(box)?.node.data ?? '')
      )
      for (const box of row.members) {
        const member = flow.memberOfBox.get(box)
        if (member) lines.set(box, { member, row })
        if (symbolsOnly && !box.blank) symbols.add(box)
      }
    }
    for (const box of part.boxes) {
      const member = flow.memberOfBox.get(box)
      if (member?.role.role === 'formula' && part.rows[0]) lines.set(box, { member, row: part.rows[0] })
    }
  }
  if (symbols.size) alignInlineSymbols(reading, lines, symbols)
  return lines
}

/** 自然折行不改已有空白。只在西文词界补空格；保留可见短横，不猜作者的断词。 */
function wrap(left: string, right: string): string {
  if (left.endsWith('\u00ad')) return left.slice(0, -1)
  return /[\p{Script=Latin}\d.,;:!?%”’»)\]}]$/u.test(left) && /^[\p{Script=Latin}\d“‘«(\[{]/u.test(right)
    ? left + ' ' : left
}

function joinAtLine(left: string, right: string, from: CopyLine, to: CopyLine, switchColumn: boolean): string | null {
  const a = from.member
  const b = to.member
  if (a === b && from.row === to.row) return left
  if (a !== b && (a.section !== b.section || b.index !== a.index + 1)) return null
  if (switchColumn) return a.column === 'left' && b.column === 'right' ? wrap(left, right) : null
  if (a.column !== b.column || to.row.anchor <= from.row.anchor) return null
  // 错行双栏中，整带的切分理由会受另一栏和上下标影响。只比较本栏两行的主体。
  const height = Math.max(from.row.coreH, to.row.coreH)
  if (splitReasonOf(from.row.core, to.row.core, height) === 'clearance') {
    return /[\r\n]$/u.test(left) || /^[\r\n]/u.test(right) ? left : left + '\n'
  }
  return a.role.role === 'body' && b.role.role === 'body' ? wrap(left, right) : left
}

/** 原段在每一栏内按页内偏移递增，换栏时才可能回到更早的文字项。扫描原段内外
 *  的所有行界；若缺少任何已选文字的版面依据，整笔使用原串，不输出半笔排版。 */
export function copyTextOf(
  raw: string, parts: readonly TextInterval[], columnBreak: number | undefined, reading: PageLayoutReading | null
): string {
  if (!reading || !raw) return raw
  const lines = linesOf(reading)
  const spans = [...reading.offsets]
  let index = 0
  let previous: CopyLine | undefined
  let switchColumn = false
  let output = ''
  let consumed = 0
  for (const [i, { start, end }] of parts.entries()) {
    if (i === columnBreak) {
      index = 0
      switchColumn = true
    }
    let cursor = start
    while (cursor < end) {
      while (index < spans.length && spans[index]![1].end <= cursor) index++
      const item = spans[index]
      if (!item || item[1].start > cursor) return raw
      const [box, span] = item
      const stop = Math.min(span.end, end)
      const text = span.node.data.slice(cursor - span.start, stop - span.start)
      if (text !== raw.slice(consumed, consumed + stop - cursor)) return raw
      if (text.trim()) {
        const current = lines.get(box)
        if (!current) return raw
        if (previous) {
          const joined = joinAtLine(output, text, previous, current, switchColumn)
          if (joined === null) return raw
          output = joined
        }
        previous = current
        switchColumn = false
      }
      output += text
      consumed += stop - cursor
      cursor = stop
    }
  }
  return consumed === raw.length ? output : raw
}
