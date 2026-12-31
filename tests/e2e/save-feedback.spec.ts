import { expect, test } from '@playwright/test'
import {
  dirtyDot, noteBody, openFromLibrary, openScopeCase, PAPER_A, PDF_TEXT_A, readNoteRow, TITLE_A
} from './helpers/reader-scope-fixture'
import { expectSetting } from './helpers/settings-on-disk'
import { topicSnapshot } from './helpers/w8-history-fixture'

test('R21 自动写与主动确认都静默，用户原文、灰点和历史分别核实', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    const body = noteBody(win)
    const panel = win.getByTestId('reader-notes-panel')
    const io = panel.locator('[aria-live="polite"]')
    const progress = win.locator('.workspace-progress')
    const save = win.getByRole('button', { name: '保存本篇', exact: true })
    const text = '用户原文保留：已保存'
    await expect(body).toBeEditable()
    await body.fill(text)
    await expect(io).toHaveText('未保存')
    await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd, { timeout: 10_000 }).toBe(text)
    await expect(body).toHaveValue(text)
    await expect(dirtyDot(win, TITLE_A)).toBeVisible()
    await expect(save).toBeEnabled()
    await expect(io).toHaveText('')
    await expect(progress).toHaveText('未定稿')
    await save.click()
    await expect(save).toBeDisabled()
    await expect(save).toHaveAttribute('title', '保存本篇')
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
    await expect(progress).toHaveText('未定稿')
    expect((await topicSnapshot(win)).past.map((unit) => unit.command)).toEqual(['paper-note-save'])
    expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(text)
    await expect(win.locator('[aria-label*="已保存"], [title*="已保存"]')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('R21 设置写入实际文件不提示成功；重复的邮箱错误仍折叠为一条', async () => {
  const { app, win, userData } = await openScopeCase()
  try {
    await win.getByRole('button', { name: '设置', exact: true }).click()
    const email = win.getByLabel('联系邮箱', { exact: true })
    const save = win.getByRole('button', { name: '保存设置', exact: true })
    const address = 'river@example.org'
    await email.fill(address)
    await save.click()
    await expectSetting(userData, (s) => s.contactEmail, address)
    await expect(save).toBeEnabled()
    expect(await win.getByRole('button', { name: '关闭通知' }).count()).toBe(0)
    await win.clock.install()
    await email.fill('river')
    await email.press('Enter')
    const message = win.getByText('邮箱格式不正确', { exact: true })
    await expect(message).toBeVisible()
    // 跨过 1 秒短时去重，仍在 3.5 秒展示期内，验证 INV-134 的在场折叠。
    await win.clock.fastForward(1200)
    await save.click()
    expect(await message.count()).toBe(1)
    await expect(message).toBeVisible()
    await expectSetting(userData, (s) => s.contactEmail, address)
  } finally {
    await app.close()
  }
})
