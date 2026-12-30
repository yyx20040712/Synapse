import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { createMultiLinePdf } from '../utils/pdf-factory'
import { seedAnnotation } from './e2e-env'
import { nodeG, settleFrames } from './helpers/lineage-b5-fixtures'
import { openNotesPanel, PAPER_A, TITLE_A } from './helpers/reader-scope-fixture'
import { annotationsOf, installFlashTrace, openByVenue, openJourney, readFlashEvents, seedPdf, setToolbarToggle } from './helpers/reader-fragment-journey'
import { seedGraph } from './helpers/w8-history-fixture'
import { readTopicStack } from './helpers/w11-t-history-controls'

const venue = '河道观测'
const lines = ['Water discharge at the lower station ', 'increases during the rainy season.']
const quote = lines.join('')
const short = 'Observation record: ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const comment = '对比上游站同期流量。'

async function fixture() {
  return openJourney(async dir => {
    await seedPdf(dir, PAPER_A, TITLE_A, venue, createMultiLinePdf([...lines, short]))
    for (const [id, text, start] of [['long', quote, 0], ['short', short, quote.length]] as const) {
      await seedAnnotation(dir, {
        id, paperId: PAPER_A, page: 0, kind: 'highlight', color: 'yellow', comment,
        quoteText: text, prefixText: '', suffixText: '', startOffset: start, endOffset: start + text.length
      })
    }
    await seedGraph(dir, { nodes: [{ paperId: PAPER_A, title: TITLE_A, year: 2026, month: 1, slot: 0 }], edges: [] })
  })
}

async function readable(row: Locator, text: string) {
  const part = row.getByText(text, { exact: true })
  await expect(part).toBeVisible()
  expect(await part.textContent()).toBe(text)
  expect(await part.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
}

async function record(win: Page, name: string) {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `quote-${name}.png`) })
}

for (const graph of [false, true]) {
  const surface = graph ? '图侧' : '阅读器'
  test(`UI04 ${surface}：长引文展开与收起只影响本条，短引文可读，开合不回查也不写历史`, async () => {
    const { app, win } = await fixture()
    try {
      await openByVenue(win, venue, lines[1]!)
      if (graph) {
        await win.getByRole('button', { name: '脉络', exact: true }).click()
        await nodeG(win, TITLE_A).click()
      } else {
        await setToolbarToggle(win, '展开或收起目录侧栏', false)
        await setToolbarToggle(win, '展开或收起研究面板', true)
        await openNotesPanel(win, '')
      }
      const list = win.getByTestId(graph ? 'lineage-side-fragments' : 'fragment-list')
      const row = list.locator('[data-fragment-id="long"]')
      const other = list.locator('[data-fragment-id="short"]')
      const expand = row.getByRole('button', { name: '展开引文', exact: true })
      const fold = row.getByRole('button', { name: '收起引文', exact: true })
      const summary = `${quote.slice(0, 60)}…`
      await expect(row.getByText(summary, { exact: true })).toBeVisible()
      await expect(expand).toHaveAttribute('aria-expanded', 'false')
      await readable(other, short)
      await expect(other.getByRole('button', { name: '展开引文', exact: true })).toHaveCount(0)
      await installFlashTrace(win)
      const history = await readTopicStack(win)
      await row.scrollIntoViewIfNeeded()
      await record(win, `${graph ? 'graph' : 'reader'}-short`)
      await expand.click({ modifiers: ['Control'] })
      await expect(fold).toHaveAttribute('aria-expanded', 'true')
      await readable(row, quote)
      await expect(row.getByText(comment, { exact: true })).toBeVisible()
      await record(win, `${graph ? 'graph' : 'reader'}-full`)
      await fold.press('Space')
      await expect(expand).toHaveAttribute('aria-expanded', 'false')
      await expand.press('Enter')
      await readable(row, quote)
      await fold.click()
      await expect(row.getByText(summary, { exact: true })).toBeVisible()
      await settleFrames(win)
      await readable(other, short)
      expect(await readFlashEvents(win)).toEqual([])
      await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
      expect(await readTopicStack(win)).toEqual(history)
      expect((await annotationsOf(win, PAPER_A)).map(a => [a.quote, a.comment])).toEqual([[quote, comment], [short, comment]])
    } finally {
      await app.close()
    }
  })
}
