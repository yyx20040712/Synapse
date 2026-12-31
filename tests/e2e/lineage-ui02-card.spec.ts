import { expect, test, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow } from './e2e-env'
import { zoomProbe } from './geo-probes'
import { B5_WIDE, b5Open, nodeG, settleFrames } from './helpers/lineage-b5-fixtures'
import { dragAnchorToAnchor, edgePoint, selectDashedOnce, expectDashedEdges, nodeIdOf } from './helpers/lineage-ui02'

const mixed = '长江中下游多水库联合调度与河网水环境响应：Seasonal changes in river flow'
const english = 'HydrometeorologicalIntercomparisonProject: evaluating runoff forecasts across catchments'
const venue = 'Journal of Hydrology: Regional Studies'
const tags = ['城市管网漏损', '水文模型校准', '河网', '流量']

async function seedCards(shortVenue?: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-ui02-card-'))
  await bootstrapMigrations(dir)
  const nodes = [mixed, english, '旱季径流'].map((title, slot) => ({
    paperId: `ui02-card-${slot}`, title, year: 2024, month: 5, slot, libraryTags: slot === 0 ? tags : []
  }))
  for (const { paperId, title, slot } of nodes) {
    const sha = createHash('sha256').update(paperId).digest('hex')
    const ref = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const extra = slot === 2 && shortVenue ? { venue: shortVenue } : {}
    await seedPaperRow(dir, ref, sha, title, paperId, slot === 0 ? { venue, impact: 11.2, cited: 1234 } : extra)
  }
  await seedLineageGraph(dir, { nodes })
  return dir
}

async function readCard(card: Locator): Promise<void> {
  await expect(card.locator('.c-title')).toHaveText(mixed)
  await expect(card.locator('.c-title')).toHaveAttribute('title', mixed)
  await expect(card.locator('.c-tag')).toHaveText(tags.slice(0, 2))
  await expect(card.locator('.c-tag-more')).toHaveText('+2')
  await expect(card.locator('.c-no')).toHaveText(/^·\d{3}$/)
  await expect(card.locator('.c-venue')).toHaveText(venue)
  await expect(card.locator('.c-if')).toHaveText('IF 11.2')
  await expect(card.locator('.c-cited')).toHaveText('被引 1234')
}

// 防止单看 DOM 全文漏过卡内裁字：允许标签和期刊省略，编号、溢出计数与指标必须完整。
async function inspectText(card: Locator) {
  return card.evaluate((el) => {
    const text = (selector: string) => {
      const item = el.querySelector<HTMLElement>(selector)
      if (!item) throw new Error(`缺少卡片文字：${selector}`)
      const css = getComputedStyle(item)
      return { size: css.fontSize, weight: css.fontWeight, color: css.color, opacity: css.opacity }
    }
    return ['.c-title', '.c-tag', '.c-tag-more', '.c-no', '.c-venue', '.c-if', '.c-cited'].map(text)
  })
}

async function checkRows(card: Locator): Promise<void> {
  const fit = await card.evaluate((el) => {
    const rows = Array.from(el.querySelectorAll<HTMLElement>('.c-l1, .c-title, .c-l3'))
    const small = Array.from(el.querySelectorAll<HTMLElement>('.c-tag, .c-venue'))
    return {
      separate: rows.length === 3 && rows.every((row, i) => {
        const prev = rows[i - 1]
        return !prev || row.offsetTop >= prev.offsetTop + prev.offsetHeight
      }),
      full: rows.every((row) => row.scrollWidth <= row.clientWidth),
      shortened: small.filter((item) => item.clientWidth > 0 && item.scrollWidth > item.clientWidth &&
        getComputedStyle(item).textOverflow === 'ellipsis').length
    }
  })
  expect(fit).toEqual({ separate: true, full: true, shortened: 3 })
}

async function capture(win: Page, name: string): Promise<void> {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `card-${name}.png`) })
}

test('UI02 年月、卡内文字均为常规字，短刊名、编号和指标完整可见', async () => {
  const app = await launch(await seedCards('水文'))
  try {
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, mixed)
    const card = nodeG(win, mixed)
    const short = nodeG(win, '旱季径流').locator('.c-venue')
    await readCard(card)
    await expect(short).toHaveText('水文')
    await expect(win.locator('.tl-year-num')).toHaveText('2024')
    await expect(win.locator('.month-tag')).toHaveText('5 月 · 3 篇')
    await card.scrollIntoViewIfNeeded()
    await settleFrames(win)
    await capture(win, 'text')
    const metrics = await win.locator('.tl-year-num, .tl-year-meta, .month-tag, .tl-card :is(.c-l1, .c-l3) > span, .tl-card .c-title')
      .evaluateAll((items) => items.filter((el) => el.textContent).map((el) => {
        const css = getComputedStyle(el)
        return { text: el.textContent, size: css.fontSize, weight: css.fontWeight }
      }))
    expect(metrics.length).toBeGreaterThan(10)
    expect.soft(metrics.filter((item) => item.size !== '12px' || item.weight !== '400')).toEqual([])
    for (const item of [short, ...['.c-no', '.c-tag-more', '.c-cited', '.c-if'].map((selector) => card.locator(selector))]) {
      await expect(item).toBeInViewport({ ratio: 0.99 })
      const { fit, dimensions } = await item.evaluate((el) => {
        const row = el.parentElement!
        const fit = el.scrollWidth <= el.clientWidth && el.scrollHeight <= row.clientHeight && row.scrollWidth <= row.clientWidth
        const measure = (node: Element) => ({
          width: node.clientWidth, scrollWidth: node.scrollWidth, height: node.clientHeight,
          scrollHeight: node.scrollHeight, lineHeight: getComputedStyle(node).lineHeight
        })
        return { fit, dimensions: fit ? null : { item: el.className, child: measure(el), row: measure(row) } }
      })
      if (!fit) console.log('UI02-CARD-FIT', JSON.stringify(dimensions))
      expect.soft(fit, await item.textContent() ?? '').toBe(true)
    }
    // F-WINCARD-01：既核底行本身，也核真实文字和上下边界，不能靠撑高整卡通过。
    for (const item of [short, card.locator('.c-cited'), card.locator('.c-if')]) {
      const layout = await item.evaluate(el => {
        const row = el.parentElement!
        const root = row.closest<HTMLElement>('.tl-card')!
        const box = root.getBoundingClientRect()
        const bounds = row.getBoundingClientRect()
        const style = getComputedStyle(root)
        return {
          size: [root.offsetWidth, root.offsetHeight], padding: style.padding,
          height: row.clientHeight, lineHeight: getComputedStyle(row).lineHeight,
          inside: bounds.top >= box.top + root.clientTop && bounds.bottom <= box.top + root.clientTop + root.clientHeight,
          fits: el.scrollHeight <= el.clientHeight && el.clientHeight <= row.clientHeight
        }
      })
      expect.soft(layout, await item.textContent() ?? '').toEqual({
        size: [128, 72], padding: '3px 6px 2px', height: 16, lineHeight: '16px', inside: true, fits: true
      })
    }
    await checkRows(card)
  } finally {
    await app.close()
  }
})

// UI02 专项 4：长题、短题和缺省字段共用同一槽位几何。分别改变界面 zoom 和画布 transform。
test('UI02 卡片实字：缩放后长题换行、标签和指标分层，选中及聚焦仍等高且能命中锚点', async () => {
  test.slow()
  const app = await launch(await seedCards())
  try {
    const win = await app.firstWindow()
    await b5Open(win, B5_WIDE, mixed)
    const a = nodeG(win, mixed)
    const b = nodeG(win, english)
    const cards = win.locator('.tl-card')
    const overflow: string[] = []
    const sizesByScale = new Map<string, string[]>()
    const button = (name: string) => win.getByRole('button', { name, exact: true })
    await selectDashedOnce(win)
    for (const ui of [100, 110, 125]) {
      if (ui !== 100) {
        await button('设置').click()
        await button('外观').click()
        await button(ui === 110 ? '中 110%' : '大 125%').click()
        await button('脉络').click()
      }
      await expect(win.locator('.app-content-row')).toHaveCSS('zoom', String(ui / 100))
      for (const zoom of ui === 100 ? [0.8, 1, 1.5] : [1]) {
        await zoomProbe(win, zoom, async () => {
          const name = `${ui}-${Math.round(zoom * 100)}`
          await expect(win.locator('.tl-year-num')).toHaveText('2024')
          await expect(win.locator('.month-tag')).toHaveText('5 月 · 3 篇')
          await readCard(a)
          await expect(b.locator('.c-title')).toHaveText(english)
          await expect(b.locator('.c-title')).toHaveAttribute('title', english)
          await a.scrollIntoViewIfNeeded()
          await expect(a).not.toHaveClass(/\b(sel|focused)\b/)
          await settleFrames(win)
          const plain = await inspectText(a)
          sizesByScale.set(name, plain.map((item) => item.size))
          expect.soft(plain.map((item) => item.weight), name).toEqual(Array<string>(7).fill('400'))
          await capture(win, `${name}-plain`)
          if (zoom === 0.8) await dragAnchorToAnchor(win, mixed, english)
          if (zoom === 1.5) {
            const title = await a.locator('.c-title').boundingBox()
            if (!title) throw new Error('未见长题名')
            const x = title.x + title.width / 2
            const y = title.y + title.height / 2
            await win.mouse.move(x, y)
            await win.mouse.down()
            await win.mouse.move(x + 24, y, { steps: 4 })
            await expect(a).toHaveClass(/\bdragging\b/)
            await win.keyboard.press('Escape')
            await win.mouse.up()
            await expect(a).not.toHaveClass(/\b(dragging|sel)\b/)
          }
          await expectDashedEdges(win, [[await nodeIdOf(win, mixed), 'r1', await nodeIdOf(win, english), 'l1']])
          await a.locator('.c-title').click()
          await expect(a).toHaveClass(/\bsel\b/)
          await expect(win.locator('.insp-title')).toHaveText(mixed)
          expect(await inspectText(a)).toEqual(plain)
          await capture(win, `${name}-selected`)
          await win.getByTestId('lineage-focus-toggle').click()
          await expect(a).toHaveClass(/\bfocused\b/)
          await expect(a).toHaveCSS('outline-style', 'solid')
          const anchor = await edgePoint(win, mixed, 'right')
          await win.mouse.move(anchor.x - 2, anchor.y)
          await expect(a.locator('.card-anchor-dot:visible')).toHaveCount(12)
          await capture(win, `${name}-anchors`)
          expect(await inspectText(a)).toEqual(plain)
          await checkRows(a)
          expect(await cards.evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity))).toEqual(['1', '1', '1'])
          const sizes = await cards.evaluateAll((els) => els.map((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]))
          expect(sizes, name).toEqual([[128, 72], [128, 72], [128, 72]])
          for (const card of [a, b]) {
            const title = card.locator('.c-title')
            const box = await title.evaluate((el) => ({
              lines: el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
              truncated: el.scrollHeight > el.clientHeight,
              sideways: el.scrollWidth > el.clientWidth
            }))
            expect(Math.round(box.lines)).toBe(2)
            expect(box.truncated).toBe(true)
            if (box.sideways) overflow.push(`${name} ${await title.textContent()}`)
          }
          await win.getByTestId('lineage-focus-clear').click()
          await b.click()
          await expect(b).toHaveClass(/\bsel\b/)
        })
      }
    }
    expect.soft(overflow, '长单词应在卡内换行，不能从右侧直接裁断首行').toEqual([])
    for (const [name, sizes] of sizesByScale) {
      expect.soft(sizes, name).toEqual(Array<string>(7).fill('12px'))
    }
  } finally {
    await app.close()
  }
})
