import { expect, test, type Page } from '@playwright/test'
import { createEvidencePdf, leftRows, rightRows } from '../utils/pdf-evidence'
import { seedAndLaunch, relaunchAndOpen } from './reader-text-shared'
import { deleteAnnotationDirectly } from './helpers/annotation-delete'
import { readerUndoButton, readerRedoButton, readTopicStack } from './helpers/w11-t-history-controls'

async function endpoint(win: Page, line: string, offset: number) {
  return win.locator('.textLayer').getByText(line, { exact: true }).first().evaluate((el, at) => {
    const range = document.createRange()
    range.setStart(el.firstChild!, at)
    range.collapse(true)
    const box = el.getBoundingClientRect()
    return { x: Math.round(range.getBoundingClientRect().x), y: Math.round(box.top + box.height / 2) }
  }, offset)
}

async function choose(win: Page, reverse: boolean) {
  const rows = reverse ? rightRows : leftRows
  for (const name of ['展开或收起目录侧栏', '展开或收起研究面板']) {
    const toggle = win.getByRole('button', { name })
    if (await toggle.getAttribute('aria-pressed') === 'true') await toggle.click()
  }
  const first = win.getByText(rows[0], { exact: true }).first()
  await expect(first).toBeAttached({ timeout: 20_000 })
  await first.scrollIntoViewIfNeeded()
  await expect(win.getByText(rows[3], { exact: true }).first()).toBeInViewport()
  if (process.platform === 'linux') {
    // 私有显示中用原生扩选。端点取字形插入位置，不用整行宽度估算变宽字符。
    const from = await endpoint(win, rows[0], 2)
    const to = await endpoint(win, rows[3], 7)
    const [a, b] = reverse ? [to, from] : [from, to]
    await win.mouse.move(a.x, a.y)
    await win.mouse.down()
    try {
      await win.mouse.move(b.x, b.y)
    } finally {
      await win.mouse.up()
    }
  } else {
    // Windows CI 合成鼠标不扩展原生选区，按 INV-170 直接设置两端。
    await win.evaluate(({ rows, reverse }) => {
      const text = (line: string) => Array.from(document.querySelectorAll('.textLayer span'))
        .find(el => el.textContent === line)!.firstChild!
      const a = text(rows[0]), b = text(rows[3])
      if (reverse) window.getSelection()!.setBaseAndExtent(b, 7, a, 2)
      else window.getSelection()!.setBaseAndExtent(a, 2, b, 7)
    }, { rows, reverse })
  }
  expect(await win.evaluate(() => window.getSelection()!.toString())).toContain(reverse ? leftRows[1] : rightRows[1])
}

async function records(win: Page) {
  return win.evaluate(async () => {
    const result = await window.api.reader.listAnnotations({ paperId: 'e2e-seed-paper' })
    if (!result.ok) throw new Error(result.error.message)
    return result.data.map(a => ({
      id: a.id, quote: a.quoteText, page: a.page, kind: a.kind, comment: a.comment,
      parts: a.multiAnchor?.parts.map(part => part.quoteText),
      sameColumn: a.rects.every(r => a.kind === 'highlight' ? r.x + r.w < 0.5 : r.x > 0.5)
    }))
  })
}

for (const reverse of [false, true]) {
  const action = reverse ? '下划线' : '高亮'
  test(`RW2 交错原文${reverse ? '右栏反拖' : '左栏正拖'}：一条${action}、撤删恢复和重开回查`, async () => {
    test.setTimeout(85_000)
    const title = `交错选文${action}`
    const rows = reverse ? rightRows : leftRows
    const parts = [rows[0].slice(2), rows[1], rows[2], rows[3].slice(0, 7)]
    const quote = parts.join('')
    const copied = reverse ? ' outside area R2 unselected R3 right bank R4 othe' : ' flow upstream L2 water depth L3 end. L4 open'
    const comment = `同栏批注：${action}`
    const { app, userData } = await seedAndLaunch(title, createEvidencePdf('interleaved'))
    try {
      const win = await app.firstWindow()
      await win.getByText(title, { exact: true }).first().dblclick()
      await choose(win, reverse)
      const toolbar = win.getByTestId('selection-toolbar')
      await expect(toolbar).toBeVisible({ timeout: 4000 })
      await app.evaluate(({ clipboard }) => clipboard.writeText('复制前'))
      await win.keyboard.press('Control+c')
      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(copied)
      await toolbar.getByRole('button', { name: action, exact: true }).click()
      const marks = win.getByTestId('annotation-rect')
      await expect(marks).toHaveCount(4)
      const original = await records(win)
      expect(original).toHaveLength(1)
      expect(original[0]).toMatchObject({ quote, page: 1, parts, sameColumn: true, kind: reverse ? 'underline' : 'highlight' })
      await marks.first().click()
      await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
      const editor = win.getByTestId('annotation-editor')
      await editor.getByRole('textbox', { name: '批注内容' }).fill(comment)
      const saved = ['annotation-create', 'annotation-comment-save']
      await expect.poll(async () => (await readTopicStack(win)).past).toEqual(saved)
      await deleteAnnotationDirectly(editor)
      await expect(marks).toHaveCount(0)
      await readerUndoButton(win).click()
      await expect(marks).toHaveCount(4)
      const rebuilt = await records(win)
      expect(rebuilt).toHaveLength(1)
      expect(rebuilt[0]!.id).not.toBe(original[0]!.id)
      expect(rebuilt[0]).toMatchObject({ quote, parts, comment, sameColumn: true })
      await readerRedoButton(win).click()
      await expect(marks).toHaveCount(0)
      await readerUndoButton(win).click()
      await expect(marks).toHaveCount(4)
    } finally {
      await app.close()
    }
    const next = await relaunchAndOpen(userData, title)
    try {
      const win = next.win
      const research = win.getByRole('button', { name: '展开或收起研究面板' })
      if (await research.getAttribute('aria-pressed') !== 'true') await research.click()
      await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
      const fragment = win.getByTestId('fragment-list').getByRole('button')
      await expect(fragment).toHaveCount(1)
      await expect(fragment.getByText(quote, { exact: true })).toBeVisible()
      await expect(fragment.getByText(comment, { exact: true })).toBeVisible()
      await fragment.click({ modifiers: ['Control'] })
      await expect(win.locator('[data-page-root="2"] .locate-flash').first()).toBeVisible()
      await expect(win.getByTestId('annotation-rect')).toHaveCount(4)
      await win.getByTestId('annotation-rect').first().click()
      await next.app.evaluate(({ clipboard }) => clipboard.writeText('重开后'))
      await win.getByRole('button', { name: '复制引文', exact: true }).click()
      await expect.poll(() => next.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(copied)
    } finally {
      await next.app.close()
    }
  })
}
