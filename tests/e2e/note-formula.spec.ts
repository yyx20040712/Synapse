import { expect, test, type Locator, type Page } from '@playwright/test'
import { join } from 'node:path'
import {
  PAPER_A, PAPER_B, PDF_TEXT_A, PDF_TEXT_B, TITLE_A, TITLE_B,
  clickTab, closeScopeCase, closeTab, dirtyDot, noteBody, openFromLibrary,
  openNotesPanel, openScopeCase, readNoteRow
} from './helpers/reader-scope-fixture'
import { createMultiLinePdf } from '../utils/pdf-factory'
import {
  annotationsOf, dragSelect, expectClipboard, expectFlashSince, highlightSelection, installFlashTrace,
  openByVenue, openJourney, openNoteEditor, plantClipboardSentinel, rectOf, seedPdf, setToolbarToggle
} from './helpers/reader-fragment-journey'
import { expectNoteSaved } from './helpers/save-feedback'
import { formulaClipboardText } from './helpers/formula-clipboard'
import {
  installTopicGate, releaseTopicGate, topicGateSnapshot, topicGateTrace, waitForTopicGateEvent
} from './helpers/topic-submit-gate'

async function shot(win: Page, name: string): Promise<void> {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `formula-${name}.png`) })
}

function selection(body: Locator): Promise<number[]> {
  return body.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])
}

test('RW6.3 总评：窄栏两主题三档缩放下长式可读到首尾，横滚不进入编辑', async () => {
  const { app, win } = await openScopeCase()
  try {
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    const panel = await openNotesPanel(win, '')
    const button = (name: string) => win.getByRole('button', { name, exact: true })
    const source = `长式\\[X=${'q_1+'.repeat(32)}Y\\]尾注`
    const body = noteBody(win)
    await body.fill(source)
    await body.blur()
    await expectNoteSaved(panel)
    for (const theme of ['light', 'sepia']) {
      for (const [scale, label] of [[100, '小'], [110, '中'], [125, '大']] as const) {
        await button('设置').click()
        await button('外观').click()
        if (theme === 'sepia' && scale === 100) {
          await win.locator('.settings-theme-card', { hasText: '护眼模式' }).click()
          await button('保存设置').click()
        }
        await button(`${label} ${scale}%`).click()
        await expect(win.locator('html')).toHaveAttribute('data-theme', theme)
        await expect(win.locator('.app-content-row')).toHaveCSS('zoom', String(scale / 100))
        await button('阅读器').click()
        await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
        const scroller = panel.locator('.note-formula-scroll')
        const glyphs = scroller.locator('.note-formula-math .katex-html')
        await expect(glyphs).toContainText('X')
        await expect(glyphs).toContainText('Y')
        await expect(panel.locator('.note-formula-preview')).toContainText('尾注')
        await expect(panel.locator('.note-formula-preview')).toHaveCSS('font-weight', '400')
        await scroller.evaluate(el => { el.scrollLeft = 0 })
        await expect(glyphs.getByText('X', { exact: true })).toBeInViewport()
        await scroller.hover()
        await win.mouse.wheel(5000, 0)
        await expect(glyphs.getByText('Y', { exact: true })).toBeInViewport()
        expect(await scroller.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
        await expect(panel.getByRole('textbox', { name: '笔记正文', exact: true })).toHaveCount(0)
        await expect(glyphs).toBeVisible()
        await shot(win, `paper-${theme}-${scale}`)
      }
    }
  } finally {
    await closeScopeCase(app)
  }
})

const expression = String.raw`\frac{Q_1}{A}`
const inline = `\\(${expression}\\)`
const note = `流速 ${inline} 与 ${inline}\n金额 $5，转义 \\\\(Q\\\\)；残式 \\(x\n\\[v=Q/A\\]`

test('RW6.3 总评：粘贴、点第二个同式、三种复制、改分母撤销和保存重开', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await installTopicGate(app)
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    const panel = await openNotesPanel(win, '')
    const body = noteBody(win)
    await expect(panel.getByRole('group', { name: '公式工具' })).toHaveCount(0)
    await body.click()
    await win.evaluate(text => navigator.clipboard.writeText(text), note)
    await body.press('ControlOrMeta+v')
    await expect(body).toHaveValue(note)
    await body.blur()
    await expectNoteSaved(panel)
    expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(note)
    const preview = panel.locator('.note-formula-preview')
    const formulas = preview.locator('.note-formula-math .katex-html')
    await expect(formulas).toHaveCount(3)
    await expect(formulas.nth(1)).toContainText('Q')
    await expect(formulas.nth(1)).toContainText('A')
    await expect(formulas.last()).toContainText('v')
    await expect(preview).toContainText('金额 $5，转义 \\(Q\\)；残式 \\(x')
    await shot(win, 'paper-preview')

    await panel.getByRole('button', { name: `编辑公式：${inline}`, exact: true }).nth(1).click()
    await expect(body).toBeFocused()
    const start = note.lastIndexOf(expression)
    expect(await selection(body)).toEqual([start, start + expression.length])
    await plantClipboardSentinel(app)
    await body.press('ControlOrMeta+c')
    await expectClipboard(app, expression)
    await panel.getByRole('button', { name: '复制公式' }).click()
    await expectClipboard(app, inline)
    await panel.getByRole('button', { name: '复制全文' }).click()
    await expectClipboard(app, formulaClipboardText(note))
    await expect(body).toBeFocused()
    expect((await topicGateSnapshot(app)).p.map(([, command]) => command)).toEqual(['paper-note-save'])
    await body.press('ArrowRight')
    await body.press('ArrowLeft')
    await body.press('Shift+ArrowLeft')
    await win.keyboard.type('B')
    await expect(body).toHaveValue(note.slice(0, start) + note.slice(start).replace('{A}', '{B}'))
    await body.press('Control+z')
    await expect(body).toHaveValue(note)
    await body.press('Control+s')
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
    await closeTab(win, TITLE_A)
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    await expect(formulas).toHaveCount(3)
    await expect(formulas.nth(1)).toContainText('A')
    expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(note)
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)

    // 在另一篇真实空白正文中粘回，区分选区、两类带界符的整式和全文。
    await openFromLibrary(win, TITLE_B, PDF_TEXT_B)
    await openNotesPanel(win, '')
    for (const [index, action, expected] of [
      [1, '选区', expression], [1, '复制公式', inline], [2, '复制公式', '\\[v=Q/A\\]'], [0, '复制全文', note]
    ] as const) {
      await test.step(`从甲篇${action}（第 ${index + 1} 式）`, async () => {
        await clickTab(win, TITLE_A)
        await panel.getByRole('button', { name: /^编辑公式：/ }).nth(index).click()
      })
      await plantClipboardSentinel(app)
      if (action === '选区') await body.press('ControlOrMeta+c')
      else await panel.getByRole('button', { name: action }).click()
      await expectClipboard(app, action === '复制全文' ? formulaClipboardText(expected) : expected)
      await clickTab(win, TITLE_B)
      await expect(body).toHaveValue('')
      await body.press('ControlOrMeta+v')
      await expect(body).toHaveValue(expected)
      // 核对实际写入的原文再清空。缺行且未保存就清空的无变化结算另见 F-FOLDERFLOW-01。
      await body.press('Control+s')
      await expectNoteSaved(panel)
      expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe(expected)
      await body.press('ControlOrMeta+a')
      await body.press('Backspace')
      await expect(body).toHaveValue('')
    }
    expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(note)
  } finally {
    await closeScopeCase(app)
  }
})

test('RW6.3 总评：插入和切篇各交回原篇，迟到的甲回执不移动乙的光标', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await installTopicGate(app, { holdReplyOps: ['paper-note-save'] })
    await openFromLibrary(win, TITLE_B, PDF_TEXT_B)
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    const panel = await openNotesPanel(win, '')
    const body = noteBody(win)
    await body.click()
    await win.keyboard.type('Q')
    await body.press('ControlOrMeta+a')
    await panel.getByRole('button', { name: '插入分式' }).click({ timeout: 5000 })
    await expect(body).toBeFocused()
    await win.keyboard.type('A')
    const first = String.raw`\(\frac{Q}{A}\)`
    await expect(body).toHaveValue(first)
    await clickTab(win, TITLE_B)
    const held = await waitForTopicGateEvent(app, 'hold-reply', 'paper-note-save')
    expect(held.paper).toBe(PAPER_A)
    expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(first)
    await openNotesPanel(win, '')
    await body.click()
    await body.press('Tab')
    const insert = panel.getByRole('button', { name: '插入行内公式' })
    await expect(insert).toBeFocused()
    // 阅读器将未消费的空格解释为向下翻屏，按钮须先保留原生激活。
    await insert.press('Space')
    await expect(body).toBeFocused()
    await win.keyboard.type('BC')
    await body.press('ArrowLeft')
    await shot(win, 'paper-edit')
    await releaseTopicGate(app, 'reply:paper-note-save')
    await expect.poll(async () => (await topicGateTrace(app)).some(e =>
      e.ch === 'submit' && e.where === 'return' && e.id === held.id && e.gen === held.gen)).toBe(true)
    await expect(body).toHaveValue('\\(BC\\)')
    await expect(body).toBeFocused()
    expect(await selection(body)).toEqual([3, 3])
    await body.press('Control+s')
    await expectNoteSaved(panel)
    expect((await readNoteRow(userData, PAPER_B))?.contentMd).toBe('\\(BC\\)')
    const writes = (await topicGateTrace(app)).filter(e => e.where === 'result' &&
      e.op === 'paper-note-save' && e.status === 'committed')
    expect(writes.map(e => e.paper)).toEqual([PAPER_A, PAPER_B])
    await clickTab(win, TITLE_A)
    await expect(panel.locator('.note-formula-math .katex-html')).toContainText('Q')
  } finally {
    await closeScopeCase(app)
  }
})

test('RW6.3 片段：真实标注中插入分式、复制批注不带引文，退出后只排批注，再开保留原文', async () => {
  const quote = String.raw`Pump flow \(Q\) was measured`
  const venue = '片段公式期刊'
  const { app, win } = await openJourney(dir => seedPdf(dir, PAPER_A, '流量记录', venue,
    createMultiLinePdf(['Pump station', quote, 'Sampling period'])))
  try {
    await openByVenue(win, venue, 'Pump station')
    await setToolbarToggle(win, '展开或收起目录侧栏', false)
    await setToolbarToggle(win, '展开或收起研究面板', true)
    const panel = await openNotesPanel(win, '')
    await dragSelect(win, { line: quote, offset: 0 }, { line: quote, offset: quote.length })
    await highlightSelection(win)
    await expect.poll(async () => (await annotationsOf(win, PAPER_A)).length).toBe(1)
    const origin = (await annotationsOf(win, PAPER_A))[0]!
    expect(origin.quote).toBe(quote)
    const block = rectOf(win, origin.id)
    const editor = await openNoteEditor(win, block)
    const body = editor.getByRole('textbox', { name: '批注内容' })
    await expect(body).toBeFocused()
    await win.keyboard.type('流速 Q')
    await body.press('Shift+ArrowLeft')
    await editor.getByRole('button', { name: '插入分式' }).click({ timeout: 5000 })
    await expect(body).toBeFocused()
    await win.keyboard.type('A')
    const fraction = String.raw`\(\frac{Q}{A}\)`
    const comment = `流速 ${fraction}`
    await expect(body).toHaveValue(comment)
    await editor.getByRole('button', { name: '复制公式' }).click()
    await expectClipboard(app, fraction)
    await editor.getByRole('button', { name: '复制全文' }).click()
    await expectClipboard(app, comment)
    await expect(editor.getByText(quote, { exact: true })).toBeVisible()
    await shot(win, 'annotation-edit')
    await body.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect.poll(async () => (await annotationsOf(win, PAPER_A))[0]?.comment).toBe(comment)
    expect((await annotationsOf(win, PAPER_A))[0]).toEqual({ ...origin, comment })
    const row = panel.locator(`[data-fragment-id="${origin.id}"]`)
    await expect(row.getByText(quote, { exact: true })).toBeVisible()
    const math = row.locator('.note-formula-math .katex-html')
    await expect(math).toHaveCount(1)
    await expect(math).toContainText('Q')
    await expect(math).toContainText('A')
    await shot(win, 'annotation-preview')
    await installFlashTrace(win)
    await math.click({ modifiers: ['Control'] })
    await expectFlashSince(win, 0, { id: origin.id, page: '1', first: true }, { text: quote, after: 'Sampling period' })
    await expect(editor).toHaveCount(0)
    await block.click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '复制引文' }).click()
    await expectClipboard(app, quote)
    await openNoteEditor(win, block)
    await expect(body).toHaveValue(comment)
    await body.press('Escape')
    await expect(editor).toHaveCount(0)
  } finally {
    await app.close()
  }
})
