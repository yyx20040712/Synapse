import { expect, test, type Page } from '@playwright/test'
import { closeScopeCase, dirtyDot, openFromLibrary, openScopeCase, PDF_TEXT_A, readCardTitles, TITLE_A, TITLE_B } from './helpers/reader-scope-fixture'
import { installTopicGate, topicGateSnapshot, topicGateTrace } from './helpers/topic-submit-gate'
import { highlightOnce } from './helpers/w8-history-fixture'

const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
const finalize = (win: Page) => button(win, '定稿当前文件夹')
const status = (win: Page) => win.locator('.workspace-folder-state')

for (const view of ['文献库', '阅读器', '脉络']) {
  test(`V08h ${view}只读：原位禁用，鼠标和键盘不发定稿、不改版本`, async () => {
    const { app, win } = await openScopeCase()
    try {
      await expect(win.locator('.lib-row', { hasText: TITLE_A })).toBeVisible()
      if (view === '阅读器') await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
      if (view === '脉络') {
        await button(win, view).click()
        await expect.poll(() => readCardTitles(win)).toEqual(expect.arrayContaining([TITLE_A, TITLE_B]))
      }
      await expect(status(win)).toHaveText('无需定稿')
      const before = await installTopicGate(app)
      expect([before.p, before.f]).toEqual([[], []])
      const target = finalize(win)
      await expect(target).toBeVisible()
      await expect(target).toHaveAccessibleDescription('定稿成功后清空当前文件夹的撤销和重做')
      await target.scrollIntoViewIfNeeded()
      const disabled = await target.isDisabled()
      const opacity = await target.evaluate(el => Number(getComputedStyle(el).opacity))
      // 原生禁用时 locator.click 会等待启用。直接点屏幕上的按钮，主进程记录是否收到请求。
      const box = await target.boundingBox()
      if (!box) throw new Error('定稿按钮不可见')
      await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await target.focus()
      if (view === '脉络') await win.keyboard.press('Control+s')
      expect(await topicGateSnapshot(app)).toEqual(before)
      expect((await topicGateTrace(app)).filter(e => e.ch === 'submit' && e.where === 'receive').map(e => e.op)).toEqual([])
      await expect(target).not.toBeFocused()
      expect(disabled).toBe(true)
      expect(opacity).toBeLessThan(1)
      await expect(target).toBeDisabled()
      await expect(target).not.toHaveAttribute('aria-busy', 'true')
      await expect(status(win)).toHaveText('无需定稿')
    } finally {
      await closeScopeCase(app)
    }
  })
}

test('V08h 保存本篇后仅剩重做：三视图仍能定稿，成功后不重复封口', async () => {
  const { app, win } = await openScopeCase()
  try {
    await expect(win.locator('.lib-row', { hasText: TITLE_A })).toBeVisible()
    await highlightOnce(win, TITLE_A, PDF_TEXT_A)
    await expect(win.getByTestId('reader-toolbar-undo')).toBeEnabled()
    await expect(dirtyDot(win, TITLE_A)).toBeVisible()
    await win.keyboard.press('Control+s')
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
    await expect(finalize(win)).toBeEnabled()
    await win.getByTestId('reader-toolbar-undo').click()
    await expect(win.getByTestId('reader-toolbar-redo')).toBeEnabled()
    const before = await installTopicGate(app)
    expect(before.p).toEqual([])
    expect(before.f.map(([, cmd]) => cmd)).toEqual(['annotation-create'])
    await expect(finalize(win)).toBeEnabled()
    for (const view of ['文献库', '脉络']) {
      await button(win, view).click()
      await expect(win.getByTestId(view === '文献库' ? 'workspace-redo' : 'lineage-redo')).toBeEnabled()
      await expect(finalize(win)).toBeEnabled()
      await expect(status(win)).toHaveText('未定稿')
    }
    await win.keyboard.press('Control+s')
    await expect(status(win)).toContainText('当前文件夹已定稿')
    await win.keyboard.press('Control+s')
    expect(await topicGateSnapshot(app)).toEqual({ p: [], f: [], v: before.v + 1 })
    const receipts = (await topicGateTrace(app)).filter(e => e.op === 'finalize-folder' && e.where === 'receive')
    expect(receipts.map(e => e.expected)).toEqual([before.v])
    for (const view of ['脉络', '文献库', '阅读器']) {
      if (view !== '脉络') await button(win, view).click()
      await expect(status(win)).toContainText('已定稿')
      await expect(finalize(win)).toBeDisabled()
      await expect(finalize(win)).not.toHaveAttribute('aria-busy', 'true')
    }
  } finally {
    await closeScopeCase(app)
  }
})
