/**
 * [F-UNDOHIST-02 W7b→W7 返工 F8/F9] 常规快照导入/B8 原门旅程（reader/off 两
 * 档；零隔离面）。锁面：未定稿点导入=B8 原门拦零打开框；显式保存→重点导入
 * 实字（同 id 论文改名 LWW）；同卷二次 noop；全程零隔离桥。卷=独立常规源库
 * 实例真实导出（造卷过程已迁出为 ./peer-rename-volume.ts——[F-XIMPE2E-01 P3
 * 提交C] 机械迁出，注释随迁；本 spec 调用仍传原 launchRegular——默认种子、
 * 断言、档位零变）。
 */
import { test, expect } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { arrangeDialogs, readMainDialogCountsVia } from '../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { makePeerRenameVolume } from './peer-rename-volume'
import {
  PAPER_A,
  TITLE_A,
  expectNoIsolationBridge,
  launchRegular,
  setupRegular
} from './w7-regular-env'

async function regularSnapshotJourney(rollout: string): Promise<void> {
  // 源签名卷：同 id 论文改名＋更晚 updated_at（LWW 判据），真实 UI 导出落盘
  const volume = await makePeerRenameVolume({ launchSource: (dir) => launchRegular(dir, 'reader'), paperId: PAPER_A })
  const { app, win, userData } = await setupRegular(rollout)
  const attemptDir = currentAttemptDirIfLinux()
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
    // T3 迁移：main 侧改 helper 窄桩＋真实计数（main 直读强证；renderer false 保留）
    // 原门拦（0 消费）→重点导入（1）→同卷 noop 二次导入（1）=openTimes:2
    await arrangeDialogs(app, attemptDir, { open: [volume.file], openTimes: 2 })
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByRole('button', { name: '数据与网络' }).click()
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
    expect(await win.evaluate(() => (globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened)).toBe(false)
    expect((await readMainDialogCountsVia(app, attemptDir)).open).toBe(0)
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
  guardHistoryCase()
  await regularSnapshotJourney('reader')
})

test('W7b 常规显式 off 档快照导入/B8 原门旅程：原门拦零打开框＋导入实字＋noop＋零隔离桥', async () => {
  guardHistoryCase()
  await regularSnapshotJourney('off')
})
