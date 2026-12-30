import { expect, test, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedLineageGraph } from './e2e-env'
import { seedPaperPdf } from './helpers/w8-history-fixture'
import { openFromLibrary, openScopeCase, PDF_TEXT_A, TITLE_A } from './helpers/reader-scope-fixture'

const title = '长江流域水资源调度：Seasonal changes in river flow'
const folderName = '长江中下游城市管网季节变化与漏损分析'
const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })

async function checkDirectory(win: Page, ink: string, accent: string, tint: string): Promise<void> {
  const selected = win.locator('.lib-fn-row.sel')
  await expect(selected.locator('.lib-fn-nm')).toHaveText(folderName)
  await expect(selected.locator('.lib-fn-ct')).toHaveText('1')
  await expect(selected.locator('.lib-fn-ct')).toBeInViewport({ ratio: 1 })
  await selected.press('Shift+Tab')
  await win.keyboard.press('Tab')
  await expect(selected).toBeFocused()
  await expect(selected).toHaveCSS('outline-color', accent)
  await expect(selected).toHaveCSS('background-color', tint)
  await expect(selected.locator('svg').first()).toHaveCSS('stroke', accent)
  await expect(selected.locator('.lib-fn-nm')).toHaveCSS('color', ink)
  await expect(selected.locator('.lib-fn-nm')).toHaveCSS('font-size', '12px')
  await expect(win.locator('.ws-tree-name')).toHaveCSS('color', ink)
  const rail = button(win, '文献库')
  await expect(rail).toHaveCSS('background-color', tint)
  await expect(rail.locator('svg')).toHaveCSS('color', accent)
  for (const name of ['文献库', '脉络']) {
    const label = button(win, name).locator('.lb')
    await expect(label).toHaveText(name)
    await expect(label).toHaveCSS('color', ink)
    await expect(label).toHaveCSS('font-weight', '400')
    await expect(label).toHaveCSS('font-size', '13px')
  }
}

test('UI01 阅读器两侧手柄常态无色带，悬停、拖动及键盘调宽时可辨', async () => {
  const { app, win } = await openScopeCase()
  try {
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    await expect(win.getByRole('tab', { name: TITLE_A })).toContainText(TITLE_A)
    const handles = win.getByRole('separator', { name: '侧栏宽度' })
    await expect(handles).toHaveCount(2)
    const accent = 'rgb(47, 111, 100)'
    for (const [index, direction] of [1, -1].entries()) {
      const handle = handles.nth(index)
      await win.mouse.move(2, 2)
      await expect(handle).toHaveCSS('background-image', 'none')
      await expect(handle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(handle).toHaveCSS('width', '4px')
      const initial = Number(await handle.getAttribute('aria-valuenow'))
      await handle.hover()
      await expect(handle).toHaveCSS('background-color', accent)
      await win.mouse.down()
      try {
        // 拖到最小宽度之外，指针不再悬停，拖动提示仍应保留。
        await win.mouse.move(direction === 1 ? 80 : 1010, 400, { steps: 5 })
        await expect(handle).toHaveAttribute('aria-valuenow', (await handle.getAttribute('aria-valuemin'))!)
        await expect(handle).toHaveCSS('background-color', accent)
      } finally {
        await win.mouse.up()
      }
      await expect(handle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      const width = Number(await handle.getAttribute('aria-valuenow'))
      expect(width).toBeLessThan(initial)
      await handle.press(direction === 1 ? 'ArrowRight' : 'ArrowLeft')
      await expect(handle).toHaveAttribute('aria-valuenow', String(width + 8))
      await expect(handle).toHaveCSS('background-color', accent)
    }
    await expect(win.getByTestId('reader-toolbar-save').locator('svg')).toHaveCSS('width', '18px')
    await expect(win.getByTestId('folder-finalize').locator('svg')).toHaveCSS('width', '18px')
  } finally {
    await app.close()
  }
})

test('UI01 两主题的目录、题名和总评使用阅读文字色；图内年月与正文同档，界面缩放不放大 PDF', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-ui-reading-'))
  await bootstrapMigrations(dir)
  await seedPaperPdf(dir, 'river', title)
  await seedLineageGraph(dir, {
    folders: [{ id: 'delta', name: folderName }],
    nodes: [{ paperId: 'river', title, year: 2024, month: 3, folderId: 'delta' }]
  })
  const app = await launch(dir)
  try {
    const win = await app.firstWindow()
    await win.setViewportSize({ width: 1024, height: 768 })
    const folder = win.locator('.lib-fn-row', { hasText: folderName })
    await expect(folder).toBeVisible({ timeout: 15_000 })
    await folder.click()
    const row = win.locator('.lib-row .lib-r-title')
    await expect(row).toHaveText(title)
    await checkDirectory(win, 'rgb(36, 42, 39)', 'rgb(47, 111, 100)', 'rgb(228, 238, 234)')
    await expect(row).toHaveCSS('font-size', '12px')
    await expect(row).toHaveCSS('font-weight', '400')
    await expect(row).toHaveCSS('color', 'rgb(36, 42, 39)')
    await expect(win.locator('.lib-r-year')).toHaveText('2024-03')
    await expect(win.locator('.lib-r-year')).toHaveCSS('color', 'rgb(79, 89, 84)')
    await expect(win.locator('.workspace-folder-state')).toHaveCSS('color', 'rgb(36, 42, 39)')

    await button(win, '设置').click()
    await button(win, '外观').click()
    await win.locator('.settings-theme-card', { hasText: '护眼模式' }).click()
    await button(win, '保存设置').click()
    await expect(win.locator('html')).toHaveAttribute('data-theme', 'sepia')
    await button(win, '大 125%').click()
    await expect(win.locator('.app-content-row')).toHaveCSS('zoom', '1.25')
    await button(win, '文献库').click()
    await checkDirectory(win, 'rgb(63, 57, 46)', 'rgb(89, 107, 78)', 'rgb(229, 230, 213)')
    await expect(row).toHaveCSS('color', 'rgb(63, 57, 46)')
    await row.click()
    await win.locator('.lib-detail-toggle').click()
    await expect(win.locator('.lib-drawer')).toBeVisible()
    await expect(win.locator('.lib-r-year')).toHaveText('2024-03')
    await expect(win.locator('.lib-r-year')).toBeInViewport({ ratio: 0.99 })
    await expect(win.locator('.lib-r-cite')).toHaveText('—')
    await expect(win.locator('.lib-r-cite')).toBeInViewport({ ratio: 0.99 })
    await expect(button(win, '添加标签')).toBeInViewport({ ratio: 0.99 })
    for (const name of ['导入 PDF', '导入文件夹']) {
      await expect(button(win, name)).toHaveCSS('white-space', 'nowrap')
      await expect(button(win, name)).toBeInViewport({ ratio: 0.99 })
    }
    await button(win, '脉络').click()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText(folderName)
    await expect(win.locator('.tl-card')).toContainText(title)
    await expect(win.locator('.tl-year-num')).toHaveText('2024')
    await expect(win.locator('.tl-year-meta')).toHaveCSS('font-size', '12px')
    await expect(win.locator('.month-tag')).toHaveCSS('font-size', '12px')
    await button(win, '文献库').click()
    await row.dblclick()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.locator('[data-page-column]')).toHaveCSS('zoom', '0.8')
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    const note = win.getByTestId('reader-notes-panel').getByLabel('笔记正文')
    const text = '枯水期流量有变化。\nModel fit R² = 0.91'
    await note.fill(text)
    await expect(note).toHaveValue(text)
    const dot = win.getByTestId('tab-dirty-dot')
    await expect(dot).toHaveAttribute('aria-label', '本篇有新修改，尚未主动确认。')
    await expect(dot).toHaveAttribute('title', '本篇有新修改，尚未主动确认。')
    await expect(dot).toHaveCSS('background-color', 'rgb(93, 84, 68)')
    await expect(note).toHaveCSS('font-size', '12px')
    await expect(note).toHaveCSS('font-weight', '400')
    await expect(note).toHaveCSS('color', 'rgb(63, 57, 46)')
  } finally {
    await app.close()
  }
})
