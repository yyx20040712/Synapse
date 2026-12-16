/**
 * W6 常规档（scripts/run-history-e2e.mjs 的 w6:regular 格——两种正常启动替代旧
 * 「无门装配」负证）。[W12-E3 §6.1] 旧「三入口零门＋零定稿文案」前提随唯一交付
 * 档死亡（批00 h-w6.log 首败实况），按表重写：默认与显式 lineage 各一独立
 * profile、两次启动同参数、不向应用漏旧参数。锁面：先造非空真实参与者（真实
 * 高亮）分别锁夹/图/卡异值拒绝（门文案、零读写/未切）、同值豁免零提示作负控，
 * 真实图主钮 S 后重新点击放行（过滤前后实字、卡题、课题 reload 回切）。
 * 断言一律真实文本。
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
const GATE_FOLDER_TEXT = '请先到脉络图定稿课题，再切换'
const GATE_GRAPH_TEXT = '请先定稿课题，再切换'

async function launchRegular(userData: string, explicitLineage = false): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 缺省启动不传 rollout；显式对照仅 lineage（W12-E3 §6.1——regular 两例各一独
  // 立 profile）。cwd＋args:['.']、退出确认 seam 默认开、首窗显式 show 兜底＋
  // DOMContentLoaded 等待。③-B：包目录由选择协议固定布局派生（守卫通过后到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    ...(explicitLineage ? { rollout: 'lineage' as const } : {}),
    waitDomContentLoaded: true
  })
}

async function setupRegular(
  explicitLineage: boolean
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), `synapse-w6-regular-${explicitLineage ? 'lineage' : 'default'}-`))
  const migrationApp = await launchRegular(userData, explicitLineage)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  // 两夹各归一篇（夹切/图切前后旧新文本可区分——列表刷新真实证据）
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
  const app = await launchRegular(userData, explicitLineage)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** 非空真实参与者三入口异值拦＋同值豁免负控＋S 后重点击放行（两启动共用旅程）。 */
async function runW6RegularJourney(app: ElectronApplication, win: Page): Promise<void> {
  // 不向应用漏旧参数（缺省=env 无 rollout；显式=恰 lineage）
  const envRollout = await app.evaluate(() => process.env.SYNAPSE_UNDO_ROLLOUT)
  expect(envRollout === undefined || envRollout === 'lineage', `rollout env=${String(envRollout)}`).toBe(true)
  // ── 空课题豁免窗内预物化夹 A 图会话（封口捕获向量=已物化会话集——S 后图域
  // 放行=已物化会话间的异值切换；未物化图在封口后换图需重新查凭证，属 D1=A
  // 凭证语义面（01b），本旅程不做新挂载放行）──
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const prePicker = win.getByTestId('lineage-nav-graph')
  await expect(prePicker, '挂载按库 scope 入主图（前提自证）').toContainText('主图', { timeout: 10_000 })
  await prePicker.click()
  const preItemA = win.locator('[data-testid="lineage-nav-graph-menu"] [data-folder-id]').filter({ hasText: FOLDER_NAME })
  await expect(preItemA).toBeVisible({ timeout: 5_000 })
  await preItemA.click()
  await expect(prePicker, '空课题豁免=换图放行（夹 A 物化）').toContainText(FOLDER_NAME, { timeout: 10_000 })
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  // 非空真实参与者：打开甲篇真实高亮（门前提=真实未定稿参与者）
  await win.getByText(TITLE).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
  // ── 入口一（选夹）异值拒绝：拦截文案一次＋选中态未变＋列表零写 ──
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(win.getByText(TITLE)).toBeVisible()
  const folderRowB = win.locator('.lib-fn-row', { hasText: FOLDER_B_NAME })
  await folderRowB.scrollIntoViewIfNeeded()
  await folderRowB.click()
  await expect(win.getByText(GATE_FOLDER_TEXT)).toBeVisible()
  await expect(win.locator('.lib-fn-row', { hasText: '全部文献' })).toHaveAttribute('aria-current', 'true')
  await expect(folderRowB).not.toHaveAttribute('aria-current', 'true')
  await expect(win.getByText(TITLE), '列表旧文本仍在（零 store 写）').toBeVisible()
  // 同值豁免负控：首现拦截提示消失后重击当前选中行（全部文献）——零新提示
  //（同图/同夹/同课题先同值豁免——脏态下同值不拦）
  await expect(win.getByText(GATE_FOLDER_TEXT)).toBeHidden({ timeout: 10_000 })
  const allRow = win.locator('.lib-fn-row', { hasText: '全部文献' })
  await allRow.scrollIntoViewIfNeeded()
  await allRow.click()
  await expect(win.getByText(GATE_FOLDER_TEXT)).not.toBeVisible()
  // ── 入口二（选图）异值拒绝：预物化夹 A 后脏态挂载目标主图被拦（W6b 文案、
  // 留在夹 A——挂载效应面）＋picker 点异夹图（夹 B）被拦（文案＋图名不变＋菜单
  // 收起：零 setFolder）──
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const pickerButton = win.getByTestId('lineage-nav-graph')
  await expect(pickerButton, '脏态挂载被拦——留在预物化夹 A').toContainText(FOLDER_NAME, { timeout: 10_000 })
  await pickerButton.click()
  const item = win.locator('[data-testid="lineage-nav-graph-menu"] [data-folder-id]').filter({ hasText: FOLDER_B_NAME })
  await expect(item).toBeVisible({ timeout: 5_000 })
  await item.click()
  await expect(win.getByText(GATE_GRAPH_TEXT)).toBeVisible()
  await expect(pickerButton, '当前图名不变（零 setFolder）').toContainText(FOLDER_NAME)
  await expect(win.locator('[data-testid="lineage-nav-graph-menu"]')).toHaveCount(0)
  // ── 入口三（课题）异值拒绝：新建即切被拦——卡在清单、留旧课题 ──
  await win.getByRole('button', { name: '课题', exact: true }).click()
  await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
  await win.locator('input[aria-label="新课题名称"]').fill('W6 常规乙课题')
  await win.locator('button.ws-create').click()
  await expect(win.getByText(GATE_FOLDER_TEXT)).toBeVisible()
  await expect(win.locator('.ws-card', { hasText: 'W6 常规乙课题' }), '新建被拒不删——卡在清单').toBeVisible()
  await expect(win.locator('.ws-card.on', { hasText: '默认课题' }), '留旧课题').toBeVisible()
  // ── 真实图主钮 S（清两侧）→ 重新点击放行（S 前脏态挂载目标主图仍拦——封口
  // 就在预物化夹 A 图上执行；捕获={主图,夹 A}＋甲篇 tab）──
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByTestId('lineage-nav-graph'), 'S 前挂载仍拦——留在夹 A').toContainText(FOLDER_NAME, { timeout: 10_000 })
  const graphSave = win.getByTestId('lineage-save-btn')
  await expect(graphSave).toBeVisible({ timeout: 10_000 })
  await graphSave.scrollIntoViewIfNeeded()
  await graphSave.click()
  await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
  // 放行一（选夹）：过滤前后实字（夹 A 行——当前 scope 全部文献下两篇都在列）
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(win.getByText(TITLE)).toBeVisible()
  await expect(win.getByText(TITLE_B)).toBeVisible()
  const folderRowA = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
  await folderRowA.scrollIntoViewIfNeeded()
  await folderRowA.click()
  await expect(folderRowA).toHaveAttribute('aria-current', 'true')
  await expect(win.getByText(TITLE), '夹 A 列表新文本在').toBeVisible()
  await expect(win.getByText(TITLE_B), '夹 B 文本被过滤（列表真实刷新）').toHaveCount(0)
  // 放行二（选图）：挂载夹 A 图（scope 跟随放行一，同值不拦）→S 后异值切换回
  // 主图（已物化集内——凭证有效放行；未物化夹 B 需重新查凭证=D1=A 面）——图名
  // 跟随＋甲卡随图域切换消失
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const picker2 = win.getByTestId('lineage-nav-graph')
  await expect(picker2, '挂载夹 A 图（同值放行）').toContainText(FOLDER_NAME, { timeout: 10_000 })
  await picker2.click()
  const itemMain = win.locator('[data-testid="lineage-nav-graph-menu"] [data-folder-id]').filter({ hasText: '主图' })
  await expect(itemMain).toBeVisible({ timeout: 5_000 })
  await itemMain.click()
  await expect(picker2, 'S 后异值换图放行——图名跟随主图').toContainText('主图', { timeout: 10_000 })
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE }), '夹 A 图卡片随切消失').toHaveCount(0)
  // 放行三（课题）：新建即切 reload→回切默认课题（reload 后库面随切；新建名与
  // 拦截段遗留卡可区分）
  await win.getByRole('button', { name: '课题', exact: true }).click()
  await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
  await win.locator('input[aria-label="新课题名称"]').fill('W6 常规丙课题')
  await win.locator('button.ws-create').click()
  await expect(win.locator('.rail-ws .lb')).toHaveText('W6 常', { timeout: 15_000 })
  await win.getByRole('button', { name: '课题', exact: true }).click()
  await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
  const defaultCard = win.locator('.ws-card', { hasText: '默认课题' })
  await defaultCard.scrollIntoViewIfNeeded()
  await defaultCard.click()
  await expect(win.locator('.rail-ws .lb')).toHaveText('默认课题', { timeout: 15_000 })
}

test('W6 常规默认启动真实窗口：非空参与者三入口异值拦＋同值豁免＋S 后三入口放行', async () => {
  guardHistoryCase()
  const { app, win } = await setupRegular(false)
  try {
    await runW6RegularJourney(app, win)
  } finally {
    await app.close()
  }
})

test('W6 常规显式 lineage 启动真实窗口：非空参与者三入口异值拦＋同值豁免＋S 后三入口放行', async () => {
  guardHistoryCase()
  const { app, win } = await setupRegular(true)
  try {
    await runW6RegularJourney(app, win)
    expect(await app.evaluate(() => process.env.SYNAPSE_UNDO_ROLLOUT)).toBe('lineage')
  } finally {
    await app.close()
  }
})
