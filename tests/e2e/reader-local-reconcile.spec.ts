import { expect, test, type Locator, type Page } from '@playwright/test'
import { seedAndLaunch } from './reader-text-shared'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'

async function openText(win: Page, kind: '总评' | '批注'): Promise<Locator> {
  const line = win.getByText(PDF_KNOWN_TEXT, { exact: false }).first()
  await expect(line).toBeVisible()
  if (kind === '总评') {
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    return win.getByTestId('reader-notes-panel').getByLabel('笔记正文')
  }
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  return win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })
}

function historyOf(win: Page) {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('课题历史桥缺失')
    const result = await api.start()
    if (!result.ok) throw new Error(result.error.code)
    const { snapshot, acknowledgedRequestId } = result.data
    return {
      past: snapshot.past.map(unit => unit.unitId),
      future: snapshot.future.map(unit => unit.unitId),
      version: snapshot.version,
      acknowledgedRequestId
    }
  })
}

function storedText(win: Page, kind: '总评' | '批注') {
  return win.evaluate(async target => {
    const paperId = 'e2e-seed-paper'
    if (target === '总评') {
      const note = await window.api.notes.get({ paperId })
      if (!note.ok) throw new Error(note.error.code)
      return note.data?.contentMd
    }
    const annotations = await window.api.reader.listAnnotations({ paperId })
    if (!annotations.ok || annotations.data.length !== 1) throw new Error('预期仅有一条标注')
    return annotations.data[0]!.comment
  }, kind)
}

for (const kind of ['总评', '批注'] as const) {
  test(`${kind}连撤三次再逐次重做：正文、库值和原历史项的顺序一致`, async () => {
    test.setTimeout(50_000)
    const title = `连续撤销-${kind}`
    const { app } = await seedAndLaunch(title)
    try {
      const win = await app.firstWindow()
      await win.getByText(title, { exact: true }).first().dblclick()
      const body = await openText(win, kind)
      await expect(body).toBeEditable()
      const prefix = kind === '总评' ? 0 : 1 // 批注前已有一条高亮
      for (const [i, value] of ['A', 'B', 'C', 'D'].entries()) {
        await body.fill(value)
        await expect(body).toHaveValue(value)
        const size = prefix + i + 1
        await expect.poll(async () => (await historyOf(win)).past.length).toBe(size)
        await expect.poll(async () => (await historyOf(win)).acknowledgedRequestId).toBeGreaterThanOrEqual(size)
        expect(await storedText(win, kind)).toBe(value)
      }
      const before = await historyOf(win)
      await expect(body).toBeFocused()
      // 同一轮送出按键，不在两次撤销之间等待落库或刷新投影。
      await app.evaluate(({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0]!.webContents
        for (let i = 0; i < 3; i++) {
          wc.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control'] })
          wc.sendInputEvent({ type: 'keyUp', keyCode: 'Z', modifiers: ['control'] })
        }
      })
      for (const [i, value] of ['A', 'B', 'C', 'D'].entries()) {
        if (i > 0) await body.press('Control+y')
        await expect(body).toHaveValue(value)
        await expect.poll(async () => (await historyOf(win)).version).toBe(before.version + 3 + i)
        expect(await storedText(win, kind)).toBe(value)
        const now = await historyOf(win)
        expect(now.past).toEqual(before.past.slice(0, prefix + i + 1))
        expect(now.future).toEqual([])
      }
    } finally {
      await app.close()
    }
  })
}
