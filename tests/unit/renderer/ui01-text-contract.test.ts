import { readFileSync, readdirSync } from 'node:fs'
import { join, sep } from 'node:path'
import postcss from 'postcss'
import { expect, it } from 'vitest'

// UI01：检查应用自身的样式；PDF.js 根据 PDF 原文生成的字体不在这个目录中。
const root = 'src/renderer'
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
const css = files.filter((file) => file.endsWith('.css')).map((file) => ({
  file: file.replaceAll(sep, '/'), sheet: postcss.parse(readFileSync(join(root, file), 'utf8'))
}))

it('UI01 正文与按钮只取公共两档，所有状态为常规字，字标之外不另设字族', () => {
  const tokens: string[] = []
  const unexpected: string[] = []
  for (const { file, sheet } of css) {
    sheet.walkDecls(({ prop, value, parent }) => {
      const selector = parent?.type === 'rule' ? parent.selector : ''
      if (/^--(?:fs-|fw-)/.test(prop)) tokens.push(`${file} ${selector} ${prop}: ${value}`)
      if (prop === 'font-size' && ['inherit', 'var(--fs-body)', 'var(--fs-button)'].includes(value)) return
      if (prop === 'font-weight' && ['inherit', 'var(--fw-regular)'].includes(value)) return
      if (prop === 'font-family' && (['inherit', 'var(--font-ui)'].includes(value) ||
          (selector === '.wordmark' && value === 'var(--serif)'))) return
      if (prop === 'font' && value === 'inherit') return
      if (/^(?:font(?:-size|-family|-weight)?|text-shadow|-webkit-text-stroke(?:-width)?)$/.test(prop)) {
        unexpected.push(`${file} ${selector} ${prop}: ${value}`)
      }
    })
  }
  expect.soft(tokens.sort()).toEqual([
    'shared/theme.css :root --fs-body: 12px',
    'shared/theme.css :root --fs-button: 13px',
    'shared/theme.css :root --fw-regular: 400'
  ])
  expect(unexpected).toEqual([])
})

it('UI01 组件及菜单常量不另行指定字重、字族、额外字号或伪粗体', () => {
  const unexpected: string[] = []
  for (const file of files.filter((path) => /\.(tsx|ts)$/.test(path))) {
    const source = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const line of source.split('\n')) {
      if (line.trimStart().startsWith('//')) continue
      if (/\bfont-(?:medium|semibold|bold|extrabold|black|mono|serif|\[)|\btext-(?:micro|caption|base|lg|\d*xl)\b|\btext-\[\d|\b(?:fontWeight|fontSize|textShadow|WebkitTextStroke)\s*:/.test(line)) {
        unexpected.push(`${file}: ${line.trim().slice(0, 100)}`)
      }
    }
  }
  expect(unexpected).toEqual([])
})
