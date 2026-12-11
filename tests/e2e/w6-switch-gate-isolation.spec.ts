/**
 * W6 切换定稿门隔离验收（F-UNDOHIST-02 W6；显式隔离构建+临时课题目录，逐阶段
 * setup）。真实 UI 驱动三入口门：库页选夹/右键进图/去文献库（W6a 文案）、图页
 * picker 与挂载效应（W6b 文案）、课题卡与新建即切（W6a/W6c 文案）、busy 三面
 * 共用文案、定稿后放行全链、恢复同图例零拦截（Q4——异图被拦分支由 jsdom
 * lineage-switch-gate.test.tsx 承接，已决④）。断言一律真实文本（1024×768 滚动
 * 锚定）。常规 reader/off 负向在 w6-switch-gate-regular.spec.ts（同一轮常规产物）。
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
const REQUIRED_TEXT = '请先到脉络图定稿课题，再切换'
const REQUIRED_GRAPH_TEXT = '请先定稿课题，再切换'
const BUSY_TEXT = '定稿进行中，请稍候'

async function launchIsolation(userData: string, rollout = 'reader'): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 隔离档口径保留：cwd＋args:['.']、rollout 透传（缺省 reader）、退出确认
  // seam 默认开、首窗显式 show 兜底＋DOMContentLoaded 等待。③-B：包目录由选
  // 择协议固定布局派生（historyActiveRuntime——守卫通过后才到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    rollout,
    waitDomContentLoaded: true
  })
}

/** C5：每阶段各自新建 SYNAPSE_USER_DATA+独立 app 实例；首启迁移→close→seed→launch */
async function setupStage(
  seed: (userData: string) => Promise<void>,
  rollout = 'reader'
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w6-iso-'))
  const migrationApp = await launchIsolation(userData, rollout)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seed(userData)
  const app = await launchIsolation(userData, rollout)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** 种子：论文（落入夹内——seed-lineage 镜像语义）+图（node.folderId 决定图归属） */
async function seedPaperAndGraph(
  userData: string,
  opts: { nodeFolderId?: string; folders?: Array<{ id: string; name: string }> } = {}
): Promise<void> {
  const bytes = createTinyPdf()
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, TITLE, PAPER_ID)
  await seedLineageGraph(userData, {
    folders: opts.folders ?? [{ id: FOLDER_ID, name: FOLDER_NAME }],
    nodes: [
      {
        paperId: PAPER_ID,
        title: opts.nodeFolderId === undefined ? TITLE : 'W6 主图节点',
        year: 2026,
        folderId: opts.nodeFolderId ?? FOLDER_ID
      }
    ]
  })
}

/** [F2] 两夹各归一篇（放行例列表刷新真实证据——切前后旧新文本可区分） */
async function seedTwoFolderPapers(userData: string): Promise<void> {
  const entries: Array<[string, string, string, string, string]> = [
    [PAPER_ID, TITLE, FOLDER_ID, FOLDER_NAME, PDF_KNOWN_TEXT],
    [PAPER_B_ID, TITLE_B, 'w6-folder-b', FOLDER_B_NAME, `${PDF_KNOWN_TEXT} B`]
  ]
  for (const [paperId, title, folderId, folderName, pdfText] of entries) {
    const bytes = createTinyPdf(pdfText)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, title, paperId)
    await seedLineageGraph(userData, {
      folders: [{ id: folderId, name: folderName }],
      nodes: [{ paperId, title, year: 2026, folderId }]
    })
  }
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
  const { app, win, userData } = await setupStage((u) => seedPaperAndGraph(u))
  try {
    await highlightOnce(win)
    // [F4] 真实落库证据：标注行已持久化（独立查态）后才进入门步骤
    expect(await annotationRowsPersisted(userData), '高亮已真实落库（自动保存落定）').toBeGreaterThan(0)
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(win.getByText(TITLE)).toBeVisible()
    const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    await folderRow.scrollIntoViewIfNeeded()
    await folderRow.click()
    await expectGateToast(win, REQUIRED_TEXT)
    await expect(win.locator('.lib-fn-row', { hasText: '全部文献' })).toHaveAttribute('aria-current', 'true')
    await expect(folderRow, '夹选中态未变').not.toHaveAttribute('aria-current', 'true')
    await expect(win.getByText(TITLE), '列表旧文本仍在（零 store 写）').toBeVisible()
  } finally {
    await app.close()
  }
})

test('W6a 隔离档定稿后重点夹放行：结果行 success+列表真实刷新（F2——旧文本消失新文本出现）', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage((u) => seedTwoFolderPapers(u))
  try {
    await highlightOnce(win, TITLE)
    await gotoFinalizeAndClick(win)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    // 放行前：全部文献 scope——两篇都在列
    await expect(win.getByText(TITLE)).toBeVisible()
    await expect(win.getByText(TITLE_B)).toBeVisible()
    const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    await folderRow.scrollIntoViewIfNeeded()
    await folderRow.click()
    await expect(win.locator('.lib-fn-row', { hasText: '全部文献' })).not.toHaveAttribute('aria-current', 'true')
    await expect(folderRow, '放行=夹选中态转移').toHaveAttribute('aria-current', 'true')
    await expect(win.getByText(TITLE), '夹 A 新文本在').toBeVisible()
    await expect(win.getByText(TITLE_B), '夹 B 文本被过滤（列表真实刷新）').toHaveCount(0)
    await expect(win.getByText(REQUIRED_TEXT)).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('W6c 隔离档新建课题即切被拦：新课题卡仍在清单（不删）+toast 文案', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage((u) => seedPaperAndGraph(u))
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
  const { app, win } = await setupStage((u) => seedPaperAndGraph(u))
  try {
    await highlightOnce(win)
    await gotoFinalizeAndClick(win)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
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
  const { app, win } = await setupStage((u) => seedPaperAndGraph(u))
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
    await gotoFinalizeAndClick(win)
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    const folderRow = win.locator('.lib-fn-row', { hasText: FOLDER_NAME })
    await folderRow.scrollIntoViewIfNeeded()
    await folderRow.click()
    await expectGateToast(win, BUSY_TEXT)
    await expect(folderRow).not.toHaveAttribute('aria-current', 'true')
    // 收尾：测试进程释放扣交付让定稿落定（环境清场，不残留在途写）
    await releaseFinalizeGate(app)
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
  } finally {
    await releaseAllFinalizeGate(app)
    await app.close()
  }
})

test('W6a 隔离档定稿 failed 终态后点夹仍拦（W6a 文案——[W11-T] 真实写一次被拒）', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage((u) => seedPaperAndGraph(u))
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
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题未定稿', { timeout: 15_000 })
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
  const { app, win } = await setupStage((u) => seedPaperAndGraph(u))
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
    await expect(win.locator('.lib-fn-row', { hasText: '全部文献' })).toHaveAttribute('aria-current', 'true')
  } finally {
    await app.close()
  }
})

test('W6a 隔离档「去文献库」被拦（图≠库 scope）：视图未切+回库页断言 scope/列表未变', async () => {
  guardHistoryCase()
  const OTHER_FOLDER = { id: 'w6-folder-b', name: 'W6 乙夹' }
  const { app, win } = await setupStage((u) =>
    seedPaperAndGraph(u, { nodeFolderId: '__main__', folders: [OTHER_FOLDER] })
  )
  try {
    // 构造图≠库 scope（N4c）：定稿→库页切乙夹（放行）→新编辑（凭证失效）→图页
    await highlightOnce(win)
    await gotoFinalizeAndClick(win)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    const otherRow = win.locator('.lib-fn-row', { hasText: OTHER_FOLDER.name })
    await otherRow.scrollIntoViewIfNeeded()
    await otherRow.click()
    await expect(otherRow).toHaveAttribute('aria-current', 'true', { timeout: 5_000 })
    await win.getByRole('button', { name: '阅读器', exact: true }).click()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText(/标注 2 条/)).toBeVisible({ timeout: 10_000 })
    // 脉络页挂载效应 target≠current 被拦（W6b）——留在主图（节点卡可见）
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expectGateToast(win, REQUIRED_GRAPH_TEXT)
    const card = win.locator('.tl-card[data-node-id]').filter({ hasText: 'W6 主图节点' })
    await expect(card).toBeVisible({ timeout: 10_000 })
    // 点卡→侧栏「去文献库」被拦（W6a：plan=主图→全库 ≠ 当前乙夹）
    await card.click()
    const gotoLib = win.getByTestId('card-goto-library')
    await expect(gotoLib).toBeVisible({ timeout: 10_000 })
    await gotoLib.scrollIntoViewIfNeeded()
    await gotoLib.click()
    await expectGateToast(win, REQUIRED_TEXT)
    await expect(card, '视图未切（图页 DOM 仍在）').toBeVisible()
    // 回库页断言：scope/列表未变（N4d——库列表断言移到回库页后）
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(otherRow).toHaveAttribute('aria-current', 'true')
    await expect(win.locator('.lib-fn-row', { hasText: '全部文献' })).not.toHaveAttribute('aria-current', 'true')
  } finally {
    await app.close()
  }
})

test('W6b 隔离档图页 picker 选异图被拦：当前图名不变+toast=W6b 文案', async () => {
  guardHistoryCase()
  const { app, win } = await setupStage((u) => seedPaperAndGraph(u))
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

test('W6 隔离档恢复载入同图例：图显示+零拦截 toast（Q4——恢复段只做同图例）', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w6-iso-rec-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  // 恢复图=启动时库 scope 目标（缺省全部文献→主图，同图）：预置可用槽（主图+真文本笔记）
  const slotPath = join(userData, 'recovery', 'default', 'lineage-session.json')
  mkdirSync(dirname(slotPath), { recursive: true })
  writeFileSync(
    slotPath,
    JSON.stringify({
      type: 'lineage-session',
      schemaVersion: 1,
      token: 'tok-w6-rec',
      writtenAt: new Date().toISOString(),
      lastWriterSession: 'ghost-w6',
      payload: {
        folderId: '__main__',
        graph: {
          nodes: [],
          edges: [],
          lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'],
          floatingNotes: [
            { id: 'fn-w6', folderId: '__main__', x: 10, y: 10, content: 'W6 恢复正文', createdAt: 't', updatedAt: 't' }
          ]
        },
        queue: [],
        draft: null
      }
    })
  )
  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    const bar = win.getByTestId('recovery-bar')
    await expect(bar).toBeVisible({ timeout: 20_000 })
    await win.getByTestId('recovery-restore').click()
    await expect(win.locator('.tl-note-text')).toHaveText('W6 恢复正文', { timeout: 15_000 })
    await expect(win.getByText(REQUIRED_GRAPH_TEXT), '同图恢复零拦截 toast').toHaveCount(0)
    await expect(win.getByText(REQUIRED_TEXT)).toHaveCount(0)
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
