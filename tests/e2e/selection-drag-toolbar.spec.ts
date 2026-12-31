import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { createMultiLinePdf, PDF_MULTILINE_TEXT } from '../utils/pdf-factory'
import { seedAndLaunch } from './reader-text-shared'
import {
  annotationsOf, caret, copyByShortcut, dragSelect, highlightSelection, nativeSelectionText, rectOf, type SpanAt
} from './helpers/reader-fragment-journey'

test('UI04 反拖停顿出条：按住时按钮下方仍命中原文，松手后才能点高亮', async () => {
  const title = '行间停顿的选区'
  const { app } = await seedAndLaunch(title, createMultiLinePdf())
  try {
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText(title).first().dblclick()
    const middle = win.getByText(PDF_MULTILINE_TEXT[1]).first()
    const last = win.getByText(PDF_MULTILINE_TEXT[2]).first()
    await expect(last).toBeVisible({ timeout: 20_000 })
    await last.scrollIntoViewIfNeeded()
    const start = (await last.boundingBox())!
    const end = (await middle.boundingBox())!
    await win.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await win.mouse.down()
    try {
      await win.mouse.move(end.x + 10, end.y + end.height / 2)
      // INV-170：由程序写入选区，真鼠标只负责按键状态和命中，不依赖 CI 原生扩选。
      await win.evaluate(([mid, bottom]) => {
        const spans = Array.from(document.querySelectorAll('.textLayer span'))
        const text = (line: string): Node => spans.find((s) => s.textContent === line)!.firstChild!
        window.getSelection()!.setBaseAndExtent(text(bottom), 5, text(mid), 1)
      }, [PDF_MULTILINE_TEXT[1], PDF_MULTILINE_TEXT[2]] as const)
      const highlight = win.getByRole('button', { name: '高亮' })
      await expect(highlight).toBeVisible()
      const hitsTextLayer = await highlight.evaluate((button) => {
        const r = button.getBoundingClientRect()
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.textLayer') != null
      })
      expect(hitsTextLayer).toBe(true)
    } finally {
      await win.mouse.up()
    }
    await expect(win.getByTestId('annotation-rect')).toHaveCount(0)
    await win.getByRole('button', { name: '高亮' }).click()
    await expect(win.getByTestId('annotation-rect').first()).toBeVisible()
    const quotes = await win.evaluate(async () => {
      const result = await window.api.reader.listAnnotations({ paperId: 'e2e-seed-paper' })
      if (!result.ok) throw new Error(result.error.message)
      return result.data.map((a) => a.quoteText)
    })
    expect(quotes).toEqual(['ULTILINE BETA ROWMULTI'])
  } finally {
    await app.close()
  }
})

/** 灰块逐字覆盖（selection-flow-journey covered 同口径：实字中心落盒才算，空白不计）。 */
async function grayRows(win: Page): Promise<string[]> {
  return win.evaluate((lines) => {
    const rects = Array.from(document.querySelectorAll('[data-testid="selection-rect"]'), (el) => el.getBoundingClientRect())
    const spans = Array.from(document.querySelectorAll('.textLayer span'))
    const range = document.createRange()
    return lines.map((text) => {
      const node = spans.find((s) => s.textContent === text)?.firstChild
      if (!(node instanceof Text)) throw new Error(`样本行未呈现：${text}`)
      return [...text].filter((ch, i) => {
        if (!ch.trim()) return false
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const letter = range.getBoundingClientRect()
        const x = (letter.left + letter.right) / 2
        const y = (letter.top + letter.bottom) / 2
        return rects.some((r) => r.left <= x && x <= r.right && r.top <= y && y <= r.bottom)
      }).join('')
    })
  }, PDF_MULTILINE_TEXT)
}

/** 真实拖选压进既有高亮：按住时核授权标记、指针穿透命中、逐字灰块与无误开菜单，
 *  松手核灰块、实际选文与 Ctrl+C 系统剪贴板（Linux 原生扩选；其他平台按 INV-170
 *  程序写入选区，真鼠标只管按键状态和命中）。 */
async function dragOverRect(
  win: Page,
  app: ElectronApplication,
  from: SpanAt,
  to: SpanAt,
  expected: { gray: string[]; native: string; copied: string }
): Promise<void> {
  const menu = win.getByTestId('annotation-menu')
  const toolbar = win.getByTestId('selection-toolbar')
  for (const at of [from, to]) {
    const line = win.getByText(at.line, { exact: true }).first()
    await expect(line).toBeAttached()
    await line.scrollIntoViewIfNeeded()
  }
  const start = await caret(win, from)
  const end = await caret(win, to)
  await win.mouse.move(start.x, start.y)
  await win.mouse.down()
  try {
    await expect(toolbar).toBeHidden()
    await win.mouse.move(end.x, end.y)
    if (process.platform !== 'linux') {
      await win.evaluate(({ from, to }) => {
        const spans = Array.from(document.querySelectorAll('.textLayer span'))
        const text = (line: string): Node => spans.find((s) => s.textContent === line)!.firstChild!
        window.getSelection()!.setBaseAndExtent(text(from.line), from.offset, text(to.line), to.offset)
      }, { from, to })
    }
    const hit = await win.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y)
      return { line: el?.closest('span')?.textContent ?? null, inRect: el?.closest('[data-annotation-id]') !== null }
    }, [end.x, end.y] as const)
    expect(hit, '按住时指针处命中真实目标文字').toEqual({ line: to.line, inRect: false })
    const authorized = await win.evaluate((line) => {
      const span = Array.from(document.querySelectorAll('.textLayer span')).find((s) => s.textContent === line)
      return span != null && span.closest('[data-selection-drag]') != null
    }, to.line)
    expect(authorized, '授权拖选期间挂载盒带 data-selection-drag').toBe(true)
    await expect(win.getByTestId('selection-rect').first()).toBeVisible()
    await expect(toolbar).toBeVisible()
    expect(await grayRows(win), '按住时灰块逐字覆盖').toEqual(expected.gray)
    await expect(menu).toBeHidden()
  } finally {
    await win.mouse.up()
  }
  await expect(toolbar).toBeVisible()
  await expect(menu).toBeHidden()
  expect(await grayRows(win), '松手保留灰块').toEqual(expected.gray)
  expect(await nativeSelectionText(win), '松手实际选文').toBe(expected.native)
  await copyByShortcut(app, win, expected.copied)
}

test('RW3 压块反拖：按住时色块穿透命中原文，松手复制实际选文，单击色块仍开菜单', async () => {
  const title = '压住色块的反向拖选'
  const paper = 'e2e-seed-paper'
  const [line0, line1, line2] = PDF_MULTILINE_TEXT
  const { app } = await seedAndLaunch(title, createMultiLinePdf())
  try {
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText(title).first().dblclick()
    await expect(win.getByText(line2).first()).toBeVisible({ timeout: 20_000 })
    await win.getByText(line2).first().scrollIntoViewIfNeeded()
    // 铺垫：中间行 BETA 一段高亮为既有标注——反拖要压过去的色块（端点取词内非边缘插入位）
    await dragSelect(win, { line: line1, offset: 2 }, { line: line1, offset: 16 })
    await highlightSelection(win)
    await expect(win.getByTestId('annotation-rect').first()).toBeVisible()
    const [row] = await annotationsOf(win, paper)
    const rect = rectOf(win, row!.id).first()
    // 基线：未授权期间按下色块仍拦截——单击开菜单后取消
    await rect.click()
    const menu = win.getByTestId('annotation-menu')
    await expect(menu).toBeVisible()
    await menu.getByRole('button', { name: '取消' }).click()
    await expect(menu).toBeHidden()
    // 从首行词内实字下拖、末行词内实字上拖，终点都在色块内的实字；复制按 D7 在行界西文词界补空格
    await dragOverRect(win, app, { line: line0, offset: 12 }, { line: line1, offset: 12 }, {
      gray: ['PHAROW', 'MULTILINEBE', ''],
      native: 'PHA ROWMULTILINE BE',
      copied: 'PHA ROW MULTILINE BE'
    })
    await win.keyboard.press('Escape')
    await expect(win.getByTestId('selection-toolbar')).toBeHidden()
    await dragOverRect(win, app, { line: line2, offset: 11 }, { line: line1, offset: 12 }, {
      gray: ['', 'TAROW', 'MULTILINEG'],
      native: 'TA ROWMULTILINE G',
      copied: 'TA ROW MULTILINE G'
    })
    // 收起工具条后单击色块：授权结束恢复拦截，点击仍开菜单；本笔不新增写入
    await win.keyboard.press('Escape')
    await expect(win.getByTestId('selection-toolbar')).toBeHidden()
    await rect.click()
    await expect(menu).toBeVisible()
    await menu.getByRole('button', { name: '取消' }).click()
    await expect(menu).toBeHidden()
    expect((await annotationsOf(win, paper)).map((a) => a.quote)).toEqual(['LTILINE BETA R'])
    await expect(win.getByTestId('annotation-rect')).toHaveCount(1)
  } finally {
    await app.close()
  }
})
