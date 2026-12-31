import { expect, test, type Locator, type Page } from '@playwright/test'
import { join } from 'node:path'
import {
  clickBlank, createNoteTyped, readNoteRow, reloadAndReenter, saveAndWait, startNoteJourney
} from './helpers/lineage-note-journey'
import { createEmptyNote } from './helpers/lineage-quit-restart-observe'
import { topicSnapshot } from './helpers/w8-history-fixture'
import { expectClipboard, plantClipboardSentinel } from './helpers/reader-fragment-journey'

async function shot(win: Page, name: string): Promise<void> {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `floating-${name}.png`) })
}

function selection(box: Locator): Promise<number[]> {
  return box.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])
}

const expression = String.raw`\frac{Q_1}{A}`
const inline = `\\(${expression}\\)`
const original = `流量 ${inline}，复核 ${inline}。`

test('RW6.5 预览鼠标和键盘选择第二式，复制源码粘回，改分母并回读原行', async () => {
  const { app, win, userData } = await startNoteJourney()
  try {
    await createNoteTyped(win, original)
    const note = win.locator('.tl-note')
    const id = (await note.getAttribute('data-note-id'))!
    const box = note.locator('textarea')
    const target = note.getByRole('button', { name: `编辑公式：${inline}`, exact: true }).nth(1)
    const glyphs = target.locator('.note-formula-math .katex-html')
    const before = await topicSnapshot(win)
    const start = original.lastIndexOf(expression)
    for (const key of ['click', 'Enter', 'Space']) {
      await expect(glyphs).toContainText('Q')
      await expect(glyphs).toContainText('A')
      await target.scrollIntoViewIfNeeded()
      if (key === 'click') {
        await shot(win, 'preview')
        await target.click()
      } else {
        await target.focus()
        await win.keyboard.press(key)
      }
      await expect(box).toBeFocused()
      await expect(box).toHaveValue(original)
      expect(await selection(box)).toEqual([start, start + expression.length])
      if (key === 'Space') break
      await clickBlank(win)
      await expect(box).toHaveCount(0)
      expect(await topicSnapshot(win)).toEqual(before)
    }
    await expect(note.getByRole('button', { name: '复制公式' })).toBeEnabled()
    await shot(win, 'selection')
    for (const [action, text] of [['选区', expression], ['复制公式', inline], ['复制全文', original]] as const) {
      await plantClipboardSentinel(app)
      if (action === '选区') await win.keyboard.press('ControlOrMeta+c')
      else await note.getByRole('button', { name: action }).click()
      await expectClipboard(app, text)
      await expect(box).toBeFocused()
      await win.keyboard.press('ControlOrMeta+End')
      await win.keyboard.press('ControlOrMeta+v')
      await expect(box).toHaveValue(original + text)
      await win.keyboard.press('Control+z')
      await expect(box).toHaveValue(original)
      await box.evaluate((el: HTMLTextAreaElement, pos) => el.setSelectionRange(pos, pos), start + 1)
    }
    const pos = original.lastIndexOf('A')
    await box.evaluate((el: HTMLTextAreaElement, i) => el.setSelectionRange(i, i + 1), pos)
    await win.keyboard.type('B')
    const updated = original.slice(0, pos) + 'B' + original.slice(pos + 1)
    await expect(box).toHaveValue(updated)
    await clickBlank(win)
    expect(await readNoteRow(userData, id)).toEqual({ id, content: updated })
    const saved = await topicSnapshot(win)
    expect(saved.past.length).toBe(before.past.length + 1)
    expect(saved.past.at(-1)?.command).toBe('floating-note-edit')
    await saveAndWait(win)
    expect(await reloadAndReenter(win)).toBe(id)
    await expect(note.locator('.note-formula-math .katex-html').nth(1)).toContainText('B')
    await expect(note.locator('.tl-note-text')).toContainText('复核')
  } finally {
    await app.close()
  }
})

test('RW6.5 新建空白内移焦插入，三种插入各可一步撤销，定稿后恢复空文不删除', async () => {
  const { app, win, userData } = await startNoteJourney()
  try {
    const id = await createEmptyNote(win)
    const box = win.locator('.tl-note-input')
    await expect(box).toBeFocused()
    const initial = await topicSnapshot(win)
    const button = (name: string) => win.getByRole('button', { name, exact: true })
    await win.keyboard.press('Tab')
    const insert = button('插入行内公式')
    await expect(insert).toBeFocused()
    await win.keyboard.press('Space')
    await expect(box).toBeFocused()
    await expect(box).toHaveValue('\\(\\)')
    expect(await selection(box)).toEqual([2, 2])
    await win.keyboard.press('Control+z')
    await expect(box).toHaveValue('')
    expect(await topicSnapshot(win)).toEqual(initial)
    await saveAndWait(win)
    const sealed = await topicSnapshot(win)
    await box.click()
    await win.keyboard.type('AB')
    await win.keyboard.press('Shift+ArrowLeft')
    await button('插入独立公式').click()
    await expect(box).toHaveValue('A\\[B\\]')
    expect(await selection(box)).toEqual([3, 4])
    await win.keyboard.press('Control+z')
    await expect(box).toHaveValue('AB')
    await win.keyboard.press('End')
    await win.keyboard.press('Shift+ArrowLeft')
    await button('插入分式').click()
    const result = String.raw`A\(\frac{B}{}\)`
    await expect(box).toHaveValue(result)
    const denominator = result.lastIndexOf('}')
    expect(await selection(box)).toEqual([denominator, denominator])
    await win.keyboard.press('Control+z')
    await expect(box).toHaveValue('AB')
    await win.keyboard.press('ControlOrMeta+a')
    await win.keyboard.press('Backspace')
    await expect(box).toHaveValue('')
    await clickBlank(win)
    await expect(box).toHaveCount(0)
    expect(await readNoteRow(userData, id)).toEqual({ id, content: '' })
    expect(await topicSnapshot(win)).toEqual(sealed)
  } finally {
    await app.close()
  }
})

test('RW6.5 长独立式在笔记内横滚可见首尾，不进编辑也不平移画布', async () => {
  const { app, win } = await startNoteJourney()
  try {
    const text = `首行\\[X=${'q_1+'.repeat(32)}Y\\]尾注`
    await createNoteTyped(win, text)
    const note = win.locator('.tl-note')
    const scroll = note.locator('.note-formula-block')
    const glyphs = scroll.locator('.note-formula-math .katex-html')
    await expect(glyphs).toContainText('X')
    await expect(glyphs).toContainText('Y')
    await expect(note).toContainText('尾注')
    await scroll.scrollIntoViewIfNeeded()
    await scroll.hover()
    const offset = () => win.locator('.timeline').evaluate(el => [el.scrollLeft, el.scrollTop])
    const before = await offset()
    await expect(glyphs.getByText('X', { exact: true })).toBeInViewport()
    await win.mouse.wheel(5000, 0)
    await expect(glyphs.getByText('Y', { exact: true })).toBeInViewport()
    expect(await scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
    expect(await offset()).toEqual(before)
    await expect(note.locator('textarea')).toHaveCount(0)
    await shot(win, 'scroll')
  } finally {
    await app.close()
  }
})
