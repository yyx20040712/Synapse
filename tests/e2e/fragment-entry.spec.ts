import { expect, test, type Locator, type Page } from '@playwright/test'
import { createMultiLinePdf } from '../utils/pdf-factory'
import { nodeG, settleFrames } from './helpers/lineage-b5-fixtures'
import { PAPER_A, TITLE_A, closeTab, dirtyDot, noteBody, openNotesPanel, readNoteRow, tabOf } from './helpers/reader-scope-fixture'
import { saveComment, seedGraph } from './helpers/w8-history-fixture'
import {
  annotationsOf, dragSelect, expectFlashSince, highlightSelection, installFlashTrace,
  jumpFromGraph, openByVenue, openJourney, readFlashEvents, seedPdf, setToolbarToggle
} from './helpers/reader-fragment-journey'

const venue = '水流观测记录'
const quote = 'Water discharge'
const after = 'Observation period'
const comment = String.raw`流量 \(Q\) 与另一次 \(Q\)`

async function fixture() {
  const journey = await openJourney(async dir => {
    await seedPdf(dir, PAPER_A, TITLE_A, venue, createMultiLinePdf(['Water station', quote, after]))
    await seedGraph(dir, { nodes: [{ paperId: PAPER_A, title: TITLE_A, year: 2026, month: 1, slot: 0 }], edges: [] })
  })
  const { win } = journey
  try {
    await openByVenue(win, venue, 'Water station')
    await setToolbarToggle(win, '展开或收起目录侧栏', false)
    await setToolbarToggle(win, '展开或收起研究面板', true)
    await openNotesPanel(win, '')
    await dragSelect(win, { line: quote, offset: 0 }, { line: quote, offset: quote.length })
    await highlightSelection(win)
    await saveComment(win, comment, PAPER_A)
    const annotation = (await annotationsOf(win, PAPER_A))[0]!
    expect(annotation).toMatchObject({ quote, comment })
    await installFlashTrace(win)
    return { ...journey, id: annotation.id }
  } catch (e) {
    await journey.app.close()
    throw e
  }
}

async function showGraph(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await nodeG(win, TITLE_A).click()
  await expect(win.getByTestId('lineage-side-fragments').getByText(quote, { exact: true })).toBeVisible()
}

async function checkCursor(win: Page, part: Locator): Promise<void> {
  await part.scrollIntoViewIfNeeded()
  await part.hover()
  await expect(part).not.toHaveCSS('cursor', 'pointer')
  await win.keyboard.down('Control')
  try {
    await expect(part).toHaveCSS('cursor', 'pointer')
  } finally {
    await win.keyboard.up('Control')
  }
  await expect(part).not.toHaveCSS('cursor', 'pointer')
}

async function expectSecond(body: Locator, source: string): Promise<void> {
  await expect(body).toBeFocused()
  await expect(body).toHaveValue(source)
  const start = source.lastIndexOf('Q')
  await expect.poll(() => body.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]))
    .toEqual([start, start + 1])
}

test('RW6.4 图侧总评：关篇后点第二个同式，打开原篇和笔记页签，首读后只选该式', async () => {
  const { app, win, userData } = await fixture()
  try {
    const text = String.raw`总评 \(Q\) 与 \[Q\]`
    const body = noteBody(win)
    await body.fill(text)
    await body.press('Control+s')
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
    await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd).toBe(text)
    await setToolbarToggle(win, '展开或收起研究面板', false)
    await closeTab(win, TITLE_A)
    await expect(tabOf(win, TITLE_A)).toHaveCount(0)
    await showGraph(win)
    const math = win.getByTestId('lineage-side-manual-note').locator('.note-formula-math .katex-html')
    await expect(math).toHaveCount(2)
    await math.nth(1).click()
    await expectSecond(body, text)
    expect(await readFlashEvents(win)).toEqual([])
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

for (const surface of ['阅读器', '图侧']) {
  test(`RW6.4 ${surface}：普通单击、Enter 和空格均从第二式进入原标注编辑器，一次定位且不改稿`, async () => {
    const { app, win, id } = await fixture()
    try {
      const graph = surface === '图侧'
      const editor = win.getByTestId('annotation-editor')
      const body = editor.getByRole('textbox', { name: '批注内容' })
      const actions = ['click', 'Enter', 'Space']
      for (const [i, action] of actions.entries()) {
        if (graph) await showGraph(win)
        const row = win.getByTestId(graph ? 'lineage-side-fragments' : 'fragment-list').locator(`[data-fragment-id="${id}"]`)
        const formula = row.getByRole('button', { name: String.raw`编辑公式：\(Q\)` })
        await expect(formula).toHaveCount(2)
        if (action === 'click') await formula.nth(1).click()
        else await formula.nth(1).press(action)
        await expectSecond(body, comment)
        await expect(editor.getByText(quote, { exact: true })).toBeVisible()
        await expectFlashSince(win, i, { id, page: '1', first: true }, { text: quote, after })
        await body.press('Escape')
        await expect(editor).toHaveCount(0)
        await expect(win.locator('.locate-flash')).toHaveCount(0)
      }
      expect((await annotationsOf(win, PAPER_A))[0]).toMatchObject({ id, quote, comment })
    } finally {
      await app.close()
    }
  })

  test(`UI04 ${surface}：条目普通点击不跳，按住 Ctrl 手形提示，点公式只定位，条目 Enter 回到相同原文`, async () => {
    const { app, win, id } = await fixture()
    try {
      const graph = surface === '图侧'
      if (graph) await showGraph(win)
      const row = win.getByTestId(graph ? 'lineage-side-fragments' : 'fragment-list').locator(`[data-fragment-id="${id}"]`)
      const link = row.getByText(quote, { exact: true })
      await checkCursor(win, link)
      await link.dblclick()
      await settleFrames(win)
      await expect(link).toBeVisible()
      expect(await readFlashEvents(win)).toEqual([])
      const formula = row.locator('.note-formula-math .katex-html').nth(1)
      await expect(formula).toHaveText('Q')
      await checkCursor(win, formula)
      await formula.click({ modifiers: ['Control'] })
      const target = { id, page: '1', first: true }
      await expectFlashSince(win, 0, target, { text: quote, after })
      await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
      await expect(win.locator('.locate-flash')).toHaveCount(0)
      if (graph) await showGraph(win)
      const button = row.getByRole('button').filter({ hasText: quote })
      await button.press('Space')
      await settleFrames(win)
      await expect(link).toBeVisible()
      expect(await readFlashEvents(win)).toEqual([target])
      await button.press('Enter')
      await expectFlashSince(win, 1, target, { text: quote, after })
      await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
    } finally {
      await app.close()
    }
  })
}

test('UI04 图侧单字：Ctrl＋左键回查重复变量中实际标注的第二个 Q', async () => {
  const line = 'Q/A = Q/B'
  const offset = line.lastIndexOf('Q')
  const { app, win } = await openJourney(async dir => {
    await seedPdf(dir, PAPER_A, TITLE_A, venue, createMultiLinePdf(['Water station', line, after]))
    await seedGraph(dir, { nodes: [{ paperId: PAPER_A, title: TITLE_A, year: 2026, month: 1, slot: 0 }], edges: [] })
  })
  try {
    await openByVenue(win, venue, 'Water station')
    await dragSelect(win, { line, offset }, { line, offset: offset + 1 })
    await highlightSelection(win)
    await expect.poll(async () => (await annotationsOf(win, PAPER_A)).length).toBe(1)
    const saved = (await annotationsOf(win, PAPER_A))[0]!
    expect(saved.quote).toBe('Q')
    expect(saved.prefix.endsWith(line.slice(0, offset))).toBe(true)
    expect(saved.suffix.startsWith('/B')).toBe(true)
    await installFlashTrace(win)
    const mark = await jumpFromGraph(win, { title: TITLE_A, id: saved.id, quote: 'Q', pageLabel: 'p.1', readyText: line })
    await expectFlashSince(win, mark, { id: saved.id, page: '1', first: true }, { text: line, after })
    await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
