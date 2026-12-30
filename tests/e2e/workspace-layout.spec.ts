import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph } from './e2e-env'
import { libraryTools } from './helpers/workspace-directory'
import { seedPaperPdf } from './helpers/w8-history-fixture'
import { closeScopeCase, openFromLibrary, openScopeCase, PDF_TEXT_A, TITLE_A } from './helpers/reader-scope-fixture'

const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
const scales = [[100, '小'], [110, '中'], [125, '大']] as const
const widths = [1024, 1400]

async function capture(win: Page, key: string): Promise<void> {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `${key}.png`) })
}

async function appearance(win: Page, theme: string, scale: number, label: string): Promise<void> {
  await button(win, '设置').click()
  await button(win, '外观').click()
  if (theme === 'sepia' && scale === 100) {
    await win.locator('.settings-theme-card', { hasText: '护眼模式' }).click()
    await button(win, '保存设置').click()
  }
  await expect(win.locator('html')).toHaveAttribute('data-theme', theme)
  await button(win, `${label} ${scale}%`).click()
  await expect(win.locator('.app-content-row')).toHaveCSS('zoom', String(scale / 100))
}

async function readable(item: Locator, text: string): Promise<void> {
  await expect(item).toHaveText(text, { useInnerText: true })
  await expect(item).toBeInViewport({ ratio: 0.99 })
  expect(await item.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), text).toBe(true)
}

async function hit(button: Locator): Promise<void> {
  await expect(button).toBeInViewport({ ratio: 0.99 })
  expect(await button.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  }), button.toString()).toBe(true)
}

test('UI01 文献库：目录收起和课题检索时，筛选区仍显示实际长夹名、定稿状态和唯一命令', async () => {
  test.slow()
  const dir = await mkdtemp(join(tmpdir(), 'synapse-layout-'))
  const name = '上游水系联合调度与跨流域供水调研 WaterNetworksAndReservoirOperations2026-东支'
  await bootstrapMigrations(dir)
  await seedPaperPdf(dir, 'river', TITLE_A, PDF_TEXT_A)
  await seedLineageGraph(dir, {
    folders: [{ id: 'east', name }, { id: 'west', name: name.replace('东支', '西支') }],
    nodes: [{ paperId: 'river', title: TITLE_A, folderId: 'east', year: 2026 }]
  })
  const app = await launch(dir)
  try {
    const win = await app.firstWindow()
    await win.setViewportSize({ width: 1024, height: 768 })
    await win.locator('.lib-fn-row[data-folder-id="east"]').click({ timeout: 20_000 })
    await expect(win.locator('.lib-r-title')).toHaveText(TITLE_A)
    await button(win, '收起目录').click()
    await expect(button(win, '展开目录')).toBeVisible()
    await capture(win, 'library-closed')
    const tools = libraryTools(win)
    const inspect = async (): Promise<void> => {
      await readable(tools.locator('.workspace-path span').first(), '默认课题')
      await readable(tools.locator('.workspace-path span').last(), name)
      await readable(tools.locator('.workspace-folder-state'), '无需定稿')
      for (const command of ['撤销', '重做', '定稿当前文件夹']) {
        await expect(button(win, command)).toHaveCount(1)
        await hit(tools.getByRole('button', { name: command, exact: true }))
      }
      await expect(tools.locator('.workspace-path :is(input, select, button, a, [tabindex])')).toHaveCount(0)
      await expect(win.locator('main > .workspace-bar')).toHaveCount(0)
      expect(await win.locator('.lib-page').evaluate((el) =>
        Math.abs(el.getBoundingClientRect().top - el.closest('main')!.getBoundingClientRect().top))).toBeLessThan(1)
    }
    await inspect()
    for (const theme of ['light', 'sepia']) {
      for (const [scale, label] of scales) {
        await appearance(win, theme, scale, label)
        await button(win, '文献库').click()
        for (const width of widths) {
          await win.setViewportSize({ width, height: width === 1024 ? 768 : 900 })
          await expect(win.locator('.lib-r-title')).toHaveText(TITLE_A)
          await inspect()
          await capture(win, `library-${width}-${theme}-${scale}`)
          await button(win, '课题检索').click()
          await inspect()
          await hit(button(win, '返回当前文件夹'))
          await button(win, '返回当前文件夹').click()
        }
      }
    }
  } finally {
    await app.close()
  }
})

test('UI01 阅读器面板：键盘聚焦后空格开合左右栏，不执行 PDF 翻屏', async () => {
  const { win, app } = await openScopeCase()
  try {
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    const scrollTop = () => win.locator('[data-page-column="ready"]').evaluate((el) => el.closest('.overflow-auto')!.scrollTop)
    const top = await scrollTop()
    for (const name of ['展开或收起研究面板', '展开或收起目录侧栏']) {
      const control = button(win, name)
      await control.focus()
      const wasOpen = await control.getAttribute('aria-pressed')
      await win.keyboard.press('Space')
      await expect(control).toHaveAttribute('aria-pressed', String(wasOpen !== 'true'))
      await expect(control).toBeFocused()
      await win.keyboard.press('Space')
      await expect(control).toHaveAttribute('aria-pressed', String(wasOpen === 'true'))
      expect(await scrollTop()).toBe(top)
    }
  } finally {
    await closeScopeCase(app)
  }
})

async function checkEdges(track: Locator, left: Locator, right: Locator): Promise<void> {
  await hit(left)
  await hit(right)
  const frame = (await track.boundingBox())!
  const start = (await left.boundingBox())!
  const end = (await right.boundingBox())!
  expect(start.x - frame.x).toBeLessThanOrEqual(24)
  expect(frame.x + frame.width - end.x - end.width).toBeLessThanOrEqual(24)
  expect(Math.abs(start.y + start.height / 2 - end.y - end.height / 2)).toBeLessThanOrEqual(1)
}

async function toggle(win: Page, control: Locator, pane: Locator, attr: string, key: string): Promise<void> {
  const open = (await control.getAttribute(attr)) === 'true'
  const label = (await control.getAttribute('aria-label'))!
  await control.hover()
  const tip = win.getByRole('tooltip')
  await readable(tip, label)
  await win.mouse.move(2, 2)
  await control.focus()
  await expect(control).toBeFocused()
  await readable(tip, label)
  await win.keyboard.press(key)
  await expect(control).toHaveAttribute(attr, String(!open))
  await expect(control).toBeFocused()
  await expect(pane).toBeVisible({ visible: !open })
  await readable(tip, (await control.getAttribute('aria-label'))!)
  await hit(control)
  await control.click()
  await expect(control).toHaveAttribute(attr, String(open))
  await expect(pane).toBeVisible({ visible: open })
}

for (const view of ['阅读器', '脉络']) {
  test(`UI01 ${view}：两主题三档缩放，左右开关贴边，单排横滚不带走开关和焦点`, async () => {
    test.slow()
    const { win, app } = await openScopeCase()
    const reader = view === '阅读器'
    try {
      if (reader) await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
      const track = win.getByRole('toolbar', { name: `${view}工具栏` })
      const left = reader ? button(win, '展开或收起目录侧栏') : track.getByRole('button', { name: /导航窗格$/ })
      const right = reader ? button(win, '展开或收起研究面板') : track.getByRole('button', { name: /详情面板$/ })
      const attr = reader ? 'aria-pressed' : 'aria-expanded'
      let scrolled = false
      let rolledBack = false
      for (const theme of ['light', 'sepia']) {
        for (const [scale, label] of scales) {
          await appearance(win, theme, scale, label)
          await button(win, view).click()
          await expect(reader ? win.getByText(PDF_TEXT_A).first() : win.locator('.tl-card').filter({ hasText: TITLE_A })).toBeVisible()
          for (const width of [800, ...widths]) {
            await win.setViewportSize({ width, height: width <= 1024 ? 768 : 900 })
            const key = `${reader ? 'reader' : 'graph'}-${width}-${theme}-${scale}`
            await expect(track).toBeVisible()
            await capture(win, key)
            for (const fraction of [0, 0.5, 1]) {
              const offset = await track.evaluate((el, ratio) => {
                el.scrollLeft = (el.scrollWidth - el.clientWidth) * ratio
                return el.scrollLeft
              }, fraction)
              if (offset > 0) scrolled = true
              await checkEdges(track, left, right)
            }
            // 轨道滚到末端后再聚焦前段工具，不能只证明开关本身可点击。
            const middle = reader ? win.getByLabel('跳转到页') : win.getByTestId('zoom-badge')
            if (!reader) await expect(middle).toHaveText('100%')
            await middle.focus()
            await expect(middle).toBeFocused()
            await hit(middle)
            if (!reader) {
              // 只读定稿按钮不可聚焦（V08h）。复位按钮可能一直可见，还需验证
              // 前段工具获焦时轨道会滚回。
              const endScroll = await track.evaluate((el) => el.scrollLeft)
              const select = win.getByTestId('lineage-tool-select')
              await select.focus()
              await expect(select).toBeFocused()
              await hit(select)
              if (endScroll > 0 && await track.evaluate((el) => el.scrollLeft) < endScroll) rolledBack = true
            }
            await track.focus()
            await win.keyboard.press('Tab')
            await expect(left).toBeFocused()
            await toggle(win, left, win.getByTestId(reader ? 'reader-aside' : 'lineage-nav-pane'), attr, 'Enter')
            await toggle(win, right, win.getByTestId(reader ? 'reader-research' : 'lineage-sidebar'), attr, 'Space')
            await checkEdges(track, left, right)
            await capture(win, `${key}-tip`)
          }
        }
      }
      expect(scrolled).toBe(true)
      if (!reader) expect(rolledBack).toBe(true)
    } finally {
      await closeScopeCase(app)
    }
  })
}
