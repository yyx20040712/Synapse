/**
 * W6 切换定稿门隔离验收（F-UNDOHIST-02 W6；显式隔离构建+临时课题目录，逐阶段
 * setup）。真实 UI 驱动三入口门：库页选夹/右键进图（W6a 文案）、图页 picker
 * （W6b 文案）、课题卡与新建即切（W6a/W6c 文案）、busy 三面共用文案、定稿后
 * 放行全链、全新空课题豁免（裁决 13）。异图被拦分支由 jsdom
 * lineage-switch-gate.test.tsx 承接（已决④）。断言一律真实文本（1024×768 滚动
 * 锚定）。常规 reader/off 负向在 w6-switch-gate-regular.spec.ts（同一轮常规产物）。
 * [T6.1-B 等强对照] 普通列表无虚拟行（「全部文献」随退役删除）：门例种子一律
 * nodeFolderId='__main__' 把来源篇置主图（选中/列表断言锚=实主图行）；带另一
 * 实夹作异值目标。原「去文献库被拦（图≠库 scope）」链随图挂载依据改签退役，
 * 按已审 graph-delta 单列复审改为最早 Rail 保护例：裸 Rail 恢复已有活动篇经
 * 同夹 select(expected=C,targetFolderId=C.folderId,paperId=activeId) 核属——
 * 错属不进旧篇、不增第二标注、不重放；同夹实篇正常恢复；乙夹选中与列表不变
 * （受控错属卡点侧板的零广播/零改选反例在 U lineage-switch-gate.test.tsx）。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { guardHistoryCase, historyActiveRuntime } from '../utils/history-e2e-case'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, seedLineageGraph, liveDbScript } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'
import {
  annotationIdOf,
  armAnnotationWriteRejection,
  disarmAnnotationWriteRejection,
  finalizeSealEvents,
  installFinalizeIoGate,
  assertRejectionsAttributed,
  releaseAllFinalizeGate,
  releaseFinalizeGate,
  sessionGenerationOf,
  waitAnnotationRejectionObserved,
  waitForFinalizeEvent
} from './helpers/w11-t-finalize-io'

const PAPER_ID = 'w6-gate-paper'
const TITLE = 'W6 门文献'
const PAPER_B_ID = 'w6-gate-paper-b'
const TITLE_B = 'W6 乙文献'
const FOLDER_ID = 'w6-folder'
const FOLDER_NAME = 'W6 门夹'
const FOLDER_B_NAME = 'W6 乙夹'
const REQUIRED_TEXT = '请先在文献库、阅读器或脉络图定稿当前文件夹，再切换'
const REQUIRED_GRAPH_TEXT = '请先定稿当前文件夹，再切换'
const BUSY_TEXT = '定稿进行中，请稍候'

async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 缺省启动不注入 rollout（W12-E3 §6.1：撤销历史恒交付）；cwd＋args:['.']、
  // 退出确认 seam 默认开、首窗显式 show 兜底＋DOMContentLoaded 等待。③-B：包
  // 目录由选择协议固定布局派生（historyActiveRuntime——守卫通过后才到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    waitDomContentLoaded: true
  })
}

/** C5：每阶段各自新建 SYNAPSE_USER_DATA+独立 app 实例；首启迁移→close→seed→launch */
async function setupStage(
  seed: (userData: string) => Promise<void>
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w6-iso-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seed(userData)
  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** 门例：来源篇在主图，目标为非主夹；F2 再给目标夹放一篇，区分切换前后的实字。 */
async function seedPaperAndGraph(userData: string, source = '__main__', withTarget = false): Promise<void> {
  const entries = [{ id: PAPER_ID, title: TITLE, folderId: source, pdf: PDF_KNOWN_TEXT }]
  if (withTarget) entries.push({ id: PAPER_B_ID, title: TITLE_B, folderId: 'w6-folder-b', pdf: `${PDF_KNOWN_TEXT} B` })
  for (const { id, title, pdf } of entries) {
    const bytes = createTinyPdf(pdf)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, title, id)
  }
  const folders = [{ id: FOLDER_ID, name: FOLDER_NAME }]
  if (withTarget) folders.push({ id: 'w6-folder-b', name: FOLDER_B_NAME })
  await seedLineageGraph(userData, {
    folders,
    nodes: entries.map(({ id, title, folderId }) => ({
      paperId: id, title: folderId === '__main__' ? 'W6 主图节点' : title, folderId, year: 2026
    }))
  })
}

/** 真实画高亮一次（未定稿修订源——自动保存落库；title 可指定目标篇） */
async function highlightOnce(win: Page, title: string = TITLE): Promise<void> {
  await win.getByText(title).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
}

async function expectGateToast(win: Page, text: string): Promise<void> {
  await expect(win.getByText(text)).toBeVisible({ timeout: 5_000 })
}

/** [F4] 真实落库读回（liveDbScript 独立查态——不以 UI 计数替代落库证据） */
async function annotationRowsPersisted(userData: string): Promise<number> {
  const rows = (await liveDbScript(
    userData,
    'all',
    'SELECT id, comment, quote_text FROM annotations WHERE paper_id = ? ORDER BY created_at',
    [PAPER_ID]
  )) as Array<{ id: string }>
  return rows.length
}

async function gotoFinalizeAndClick(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  // [W11 片 F] 定稿命令入口=图主保存钮（W5 薄钮退役——主保存取代旁路）
  const finalizeButton = win.getByTestId('lineage-save-btn')
  await expect(finalizeButton).toBeVisible({ timeout: 10_000 })
  await finalizeButton.scrollIntoViewIfNeeded()
  await finalizeButton.click()
}

/** [W11-T] 真实批注编辑器输入＋真实 blur（造实际 reader 写——失败窗/在途扣交付前置） */
async function editAnnotationComment(win: Page, text: string): Promise<void> {
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  await expect(editor).toBeVisible()
  const ta = editor.getByRole('textbox', { name: '批注内容' })
  await ta.fill(text)
  await ta.blur()
}

test('W6a 隔离档库页点异夹被拦：选中态未变+列表旧文本仍在+toast=W6a 文案', async () => {
  guardHistoryCase()
  // [T6.1-B] 来源篇落主图（普通列表无虚拟行——门例锚=实主图行）
  const { app, win, userData } = await setupStage(seedPaperAndGraph)
  try {
    await highlightOnce(win)
    // [F4] 真实落库证据：标注行已持久化（独立查态）后才进入门步骤
    expect(await annotationRowsPersisted(userData), '高亮已真实落库（自动保存落定）').toBeGreaterThan(0)
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(win.getByText(TITLE)).toBeVisible()
    const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    const mainRow = win.locator('.lib-fn-row[data-folder-id="__main__"]')
    await folderRow.scrollIntoViewIfNeeded()
    await folderRow.click()
    await expectGateToast(win, REQUIRED_TEXT)
    await expect(mainRow, '主图行选中态未变（来源=已核 C，零 select）').toHaveAttribute('aria-current', 'true')
    await expect(folderRow, '夹选中态未变').not.toHaveAttribute('aria-current', 'true')
    await expect(win.getByText(TITLE), '列表旧文本仍在（零 store 写）').toBeVisible()
  } finally {
    await app.close()
  }
})

test('W6a 隔离档定稿后重点夹放行：结果行 success+列表真实刷新（F2——旧文本消失新文本出现）', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage((u) => seedPaperAndGraph(u, FOLDER_ID, true))
  try {
    // [T6.1-B 等强对照] 隔离档从来源夹高亮（普通列表无虚拟行——先经唯一选夹入口
    // 进 FOLDER_A，零工作=空课题豁免放行）、定稿、切乙夹：切前只见来源、切后只
    // 见目标，前后唯一选中互换（F2 旧文本消失新文本出现锚不变）
    const folderRowA = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    await folderRowA.scrollIntoViewIfNeeded()
    await folderRowA.click()
    await expect(folderRowA).toHaveAttribute('aria-current', 'true', { timeout: 5_000 })
    await highlightOnce(win, TITLE)
    await gotoFinalizeAndClick(win)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    // 放行前：来源夹 scope——只见来源篇（切前唯一选中=夹 A）
    await expect(win.getByText(TITLE)).toBeVisible()
    await expect(win.getByText(TITLE_B)).toHaveCount(0)
    const folderRowB = win.locator('.lib-fn-row', { hasText: FOLDER_B_NAME })
    await folderRowB.scrollIntoViewIfNeeded()
    await folderRowB.click()
    await expect(folderRowA, '放行=夹选中态转移（原夹退出选中）').not.toHaveAttribute('aria-current', 'true')
    await expect(folderRowB, '目标夹唯一选中').toHaveAttribute('aria-current', 'true')
    await expect(win.getByText(TITLE_B), '夹 B 新文本在').toBeVisible()
    await expect(win.getByText(TITLE), '夹 A 文本被过滤（列表真实刷新）').toHaveCount(0)
    await expect(win.getByText(REQUIRED_TEXT)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('W6c 隔离档新建课题即切被拦：新课题卡仍在清单（不删）+toast 文案', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage(seedPaperAndGraph)
  try {
    await highlightOnce(win)
    await win.getByRole('button', { name: '课题', exact: true }).click()
    await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
    await win.locator('input[aria-label="新课题名称"]').fill('W6 新课题')
    await win.locator('button.ws-create').click()
    await expectGateToast(win, REQUIRED_TEXT)
    await expect(win.locator('.ws-card', { hasText: 'W6 新课题' }), '新建被拒不删——卡在清单').toBeVisible()
    await expect(win.locator('.ws-card.on', { hasText: '默认课题' }), '留旧课题').toBeVisible()
    await expect(win.getByText(REQUIRED_GRAPH_TEXT)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('W6c 隔离档定稿后新建课题点卡放行：reload 后进入新课题（页面实字）', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage(seedPaperAndGraph)
  try {
    await highlightOnce(win)
    await gotoFinalizeAndClick(win)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    await win.getByRole('button', { name: '课题', exact: true }).click()
    await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
    await win.locator('input[aria-label="新课题名称"]').fill('W6 新课题')
    await win.locator('button.ws-create').click()
    // 成功切换=location.reload（Electron 同 webContents——win 句柄仍有效）
    await expect(win.locator('.rail-ws .lb')).toHaveText('W6 新', { timeout: 15_000 })
    await win.getByRole('button', { name: '课题', exact: true }).click()
    await expect(win.locator('.ws-card.on', { hasText: 'W6 新课题' })).toBeVisible({ timeout: 10_000 })
  } finally {
    await app.close()
  }
})

test('W6 busy 隔离档真实写在途点夹：toast=「定稿进行中，请稍候」（[W11-T] 扣交付）', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(seedPaperAndGraph)
  try {
    await highlightOnce(win)
    // [W11-T] 真实写在途：D 门武装→批注正文 blur→委托提交后扣回执交付
    // （真实写已提交 main，回执未达 renderer——settleParticipants 在途）
    await installFinalizeIoGate(app, { holdReplyOp: 'annotation-comment-save' })
    await editAnnotationComment(win, 'W6 busy 在途批注正文')
    const heldBusy = await waitForFinalizeEvent(app, 'hold-reply', 'annotation-comment-save')
    // [W11-T 回炉 W2 项] 外层信封代际非空且属于目标会话
    expect(heldBusy.gen, '外层信封代际非空').toBeTruthy()
    expect(heldBusy.gen).toBe(await sessionGenerationOf(win))
    expect(heldBusy.status).toBe('committed')
    await gotoFinalizeAndClick(win)
    const library = win.getByRole('button', { name: '文献库', exact: true })
    const picker = win.getByTestId('lineage-nav-graph')
    const title = win.getByTestId('lineage-graph-title')
    // [T6.5 / INV-187] 侧栏先拦离图；仍可从图选择器尝试进入同一个异夹。
    await library.click()
    await expectGateToast(win, BUSY_TEXT)
    await expect(title).toHaveText('主图')
    await expect(win.locator('.lib-fn-row')).toHaveCount(0)
    // 等首条消失，不能用侧栏提示替选夹作证。
    await expect(win.getByText(BUSY_TEXT)).toHaveCount(0, { timeout: 8_000 })
    await picker.click()
    const target = win.getByRole('option', { name: FOLDER_NAME, exact: true })
    await target.scrollIntoViewIfNeeded()
    await target.click()
    await expectGateToast(win, BUSY_TEXT)
    await expect(picker).toContainText('主图')
    await expect(win.locator('.tl-card', { hasText: 'W6 主图节点' })).toBeVisible()
    expect(await finalizeSealEvents(app)).toHaveLength(0)
    // 收尾：测试进程释放扣交付让定稿落定（环境清场，不残留在途写）
    await releaseFinalizeGate(app)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    await expect(title).toHaveText('主图')
    await library.click()
    const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    await expect(win.locator('.lib-fn-row[aria-current="true"]')).toContainText('主图')
    await expect(win.getByText(TITLE)).toBeVisible()
    await expect(folderRow).not.toHaveAttribute('aria-current', 'true')
    await folderRow.scrollIntoViewIfNeeded()
    await folderRow.click()
    await expect(folderRow).toHaveAttribute('aria-current', 'true')
    await expect(win.getByText(TITLE)).toHaveCount(0)
    expect(await liveDbScript(userData, 'all', 'SELECT comment FROM annotations WHERE paper_id = ?', [PAPER_ID]))
      .toEqual([{ comment: 'W6 busy 在途批注正文' }])
    expect((await finalizeSealEvents(app)).map(e => [e.op, e.gen, e.source?.folderId]))
      .toEqual([['finalize-folder', heldBusy.gen, '__main__']])
  } finally {
    await releaseAllFinalizeGate(app)
    await app.close()
  }
})

test('W6a 隔离档定稿 failed 终态后点夹仍拦（W6a 文案——[W11-T] 真实写一次被拒）', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(seedPaperAndGraph)
  try {
    await highlightOnce(win)
    // [W11-T 回炉 B2] 真实失败：触发器**限定目标批注行键**中止真实写事务→真实
    // 失败终态回执（非注入）；解除时序按主控裁决（首笔失败判据后暂不解除，
    // 定稿 failed 断言后解除，窗内新号重试逐笔归属断言）
    await installFinalizeIoGate(app)
    const rejectTargetId = await annotationIdOf(userData, PAPER_ID)
    await armAnnotationWriteRejection(userData, { paperId: PAPER_ID, annotationId: rejectTargetId })
    await editAnnotationComment(win, 'W6a 失败窗批注正文')
    await expect(win.getByText('标注保存失败')).toBeVisible({ timeout: 10_000 })
    // [W11-T 回炉 B2] 观察判据（不解除——失败自动重试在武装窗内被拒、失败窗保持；
    // 解除在 finally）
    const rejection = await waitAnnotationRejectionObserved(app, { paperId: PAPER_ID, annotationId: rejectTargetId })
    expect(rejection.receive.id, '同号终态=原请求号').toBe(rejection.failedResult.id)
    expect(rejection.failedResult.gen, '外层信封代际非空且属于目标会话').toBe(await sessionGenerationOf(win))
    await gotoFinalizeAndClick(win)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹未定稿', { timeout: 15_000 })
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    await folderRow.scrollIntoViewIfNeeded()
    await folderRow.click()
    await expectGateToast(win, REQUIRED_TEXT)
    await expect(folderRow).not.toHaveAttribute('aria-current', 'true')
    // [W11-T 回炉 B2·主控裁决] 武装窗收口归属断言（解除前——失败终态集逐笔可归属）
    await assertRejectionsAttributed(app, { paperId: PAPER_ID, annotationId: rejectTargetId })
  } finally {
    await disarmAnnotationWriteRejection(userData)
    await app.close()
  }
})

test('W6a 隔离档右键「在脉络图中打开」被拦：视图未切+列表未刷新+toast', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage(seedPaperAndGraph)
  try {
    await highlightOnce(win)
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(win.getByText(TITLE)).toBeVisible()
    const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    await folderRow.scrollIntoViewIfNeeded()
    await folderRow.click({ button: 'right' })
    await win.locator('[data-testid="folder-menu"] button', { hasText: '在脉络图中打开' }).click()
    await expectGateToast(win, REQUIRED_TEXT)
    await expect(win.getByText(TITLE), '视图未切（库页列表仍在）').toBeVisible()
    await expect(win.locator('.tl-content'), '脉络画布未挂载').toHaveCount(0)
    // [T6.1-B] 来源=已核 C（主图行）——零 select、零广播、选中与列表不变
    await expect(win.locator('.lib-fn-row[data-folder-id="__main__"]')).toHaveAttribute('aria-current', 'true')
  } finally {
    await app.close()
  }
})

test('W6a 隔离档裸 Rail 恢复错属旧篇被拒：不进旧篇、不增第二标注、不重放；同夹实篇正常恢复（乙夹选中与列表不变）', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage((u) => seedPaperAndGraph(u, '__main__', true))
  try {
    // 定稿→切乙夹（放行）：已核 C=乙夹；主图旧篇 tab 仍在（裸 Rail 恢复载体）
    await highlightOnce(win)
    await gotoFinalizeAndClick(win)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    // 同夹正控：先从库复显同一活动实例，不增加标注，再用同一按钮验证异夹拒绝。
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText('标注 1 条'), '同夹恢复成功且不增第二标注').toBeVisible({ timeout: 10_000 })
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    const otherRow = win.locator('.lib-fn-row', { hasText: FOLDER_B_NAME })
    await otherRow.scrollIntoViewIfNeeded()
    await otherRow.click()
    await expect(otherRow).toHaveAttribute('aria-current', 'true', { timeout: 5_000 })
    await expect(win.getByText(TITLE_B), '乙夹列表在').toBeVisible()
    // 错属：裸 Rail 恢复已有活动篇——同夹 select(expected=乙夹, paperId=旧篇)
    // 核属被拒（main 核 papers.folderIdOf=主图≠乙夹）：不进旧篇、零广播
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    await expect(win.getByText('文献不在目标文件夹中'), '错属拒绝原因实字').toBeVisible({ timeout: 5_000 })
    await expect(win.getByRole('tablist', { name: '打开的文献' }), '视图未切（不进旧篇）').toHaveCount(0)
    await expect(win.getByText(PDF_KNOWN_TEXT), '旧篇正文未呈现').toHaveCount(0)
    // 乙夹选中与列表不变（零改选、零目标读）
    await expect(otherRow).toHaveAttribute('aria-current', 'true')
    await expect(win.getByText(TITLE_B)).toBeVisible()
    // 不增第二标注（拒绝沿零写——独立查态）
    expect(await annotationRowsPersisted(userData), '错属恢复不新增标注').toBe(1)
    // 不重放：脉络按已核 C 挂乙图（乙夹卡真实呈现、主图旧篇卡不重现），乙夹身份不被旧篇顶走
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE_B }), '乙图已核正文在').toBeVisible({ timeout: 10_000 })
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: 'W6 主图节点' }), '主图旧篇卡不重现').toHaveCount(0)
    await expect(win.getByText('文献不在目标文件夹中')).toBeHidden({ timeout: 10_000 })
  } finally {
    await app.close()
  }
})

test('W6b 隔离档图页 picker 选异图被拦：当前图名不变+toast=W6b 文案', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage(seedPaperAndGraph)
  try {
    await highlightOnce(win)
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const pickerButton = win.getByTestId('lineage-nav-graph')
    await expect(pickerButton).toBeVisible({ timeout: 10_000 })
    await expect(pickerButton).toContainText('主图')
    await pickerButton.click()
    const item = win.locator('[data-testid="lineage-nav-graph-menu"] [data-folder-id]').filter({ hasText: FOLDER_NAME })
    await expect(item).toBeVisible({ timeout: 5_000 })
    await item.click()
    await expectGateToast(win, REQUIRED_GRAPH_TEXT)
    await expect(pickerButton, '当前图名不变（零 setFolder）').toContainText('主图')
    await expect(win.locator('[data-testid="lineage-nav-graph-menu"]')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('W6c 裁决 13 隔离档全新空课题新建→切换直接放行（豁免路径，无 toast）', async () => {
  guardHistoryCase()
  // 全新 userData、零种子（空课题=W5 参与面五类全空 ∧ W1 两侧零单元）
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w6-iso-empty-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await win.getByRole('button', { name: '课题', exact: true }).click()
    await expect(win.locator('.ws-page')).toBeVisible({ timeout: 10_000 })
    await win.locator('input[aria-label="新课题名称"]').fill('W6 空课题')
    await win.locator('button.ws-create').click()
    // 门第零级豁免：无凭证也放行（零 toast）——reload 后进入新课题
    await expect(win.locator('.rail-ws .lb')).toHaveText('W6 空', { timeout: 15_000 })
    await win.getByRole('button', { name: '课题', exact: true }).click()
    await expect(win.locator('.ws-card.on', { hasText: 'W6 空课题' })).toBeVisible({ timeout: 10_000 })
    await expect(win.getByText(REQUIRED_TEXT)).toHaveCount(0)
    await expect(win.getByText(BUSY_TEXT)).toHaveCount(0)
  } finally {
    await app.close()
  }
})
