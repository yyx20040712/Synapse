import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import postcss from 'postcss'
import { describe, expect, it } from 'vitest'

// UI01 按用途核对声明。解析规则而非搜字串，注释里的旧值和相邻选择器不能代替目标。
function sheet(path: string) {
  const css = postcss.parse(readFileSync(join('src/renderer', path), 'utf8'))
  return (selector: string) => {
    const props: Record<string, string> = {}
    css.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return
      rule.walkDecls((decl) => { props[decl.prop] = decl.value })
    })
    return props
  }
}

const root = sheet('shared/theme.css')(':root')
const library = sheet('features/library/library.css')
const graph = sheet('shared/theme-lineage.css')
const shell = sheet('shared/theme-shell.css')

describe('UI01 界面与画布共用常规字，说明性内容不随按钮升档', () => {
  it('导航操作是按钮档，文献题名和说明是正文档；所有档位均为常规字重', () => {
    expect(root).toMatchObject({ '--fs-body': '12px', '--fs-button': '13px', '--fw-regular': '400' })
    expect(shell('.rail-item .lb')).toMatchObject({ 'font-size': 'var(--fs-button)', 'font-weight': 'var(--fw-regular)' })
    expect(library('.lib-r-title')).toMatchObject({ 'font-size': 'var(--fs-body)', 'font-weight': 'var(--fw-regular)' })
    expect(library('.lib-r-sub')).toMatchObject({ 'font-size': 'var(--fs-body)', color: 'var(--dim)' })
    expect(shell('.wordmark')['font-size']).toBe('var(--fs-body)')
    expect(library('.lib-dr-v')['font-size']).toBe('var(--fs-body)')
  })

  it('中英文和数字走界面无衬线字体；字标仍用衬线体', () => {
    const stack = root['--font-ui']
    for (const font of ['Segoe UI', 'Microsoft YaHei UI', 'Noto Sans CJK SC', 'PingFang SC', 'system-ui', 'sans-serif']) {
      expect(stack).toContain(font)
    }
    expect(shell('.wordmark')['font-family']).toBe('var(--serif)')
    for (const selector of ['.lib-r-id', '.lib-r-year', '.lib-r-cite']) {
      expect(library(selector)['font-family']).toBe('inherit')
    }
    expect(library('.lib-r-id')['font-size']).toBe('var(--fs-body)')
    expect(library('.lib-r-year')).toMatchObject({ 'font-size': 'var(--fs-body)', 'font-variant-numeric': 'tabular-nums' })
  })

  it('混装多种中文字体时先选本平台字体，画布使用同一字族', () => {
    const theme = sheet('shared/theme.css')
    const windows = root['--font-ui'] ?? ''
    expect(windows.indexOf('Microsoft YaHei UI')).toBeLessThan(windows.indexOf('Noto Sans CJK SC'))
    expect(theme(":root[data-font-platform^='Linux']")['--font-ui'] ?? '').toMatch(/Source Han Sans SC.*Noto Sans CJK SC.*sans-serif/)
    expect(theme(":root[data-font-platform^='Mac']")['--font-ui'] ?? '').toMatch(/PingFang SC.*sans-serif/)
    expect(graph('.timeline')['font-family']).toBe('var(--font-ui)')
  })

  it('详情栏的文献题名与列表同为 正文档和常规字重，引用数仍有专属强调色', () => {
    expect(library('.lib-dr-title')).toMatchObject({ 'font-size': 'var(--fs-body)', 'font-weight': 'var(--fw-regular)' })
    expect(library('.lib-dr-v.acc').color).toBe('var(--accent)')
  })

  it('年月、落槽提示和悬浮笔记不另设字号', () => {
    expect(graph('.tl-year-num')['font-size']).toBe('var(--fs-body)')
    expect(graph('.tl-year-meta')).toMatchObject({
      'font-family': 'inherit', 'font-size': 'var(--fs-body)', color: 'var(--faint)'
    })
    expect(graph('.month-tag')['font-size']).toBe('var(--fs-body)')
    expect(sheet('shared/theme-lineage-notes.css')('.tl-note')['font-size']).toBe('var(--fs-body)')
    expect(sheet('shared/theme-lineage-drag.css')('.drag-slot')['font-size']).toBe('var(--fs-body)')
  })
})

describe('集中视检：操作和状态不靠加粗区分', () => {
  const reader = sheet('shared/theme-reader.css')
  const card = sheet('shared/theme-lineage-card.css')

  it('常用文字按钮比正文大一档，页签用常规字重', () => {
    const controls = [library('.lib-sort'), sheet('features/library/library-explorer.css')('.lib-ibar-main button'),
      reader('.rdr-tool-btn-text'), graph('.lg-btn'), card('.s-jump')]
    for (const control of controls) {
      expect.soft(control['font-size']).toBe('var(--fs-button)')
      expect.soft(control['font-weight']).toBe('var(--fw-regular)')
    }
    expect.soft(reader('.rdr-tab')['font-weight']).toBe('var(--fw-regular)')
  })

  it('卡片题名常规字、两行截断；期刊和编号用深灰，三层同档且编号数字对齐', () => {
    expect.soft(card('.c-title')).toMatchObject({
      'font-size': 'var(--fs-body)', 'font-weight': 'var(--fw-regular)', '-webkit-line-clamp': '2', overflow: 'hidden'
    })
    expect.soft(card('.c-venue')).toMatchObject({ 'font-size': 'var(--fs-body)', color: 'var(--dim)', 'text-overflow': 'ellipsis' })
    expect.soft(card('.c-no')).toMatchObject({ 'font-family': 'inherit', 'font-variant-numeric': 'tabular-nums', 'font-size': 'var(--fs-body)', color: 'var(--dim)' })
  })

  it('聚焦角标不参与排版或拦截指针，普通选中不带角标', () => {
    const nav = sheet('shared/theme-lineage-nav.css')
    expect(nav('.tl-card.focused::after')).toMatchObject({
      position: 'absolute', 'pointer-events': 'none', background: 'var(--accent)', content: "''"
    })
    expect(nav('.tl-card.sel::after').content).toBeUndefined()
  })
})

describe('UI01 文字和状态色分开', () => {
  it('R21 标签灰点取深灰，不占用警告色', () => {
    expect(sheet('shared/theme-reader.css')('.rdr-dirty-dot').background).toBe('var(--dim)')
  })

  it('选中文字使用主题墨色，图标、焦点和选中底保留各自的强调色', () => {
    expect(shell('.rail-item.active')).toMatchObject({ color: 'var(--ink)', background: 'var(--accent-soft)' })
    expect(shell('.rail-item.active svg').color).toBe('var(--accent)')
    expect(shell('.rail-item:focus-visible').outline).toContain('var(--accent)')
    const folder = sheet('features/library/library-explorer.css')
    expect(folder('.lib-fn-row.sel .lib-fn-nm').color).toBe('var(--ink)')
    expect(folder('.lib-fn-row.sel svg').stroke).toBe('var(--accent)')
    expect(sheet('features/workspaces/workspace.css')('.ws-tree-topic.on:not(:disabled)')).toMatchObject({
      background: 'var(--accent-soft)', color: 'var(--ink)'
    })
    expect(sheet('app/workspace-bar.css')('.workspace-folder-state').color).toBe('var(--ink)')
  })

  it('文献库表头和筛选钮：保留间距、状态底和边框，不用浅字或绿色选中文字', () => {
    expect(library('.lib-cols')).toMatchObject({ gap: '14px', 'letter-spacing': '1.5px', color: 'var(--dim)' })
    expect(library('.lib-sort-on')).toMatchObject({ 'border-color': 'var(--accent)', color: 'var(--ink)' })
    expect(sheet('features/tags/tag-dropdown.css')('.lib-dd-btn-on')).toMatchObject({
      'border-color': 'var(--accent)', background: 'var(--accent-soft)', color: 'var(--ink)', 'font-weight': 'var(--fw-regular)'
    })
  })

  it('图页普通按钮保留面板底与描边，区分操作文字、纯图标和选中图标', () => {
    expect(graph('.lg-btn.ghost')).toMatchObject({
      background: 'var(--panel)', color: 'var(--ink)', border: '1px solid var(--line)', 'box-shadow': 'none'
    })
    expect(graph('.lg-btn.ghost.syn-icon-btn').color).toBe('var(--dim)')
    expect(sheet('shared/theme-lineage-tools.css')('.lg-btn.ghost.on').color).toBe('var(--accent)')
  })

  it('阅读器检索计数、图页的展开项与设置导航保留层级和选中反馈', () => {
    expect(sheet('shared/theme-reader.css')('.rdr-search-count')).toMatchObject({
      color: 'var(--dim)', 'font-family': 'inherit', 'font-variant-numeric': 'tabular-nums'
    })
    expect(graph('.pop h4')).toMatchObject({ 'letter-spacing': '2px', color: 'var(--ink)' })
    expect(graph('.pop .foot-note').color).toBe('var(--dim)')
    expect(graph('.acc-head.on')).toMatchObject({ background: 'var(--accent-soft)', color: 'var(--ink)' })
    expect(sheet('features/settings/settings.css')('.settings-nav-item.active')).toMatchObject({
      background: 'var(--accent-soft)', color: 'var(--ink)'
    })
  })
})
