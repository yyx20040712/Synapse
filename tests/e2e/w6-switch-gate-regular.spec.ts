/**
 * W6 常规档（scripts/run-history-e2e.mjs 的 w6:regular 格——两种正常启动替代旧
 * 「无门装配」负证）。[W12-E3 §6.1] 旧「三入口零门＋零定稿文案」前提随唯一交付
 * 档死亡（批00 h-w6.log 首败实况），按表重写：默认与显式 lineage 各一独立
 * profile、两次启动同参数、不向应用漏旧参数。锁面：先造非空真实参与者（真实
 * 高亮）分别锁夹/图/卡异值拒绝（门文案、零读写/未切）、同值豁免零提示作负控，
 * 真实图主钮 S 后重新点击放行（过滤前后实字、卡题、课题 reload 回切）。
 * [T6.1-B 等强对照] 普通列表无虚拟行：来源/目标断言锚=实夹行 aria-current 与
 * 本夹列表实字；放行段改异值真切（夹 A→夹 B）保持「切前只见来源、切后只见目
 * 标，前后唯一选中互换」。断言一律真实文本。
 */
import { createWorkspaceAndSwitch, currentTopic, topicRow, workspaceName } from './helpers/workspace-directory'
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { guardHistoryCase, historyActiveRuntime } from '../utils/history-e2e-case'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, seedLineageGraph } from './e2e-env'
import { expectGraphSwitchBlocked, reopenSourceGraph, switchGraphViaDirectory } from './helpers/directory-graph'
import { launchSynapse } from '../utils/e2e-launch'

const PAPER_ID = 'w6-regular-paper'
const TITLE = 'W6 门文献'
const PAPER_B_ID = 'w6-regular-paper-b'
const TITLE_B = 'W6 乙文献'
const FOLDER_ID = 'w6-folder-a'
const FOLDER_NAME = 'W6 门夹'
const FOLDER_B_NAME = 'W6 乙夹'
const GATE_FOLDER_TEXT = '请先在文献库、阅读器或脉络图定稿当前文件夹，再切换'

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
  // [UI01] 先后访问主图与甲图。只有浏览，没有待定稿工作。
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图', { timeout: 10_000 })
  await switchGraphViaDirectory(win, FOLDER_ID, FOLDER_NAME)
  await expect(win.locator('.tl-card', { hasText: TITLE })).toBeVisible()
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
  // [T6.1-B 等强对照] 来源=已核 C（预物化后的夹 A 行）——「全部文献」虚拟行随
  // 退役删除，选中/列表断言锚=实夹行；拒绝=零 select、零目标读、零广播
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(win.getByText(TITLE)).toBeVisible()
  const folderRowA = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
  const folderRowB = win.locator('.lib-fn-row', { hasText: FOLDER_B_NAME })
  await folderRowB.scrollIntoViewIfNeeded()
  await folderRowB.click()
  await expect(win.getByText(GATE_FOLDER_TEXT)).toBeVisible()
  await expect(folderRowA).toHaveAttribute('aria-current', 'true')
  await expect(folderRowB).not.toHaveAttribute('aria-current', 'true')
  await expect(win.getByText(TITLE), '列表旧文本仍在（零 store 写）').toBeVisible()
  // 同值豁免负控：首现拦截提示消失后重击当前选中行（夹 A）——零新提示
  //（同图/同夹/同课题先同值豁免——脏态下同值不拦）
  await expect(win.getByText(GATE_FOLDER_TEXT)).toBeHidden({ timeout: 10_000 })
  await folderRowA.scrollIntoViewIfNeeded()
  await folderRowA.click()
  await expect(win.getByText(GATE_FOLDER_TEXT)).not.toBeVisible()
  // 同夹仍能看图；从图回到目录请求乙图被拒，重回甲图仍见原卡。
  await reopenSourceGraph(win, FOLDER_NAME)
  await expectGraphSwitchBlocked(win, FOLDER_ID, 'w6-folder-b')
  await expect(win.getByText(TITLE)).toBeVisible()
  await reopenSourceGraph(win, FOLDER_NAME)
  await expect(win.locator('.tl-card', { hasText: TITLE })).toBeVisible()
  await expect(win.getByText(GATE_FOLDER_TEXT)).toBeHidden({ timeout: 10_000 })
  // ── 入口三（课题）异值拒绝：新建即切被拦——行在清单、留旧课题 ──
  await createWorkspaceAndSwitch(win, 'W6 常规乙课题')
  await expect(win.getByText(GATE_FOLDER_TEXT)).toBeVisible()
  await expect(topicRow(win, 'W6 常规乙课题'), '新建被拒不删').toBeVisible()
  await expect(currentTopic(win).locator('.ws-tree-name'), '留旧课题').toHaveText('默认课题')
  // 在甲图主动定稿，未接纳的切换不应重放。
  await reopenSourceGraph(win, FOLDER_NAME)
  const graphSave = win.getByTestId('lineage-save-btn')
  await expect(graphSave).toBeVisible({ timeout: 10_000 })
  await graphSave.scrollIntoViewIfNeeded()
  await graphSave.click()
  await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
  // 放行一（选夹）：异值真放行（不能以点击已选甲替代异值放行）——切前只见来源
  // （夹 A 行唯一选中、只见甲篇）、切后只见目标（夹 B 行唯一选中、只见乙篇），
  // 前后唯一选中互换、过滤实字两向可区分
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(folderRowA).toHaveAttribute('aria-current', 'true')
  await expect(win.getByText(TITLE), '切前只见来源篇').toBeVisible()
  await expect(win.getByText(TITLE_B), '切前目标篇不在来源夹列表').toHaveCount(0)
  await folderRowB.scrollIntoViewIfNeeded()
  await folderRowB.click()
  await expect(folderRowA, '放行=原夹退出选中').not.toHaveAttribute('aria-current', 'true')
  await expect(folderRowB).toHaveAttribute('aria-current', 'true')
  await expect(win.getByText(TITLE_B), '切后只见目标篇（列表真实刷新）').toBeVisible()
  await expect(win.getByText(TITLE), '来源篇被过滤').toHaveCount(0)
  // 放行二（选图）：从库返回甲夹，再经目录进入主图。
  await folderRowA.click()
  await expect(folderRowA).toHaveAttribute('aria-current', 'true')
  await expect(win.getByText(TITLE)).toBeVisible()
  await expect(win.getByText(TITLE_B)).toHaveCount(0)
  await reopenSourceGraph(win, FOLDER_NAME)
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE }), '甲卡随甲图重挂真实回挂').toBeVisible({ timeout: 10_000 })
  await switchGraphViaDirectory(win, '__main__', '主图')
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE }), '夹 A 图卡片随切消失').toHaveCount(0)
  // 放行三（课题）：新建即切 reload→回切默认课题（reload 后库面随切；新建名与
  // 拦截段已建课题可区分）
  await createWorkspaceAndSwitch(win, 'W6 常规丙课题')
  await expect(workspaceName(win)).toHaveText('W6 常规丙课题', { timeout: 15_000 })
  await expect(currentTopic(win).locator('.ws-tree-name')).toHaveText('W6 常规丙课题')
  const defaultTopic = topicRow(win, '默认课题')
  await defaultTopic.scrollIntoViewIfNeeded()
  await defaultTopic.click()
  await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 15_000 })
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
