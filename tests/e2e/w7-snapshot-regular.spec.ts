/**
 * [F-UNDOHIST-02 W7b→W12-E3 §6.1] 常规快照导入/B8 原门旅程（目标双启与两组对照
 * 保留——默认与显式 lineage 各一独立 profile）。旧「零隔离面」前提随唯一交付档
 * 死亡（批00 h-w7.log 首败实况），锁面按表：未定稿及仅 R 各自零打开框/零应用真
 * 实计数（main 侧 dialog 直读＋app_meta import_log 行数）；S 后重新发起——导入
 * 改名实字与 DB，第二次同卷 noop 零重复应用；全程七方法仍在。卷=独立常规源库
 * 实例真实导出（造卷过程已迁出 ./peer-rename-volume.ts；本 spec 调用传缺省
 * launchRegular——内层同迁不传旧参数）。
 */
import { test, expect } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { prepareOpenDialog, readMainDialogCountsVia } from '../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { makePeerRenameVolume } from './peer-rename-volume'
import {
  FOLDER_A,
  PAPER_A,
  TITLE_A,
  expectFullIsolationBridge,
  launchRegular,
  setupRegular
} from './w7-regular-env'

async function regularSnapshotJourney(explicitLineage: boolean): Promise<void> {
  // 源签名卷：同 id 论文改名＋更晚 updated_at（LWW 判据），真实 UI 导出落盘
  //（内层同迁：源实例 launcher=缺省 launchRegular，不传旧参数）
  const volume = await makePeerRenameVolume({ launchSource: (dir) => launchRegular(dir), paperId: PAPER_A })
  const { app, win, userData } = await setupRegular(explicitLineage)
  const attemptDir = currentAttemptDirIfLinux()
  // 应用真实计数（app_meta import_log——闸③导入账；零应用=零行）
  const importLogRows = async (): Promise<number> => {
    const row = (await liveDbScript(userData, 'get', "SELECT COUNT(*) c FROM app_meta WHERE key LIKE 'import_log:%'", [])) as { c: number }
    return row.c
  }
  try {
    // 接收端配对密钥
    await liveDbScript(userData, 'run',
      "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [`peer_sync_key:${volume.owner}`, volume.syncKey])
    // ── 未定稿（高亮 U=1）点导入：门拦——提示一次、零打开框、零应用 ──
    // [T6.1-B 等强对照] 普通列表无虚拟行（首启已核主图、篇在 FOLDER_A）：快照
    // 旅程先经唯一选夹入口进入 FOLDER_A 再开 A（U/R 拒、S 后实导、noop、桥方法
    // 与无盘/快照语义不改）
    await expectFullIsolationBridge(win)
    await win.locator(`.lib-fn-row[data-folder-id="${FOLDER_A}"]`).click()
    await expect(win.getByText(TITLE_A)).toBeVisible({ timeout: 10_000 })
    await win.getByText(TITLE_A).first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
    // T3 迁移：main 侧改 helper 窄桩＋真实计数（main 直读强证）
    const beforeOpen = await prepareOpenDialog(app, attemptDir, volume.file)
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByRole('button', { name: '数据与网络' }).click()
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
    expect((await readMainDialogCountsVia(app, attemptDir)).open, '未定稿=零打开框').toBe(0)
    expect(await importLogRows(), '未定稿=零应用').toBe(0)
    const titleBefore = await liveDbScript(userData, 'get', 'SELECT title FROM papers WHERE id = ?', [PAPER_A]) as { title: string }
    expect(titleBefore.title).toBe(TITLE_A)
    // ── 仅 R（逐篇显式保存）点导入：仍拦——零打开框/零应用（本篇保存不解除门）。
    // R 完成锚=U 轴灰点清（label 恒「定稿本篇」——旧四态 aria 已随 E2 退役） ──
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    const tabBar = win.getByRole('tablist', { name: '打开的文献' })
    await expect(tabBar.getByTestId('tab-dirty-dot')).toHaveCount(1, { timeout: 10_000 })
    const save = win.getByTestId('reader-toolbar-save')
    await save.scrollIntoViewIfNeeded()
    await save.click()
    await expect(tabBar.getByTestId('tab-dirty-dot')).toHaveCount(0, { timeout: 15_000 })
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByRole('button', { name: '数据与网络' }).click()
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
    expect((await readMainDialogCountsVia(app, attemptDir)).open, '仅 R=零打开框').toBe(0)
    expect(await importLogRows(), '仅 R=零应用').toBe(0)
    // ── S（真实图主钮定稿）后重新发起：导入改名实字与 DB ──
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const graphSave = win.getByTestId('lineage-save-btn')
    await expect(graphSave).toBeVisible({ timeout: 10_000 })
    await graphSave.scrollIntoViewIfNeeded()
    await graphSave.click()
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByRole('button', { name: '数据与网络' }).click()
    await beforeOpen()
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText(/已导入第 1 卷/)).toBeVisible({ timeout: 20_000 })
    expect((await readMainDialogCountsVia(app, attemptDir)).open, '放行后恰一打开框').toBe(1)
    expect(await importLogRows(), '放行后恰一应用账行').toBe(1)
    const titleAfter = await liveDbScript(userData, 'get', 'SELECT title FROM papers WHERE id = ?', [PAPER_A]) as { title: string }
    expect(titleAfter.title).toBe('W7R 快照改名')
    // ── 同卷二次 noop：实字＋零重复应用（账行不增） ──
    await beforeOpen()
    await win.getByRole('button', { name: '从文件导入快照' }).click()
    await expect(win.getByText('第 1 卷此前已导入，本次未重复应用')).toBeVisible({ timeout: 20_000 })
    expect((await readMainDialogCountsVia(app, attemptDir)).open, '第二次同卷真实打开').toBe(2)
    expect(await importLogRows(), 'noop 零重复应用').toBe(1)
    // 全程七方法仍在
    await expectFullIsolationBridge(win)
  } finally {
    await app.close()
  }
}

test('W7b 常规默认启动快照导入/B8 门旅程：未定稿及仅 R 零打开框零应用＋S 后导入实字＋noop＋七方法', async () => {
  guardHistoryCase()
  await regularSnapshotJourney(false)
})

test('W7b 常规显式 lineage 快照导入/B8 门旅程：未定稿及仅 R 零打开框零应用＋S 后导入实字＋noop＋七方法', async () => {
  guardHistoryCase()
  await regularSnapshotJourney(true)
})
