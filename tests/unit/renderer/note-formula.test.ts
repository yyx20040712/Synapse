import { describe, expect, it } from 'vitest'
import { splitFormula } from '../../../src/renderer/shared/note-formula'
import {
  fromTextareaSpan,
  insertFormula,
  toTextareaSpan
} from '../../../src/renderer/shared/note-formula-edit'

// [F-FOLDERFLOW-01 RW6.1] 复制取原串，只有普通文字的预览可去掉界符转义。
function inspect(source: string) {
  const parts = splitFormula(source)
  expect(parts.map(p => source.slice(p.start, p.end)).join('')).toBe(source)
  return parts.map(p => p.kind === 'text'
    ? p.display
    : [p.kind, source.slice(p.inner.start, p.inner.end)])
}

describe('D9 笔记公式切分', () => {
  it('行内和独立公式可相邻，数学命令、空格、换行和正文逐字保留', () => {
    const source = String.raw`流量 \(Q=A v\)（\(\mathrm{m^3/s}\)）
\[ Q=\frac{1}{n} A R^{2/3} S^{1/2} \]\(h_0\)。`
    expect(inspect(source)).toEqual([
      '流量 ', ['inline', 'Q=A v'], '（', ['inline', String.raw`\mathrm{m^3/s}`], '）\n',
      ['block', String.raw` Q=\frac{1}{n} A R^{2/3} S^{1/2} `], ['inline', 'h_0'], '。'
    ])
  })

  it('字面界符只在展示时少一根反斜杠，不解释金额、裸命令和普通双反斜杠', () => {
    const source = String.raw`\\(Q=A v\\) 和 \\[Q=A v\\]；费用 $5 与 $10；$x$、\alpha、A\\B。`
    expect(inspect(source).join('')).toBe(String.raw`\(Q=A v\) 和 \[Q=A v\]；费用 $5 与 $10；$x$、\alpha、A\\B。`)
  })

  it('转义闭符不提前截断公式，式内百分号和未知命令由排版步骤判断', () => {
    expect(inspect(String.raw`\(x\\)y\)\[50%+x\]\(50\%+x\)\(\unknown{x}\)\(h_0\)`)).toEqual([
      ['inline', String.raw`x\\)y`], ['block', '50%+x'], ['inline', String.raw`50\%+x`],
      ['inline', String.raw`\unknown{x}`], ['inline', 'h_0']
    ])
  })

  it('空式、孤立闭符与错配不排版，残式遇到新开符不吞下一式', () => {
    const before = String.raw`\(\)\[  \]\)\(a\]b\)\[Q=\frac{A}{`
    const after = String.raw`，末尾 \(未完`
    expect(inspect(before + String.raw`\(h_0\)` + after)).toEqual([before, ['inline', 'h_0'], after])
  })

  it('中文和非基本多文种平面字符后，第二个同式选中内串，整式范围带界符', () => {
    const source = String.raw`水💧\(Q\)\(Q\)`
    const parts = splitFormula(source)
    const p = parts.at(-1)
    expect(p).toEqual({ kind: 'inline', start: 8, end: 13, inner: { start: 10, end: 11 } })
    if (p?.kind !== 'inline') throw Error('缺少第二式')
    expect(source.slice(p.inner.start, p.inner.end)).toBe('Q')
    expect(source.slice(p.start, p.end)).toBe(String.raw`\(Q\)`)
  })

  it('字面界符缩短展示不移动下一式的源码范围', () => {
    const source = String.raw`\\[a\\]\[x\]`
    expect(splitFormula(source).at(-1)).toEqual({
      kind: 'block', start: 7, end: 12, inner: { start: 9, end: 10 }
    })
  })
})

describe('源码和 textarea 的 UTF-16 选区', () => {
  it('式前和式内的 CRLF 分别换算，原始范围和复制内容不归一', () => {
    const source = 'a\r\n水💧\\[\\alpha\r\n+b\\]\rZ'
    const p = splitFormula(source).find(part => part.kind === 'block')
    if (p?.kind !== 'block') throw Error('缺少跨行独立公式')
    expect(p.inner).toEqual({ start: 8, end: 18 })
    expect(source.slice(p.start, p.end)).toBe('\\[\\alpha\r\n+b\\]')
    expect(toTextareaSpan(source, p.inner)).toEqual({ start: 7, end: 16 })
    expect(fromTextareaSpan(source, { start: 7, end: 16 })).toEqual({ start: 8, end: 18 })
  })

  it('连续换行两侧的光标不跨行，单独 CR 与 LF 各占一个位置', () => {
    const source = 'A\r\n\r\nB\rC\nD'
    expect(fromTextareaSpan(source, { start: 2, end: 2 })).toEqual({ start: 3, end: 3 })
    expect(toTextareaSpan(source, { start: 5, end: 10 })).toEqual({ start: 3, end: 8 })
    expect(fromTextareaSpan(source, { start: 3, end: 8 })).toEqual({ start: 5, end: 10 })
  })
})

describe('D9 按源码范围插入', () => {
  it.each([
    ['inline', String.raw`甲\(水💧\)乙`, String.raw`甲\(\)水💧乙`],
    ['block', String.raw`甲\[水💧\]乙`, String.raw`甲\[\]水💧乙`]
  ] as const)('%s 只包住选区，空选区把光标留在界符内', (kind, wrapped, empty) => {
    expect(insertFormula('甲水💧乙', { start: 1, end: 4 }, kind)).toEqual({
      value: wrapped, selection: { start: 3, end: 6 }
    })
    expect(insertFormula('甲水💧乙', { start: 1, end: 1 }, kind)).toEqual({
      value: empty, selection: { start: 3, end: 3 }
    })
  })

  it('普通文字中插分式：选区进分子后填分母，空选区先填分子', () => {
    expect(insertFormula('AB', { start: 0, end: 1 }, 'fraction')).toEqual({
      value: String.raw`\(\frac{A}{}\)B`, selection: { start: 11, end: 11 }
    })
    expect(insertFormula('AB', { start: 1, end: 1 }, 'fraction')).toEqual({
      value: String.raw`A\(\frac{}{}\)B`, selection: { start: 9, end: 9 }
    })
  })

  it('式内插分式仅替换选中部分，表达式末端也不增加第二层界符', () => {
    expect(insertFormula(String.raw`\[PQ\]`, { start: 2, end: 3 }, 'fraction')).toEqual({
      value: String.raw`\[\frac{P}{}Q\]`, selection: { start: 11, end: 11 }
    })
    expect(insertFormula(String.raw`\(PQ\)`, { start: 4, end: 4 }, 'fraction')).toEqual({
      value: String.raw`\(PQ\frac{}{}\)`, selection: { start: 10, end: 10 }
    })
  })

  it('刚插入的空公式可直接填分式，不让预览的空式回显造成嵌套', () => {
    const slot = insertFormula('', { start: 0, end: 0 }, 'block')
    expect(insertFormula(slot.value, slot.selection, 'fraction')).toEqual({
      value: String.raw`\[\frac{}{}\]`, selection: { start: 8, end: 8 }
    })
  })

  it('已有界符内不再包裹，紧邻界符外仍可新增公式', () => {
    const source = String.raw`\(q\)`
    expect(insertFormula(source, { start: 5, end: 5 }, 'inline')).toEqual({
      value: String.raw`\(q\)\(\)`, selection: { start: 7, end: 7 }
    })
    const selection = { start: 2, end: 3 }
    for (const kind of ['inline', 'block'] as const) {
      expect(insertFormula(source, selection, kind)).toEqual({ value: source, selection })
    }
  })

  it('前面已有完整公式时，仍按第二式的内串插入，不再包一层界符', () => {
    const source = String.raw`\(Q\) 与 \[a+b\]`
    const selection = { start: 12, end: 13 }
    expect(insertFormula(source, selection, 'fraction')).toEqual({
      value: String.raw`\(Q\) 与 \[a+\frac{b}{}\]`, selection: { start: 21, end: 21 }
    })
    expect(insertFormula(source, selection, 'inline')).toEqual({ value: source, selection })
  })

  it('光标在界符两个字符之间或选区跨越界符，分式不拆开原公式', () => {
    const source = String.raw`甲\(x\)乙`
    for (const selection of [{ start: 2, end: 2 }, { start: 0, end: 4 }]) {
      expect(insertFormula(source, selection, 'fraction')).toEqual({ value: source, selection })
    }
  })

  it('从控件选中含 CRLF 的正文再插入，保留原始换行并换算结果选区', () => {
    const source = 'A\r\nB\rC\r\n💧'
    const selected = fromTextareaSpan(source, { start: 2, end: 8 })
    const changed = insertFormula(source, selected, 'block')
    expect(changed.value).toBe('A\r\n\\[B\rC\r\n💧\\]')
    expect(changed.selection).toEqual({ start: 5, end: 12 })
    expect(toTextareaSpan(changed.value, changed.selection)).toEqual({ start: 4, end: 10 })
  })
})
