import { createWorkspaceAndSwitch, currentTopic, expectTopicTotal, topicRow, workspaceName } from './helpers/workspace-directory'
import { expectGraphSwitchBlocked, reopenSourceGraph, switchGraphViaDirectory } from './helpers/directory-graph'
import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bootstrapMigrations,
  launch,
  liveDbScript,
  seedPaperRow
} from './e2e-env'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import {
  closeWorkspaceNoteRetryGate,
  createFailedWorkspaceNote,
  expectWorkspaceNoteFailure,
  expectWorkspaceNoteNoAutomaticRetry,
  finalizeRetriedWorkspaceNote,
  installWorkspaceNoteRetryGate,
  releaseAndRetryWorkspaceNote,
  retryWorkspaceNoteWhileBlocked
} from './helpers/workspace-note-retry'
import {
  L2_FOLDER_A,
  L2_FOLDER_B,
  L2_NEW_WS,
  L2_NEW_WS_FAIL,
  L2_NOTE_A,
  L2_NOTE_B,
  L2_PAPER,
  L2_REVIEW,
  L2_FAILED_NOTE,
  MAIN_GRAPH,
  createNote,
  expectFolderView,
  expectL2LibraryScope,
  folderRow,
  marker,
  openReaderNotesPanel,
  seedL2Fixture,
  setMarker,
  typeReaderNote
} from './workspaces-l2-fixture'

/**
 * [R1-WS2] 课题切换 e2e（验收判据场景，ADR-0018——always-active，无工单门）。
 * [UI01] 从文献库课题目录进入。当前课题全名、整库篇数、颜色、顶部归属分别核对。
 * [B5 wave C] 底部状态条仍须缺席；脉络空态锚为画布在场且无卡。
 * [W12-E3 批02c] #70/#71 在空 add 已成功后拦 floating-note-edit 的传输，锁
 * 原稿回页、同号显式重试和最终 S；#71 取消链=U10 门后链（01b 已迁）。
 *
 * reload 注意：Electron 下 location.reload 重载同 webContents，playwright 的
 * win 句柄仍有效；断言用 auto-retry expect 重同步（不手等 timeout）。
 */
test('课题切换：目录新建课题 B 后库/脉络整体切换，改名就地生效，切回后文献在场', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ws-'))

  // 第一跳：应用自建库表（不 import src 内部模块——Playwright 不认 ?raw）
  await bootstrapMigrations(userData)

  // 旧布局种子：文献行直写 userData 根 synapse.db（e2e 种子链零改动兼容面；
  // paperCount=1 → 引导态三条件不成立——rail 全钮可用）
  const sha = 'e'.repeat(64)
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  await seedPaperRow(userData, fileRef, sha, '智慧水务 e2e 课题文献')

  // 第二跳：迁移启动后默认课题、种子文献和整课题篇数同时可见。
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await expect(win.getByText('智慧水务 e2e 课题文献')).toBeVisible()
  await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 10_000 })
  await expect(win.locator('.app-statusbar')).toHaveCount(0)
  await expect(win.locator('.ws-tree-title')).toHaveText('课题目录')
  await expectTopicTotal(win, '默认课题', '1 篇')
  const color = currentTopic(win).locator('.ws-tree-icon')
  await expect(color).toBeVisible()
  const firstColor = await color.evaluate((el) => getComputedStyle(el).color)

  // 创建即切：重载后同时核对顶部与目录，不以新行出现代替切库成功。
  await createWorkspaceAndSwitch(win, '课题 B')
  await expect(workspaceName(win)).toHaveText('课题 B', { timeout: 20_000 })
  await expectTopicTotal(win, '课题 B', '0 篇')
  await expect(color).toBeVisible()
  expect(await color.evaluate((el) => getComputedStyle(el).color)).not.toBe(firstColor)
  // 先锚「列表加载完成」再断缺席（回炉 W2——假绿窗堵口：loading 中 rows 为
  // 空，直接断 toHaveCount(0) 立即通过≠空库证明。「正在加载文献列表…」与
  // papers 同 commit 置/清位（LibraryPage:99-103），其隐藏=加载终态确定信号）
  await expect(win.getByText('正在加载文献列表…')).toBeHidden({ timeout: 10_000 })
  // 文献库空（默认视图即文献库）：种子文献不在新课题库
  await expect(win.getByText('智慧水务 e2e 课题文献')).toHaveCount(0)
  // 脉络空态（真实文本——宪法 e2e 红线）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  // [B5 §3.3/§3.5] 新课题脉络空库=画布在场零卡（原「暂无脉络图」空态文案锚退役——真实状态）
  await expectEmptyLineageCanvas(win)

  // 点所见课题的菜单改名，原页立即显示完整新名，非重新装库。
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expectTopicTotal(win, '课题 B', '0 篇')
  await setMarker(win)
  await currentTopic(win).click({ button: 'right' })
  await win.getByRole('menuitem', { name: '重命名', exact: true }).click()
  await win.getByLabel('课题名称', { exact: true }).fill('智慧水务课题 B')
  await win.getByRole('button', { name: '确定', exact: true }).click()
  await expect(workspaceName(win)).toHaveText('智慧水务课题 B', { timeout: 10_000 })
  await expectTopicTotal(win, '智慧水务课题 B', '0 篇')
  expect(await marker(win)).toBe('before')

  await topicRow(win, '默认课题').click()
  await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 20_000 })
  await expectTopicTotal(win, '默认课题', '1 篇')
  expect(await marker(win)).toBeNull()
  // [B5 wave C] 路径和课题总数之外，还要看到原库的种子文献。
  await expect(win.getByText('智慧水务 e2e 课题文献')).toBeVisible({ timeout: 10_000 })

  await app.close()
})

/** [B5 设计稿 §3.3/§3.5——wave C 2026-11-25] 空图画布在场（原「暂无脉络图」空态文案锚退役）：
 *  内容层可见、非 loading 占位（aria-busy 不为 true）、零卡、旧文案零残留 */
async function expectEmptyLineageCanvas(win: Page): Promise<void> {
  await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('lineage-timeline')).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.locator('.tl-card')).toHaveCount(0)
  await expect(win.getByText('暂无脉络图')).toHaveCount(0)
}

// ── [B4 L2 / 设计稿 §2.5 #38、§12.3] 有未落库 reader＋多 folder 写时切换 ──

/** [#70/#71] 创建即切和选择课题都发生在目录。取消只撤下本次提示，不重放切换。 */
async function cancelBlockedWorkspaceSwitch(win: Page): Promise<void> {
  await expect(win.getByText('请先在文献库、阅读器或脉络图定稿当前文件夹，再切换', { exact: true })).toBeVisible()
  const notice = win.getByTestId('folder-navigation-notice')
  await expect(notice.getByRole('status')).toHaveText(
    '「乙图」尚未切换。请等待正在处理的操作完成，或回到原文献或脉络图核实保存结果后再试。'
  )
  await notice.getByRole('button', { name: '取消', exact: true }).click()
  await expect(notice).toHaveCount(0)
}

/** [#69] 带未定稿笔记跨夹被拒；手动回原图复查卡片和笔记。 */
async function expectGraphStay(win: Page, source: typeof L2_FOLDER_A | typeof L2_FOLDER_B,
  targetId: string, card: string, note: string): Promise<void> {
  await expectGraphSwitchBlocked(win, source.id, targetId)
  await reopenSourceGraph(win, source.name)
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: card })).toBeVisible()
  await expect(win.locator('.tl-note-text')).toHaveText(note)
}

/**
 * [B4 L2 §2.5 #38 / §12.3][T6.2 #69] 主图只聚焦，不要求定稿。甲、乙各建悬浮笔记，
 * 两次都先证有真实工作时不能跨夹，再显式定稿。reader 写随末次定稿落库，干净直切零确认。
 * reload 进新课题；旧课题库三处写全部落库（DB 回读）；切回旧课题后笔记正文与
 * 两条悬浮笔记真实文本在（回读）；内存史与 focusSet 全清。原「切换前全量
 * flush 承载落库」语义=U11 门后链（01b 已迁）。
 */
test('[B4 L2 §2.5 #38] 有未落库 reader＋多 folder 写时切换：全部分图封口落库后 reload 进新课题→旧课题回读文本在→内存史/focusSet 全清', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ws-l2-'))
  await bootstrapMigrations(userData)
  await seedL2Fixture(userData)
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await expect(workspaceName(win)).toHaveText('默认课题')
  // [T6.1-B] 「全部文献」虚拟行计数退役——先验库页（主图唯一选中实 ID/真名+
  // 主图/甲/乙目录计数各 1+列表只含主图篇），再核目录课题行实名「3 篇」
  // （整课题单源，不以任一夹计数或行数代替）
  await expectL2LibraryScope(win)
  await expectTopicTotal(win, '默认课题', '3 篇', '#69 首入')
  const confirms: string[] = []
  win.on('dialog', (d) => {
    confirms.push(d.message())
    void d.accept()
  })

  // 脉络：主图设聚焦（focusSet）；甲、乙两图各建一条悬浮笔记（各自会话写）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const rootCard = win.locator('.tl-card[data-node-id]').filter({ hasText: L2_PAPER.title })
  await expect(rootCard).toBeVisible({ timeout: 10_000 })
  // [UI02] 冷启动直接进图：卡身单击只选中，聚焦标记由专用钮添加（原「聚焦模式点卡」退役）
  await rootCard.click()
  await expect(rootCard).toHaveClass(/\bsel\b/)
  await win.getByTestId('lineage-focus-toggle').click()
  await expect(rootCard).toHaveClass(/focused/)
  await expect(win.getByTestId('lineage-focus-count')).toHaveText('聚焦 1')
  // 主图的聚焦不产生工作，不需要空定稿。
  await expect(rootCard).toBeVisible()
  await switchGraphViaDirectory(win, L2_FOLDER_A.id, L2_FOLDER_A.name)
  await createNote(win, L2_NOTE_A)
  // 甲已有悬浮笔记修改，先验被拦及原图保留，再定稿、进入乙图。
  await expectGraphStay(win, L2_FOLDER_A, L2_FOLDER_B.id, '甲图文献', L2_NOTE_A)
  await finalizeTopicS(win)
  await switchGraphViaDirectory(win, L2_FOLDER_B.id, L2_FOLDER_B.name)
  await createNote(win, L2_NOTE_B)
  // 乙已有笔记，回主图同样受限；随后 reader 的写由末次定稿处理。
  await expectGraphStay(win, L2_FOLDER_B, MAIN_GRAPH.id, '乙图文献', L2_NOTE_B)
  await finalizeTopicS(win)
  // [T6.1-B] 乙图定稿后回库仍选乙夹。主图篇不在乙夹列表，须手动选择主图再打开。
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expectFolderView(win, L2_FOLDER_B.id, L2_FOLDER_B.name, ['乙图文献'])
  await folderRow(win, MAIN_GRAPH.id).click()
  await expectFolderView(win, MAIN_GRAPH.id, MAIN_GRAPH.name, [L2_PAPER.title])
  await typeReaderNote(win, L2_REVIEW)
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await finalizeTopicS(win)

  // 切换：凭证有效且零脏——零确认直切→release→switch→reload
  await setMarker(win)
  await createWorkspaceAndSwitch(win, L2_NEW_WS)
  await expect(workspaceName(win)).toHaveText(L2_NEW_WS, { timeout: 20_000 })
  expect(await marker(win), '已 reload（window 重建，标记消失）').toBeNull()
  expect(confirms, '干净切换零确认窗（脏态确认链=U10/U11）').toEqual([])
  await expect(win.getByText('正在加载文献列表…')).toBeHidden({ timeout: 10_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expectEmptyLineageCanvas(win)

  // DB 回读（旧课题库——应用此刻已切到新课题库，不再写它）：三处写全部落库
  expect(
    await liveDbScript(userData, 'all', 'SELECT folder_id, content FROM floating_notes ORDER BY folder_id')
  ).toEqual([
    { folder_id: L2_FOLDER_A.id, content: L2_NOTE_A },
    { folder_id: L2_FOLDER_B.id, content: L2_NOTE_B }
  ])
  expect(await liveDbScript(userData, 'all', 'SELECT content_md FROM notes WHERE paper_id = ?', [L2_PAPER.id])).toEqual([
    { content_md: L2_REVIEW }
  ])

  // 切回旧课题：笔记正文回读（真实文本）
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await topicRow(win, '默认课题').click()
  await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 20_000 })
  // [T6.1-B] 先核实首屏各夹各 1 篇，原地再验整课题 3 篇。
  await expectL2LibraryScope(win)
  await expectTopicTotal(win, '默认课题', '3 篇', '#69 切回')
  const panel = await openReaderNotesPanel(win)
  await expect(panel.getByLabel('笔记正文')).toHaveValue(L2_REVIEW)

  // 脉络：两条悬浮笔记真实文本在；内存史全清（reload 重建会话零历史）；focusSet 全清
  // （[UI02] 计数非空常显——零计数即集合为空的真实读数；清空聚焦钮同因禁用）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(rootCard).toBeVisible({ timeout: 10_000 })
  await expect(win.locator('.tl-card.focused')).toHaveCount(0)
  await expect(win.getByTestId('lineage-focus-count')).toHaveCount(0)
  await expect(win.getByTestId('lineage-focus-clear')).toBeDisabled()
  await expect(win.getByTestId('lineage-undo')).toBeDisabled()
  await expect(win.getByTestId('lineage-redo')).toBeDisabled()
  // 切回后的阅读器和图都只有已落库的内容，不用定稿换取回读。
  await expect(rootCard).toBeVisible()
  await switchGraphViaDirectory(win, L2_FOLDER_A.id, L2_FOLDER_A.name)
  await expect(win.locator('.tl-note-text')).toHaveText(L2_NOTE_A)
  await expect(win.getByTestId('lineage-undo')).toBeDisabled()
  await expect(win.locator('.tl-card', { hasText: '甲图文献' })).toBeVisible()
  await switchGraphViaDirectory(win, L2_FOLDER_B.id, L2_FOLDER_B.name)
  await expect(win.locator('.tl-note-text')).toHaveText(L2_NOTE_B)
  await expect(win.getByTestId('lineage-undo')).toBeDisabled()
  await app.close()
})

/**
 * [B4 L2 §2.5 #38][W12-E3 #70/PF2] 先让空 add 真实成功，再阻断 floating-note-edit
 * 的传输。W6 拦切后，原课题、原 id、原位置、失败正文和真实原因均保留；失败中再次
 * 显式重试仍只发同号原 edit。解除后重试核账落库，最终 S 前为 add→edit，S 后清史。
 */
test('[B4 L2 §2.5 #38] 切换前写失败（乙图悬浮笔记课题链 fail-each）：W6 门拦零 reload、状态保留、解除后重试落库', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ws-l2-fail-'))
  await bootstrapMigrations(userData)
  await seedL2Fixture(userData)
  const app = await launch(userData)
  const message = '模拟写库失败（e2e 桩）'
  try {
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 20_000 })
    // [T6.1-B] 先验库页（主图唯一选中各夹计数 1）再核整课题「3 篇」
    // （「全部文献」虚拟行计数退役）；门安装后下一动作经 rail 脉络原入口
    await expectL2LibraryScope(win)
    await expectTopicTotal(win, '默认课题', '3 篇', '#70 首入')
    const messages: string[] = []
    win.on('dialog', (d) => {
      messages.push(d.message())
      void d.dismiss()
    })
    await installWorkspaceNoteRetryGate(app, message)
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const rootCard = win.locator('.tl-card[data-node-id]').filter({ hasText: L2_PAPER.title })
    await expect(rootCard).toBeVisible({ timeout: 10_000 })
    // [UI02] 冷启动直接进图（默认选择）——原「先进编辑模式」退役
    await expect(win.getByTestId('lineage-tool-select')).toHaveAttribute('aria-pressed', 'true')
    await switchGraphViaDirectory(win, L2_FOLDER_B.id, L2_FOLDER_B.name)
    const note = await createFailedWorkspaceNote(app, win, userData, L2_FOLDER_B.id, L2_FAILED_NOTE, message)

    await setMarker(win)
    await createWorkspaceAndSwitch(win, L2_NEW_WS_FAIL)
    await cancelBlockedWorkspaceSwitch(win)
    expect(await marker(win), 'W6 门拦未 reload').toBe('before')
    expect(messages, '门拦零 confirm').toEqual([])
    await expect(workspaceName(win)).toHaveText('默认课题')
    await expect(currentTopic(win).locator('.ws-tree-name')).toHaveText('默认课题')
    await expect(topicRow(win, L2_NEW_WS_FAIL)).toBeVisible()
    await expect(topicRow(win, L2_NEW_WS_FAIL)).not.toHaveAttribute('aria-current', 'location')
    // 零 prepare/switch 由真实 store 计数格 workspace.store-switch-gate.test.ts 联证；
    // 本真窗同时锁零 confirm/reload、原 currentId 与零额外 edit 到达。
    await expectWorkspaceNoteNoAutomaticRetry(note)

    await reopenSourceGraph(win, L2_FOLDER_B.name)
    await expectWorkspaceNoteFailure(note)
    await retryWorkspaceNoteWhileBlocked(note)
    await releaseAndRetryWorkspaceNote(note)
    await finalizeRetriedWorkspaceNote(note)
  } finally {
    await closeWorkspaceNoteRetryGate(app)
    await app.close().catch(() => undefined)
  }
})

/**
 * [B4 L2 §2.5 #38][W12-E3 #71/PF2] 已建空笔记的 edit 传输未知必须拦住异课题选择：
 * 零 confirm/prepare/switch/reload，取消后原稿与原错误保留。失败中显式重试一次仍败；
 * 解除后同号原件真实落库，再由独立 S 验证确认连续并清史。
 */
test('[B4 L2 §2.5 #38] 无凭证切换必拦：零 confirm/prepare/switch/reload＋取消后零额外写尝试＋状态保留', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ws-l2-cancel-'))
  await bootstrapMigrations(userData)
  await seedL2Fixture(userData)
  const app = await launch(userData)
  const message = '模拟写库失败（e2e 桩）'
  try {
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 20_000 })
    const cancelTarget = '回炉课题戊'
    await createWorkspaceAndSwitch(win, cancelTarget)
    await expect(workspaceName(win)).toHaveText(cancelTarget, { timeout: 20_000 })
    const messages: string[] = []
    win.on('dialog', (d) => {
      messages.push(d.message())
      void d.dismiss()
    })
    await topicRow(win, '默认课题').click()
    await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 20_000 })
    await installWorkspaceNoteRetryGate(app, message)
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    // [UI02] 冷启动直接进图（默认选择）——原「先进编辑模式」退役
    await expect(win.getByTestId('lineage-tool-select')).toHaveAttribute('aria-pressed', 'true')
    await expect(win.locator('.tl-card', { hasText: L2_PAPER.title })).toBeVisible()
    await switchGraphViaDirectory(win, L2_FOLDER_B.id, L2_FOLDER_B.name)
    const note = await createFailedWorkspaceNote(app, win, userData, L2_FOLDER_B.id, L2_FAILED_NOTE, message)

    await setMarker(win)
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(topicRow(win, cancelTarget)).toBeVisible({ timeout: 10_000 })
    await expectWorkspaceNoteNoAutomaticRetry(note)
    await topicRow(win, cancelTarget).click()
    await cancelBlockedWorkspaceSwitch(win)
    expect(await marker(win), 'W6 门拦零 reload').toBe('before')
    expect(messages, '门在 confirm 前，零取消对话框').toEqual([])
    await expect(workspaceName(win)).toHaveText('默认课题')
    await expect(currentTopic(win).locator('.ws-tree-name')).toHaveText('默认课题')
    await expectWorkspaceNoteNoAutomaticRetry(note)

    await reopenSourceGraph(win, L2_FOLDER_B.name)
    await expectWorkspaceNoteFailure(note)
    await retryWorkspaceNoteWhileBlocked(note)
    await releaseAndRetryWorkspaceNote(note)
    await finalizeRetriedWorkspaceNote(note)
  } finally {
    await closeWorkspaceNoteRetryGate(app)
    await app.close().catch(() => undefined)
  }
})
