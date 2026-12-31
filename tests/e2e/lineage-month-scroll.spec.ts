import { expect, test, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph } from './e2e-env'
import { zoomProbe } from './geo-probes'
import { B5_NARROW, B5_WIDE, b5Open, settleFrames } from './helpers/lineage-b5-fixtures'
import { seedPaperPdf } from './helpers/w8-history-fixture'

// V08b：年份的首月不一定是一月；未定月排在同年最后，但不在整张图的末尾。
const months = Array.from({ length: 11 }, (_, i) => i + 2)
const records = [2022, 2023].flatMap((year) =>
  (year === 2022 ? [...months, null] : months).map((month) => ({
    year, month, paperId: `runoff-${year}-${month}`, title: `${year} 径流记录 ${month ?? '未定'}`
  }))
)

async function scene() {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-month-'))
  await bootstrapMigrations(dir)
  for (const r of records) await seedPaperPdf(dir, r.paperId, r.title, r.paperId)
  await seedLineageGraph(dir, { nodes: records })
  return launch(dir)
}

const timeline = (win: Page) => win.getByTestId('lineage-timeline')
const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })

// 不以 isVisible 代替未裁切：检查画布外的滚动面、顶栏和两侧窗格在视口中的实际边界。
async function positions(win: Page) {
  return timeline(win).evaluate((sc) => {
    const boxes = ['.app-header', '.rail', '.workspace-bar', '.lg-toolbar-shell', '.lineage-nav', '.timeline', '.lg-inspector']
      .map((selector) => {
        const { top, bottom, left, right } = document.querySelector(selector)!.getBoundingClientRect()
        return { selector, top, bottom, left, right }
      })
    const outer = []
    for (let el = sc.parentElement; el; el = el.parentElement) outer.push([el.scrollTop, el.scrollLeft])
    return {
      outer, boxes, page: [window.scrollX, window.scrollY], width: innerWidth, height: innerHeight,
      main: sc.closest('main')!.scrollTop, left: sc.scrollLeft,
      transform: getComputedStyle(sc.querySelector('.tl-content')!).transform
    }
  })
}

async function wheel(win: Page, x: number, y: number): Promise<void> {
  const sc = timeline(win)
  await sc.hover()
  await win.mouse.wheel(x, y)
  await expect.poll(() => sc.evaluate((el, horizontal) => horizontal ? el.scrollLeft : el.scrollTop, x !== 0))
    .toBeGreaterThan(0)
  await settleFrames(win)
}

async function jump(win: Page, year: number, month: number | null | 'year', shot?: string): Promise<void> {
  const target = month === 'year' ? 2 : month
  const group = win.locator('.nav-year').filter({ has: win.locator('.nav-year-num', { hasText: String(year) }) })
  const label = target === null ? '未定' : String(target).padStart(2, '0')
  const row = group.locator('.nav-month').filter({ has: win.locator('.nm', { hasText: label }) })
  const control = month === 'year' ? group.locator('.nav-year-btn') : row
  const frame = win.locator(`[data-frame-key="${year}|${target}"]`)
  const title = frame.locator('.c-title')
  await control.scrollIntoViewIfNeeded()
  await settleFrames(win)
  await expect(title).toHaveText(`${year} 径流记录 ${target ?? '未定'}`)
  await expect(frame).not.toBeInViewport()
  const before = await positions(win)
  const tag = frame.locator('..').locator('.month-tag')
  await expect(tag).toHaveText(target === null ? '未定月 · 1 篇' : `${target} 月 · 1 篇`)
  const { top, layoutLimit, contentLimit } = await tag.evaluate((el) => {
    const sc = el.closest<HTMLElement>('.timeline')!
    const scale = Number(getComputedStyle(document.querySelector('.app-content-row')!).zoom)
    const origin = sc.getBoundingClientRect().top + sc.clientTop * scale
    const offset = (y: number) => sc.scrollTop + (y - origin) / scale
    return {
      top: offset(el.getBoundingClientRect().top),
      layoutLimit: sc.scrollHeight - sc.clientHeight,
      contentLimit: offset(el.closest('.tl-content')!.getBoundingClientRect().bottom) - sc.clientHeight
    }
  })
  await control.click()
  await settleFrames(win)
  if (shot) await win.screenshot({ path: test.info().outputPath(`${shot}.png`) })
  const after = await positions(win)
  expect(after).toEqual(before)
  for (const box of after.boxes) {
    expect(Math.min(box.left, box.top, after.width - box.right, after.height - box.bottom), box.selector).toBeGreaterThanOrEqual(-1)
  }
  const rail = after.boxes.find((box) => box.selector === '.rail')!
  expect(Math.abs(rail.bottom - after.height)).toBeLessThanOrEqual(1)
  await expect(frame).toBeInViewport()
  await expect(title).toBeInViewport()
  await expect(tag).toBeInViewport()
  const { actual, above, below, tail, current } = await tag.evaluate((el) => {
    const sc = el.closest<HTMLElement>('.timeline')!
    const content = el.closest('.tl-content')!
    const scale = Number(getComputedStyle(document.querySelector('.app-content-row')!).zoom)
    const zoom = Number.parseInt(document.querySelector('[data-testid="zoom-badge"]')!.textContent!, 10) / 100
    const edge = sc.getBoundingClientRect().top
    const inner = edge + sc.clientTop * scale
    const bottom = inner + sc.clientHeight * scale
    const box = el.getBoundingClientRect()
    // 高亮跟随视口上段，不是最后点击的月份；末端夹取后两者可能不同。
    const active = Array.from(content.querySelectorAll<HTMLElement>('[data-frame-key]'))
      .find(f => f.getBoundingClientRect().bottom > edge + 60 * scale * zoom)
    return {
      actual: sc.scrollTop, above: box.top - inner, below: bottom - box.bottom,
      tail: content.getBoundingClientRect().bottom - bottom, current: active?.dataset.frameKey
    }
  })
  expect(above, '月签上沿未裁切').toBeGreaterThanOrEqual(0)
  expect(below, '月签下沿未裁切').toBeGreaterThanOrEqual(0)
  const limit = Math.min(layoutLimit, contentLimit)
  expect(Math.abs(actual - Math.max(0, Math.min(top, limit)))).toBeLessThanOrEqual(1)
  if (top <= limit) {
    expect(above).toBeLessThanOrEqual(1)
    await expect(row).toHaveClass(/\bon\b/)
  }
  const highlighted = win.locator('.nav-month.on')
  const activeYear = await highlighted.locator('../..').locator('.nav-year-num').innerText()
  const activeMonth = await highlighted.locator('.nm').innerText()
  expect(`${activeYear}|${activeMonth === '未定' ? 'null' : Number(activeMonth)}`).toBe(current)
  if (year === 2023 && target === 12) {
    expect(top).toBeGreaterThan(limit)
    expect(Math.abs(tail), '实际内容底边贴近画布内底').toBeLessThanOrEqual(1.5)
    const previous = win.locator('[data-frame-key="2023|11"] .c-title')
    await expect(previous).toHaveText('2023 径流记录 11')
    await expect(previous).toBeInViewport()
    if (await win.getByTestId('zoom-badge').innerText() === '80%') {
      // 缩小只变换内容，原布局盒的滚动余量仍可手动使用。
      expect(top).toBeLessThan(layoutLimit)
      await timeline(win).hover()
      await win.mouse.wheel(0, 120)
      await expect.poll(() => timeline(win).evaluate(el => el.scrollTop)).toBeGreaterThan(actual)
      await settleFrames(win)
      expect(await positions(win)).toEqual(before)
    } else expect(top).toBeGreaterThan(layoutLimit)
  }
}

async function journey(win: Page, name: string): Promise<void> {
  await jump(win, 2022, 8, `${name}-middle`)
  await jump(win, 2023, 12, `${name}-end`)
  await jump(win, 2022, null)
  await jump(win, 2022, 'year')
  await jump(win, 2023, 'year')
  // 移开后再点同一项，不能因上次点过就忽略。
  await wheel(win, 0, 900)
  await jump(win, 2023, 'year')
  await jump(win, 2022, 8)
  await wheel(win, 0, 900)
  await jump(win, 2022, 8)
}

test('V08b 年月往返：只滚动时间线，保留横向位置和外层布局，切回不重播', async () => {
  test.slow()
  const app = await scene()
  try {
    const win = await app.firstWindow()
    await b5Open(win, B5_NARROW, records[0]!.title)
    await expect(win.locator('.nav-year-num')).toHaveText(['2022', '2023'])
    await expect(win.locator('.nav-month .nm', { hasText: '未定' })).toHaveCount(1)
    await expect(win.locator('.app-content-row')).toHaveCSS('zoom', '1')
    await win.locator('.tl-card').first().click()
    await expect(win.locator('.insp-title')).toHaveText(records[0]!.title)
    await wheel(win, 32, 0)
    await journey(win, 'narrow')
    await expect(win.locator('.insp-title')).toHaveText(records[0]!.title)
    await button(win, '文献库').click()
    await expect(win.locator('.lib-r-title')).toHaveCount(records.length)
    await button(win, '脉络').click()
    await expect(win.locator('.tl-card .c-title').first()).toBeInViewport()
    await expect(win.locator('.nav-month.on .nm')).toHaveText('02')
    await win.setViewportSize(B5_WIDE)
    for (const z of [1, 0.8, 1.5]) {
      await zoomProbe(win, z, async () => {
        await journey(win, `wide-${z}`)
        await jump(win, 2022, 'year')
      })
    }
    await win.setViewportSize(B5_NARROW)
    await button(win, '设置').click()
    await button(win, '外观').click()
    await button(win, '大 125%').click()
    await button(win, '脉络').click()
    await expect(win.locator('.app-content-row')).toHaveCSS('zoom', '1.25')
    await expect(win.getByTestId('zoom-badge')).toHaveText('100%')
    await journey(win, 'large-ui')
  } finally {
    await app.close()
  }
})
