import { test, expect } from '@playwright/test'
import {
  PAPER_A, PAPER_B, PDF_TEXT_A, PDF_TEXT_B, TITLE_A, TITLE_B,
  clickTab, closeScopeCase, dirtyDot, noteBody, openFromLibrary, openNotesPanel, openScopeCase,
  readNoteRow, readScopeSnapshot
} from './helpers/reader-scope-fixture'
import { expectNoteSaved } from './helpers/save-feedback'

// F-FOLDERFLOW-01：不在清空前插入保存，否则测的是已有行，而不是缺行回空。
test('V02a 缺行空总评：连续粘贴、全选退格再切篇，局部撤销恢复原文并可继续写', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    await openNotesPanel(win, '')
    await openFromLibrary(win, TITLE_B, PDF_TEXT_B)
    const panel = await openNotesPanel(win, '')
    const field = noteBody(win)
    const start = await readScopeSnapshot(win)
    expect(await readNoteRow(userData, PAPER_B)).toBeNull()
    const error = win.getByText(/标注写失败|保存失败|保存结果待确认/)
    const last = '第二段待恢复的文字'
    for (const text of ['首次粘贴后清空', last]) {
      await expect(field).toHaveValue('')
      await win.evaluate(value => navigator.clipboard.writeText(value), text)
      await field.press('ControlOrMeta+v')
      await expect(field).toHaveValue(text)
      await field.press('ControlOrMeta+a')
      await field.press('Backspace')
      await expect(field).toHaveValue('')
      await clickTab(win, TITLE_A)
      await expect(win.getByText(PDF_TEXT_A).first()).toBeVisible()
      await expect(error).toHaveCount(0)
      await expect(dirtyDot(win, TITLE_B)).toHaveCount(1)
      await clickTab(win, TITLE_B)
      await expect(win.getByText(PDF_TEXT_B).first()).toBeVisible()
    }
    await expectNoteSaved(panel)
    await expect(error).toHaveCount(0)
    expect(await readNoteRow(userData, PAPER_B)).toBeNull()
    expect(await readScopeSnapshot(win)).toEqual(start)

    await field.press('Control+z')
    await expect(field).toHaveValue(last)
    const restored = await readNoteRow(userData, PAPER_B)
    expect(restored?.contentMd).toBe(last)
    await field.press('Control+y')
    await expect(field).toHaveValue('')
    await expectNoteSaved(panel)
    expect(await readNoteRow(userData, PAPER_B)).toEqual({ id: restored?.id, contentMd: '' })
    expect(await readScopeSnapshot(win)).toEqual(start)

    const next = '清空后正常续写'
    await field.fill(next)
    await field.press('Control+s')
    await expect(dirtyDot(win, TITLE_B)).toHaveCount(0)
    await expectNoteSaved(panel)
    expect(await readNoteRow(userData, PAPER_B)).toEqual({ id: restored?.id, contentMd: next })
    expect(await readNoteRow(userData, PAPER_A)).toBeNull()
    const saved = await readScopeSnapshot(win)
    expect(saved.past.map(unit => [unit.command, unit.scopeId])).toEqual([['paper-note-save', [PAPER_B]]])
    expect(saved.future).toHaveLength(0)
    await expect(error).toHaveCount(0)
  } finally {
    await closeScopeCase(app)
  }
})
