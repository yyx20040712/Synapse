// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderFormula } from '../../src/renderer/shared/note-formula-render'

// [F-FOLDERFLOW-01 RW6.2] 拒绝返回的是整式失败，不能把删去命令的半成品交给预览。
describe('D9 单式离线排版边界', () => {
  it('只在脱离文档的节点中生成数学字形和 MathML，保留百分号之后的内容', () => {
    const node = renderFormula(String.raw`50\%+x`, false)
    expect(node?.isConnected).toBe(false)
    expect(node?.querySelector('.katex-html')?.textContent).toBe('50%+x')
    expect(node?.querySelector('math annotation')?.textContent).toBe(String.raw`50\%+x`)
  })

  it('首版命令可组合；分式、根号、求和、积分、上下标和直立体单位实际排版', () => {
    const formula = renderFormula(String.raw`\frac{\alpha_i^2}{\sqrt{1+\beta^2}}\leq\sum_{j=1}^n x_j^2`, true)
    expect(formula?.querySelectorAll('.katex-display math mfrac msqrt').length).toBe(1)
    expect(formula?.querySelector('math')?.textContent).toContain('∑')
    const integral = renderFormula(String.raw`\int_0^1 \sin x\,\mathrm{d}x`, false)
    expect(integral?.querySelector('math')?.textContent).toContain('∫')
    expect(renderFormula(String.raw`\mathrm{m^3/s}`, false)?.querySelectorAll('msup').length).toBe(1)
    expect(renderFormula(String.raw`x\_1`, false)?.querySelector('.katex-html')?.textContent).toBe('x_1')
    expect(renderFormula('x_1', false)?.querySelectorAll('msub').length).toBe(1)
  })

  it('分隔命令的空分组照常排版，前置上下标的空基底不当作空参数', () => {
    expect(renderFormula(String.raw`\alpha{}x`, false)?.querySelector('.katex-html')?.textContent).toBe('αx')
    expect(renderFormula(String.raw`\sin{}x`, false)?.querySelector('.katex-html')?.textContent).toBe('sinx')
    expect(renderFormula(String.raw`\frac{\alpha{}x}{b}`, false)?.querySelector('math mfrac')?.textContent).toBe('αxb')
    expect(renderFormula(String.raw`\sqrt{\alpha{}x}`, false)?.querySelector('math msqrt')?.textContent).toBe('αx')
    const prefix = renderFormula(String.raw`{}_{1}Q`, false)
    expect(prefix?.querySelector('math msub')?.textContent).toBe('1')
    expect(prefix?.querySelector('.katex-html')?.textContent).toContain('Q')
  })

  it.each([
    ['未转义百分号', '50%+x'],
    ['跨行注释', 'a%+x\n+b'],
    ['前缀相同的其他命令', String.raw`\sinister{x}`],
    ['外链', String.raw`\href{https://example.invalid}{x}`],
    ['外部资源', String.raw`\includegraphics{a}`],
    ['HTML', String.raw`\htmlClass{hidden}{x}`],
    ['局部样式', String.raw`\color{red}x`],
    ['改写字号', String.raw`\Huge x`],
    ['带尺寸的间距', String.raw`a\hspace{99em}b`],
    ['语法错误', String.raw`\frac{a}{b`],
    ['已填分子但分母留空', String.raw`\frac{a}{}`],
    ['分子分母都留空', String.raw`\frac{}{}`],
    ['根号内容留空', String.raw`\sqrt{}`],
    ['带次数根号被开方数留空', String.raw`\sqrt[3]{}`],
    ['分母根号内容留空', String.raw`\frac{a}{\sqrt{}}`],
    ['下标留空', String.raw`x_{}`],
    ['求和下限留空', String.raw`\sum_{}^n`],
    ['整式只含空分组', '{}'],
    ['分组嵌套超限', '{'.repeat(33) + 'x' + '}'.repeat(33)],
    ['单式工作量超限', 'x+'.repeat(4096) + 'y']
  ])('拒绝%s，不发布任何部分结果', (_, expression) => {
    expect(renderFormula(expression, false) === null).toBe(true)
  })

  it('合法分组到边界仍可排版，转义花括号不计入深度', () => {
    const expression = '{'.repeat(32) + String.raw`\{x\}` + '}'.repeat(32)
    expect(renderFormula(expression, false)?.querySelector('.katex-html')?.textContent).toBe('{x}')
  })

  it('拒绝自定义及重定义宏；下一篇不能调用上篇的宏或得到被改写的字形', () => {
    const alpha = () => renderFormula(String.raw`\alpha`, false)?.querySelector('.katex-html')?.textContent
    expect(alpha()).toBe('α')
    expect(renderFormula(String.raw`\gdef\foo{x}\foo`, false) === null).toBe(true)
    expect(renderFormula(String.raw`\def\alpha{z}\alpha`, false) === null).toBe(true)
    expect(renderFormula(String.raw`\foo`, false) === null).toBe(true)
    expect(alpha()).toBe('α')
  })
})
