import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { arrangeDialogs } from '../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow, seedAnnotation, liveDbScript } from './e2e-env'

const PAPER = 'e2e-reader-snapshot-paper'
const ANNOTATION = 'e2e-reader-snapshot-annotation'

/** main 侧对话框安排（T3 迁移·返工 r1 F1：受控 main 零原生下探——worker 投递
 * 有界 FIFO、main 调用时消费；win32 legacy=迁移前同款 app.evaluate 窄桩。
 * attemptDir=所属 app 的受控 attempt 目录——launch 后经 currentAttemptDir 捕获，
 * 多实例（源库+接收端）各持各的目录） */
async function stubOpenDialog(app: ElectronApplication, attemptDir: string | null, path: string): Promise<void> {
  await arrangeDialogs(app, attemptDir, { open: [path] })
}

async function stubSaveDialog(app: ElectronApplication, attemptDir: string | null, path: string): Promise<void> {
  await arrangeDialogs(app, attemptDir, { save: path })
}

async function installUpdateProbe(app: ElectronApplication): Promise<void> {
  await app.evaluate((electronMod) => {
    const channel = 'reader/update-annotation'
    const ipcMain = (
      electronMod as unknown as {
        ipcMain: {
          removeHandler(channel: string): void
          handle(channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>): void
          _invokeHandlers: Map<string, (event: unknown, request: unknown) => Promise<unknown>>
        }
      }
    ).ipcMain
    const original = ipcMain._invokeHandlers.get(channel)
    if (original === undefined) throw new Error(`未找到已注册 handler：${channel}`)
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, request) => {
      const result = await original(event, request) as
        | { ok: true }
        | { ok: false; error?: { code?: string } }
      const probe = (globalThis as unknown as {
        __readerUpdateProbe?: { success: number; conflict: number }
      }).__readerUpdateProbe
      if (probe !== undefined) {
        if (result.ok === true) probe.success += 1
        if (result.ok === false && result.error?.code === 'CONFLICT') probe.conflict += 1
      }
      return result
    })
    ;(globalThis as unknown as {
      __readerUpdateProbe?: { success: number; conflict: number }
    }).__readerUpdateProbe = { success: 0, conflict: 0 }
  })
}

async function updateProbe(app: ElectronApplication): Promise<{ success: number; conflict: number }> {
  return await app.evaluate(() => {
    const probe = (globalThis as unknown as { __readerUpdateProbe?: { success: number; conflict: number } }).__readerUpdateProbe
    if (probe === undefined) throw new Error('回执探针未安装')
    return { ...probe }
  })
}

async function makeSnapshotFile(): Promise<{ file: string; owner: string; syncKey: string }> {
  const sourceData = await mkdtemp(join(tmpdir(), 'synapse-reader-history-source-'))
  await bootstrapMigrations(sourceData)
  await seedPaperRow(sourceData, 'source.pdf', 'sha-reader-snapshot', '来源库文献', PAPER)
  await seedAnnotation(sourceData, {
    id: ANNOTATION,
    paperId: PAPER,
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'P7BA-MARK',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 9,
    comment: '快照导入正文'
  })
  await liveDbScript(sourceData, 'run', 'UPDATE annotations SET updated_at = ? WHERE id = ?', ['2027-01-01T00:00:00.000Z', ANNOTATION])
  const sourceApp = await launch(sourceData)
  const sourceDir = currentAttemptDirIfLinux()
  const sourceWin = await sourceApp.firstWindow()
  await expect(sourceWin.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await sourceWin.getByRole('button', { name: '设置', exact: true }).click()
  await sourceWin.getByRole('button', { name: '数据与网络' }).click()
  const snapshotFile = join(sourceData, 'reader-history-source.synsnap')
  await stubSaveDialog(sourceApp, sourceDir, snapshotFile)
  await sourceWin.getByRole('button', { name: '导出快照到文件' }).click()
  await expect(sourceWin.getByText(/快照已导出/)).toBeVisible({ timeout: 20_000 })
  const keyRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'sync_key'") as { value: string }
  const ownerRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'") as { value: string }
  await sourceApp.close()
  return { file: snapshotFile, owner: ownerRow.value, syncKey: keyRow.value }
}

async function dbComment(userData: string): Promise<string> {
  const row = await liveDbScript(
    userData,
    'get',
    'SELECT comment FROM annotations WHERE id = ?',
    [ANNOTATION]
  ) as { comment?: string } | null
  return row?.comment ?? ''
}

async function seedImportedPaper(): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-reader-history-snap-'))
  await bootstrapMigrations(userData)

  const bytes = createTinyPdf(`P7BA-MARK ${PDF_KNOWN_TEXT}`)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  await writeFile(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, 'reader 快照历史文献', PAPER)
  await seedAnnotation(userData, {
    id: ANNOTATION,
    paperId: PAPER,
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'P7BA-MARK',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 9,
    comment: '初始正文'
  })
  const snapshot = await makeSnapshotFile()
  await liveDbScript(
    userData,
    'run',
    "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [`peer_sync_key:${snapshot.owner}`, snapshot.syncKey]
  )

  const app = await launch(userData)
  const attemptDir = currentAttemptDirIfLinux()
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByText('reader 快照历史文献').first().dblclick()
  const known = win.getByText('P7BA-MARK').first()
  await expect(known).toBeVisible({ timeout: 20_000 })

  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  const textarea = editor.getByRole('textbox', { name: '批注内容' })
  await textarea.fill('本地已落库正文')
  await expect(editor.getByTestId('annotation-saved-flag')).toContainText('已保存', { timeout: 10_000 })
  await textarea.press('Escape')
  await expect(editor).toHaveCount(0)
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('本地已落库正文')

  // 第 32/33 版约定：普通保存完成后、快照导入前安装真实 handler 包装。
  await installUpdateProbe(app)

  // 导入前不动历史栈：栈顶就是刚落库的 seeded-annotation comment-edit。
  await win.evaluate(() => { (window as unknown as { __readerNoReload?: string }).__readerNoReload = 'same-document' })

  await win.getByRole('button', { name: '设置', exact: true }).click()
  await win.getByRole('button', { name: '数据与网络' }).click()
  await stubOpenDialog(app, attemptDir, snapshot.file)
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
  expect(await dbComment(userData)).toBe('本地已落库正文')

  await win.getByRole('button', { name: '阅读器', exact: true }).click()
  const save = win.getByTestId('reader-toolbar-save')
  await save.click()
  await expect(save).toHaveAttribute('aria-label', '已保存')
  await win.getByRole('button', { name: '设置', exact: true }).click()
  await win.getByRole('button', { name: '数据与网络' }).click()
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText(/已导入第 1 卷/)).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('快照导入正文')
  expect(await win.evaluate(() => (window as unknown as { __readerNoReload?: string }).__readerNoReload)).toBe('same-document')

  await win.getByRole('button', { name: '阅读器', exact: true }).click()
  await expect(known).toBeVisible()
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const importedEditor = win.getByTestId('annotation-editor')
  await expect(importedEditor.getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文', { timeout: 10_000 })

  return { app, win, userData }
}

test('reader 快照导入后文本框内撤销走冲突零写出口', async () => {
  const { app, win, userData } = await seedImportedPaper()
  const importedEditor = win.getByTestId('annotation-editor')
  await expect(importedEditor.getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文', { timeout: 10_000 })

  const baseline = await updateProbe(app)
  await importedEditor.getByRole('textbox', { name: '批注内容' }).press('Control+z')
  await expect(win.getByText('标注保存失败，撤销/重做未生效')).toBeVisible({ timeout: 10_000 })
  await expect(importedEditor.getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文')
  expect(await updateProbe(app)).toEqual({ ...baseline, conflict: baseline.conflict + 1 })
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('快照导入正文')
  await app.close()
})

test('reader 快照导入后关闭编辑器撤销走冲突零写出口', async () => {
  const { app, win, userData } = await seedImportedPaper()
  const importedEditor = win.getByTestId('annotation-editor')
  await expect(importedEditor.getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文', { timeout: 10_000 })

  await importedEditor.getByRole('textbox', { name: '批注内容' }).press('Escape')
  await expect(importedEditor).toHaveCount(0)
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('快照导入正文')
  const baseline = await updateProbe(app)
  await win.keyboard.press('Control+z')
  await expect(win.getByText('撤销失败，请重试')).toBeVisible({ timeout: 10_000 })
  expect(await updateProbe(app)).toEqual({ ...baseline, conflict: baseline.conflict + 1 })
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await expect(win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文')
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('快照导入正文')
  await app.close()
})
