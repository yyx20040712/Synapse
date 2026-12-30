import { expect, test } from '@playwright/test'
import { createMultiLinePdf } from '../utils/pdf-factory'
import { seedAndLaunch } from './reader-text-shared'
import { copyByShortcut, dragSelect, nativeSelectionText, setToolbarToggle } from './helpers/reader-fragment-journey'

// RW0：失焦发生在鼠标按下，程序化设置原生选区不能覆盖这一时序（INV-170）。
if (process.platform === 'linux') {
  test('页码回车后滚轮阅读，首次拖选不重跳页顶，复制仍取指针下的原文', async () => {
    const title = '跳页后连续阅读'
    const lines = Array.from({ length: 22 }, (_, i) => `Water level at station ${i + 1}`)
    const { app } = await seedAndLaunch(title, createMultiLinePdf(lines))
    try {
      const win = await app.firstWindow()
      await win.getByText(title, { exact: true }).first().dblclick()
      await setToolbarToggle(win, '展开或收起目录侧栏', false)
      await setToolbarToggle(win, '展开或收起研究面板', false)
      await win.getByRole('button', { name: '100%', exact: true }).click()
      const line = lines[12]!
      const row = win.locator('.textLayer').getByText(line, { exact: true })
      await expect(row).toBeInViewport()
      const page = win.getByLabel('跳转到页')
      await page.fill('1')
      await page.press('Enter')
      const scrollTop = () => row.evaluate(el => el.closest<HTMLElement>('.overflow-auto')!.scrollTop)
      await row.hover()
      await win.mouse.wheel(0, 120)
      await expect.poll(scrollTop).toBeGreaterThan(80)
      await expect(page).toBeFocused()
      const before = await scrollTop()
      await dragSelect(win, { line, offset: 6 }, { line, offset: line.length })
      await expect(page).not.toBeFocused()
      await expect(win.getByTestId('selection-toolbar')).toBeVisible()
      expect(await scrollTop()).toBe(before)
      expect(await nativeSelectionText(win)).toBe('level at station 13')
      await copyByShortcut(app, win, 'level at station 13')
    } finally {
      await app.close()
    }
  })
}
