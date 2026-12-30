/**
 * note-formula —— 笔记公式原串的切分识别。
 *
 * [F-FOLDERFLOW-01 RW6.1] 范围是与 textarea 一致的 UTF-16 半开区间，以传入
 * 原串为准，不压空格换行，切分不做排版语义。成对界符的查找只有一次从左到
 * 右迭代（scanSegments），切分预览与插入判断都从它取结果：成对反斜杠按原
 * 样单位跳过，`\(`、`\[` 开式后向右找同类闭符 `\)`、`\]`，含空式；转义界
 * 符 `\\(` 只让 text 部分的 display 少一根反斜杠。空式、空白式、孤立闭符、
 * 错配闭符与残式都原文回显，残式遇到新开界符不吞下一式。
 */

export type Span = { start: number; end: number }

/** 预览指向完整正文，不使用引文或截断后的摘要坐标。 */
export interface FormulaSelection {
  source: string
  inner: Span
}

export interface AnnotationFormulaTarget extends FormulaSelection {
  annotationId: string
}

export type Part =
  | (Span & { kind: 'text'; display: string })
  | (Span & { kind: 'inline' | 'block'; inner: Span })

/** 成对界符槽位：与 Part 的公式分支共用同一形状，含空式，不单独导出。 */
type FormulaSlot = Extract<Part, { kind: 'inline' | 'block' }>

type Kind = 'inline' | 'block'

/** 一次迭代的最小产出：待转义解码的文本、原文回显段或界符槽位。 */
type Segment =
  | { type: 'text'; start: number; end: number }
  | { type: 'echo'; start: number; end: number }
  | ({ type: 'slot' } & FormulaSlot)

const CLOSE_BY_KIND: Record<Kind, string> = { inline: ')', block: ']' }

/** 开符后半字符 → 公式类别；其余字符（含成对反斜杠）不是开符。 */
function openKind(d: string): Kind | undefined {
  return d === '(' ? 'inline' : d === '[' ? 'block' : undefined
}

/**
 * 向右扫描开符之后的式内串：成对反斜杠整体跳过，`\%` 等命令单元跳过，遇
 * 同类闭符返回闭符位置；遇错配闭符在其后续扫，遇新开界符在该处续扫（不吞
 * 下一式），到串尾返回串尾。
 */
function scanBody(
  source: string,
  from: number,
  kind: Kind
): { found: true; closeAt: number } | { found: false; resume: number } {
  const close = CLOSE_BY_KIND[kind]
  const otherClose = kind === 'inline' ? ']' : ')'
  let j = from
  while (j < source.length) {
    if (source.charAt(j) !== '\\') {
      j += 1
      continue
    }
    const d = source.charAt(j + 1)
    if (d === '\\') {
      j += 2
      continue
    }
    if (d === close) return { found: true, closeAt: j }
    if (d === otherClose) return { found: false, resume: j + 2 }
    if (d === '(' || d === '[') return { found: false, resume: j }
    j += 2
  }
  return { found: false, resume: source.length }
}

/**
 * 唯一一次从左到右迭代：按顺序给出成对界符槽位（含空式）与相邻文本段。
 * text 段之后由展示层按转义规则解码；echo 段（残式、错配）原文直出；槽位
 * 不做排版语义，由调用方各自决定。
 */
function* scanSegments(source: string): Generator<Segment> {
  let pendingStart = 0
  let i = 0
  while (i < source.length) {
    if (source.charAt(i) !== '\\') {
      i += 1
      continue
    }
    const d = source.charAt(i + 1)
    if (d === '\\') {
      // 成对反斜杠不成开符，整体跳过
      i += 2
      continue
    }
    const kind = openKind(d)
    if (kind === undefined) {
      // 孤立闭符或裸命令不成开符；串尾单根反斜杠只占一位
      i += d === '' ? 1 : 2
      continue
    }
    const body = scanBody(source, i + 2, kind)
    if (i > pendingStart) yield { type: 'text', start: pendingStart, end: i }
    if (body.found) {
      yield {
        type: 'slot',
        kind,
        start: i,
        end: body.closeAt + 2,
        inner: { start: i + 2, end: body.closeAt }
      }
      pendingStart = body.closeAt + 2
    } else {
      // 残式或错配：开符到续扫点整段原文回显，该段内不再找界符
      yield { type: 'echo', start: i, end: body.resume }
      pendingStart = body.resume
    }
    i = pendingStart
  }
  if (source.length > pendingStart) {
    yield { type: 'text', start: pendingStart, end: source.length }
  }
}

/** 文本段展示串：转义界符少一根反斜杠，其余逐字保留。 */
function escapedDisplay(text: string): string {
  let display = ''
  let i = 0
  while (i < text.length) {
    const ch = text.charAt(i)
    if (ch !== '\\') {
      display += ch
      i += 1
      continue
    }
    const d = text.charAt(i + 1)
    if (d !== '\\') {
      display += d === '' ? ch : ch + d
      i += d === '' ? 1 : 2
      continue
    }
    const after = text.charAt(i + 2)
    if (after === '(' || after === ')' || after === '[' || after === ']') {
      display += '\\' + after
      i += 3
    } else {
      display += '\\\\'
      i += 2
    }
  }
  return display
}

/** 按原文顺序切分：text 部分带转义后的展示串，公式部分带原串内串范围。 */
export function splitFormula(source: string): Part[] {
  const parts: Part[] = []
  let runStart = 0
  let display = ''
  for (const seg of scanSegments(source)) {
    if (seg.type === 'slot' && source.slice(seg.inner.start, seg.inner.end).trim() !== '') {
      if (seg.start > runStart) parts.push({ kind: 'text', start: runStart, end: seg.start, display })
      parts.push({ kind: seg.kind, start: seg.start, end: seg.end, inner: seg.inner })
      runStart = seg.end
      display = ''
      continue
    }
    // 文本段解码展示；回显段与空式、空白式原文直出
    display += seg.type === 'text'
      ? escapedDisplay(source.slice(seg.start, seg.end))
      : source.slice(seg.start, seg.end)
  }
  if (runStart < source.length) {
    parts.push({ kind: 'text', start: runStart, end: source.length, display })
  }
  return parts
}

/**
 * 插入范围与已有界符的关系。inside：范围（空选区含两端光标）完全落在内串；
 * conflict：范围跨越或盖住界符字符，或光标落在开、闭符的反斜杠与括号之间；
 * outside：紧邻界符外或与任何界符无关。
 */
export function formulaRelationAt(source: string, range: Span): 'inside' | 'conflict' | 'outside' {
  for (const seg of scanSegments(source)) {
    if (seg.type !== 'slot') continue
    if (range.start < range.end) {
      if (range.end <= seg.start || range.start >= seg.end) continue
      if (range.start >= seg.inner.start && range.end <= seg.inner.end) return 'inside'
      return 'conflict'
    }
    const pos = range.start
    if (pos <= seg.start || pos >= seg.end) continue
    if (pos >= seg.inner.start && pos <= seg.inner.end) return 'inside'
    return 'conflict'
  }
  return 'outside'
}
