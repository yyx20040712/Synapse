/**
 * W6 常规负向（F-UNDOHIST-02 W6；scripts/run-history-e2e.mjs 的 w6:regular
 * 格——常规包 `.e2e-history-builds/<runId>/regular`＋rollout reader/off 两档）。
 * 锁面：常规构建与显式 off=零门装配负证——三入口（选夹/选图/点卡）零拦截文
 * 案、DOM 零「定稿」字样（零 finalize 按钮沿 W5 负向）、原切换行为照常（夹切
 * 换列表刷新、图切换、课题切换 reload）。断言一律真实文本。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { guardHistoryCase, historyActiveRuntime } from '../utils/history-e2e-case'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, seedLineageGraph } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'

const PAPER_ID = 'w6-regular-paper'
const TITLE = 'W6 门文献'
const PAPER_B_ID = 'w6-regular-paper-b'
const TITLE_B = 'W6 乙文献'
const FOLDER_ID = 'w6-folder-a'
const FOLDER_NAME = 'W6 门夹'
const FOLDER_B_NAME = 'W6 乙夹'

async function launchRegular(userData: string, rollout: string): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 常规负向档口径保留：cwd＋args:['.']、rollout 两档透传、退出确认 seam 默认
  // 开、首窗显式 show 兜底＋DOMContentLoaded 等待。③-B：包目录由选择协议固定
  // 布局派生（historyActiveRuntime——守卫通过后才到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    rollout,
    waitDomContentLoaded: true
  })
}

async function setupRegular(
  rollout: string
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), `synapse-w6-regular-${rollout}-`))
  const migrationApp = await launchRegular(userData, rollout)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  // 两夹各归一篇（F2 返工：夹切/图切前后旧新文本可区分——列表刷新真实证据）
  for (const [paperId, title, pdfText] of [[PAPER_ID, TITLE, PDF_KNOWN_TEXT], [PAPER_B_ID, TITLE_B, `${PDF_KNOWN_TEXT} B`]] as const) {
    const bytes = createTinyPdf(pdfText)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, title, paperId)
  }
  await seedLineageGraph(userData, {
    folders: [
      { id: FOLDER_ID, name: FOLDER_NAME },
      { id: 'w6-folder-b', name: FOLDER_B_NAME }
    ],
    nodes: [
      { paperId: PAPER_ID, title: TITLE, year: 2026, folderId: FOLDER_ID },
      { paperId: PAPER_B_ID, title: TITLE_B, year: 2026, folderId: 'w6-folder-b' }
    ]
  })
  const app = await launchRegular(userData, rollout)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

async function assertRegularNegativeFullChain(win: Page): Promise<void> {
  // 入口一（选夹）：放行——夹选中态转移+列表真实刷新（F2：旧文本消失新文本出现）
  await expect(win.getByText(TITLE)).toBeVisible()
  await expect(win.getByText(TITLE_B)).toBeVisible()
  const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
  await folderRow.scrollIntoViewIfNeeded()
  await folderRow.click()
  await expect(folderRow).toHaveAttribute('aria-current', 'true')
  await expect(win.getByText(TITLE), '夹 A 列表新文本在').toBeVisible()
  await expect(win.getByText(TITLE_B), '夹 B 文本被过滤（列表真实刷新）').toHaveCount(0)
  // 零门文案零「定稿」字样（零门装配负证——主保存钮保持四态原语义：W5 薄钮退役后负锚迁主钮）
  await expect(win.getByText('请先到脉络图定稿课题，再切换')).toHaveCount(0)
  await expect(win.getByText('请先定稿课题，再切换')).toHaveCount(0)
  await expect(win.getByText('定稿进行中，请稍候')).toHaveCount(0)
  // 入口二（选图）：放行——真实换图（F2：挂载已入夹 A 图，picker 显式点夹 B 图；
  // 画布旧新卡片文本可区分）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const graphSave = win.getByTestId('lineage-save-btn')
  await expect(graphSave).toBeVisible({ timeout: 5_000 })
  expect(await graphSave.getAttribute('title')).not.toContain('定稿课题')
  expect(await graphSave.textContent()).not.toContain('定稿课题')
  await expect(win.getByTestId('lineage-finalize-result')).toHaveCount(0)
  const pickerButton = win.getByTestId('lineage-nav-graph')
  await expect(pickerButton, '挂载已按库 scope 入夹 A 图（前提自证）').toContainText(FOLDER_NAME, { timeout: 10_000 })
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE }), '夹 A 图卡片在').toBeVisible({ timeout: 10_000 })
  await pickerButton.click()
  const item = win.locator('[data-testid="lineage-nav-graph-menu"] [data-folder-id]').filter({ hasText: FOLDER_B_NAME })
  await expect(item).toBeVisible({ timeout: 5_000 })
  await item.click()
  await expect(pickerButton, '真实换图——图名跟随夹 B').toContainText(FOLDER_B_NAME, { timeout: 10_000 })
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B }), '夹 B 图卡片出现').toBeVisible({ timeout: 10_000 })
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE }), '夹 A 图卡片消失').toHaveCount(0)
  // 入口三（点卡）：放行——新建即切 reload（原行为）
  await win.getByRole('button', { name: '课题', exact: true }).click()
  await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
  await win.locator('input[aria-label="新课题名称"]').fill('W6 常规乙课题')
  await win.locator('button.ws-create').click()
  await expect(win.locator('.rail-ws .lb')).toHaveText('W6 常', { timeout: 15_000 })
  // 已有异课题卡真实切换（F2：点已有卡回默认课题——reload+库面随切）
  await win.getByRole('button', { name: '课题', exact: true }).click()
  await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
  const defaultCard = win.locator('.ws-card', { hasText: '默认课题' })
  await defaultCard.scrollIntoViewIfNeeded()
  await defaultCard.click()
  await expect(win.locator('.rail-ws .lb')).toHaveText('默认课题', { timeout: 15_000 })
  // 终态负证（零门装配）
  await expect(win.getByText('请先到脉络图定稿课题，再切换')).toHaveCount(0)
  await expect(win.getByText('定稿进行中，请稍候')).toHaveCount(0)
  await expect(win.locator('body')).not.toContainText('定稿')
}

test('W6 常规 reader 档真实窗口：三入口零门+原切换行为照常+零定稿文案', async () => {
  guardHistoryCase()
  const { app, win } = await setupRegular('reader')
  try {
    await assertRegularNegativeFullChain(win)
    // 无隔离桥（W5 负向沿承）
    const bridge = await win.evaluate(() => window.apiHistoryIsolation === undefined)
    expect(bridge).toBe(true)
  } finally {
    await app.close()
  }
})

test('W6 常规 off 档真实窗口：三入口零门+原切换行为照常+零定稿文案', async () => {
  guardHistoryCase()
  const { app, win } = await setupRegular('off')
  try {
    await assertRegularNegativeFullChain(win)
    const bridge = await win.evaluate(() => window.apiHistoryIsolation === undefined)
    expect(bridge).toBe(true)
  } finally {
    await app.close()
  }
})
