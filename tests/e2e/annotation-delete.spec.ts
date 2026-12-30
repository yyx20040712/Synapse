import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { seedAndLaunch } from './reader-text-shared'
import { deleteAnnotationDirectly } from './helpers/annotation-delete'
import { readerRedoButton, readerUndoButton, readTopicStack } from './helpers/w11-t-history-controls'

async function rows(userData: string) {
  return await liveDbScript(userData, 'all',
    'SELECT id, quote_text, comment FROM annotations WHERE paper_id = ?', ['e2e-seed-paper']
  ) as Array<{ id: string; quote_text: string; comment: string }>
}

for (const entry of ['菜单', '编辑器'] as const) {
  test(`V08f ${entry}直接删除：撤销恢复引文和已提交批注，重做删除重建行`, async () => {
    const title = `单条删除-${entry}`
    const { app, userData } = await seedAndLaunch(title, createTinyPdf())
    try {
      const win = await app.firstWindow()
      await win.getByText(title, { exact: true }).first().dblclick()
      const text = win.getByText(PDF_KNOWN_TEXT).first()
      await expect(text).toBeVisible({ timeout: 20_000 })
      await text.scrollIntoViewIfNeeded()
      await text.selectText()
      await win.getByTestId('selection-toolbar').getByRole('button', { name: '高亮' }).click()
      const rect = win.getByTestId('annotation-rect').first()
      const menu = win.getByTestId('annotation-menu')
      const editor = win.getByTestId('annotation-editor')
      await rect.click()
      await menu.getByRole('button', { name: '添加笔记' }).click()
      const input = editor.getByRole('textbox', { name: '批注内容' })
      const button = editor.getByRole('button', { name: '删除', exact: true })
      await expect(input).toBeEditable()
      await editor.scrollIntoViewIfNeeded()
      const before = await button.boundingBox()
      const comment = `保留批注-${entry}`
      await input.fill(comment)
      const warning = '删除会放弃未保存的批注'
      await expect.soft(editor.getByText(warning, { exact: true })).toBeVisible({ timeout: 800 })
      await expect.soft(button).toHaveAccessibleDescription(warning, { timeout: 500 })
      expect(before).not.toBeNull()
      expect(await button.boundingBox()).toEqual(before)
      const dir = process.env.SYNAPSE_SHOT_DIR
      if (dir) await win.screenshot({ path: join(dir, `delete-${entry}.png`) })
      const saved = ['annotation-create', 'annotation-comment-save']
      await expect.poll(async () => (await readTopicStack(win)).past).toEqual(saved)
      await expect(editor.getByText(warning)).toHaveCount(0)
      const original = await rows(userData)
      expect(original).toHaveLength(1)
      expect(original[0]?.quote_text).toBe(PDF_KNOWN_TEXT)
      expect(original[0]?.comment).toBe(comment)
      if (entry === '菜单') {
        await input.press('Escape')
        await expect(editor).toHaveCount(0)
        await rect.click()
        await menu.getByRole('button', { name: '取消' }).click()
        await expect(menu).toHaveCount(0)
        expect(await rows(userData)).toEqual(original)
        expect((await readTopicStack(win)).past).toEqual(saved)
        await rect.click()
      }
      await deleteAnnotationDirectly(entry === '菜单' ? menu : editor)
      await expect(win.getByText('标注 0 条')).toBeVisible()
      expect(await rows(userData)).toEqual([])
      const deleted = [...saved, 'annotation-delete']
      expect(await readTopicStack(win)).toEqual({ version: 3, past: deleted, future: [] })

      await readerUndoButton(win).click()
      await expect(win.getByText('标注 1 条')).toBeVisible()
      await expect(rect).toHaveAttribute('title', comment)
      const rebuilt = await rows(userData)
      expect(rebuilt).toHaveLength(1)
      expect(rebuilt[0]?.id).not.toBe(original[0]?.id)
      expect(rebuilt[0]).toMatchObject({ quote_text: original[0]!.quote_text, comment })
      await expect(rect).toHaveAttribute('data-annotation-id', rebuilt[0]!.id)
      expect(await readTopicStack(win)).toEqual({ version: 4, past: saved, future: ['annotation-delete'] })
      await readerRedoButton(win).click()
      await expect(win.getByText('标注 0 条')).toBeVisible()
      await expect(rect).toHaveCount(0)
      expect(await rows(userData)).toEqual([])
      expect(await readTopicStack(win)).toEqual({ version: 5, past: deleted, future: [] })
    } finally {
      await app.close()
    }
  })
}
