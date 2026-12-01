/**
 * W7 返工 F8/F9：常规档 e2e 共享环境与旅程单源（launch/setup/删页/关页/恢复
 * 旅程——注释随迁；快照旅程在 w7-snapshot-regular.spec 自持源卷构建）。断言
 * 一律真实文本＋真实库回读；零隔离桥负证（window.apiHistoryIsolation 恒缺席
 * ——无桥=零 evicted/scope-boundary 通道）。
 */
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { W7_REGULAR_BUILD_DIR, seedGraph, seedPaperPdf } from './w7-lifecycle-env'

export const PAPER_A = 'w7r-paper-a'
export const TITLE_A = 'W7R 甲文献'
export const PAPER_B = 'w7r-paper-b'
export const TITLE_B = 'W7R 乙文献'
const FOLDER_A = 'w7r-folder-a'
const FOLDER_A_NAME = 'W7R 甲夹'

export async function launchRegular(userData: string, rollout: string): Promise<ElectronApplication> {
  const app = await _electron.launch({
    cwd: W7_REGULAR_BUILD_DIR,
    args: ['.'],
    env: {
      ...process.env,
      SYNAPSE_USER_DATA: userData,
      SYNAPSE_UNDO_ROLLOUT: rollout,
      SYNAPSE_E2E_QUIT_AUTOCONFIRM: '1'
    } as Record<string, string>
  })
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.show()
  })
  await win.waitForLoadState('domcontentloaded')
  return app
}

export async function setupRegular(rollout: string): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), `synapse-w7-regular-${rollout}-`))
  const migrationApp = await launchRegular(userData, rollout)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seedPaperPdf(userData, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
  await seedPaperPdf(userData, PAPER_B, TITLE_B, `${PDF_KNOWN_TEXT} B`)
  // 两篇同夹＋A—B 边（A 的 edgeCount>0 → 删除走保护弹窗路径——非静默直删）
  await seedGraph(userData, {
    folders: [{ id: FOLDER_A, name: FOLDER_A_NAME }],
    nodes: [
      { paperId: PAPER_A, title: TITLE_A, year: 2026, folderId: FOLDER_A },
      { paperId: PAPER_B, title: TITLE_B, year: 2026, folderId: FOLDER_A }
    ],
    edges: [{ from: PAPER_A, to: PAPER_B }]
  })
  const app = await launchRegular(userData, rollout)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** 零隔离桥断言（无通道=零 evicted/scope-boundary 事件面可触——e2e 可观察面）。 */
export async function expectNoIsolationBridge(win: Page): Promise<void> {
  expect(await win.evaluate(() => window.apiHistoryIsolation === undefined)).toBe(true)
}

/** W7a 常规真删旅程（保护弹窗路径＋AI 级联门＋永久删除＋双播序＋幸存实字＋库端态）。 */
export async function regularDeleteJourney(win: Page, userData: string): Promise<void> {
  await expectNoIsolationBridge(win)
  await win.getByText(TITLE_A).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
  // 双播顺序探针（删除前挂；事件面=window.apiEvents）
  await win.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    const order: string[] = []
    const events = (window as unknown as {
      apiEvents?: { onFoldersChanged(cb: () => void): () => void; onLineageChanged(cb: () => void): () => void }
    }).apiEvents
    if (events === undefined) throw new Error('apiEvents 桥缺失')
    w.__w7rOrder = order
    events.onFoldersChanged(() => order.push('folders'))
    events.onLineageChanged(() => order.push('lineage'))
  })
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  const rowA = win.locator('.lib-row', { hasText: TITLE_A })
  await expect(rowA).toBeVisible({ timeout: 10_000 })
  await rowA.scrollIntoViewIfNeeded()
  await rowA.click({ button: 'right' })
  await win.locator('[data-testid="paper-row-menu"] button', { hasText: '删除文献' }).click()
  await expect(win.getByText('删除文献？')).toBeVisible({ timeout: 5_000 })
  await win.getByRole('button', { name: '删除文献', exact: true }).last().click()
  // AI 域级联门第二窗（合计>0 直出——有则放行，无则已直删）
  try {
    await win.getByRole('button', { name: '确认删除', exact: true }).click({ timeout: 5_000 })
  } catch {
    // 零 AI 资产：无第二窗
  }
  await expect(win.getByText(TITLE_B)).toBeVisible({ timeout: 10_000 })
  await expect(win.getByText(TITLE_A)).toHaveCount(0)
  // 双播顺序（IPC 事件异步到达——轮询至相等）
  await expect(async () => {
    expect(await win.evaluate(() => (window as unknown as { __w7rOrder: string[] }).__w7rOrder)).toEqual(['folders', 'lineage'])
  }).toPass({ timeout: 10_000 })
  // 库端态：永久删除＋批注级联清零；隔离桥仍缺席（删除后零隔离调用面）
  const papers = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM papers WHERE id = ?', [PAPER_A])) as { c: number }
  expect(papers.c).toBe(0)
  const annotations = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM annotations WHERE paper_id = ?', [PAPER_A])) as { c: number }
  expect(annotations.c).toBe(0)
  await expectNoIsolationBridge(win)
}

/** W7d 常规关页旅程（B8 路径同步原样——零隔离面）：真关页二选＋重开保留行。 */
export async function regularCloseJourney(win: Page, userData: string): Promise<void> {
  await expectNoIsolationBridge(win)
  await win.getByText(TITLE_A).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
  // 关页取消一次（「否」）：tab 仍在、行保留
  const tab = win.locator('.rdr-tab', { hasText: TITLE_A })
  await tab.scrollIntoViewIfNeeded()
  await tab.locator('.rdr-tab-close').click()
  await expect(win.getByText('当前文件未被标记为已保存，是否确认关闭？')).toBeVisible({ timeout: 5_000 })
  await win.getByRole('button', { name: '否', exact: true }).click()
  await expect(tab).toBeVisible({ timeout: 5_000 })
  // 真关页（「是」）：tab 移除；已提交批注行保留（B8 关页不清库）
  await tab.locator('.rdr-tab-close').click()
  await expect(win.getByTestId('close-tab-confirm-yes')).toBeVisible({ timeout: 5_000 })
  await win.getByTestId('close-tab-confirm-yes').click()
  await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toHaveCount(0)
  const rows = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM annotations WHERE paper_id = ?', [PAPER_A])) as { c: number }
  expect(rows.c).toBe(1)
  // 重开：旧行可见；隔离桥仍缺席（全程零隔离调用面）
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await win.getByText(TITLE_A).first().dblclick()
  await expect(win.locator('.rdr-tab', { hasText: TITLE_A })).toBeVisible({ timeout: 10_000 })
  await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
  await expectNoIsolationBridge(win)
}

/** W7c 常规恢复旅程（F9 返工：先取消替换确认——defer→reopen 置 pendingChip
 *  使确认窗确定性出现，与隔离旅程同机制；零隔离面断言保持）。seed 槽→恢复→
 *  确认窗→取消（槽保留零恢复）→再恢复→确认替换→副本文字/队列落库→槽
 *  release→恢复前/中/后零隔离桥。 */
export async function regularRecoveryJourney(win: Page, userData: string): Promise<void> {
  const slotPath = join(userData, 'recovery', 'default', 'lineage-session.json')
  mkdirSync(dirname(slotPath), { recursive: true })
  writeFileSync(
    slotPath,
    JSON.stringify({
      type: 'lineage-session',
      schemaVersion: 1,
      token: 'tok-w7r-rec',
      writtenAt: new Date().toISOString(),
      lastWriterSession: 'ghost-w7r',
      payload: {
        folderId: '__main__',
        graph: {
          nodes: [
            { id: 'w7r-node', paperId: PAPER_A, title: TITLE_A, year: 2026, month: 1, slot: 0, x: 20, y: 20, folderId: '__main__', createdAt: 't', updatedAt: 't' }
          ],
          edges: [],
          lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'],
          floatingNotes: [{ id: 'fn-w7r', folderId: '__main__', x: 10, y: 10, content: '常规恢复正文丙', createdAt: 't', updatedAt: 't' }]
        },
        // 副本队列=悬浮笔记 upsert（upsert 幂等可落库——不依赖主图既有节点行）
        queue: [{ kind: 'upsert-floating-note', input: { id: 'fn-w7r-2', folderId: '__main__', x: 30, y: 30, content: '常规恢复追加笔记' }, isNew: true }],
        draft: null
      }
    })
  )
  await expectNoIsolationBridge(win)
  await win.reload()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  const bar = win.getByTestId('recovery-bar')
  await expect(bar).toBeVisible({ timeout: 20_000 })
  // F9 先取消：defer→reopen 置 pendingChip（与隔离旅程同机制——确认窗确定性
  // 出现）→恢复→「取消」→零恢复（副本文字不可见、槽与条保留）；恢复前零隔离桥
  await win.getByTestId('recovery-defer').click()
  await expect(win.getByTestId('recovery-reopen')).toBeVisible({ timeout: 5_000 })
  await win.getByTestId('recovery-reopen').click()
  await expect(win.getByTestId('recovery-bar')).toBeVisible({ timeout: 5_000 })
  await win.getByTestId('recovery-restore').click()
  await win.getByText('用副本替换当前图？').waitFor({ state: 'visible', timeout: 10_000 })
  await win.getByRole('button', { name: '取消', exact: true }).click()
  await expect(win.getByText('常规恢复正文丙')).toHaveCount(0)
  await expect(win.getByTestId('recovery-bar')).toBeVisible({ timeout: 10_000 })
  expect(existsSync(slotPath)).toBe(true)
  await expectNoIsolationBridge(win)
  // 再恢复→确认替换（pendingChip 仍在——确认窗再现）
  await win.getByTestId('recovery-restore').click()
  await win.getByText('用副本替换当前图？').waitFor({ state: 'visible', timeout: 10_000 })
  await win.getByRole('button', { name: '替换并恢复', exact: true }).click()
  await expect(win.locator('.tl-note-text', { hasText: '常规恢复正文丙' })).toBeVisible({ timeout: 15_000 })
  // 零隔离桥（恢复中途断言——无桥=零 scope-boundary/evicted 通道可触）
  await expectNoIsolationBridge(win)
  await win.getByTestId('lineage-mode-edit').click()
  await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
  await win.getByTestId('lineage-save-btn').click()
  await expect(win.getByTestId('lineage-save-btn')).toBeDisabled({ timeout: 15_000 })
  const noteRow = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) c FROM floating_notes WHERE id = ?', ['fn-w7r-2'])) as { c: number }
  expect(noteRow.c).toBe(1)
  await expect(bar).toHaveCount(0, { timeout: 15_000 })
  for (let i = 0; i < 50 && existsSync(slotPath); i += 1) {
    await new Promise((r) => setTimeout(r, 200))
  }
  expect(existsSync(slotPath)).toBe(false)
  await expectNoIsolationBridge(win)
}

/** 常规 spec 统一启用守卫（显式 runner 标志——零标志=skip 非通过）。 */
export function skipUnlessRegularE2E(): void {
  test.skip(process.env.SYNAPSE_W7_REGULAR_E2E !== '1', 'W7 常规负向由 node scripts/run-w7-isolation-e2e.mjs 显式启用')
}
