import { expect, test, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow } from './e2e-env'

const folder = { id: 'river', name: '长江中下游城市管网与供水调度研究 Water Networks' }
const title = '长江中下游多水库联合调度与河网水环境响应：Seasonal changes in river flow'
const venue = 'Journal of Hydrology: Regional Studies'
const tiers = { text: '12px', button: '13px' }
const scales = [[100, '小'], [110, '中'], [125, '大']] as const
const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })

async function seedList(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-text-scale-'))
  await bootstrapMigrations(dir)
  const nodes = Array.from({ length: 24 }, (_, index) => ({
    paperId: `flow-${index}`, title: `${index % 2 ? title : '枯水期径流'} ${index}`,
    authors: ['李明', 'Taylor Lee'], year: 2024, month: 3, folderId: folder.id
  }))
  for (const node of nodes) {
    const sha = createHash('sha256').update(node.paperId).digest('hex')
    await seedPaperRow(dir, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, node.title, node.paperId,
      { venue, cited: 1234 })
  }
  await seedLineageGraph(dir, { folders: [folder], nodes })
  return dir
}

async function inspect(item: Locator, tier: keyof typeof tiers, errors: Set<string>): Promise<void> {
  await expect(item).toBeVisible()
  const css = await item.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.fontSize, style.fontWeight, style.textShadow, style.webkitTextStrokeWidth]
  })
  if (css.join('/') !== `${tiers[tier]}/400/none/0px`) errors.add(`${item.toString()}: ${css.join('/')}`)
}

async function capture(win: Page, name: string): Promise<void> {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `${name}.png`) })
}

for (const viewport of [{ width: 1024, height: 768 }, { width: 1400, height: 900 }]) {
  test(`UI01 两档常规字：${viewport.width} 两主题三档缩放的列表、设置、菜单与确认窗`, async () => {
    test.slow()
    const app = await launch(await seedList())
    const errors = new Set<string>()
    try {
      const win = await app.firstWindow()
      await win.setViewportSize(viewport)
      const entry = win.locator(`[data-folder-id="${folder.id}"].lib-fn-row`)
      await expect(entry).toBeVisible({ timeout: 20_000 })
      await entry.click()
      for (const theme of ['light', 'sepia']) {
        for (const [scale, label] of scales) {
          const key = `${viewport.width}-${theme}-${scale}`
          await button(win, '设置').click()
          await button(win, '外观').click()
          if (theme === 'sepia' && scale === 100) {
            await win.locator('.settings-theme-card', { hasText: '护眼模式' }).click()
            await button(win, '保存设置').click()
          }
          await expect(win.locator('html')).toHaveAttribute('data-theme', theme)
          await button(win, `${label} ${scale}%`).click()
          await expect(win.locator('.app-content-row')).toHaveCSS('zoom', String(scale / 100))
          await inspect(win.locator('.settings-theme-copy strong').first(), 'text', errors)
          await inspect(button(win, '保存设置'), 'button', errors)
          await button(win, '通用').click()
          await inspect(win.getByLabel('联系邮箱', { exact: true }), 'text', errors)
          await capture(win, `settings-${key}`)
          await button(win, '文献库').click()
          await expect(entry).toHaveAttribute('aria-current', 'true')
          await expect(entry.locator('.lib-fn-nm')).toHaveText(folder.name)
          await inspect(entry.locator('.lib-fn-nm'), 'text', errors)
          await inspect(button(win, '导入 PDF'), 'button', errors)
          const rows = win.locator('.lib-row')
          await expect(rows).toHaveCount(24)
          const first = rows.first()
          await first.hover()
          await inspect(first.locator('.lib-r-title'), 'text', errors)
          await first.click()
          await expect(first).toHaveClass(/\bsel\b/)
          await expect(first.locator('.lib-r-year')).toHaveText('2024-03')
          await expect(first.locator('.lib-r-j')).toHaveText(venue)
          await expect(first.locator('.lib-r-cite')).toHaveText('1234')
          await expect(rows.filter({ hasText: title }).first().locator('.lib-r-title')).toContainText(title)
          await inspect(first.locator('.lib-r-title'), 'text', errors)
          await inspect(first.locator('.lib-r-j'), 'text', errors)
          const visible = await win.locator('.lib-list').evaluate((list) => {
            const top = list.querySelector('.lib-cols')!.getBoundingClientRect().bottom
            const bottom = list.getBoundingClientRect().bottom
            return [...list.querySelectorAll('.lib-row')].filter((row) => {
              const box = row.getBoundingClientRect()
              return box.top >= top - 0.5 && box.bottom <= bottom + 0.5
            }).length
          })
          console.log(`UI01 ${key} 完整行=${visible}`)
          expect(visible).toBeGreaterThan(0)
          await capture(win, `list-${key}`)
          await entry.click({ button: 'right' })
          const menu = win.getByTestId('folder-menu')
          await inspect(menu.locator('.lib-menu-head'), 'text', errors)
          const remove = menu.getByRole('menuitem', { name: /删除文件夹/ })
          await inspect(remove, 'button', errors)
          await remove.click()
          const dialog = win.getByRole('dialog', { name: /删除文件夹/ })
          await expect(dialog).toContainText(folder.name)
          await inspect(dialog.locator('p').first(), 'text', errors)
          const cancel = dialog.getByRole('button', { name: '取消', exact: true })
          await inspect(cancel, 'button', errors)
          await expect(cancel).toBeInViewport({ ratio: 0.99 })
          await capture(win, `confirm-${key}`)
          await cancel.click()
          await expect(dialog).toHaveCount(0)
          await expect(rows).toHaveCount(24)
        }
      }
      expect([...errors]).toEqual([])
    } finally {
      await app.close()
    }
  })
}
