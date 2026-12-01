/**
 * [F-UNDOHIST-02 W7b→W7 返工 F8/F9] 常规快照导入/B8 原门旅程（reader/off 两
 * 档；零隔离面）。锁面：未定稿点导入=B8 原门拦零打开框；显式保存→重点导入
 * 实字（同 id 论文改名 LWW）；同卷二次 noop；全程零隔离桥。卷=独立常规源库
 * 实例真实导出（源库迁移用**本阶段已构建的常规产物** launchRegular——W7 返工
 * F10 同源口径：不依赖默认 out/）。
 */
import { test, expect } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript, seedPaperRow } from './e2e-env'
import {
  PAPER_A,
  TITLE_A,
  expectNoIsolationBridge,
  launchRegular,
  setupRegular,
  skipUnlessRegularE2E
} from './w7-regular-env'

/** 源签名卷：同 id 论文改名＋更晚 updated_at（LWW 判据），真实 UI 导出落盘。 */
async function makeRegularVolume(): Promise<{ file: string; owner: string; syncKey: string }> {
  const sourceData = await mkdtemp(join(tmpdir(), 'synapse-w7b-regular-src-'))
  // 第一跳迁移走常规产物实例（不触 bootstrapMigrations 的默认 out/——F10）
  const migrationApp = await launchRegular(sourceData, 'reader')
  const migrationWin = await migrationApp.firstWindow()
  await expect(migrationWin.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  const sourceBytes = createTinyPdf('W7B REGULAR SRC')
  const { createHash } = await import('node:crypto')
  const sha = createHash('sha256').update(sourceBytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(sourceData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, sourceBytes)
  await seedPaperRow(sourceData, fileRef, sha, 'W7R 快照改名', PAPER_A, {})
  // 卷内 LWW 判据：源行 updated_at 严格晚于本地种子行（同值=skippedStale 不更新）
  await liveDbScript(sourceData, 'run', 'UPDATE papers SET updated_at = ? WHERE id = ?', ['2027-01-01T00:00:00.000Z', PAPER_A])
  const sourceApp = await launchRegular(sourceData, 'reader')
  const sourceWin = await sourceApp.firstWindow()
  await expect(sourceWin.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await sourceWin.getByRole('button', { name: '设置', exact: true }).click()
  await sourceWin.getByRole('button', { name: '数据与网络' }).click()
  const volumeFile = join(sourceData, 'w7b-regular.synsnap')
  await sourceApp.evaluate((electronMod, fixed) => {
    ;(electronMod.dialog as unknown as { showSaveDialog: () => Promise<{ canceled: boolean; filePath: string }> })
      .showSaveDialog = async () => ({ canceled: false, filePath: fixed })
  }, volumeFile)
  await sourceWin.getByRole('button', { name: '导出快照到文件' }).click()
  await expect(sourceWin.getByText(/快照已导出/)).toBeVisible({ timeout: 20_000 })
  const keyRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'sync_key'") as { value: string }
  const ownerRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'") as { value: string }
  await sourceApp.close()
  return { file: volumeFile, owner: ownerRow.value, syncKey: keyRow.value }
}

async function regularSnapshotJourney(rollout: string): Promise<void> {
  const volume = await makeRegularVolume()
  const { app, win, userData } = await setupRegular(rollout)
  try {
    // 接收端配对密钥
    await liveDbScript(userData, 'run',
      "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [`peer_sync_key:${volume.owner}`, volume.syncKey])
    // 未定稿（高亮 U=1）点导入：B8 原门拦——提示一次、零打开框
    await expectNoIsolationBridge(win)
    await win.getByText(TITLE_A).first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
    await win.evaluate(() => {
      ;(globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened = false
    })
    await app.evaluate((electronMod, fixed) => {
      ;(electronMod.dialog as unknown as { showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }> })
        .showOpenDialog = async () => {
        ;(globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened = true
        return { canceled: false, filePaths: [fixed] }
      }
      ;(globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened = false
    }, volume.file)
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByRole('button', { name: '数据与网络' }).click()
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
    expect(await win.evaluate(() => (globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened)).toBe(false)
    const titleBefore = await liveDbScript(userData, 'get', 'SELECT title FROM papers WHERE id = ?', [PAPER_A]) as { title: string }
    expect(titleBefore.title).toBe(TITLE_A)
    // 显式保存（B8 原保存链）→重点导入实字
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    const save = win.getByTestId('reader-toolbar-save')
    await save.click()
    await expect(save).toHaveAttribute('aria-label', '已保存', { timeout: 15_000 })
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByRole('button', { name: '数据与网络' }).click()
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText(/已导入第 1 卷/)).toBeVisible({ timeout: 20_000 })
    const titleAfter = await liveDbScript(userData, 'get', 'SELECT title FROM papers WHERE id = ?', [PAPER_A]) as { title: string }
    expect(titleAfter.title).toBe('W7R 快照改名')
    // 同卷二次 noop
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText('第 1 卷此前已导入，本次未重复应用')).toBeVisible({ timeout: 20_000 })
    // 全程零隔离桥
    await expectNoIsolationBridge(win)
  } finally {
    await app.close()
  }
}

test('W7b 常规 reader 档快照导入/B8 原门旅程：原门拦零打开框＋导入实字＋noop＋零隔离桥', async () => {
  skipUnlessRegularE2E()
  await regularSnapshotJourney('reader')
})

test('W7b 常规显式 off 档快照导入/B8 原门旅程：原门拦零打开框＋导入实字＋noop＋零隔离桥', async () => {
  skipUnlessRegularE2E()
  await regularSnapshotJourney('off')
})
