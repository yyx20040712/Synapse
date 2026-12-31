/**
 * W5 隔离验收：显式隔离构建 + 临时课题目录。真实工具栏与真实快捷键驱动课题
 * 全局定稿（不用新桥代按——桥只作 W1 snapshot/失败注入检查面）：范围实字可见
 * （保存本篇/定稿当前文件夹+清双侧说明）、显式全局定稿清 W1 两侧且零新 SQL、逐篇保
 * 存不清全局 future、失败注入呈现「当前文件夹未定稿」且可显式重试成功、定稿后文章
 * 与图的真实渲染文本不丢（旧数据不清）。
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
import { pressReaderUndoKey, readerUndoButton } from './helpers/w11-t-history-controls'
import {
  annotationIdOf,
  armAnnotationWriteRejection,
  disarmAnnotationWriteRejection,
  installFinalizeIoGate,
  releaseFinalizeGate,
  releaseAllFinalizeGate,
  sessionGenerationOf,
  assertRejectionsAttributed,
  waitAnnotationRejectionObserved
} from './helpers/w11-t-finalize-io'
import { DEFAULT_LEGACY_CHANNELS, installTopicGate, topicGateTrace } from './helpers/topic-submit-gate'
import {
  runFinalizePartialJourney,
  runFinalizeRacesJourney,
  seedFinalizePartialFixture,
  seedFinalizeRacesFixture
} from './w11-t-finalize-races-journey'

const PAPER_ID = 'w5-isolation-paper'

async function launchIsolation(userData: string, explicitLineage = false): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 两相口径保留：本文件横跨 isolation/regular 两档（每例 @history tag＋守卫），
  // 包目录按 activeCell 固定布局派生（③-B historyActiveRuntime——旧互斥标志
  // 判定随协议切换退役），各 cwd＋args:['.']、退出确认 seam 默认开、首窗显式
  // show 兜底＋DOMContentLoaded 等待。组相标识=w5-isolation/regular。
  // [W12-E3 §6.1] 缺省 launch 不传 rollout；显式对照仅 lineage（同一交付档、
  // 默认/显式 lineage 同一业务——regular 两例各一独立 profile）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    ...(explicitLineage ? { rollout: 'lineage' as const } : {}),
    waitDomContentLoaded: true
  })
}

async function annotationRows(userData: string): Promise<Array<{ id: string; comment: string; quote_text: string }>> {
  return await liveDbScript(
    userData, 'all',
    'SELECT id, comment, quote_text FROM annotations WHERE paper_id = ? ORDER BY created_at',
    [PAPER_ID]
  ) as Array<{ id: string; comment: string; quote_text: string }>
}

async function topicSnapshot(win: Page): Promise<{ generation: string; version: number; past: string[]; future: string[] }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const generation = started.data.snapshot.generation
    const snapshot = await api.snapshot({ generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    return {
      generation: snapshot.data.generation,
      version: snapshot.data.version,
      past: snapshot.data.past.map((unit) => unit.command),
      future: snapshot.data.future.map((unit) => unit.command)
    }
  })
}

test('W5 隔离真实入口全局定稿：清两侧零新 SQL、逐篇不清、失败可显式重试', { tag: '@history-isolation' }, async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w5-isolation-'))
  // 首跳走隔离根：真实应用完成建库迁移
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()

  const bytes = createTinyPdf()
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, 'W5 隔离定稿文献', PAPER_ID)
  await seedLineageGraph(userData, {
    folders: [{ id: 'w5-folder', name: 'W5 定稿图' }],
    nodes: [{ paperId: PAPER_ID, title: 'W5 定稿节点', year: 2026, folderId: 'w5-folder' }]
  })

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    // [T6.1-B 等强对照] 普通列表无虚拟行（首启已核主图、真实篇在 w5-folder）：
    // 隔离档先经唯一选夹入口进入该夹再双击开篇（空课题=零工作直入，不预定稿）
    await win.locator('.lib-fn-row[data-folder-id="w5-folder"]').click()
    await expect(win.getByText('W5 隔离定稿文献')).toBeVisible({ timeout: 10_000 })
    // 打开文章：真实画高亮（W1 正向）
    await win.getByText('W5 隔离定稿文献').first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    expect(await topicSnapshot(win)).toEqual({
      generation: expect.any(String),
      version: 1,
      past: ['annotation-create'],
      future: []
    })

    // 第二段高亮+受控撤销（不同 ID）——首次清史前双侧同时非空
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 2 条')).toBeVisible({ timeout: 10_000 })
    // [W11-T] U钮构造撤销（真实工具栏钮——与键面同一入场槽）
    await readerUndoButton(win).click()
    const bothSides = await topicSnapshot(win)
    expect(bothSides.past).toEqual(['annotation-create'])
    expect(bothSides.future).toEqual(['annotation-create'])
    expect(bothSides.version).toBe(3)

    // W5b 范围标明（用户裁决 2026-12-01 翻案）：reader 保存钮=图标钮，
    // 「保存本篇」只以 title+sr-only 承载（无可见实字）
    const readerSave = win.getByTestId('reader-toolbar-save')
    await expect(readerSave).toHaveAttribute('title', '保存本篇', { timeout: 5_000 })
    expect(await readerSave.textContent()).toContain('保存本篇')
    await expect(readerSave.locator('span.sr-only')).toHaveText('保存本篇')

    // 去脉络：主保存钮（W11 片 F 隔离档定稿面——W5 薄钮退役）定稿当前文件夹文案可见+说明可发现（清双侧说明）
    await win.getByRole('button', { name: '脉络' }).click()
    const finalizeButton = win.getByTestId('lineage-save-btn')
    await expect(finalizeButton).toBeVisible({ timeout: 10_000 })
    expect(await finalizeButton.textContent()).toContain('定稿当前文件夹')
    await expect(finalizeButton.locator('span.sr-only')).toHaveText('定稿当前文件夹')
    await expect(win.getByTestId('lineage-finalize-btn')).toHaveCount(0)
    // 清双侧说明=accessible description（aria-describedby 指向的说明可发现）
    const descId = await finalizeButton.getAttribute('aria-describedby')
    expect(descId).not.toBeNull()
    await expect(win.locator(`#${descId}`)).toContainText('清空当前文件夹的撤销和重做')

    // 全局定稿（真实图页 Ctrl+S——隔离档与按钮同命令；按钮 click 在失败注入段另行使用）
    await finalizeButton.scrollIntoViewIfNeeded()
    await win.keyboard.press('Control+s')
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 10_000 })
    const cleared = await topicSnapshot(win)
    expect(cleared.past).toHaveLength(0)
    expect(cleared.future).toHaveLength(0)
    // 定稿只清 W1 两侧——业务行保留（第二段已被受控撤销删除=1 行；零新 SQL）
    expect(await annotationRows(userData)).toHaveLength(1)
    await win.getByRole('button', { name: '阅读器' }).click()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 10_000 })

    // 迟到回显端态（W5r1 审核 #2）：定稿后的新提交回显正常——新高亮可见+行在库
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 2 条')).toBeVisible({ timeout: 10_000 })
    expect((await annotationRows(userData))).toHaveLength(2)

    // [W11-T] 逐篇不清：U键构造 future→真实键盘 Ctrl+S（本篇显式保存）
    await pressReaderUndoKey(win)
    const afterUndo = await topicSnapshot(win)
    expect(afterUndo.future).toEqual(['annotation-create'])
    // 真实键盘 Ctrl+S（本篇语义面）：future 不清（逐篇不转接全局清史）
    await win.locator('[data-testid="reader-toolbar-save"]').scrollIntoViewIfNeeded()
    await win.keyboard.press('Control+s')
    await expect.poll(async () => (await topicSnapshot(win)).future, { timeout: 10_000 })
      .toEqual(['annotation-create'])
    // 失败窗（[W11-T 回炉 B2] 真实 reader 写一次被拒——触发器**限定目标批注行键**
    // 中止真实写事务、真实失败终态回执，非注入；按主控裁决口径：首笔失败终态断言
    // 「恰一笔首发匹配＋同号传输重试为零」后暂不解除，定稿 failed 断言完成后解除，
    // 武装窗内产品级新号重试逐笔归属断言）：定稿呈现「当前文件夹未定稿」，撤销/重做未清
    // 可显式恢复成功
    await installFinalizeIoGate(app)
    const failureTargetId = await annotationIdOf(userData, PAPER_ID)
    await win.getByRole('button', { name: '脉络' }).click()
    await armAnnotationWriteRejection(userData, { paperId: PAPER_ID, annotationId: failureTargetId })
    // 造实际 reader 写：编辑既有批注（存活唯一行）→真实 blur→写尝试失败
    await win.getByRole('button', { name: '阅读器' }).click()
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const failureEditor = win.getByTestId('annotation-editor')
    await expect(failureEditor).toBeVisible()
    const failureTa = failureEditor.getByRole('textbox', { name: '批注内容' })
    await failureTa.fill('W11-T 失败窗批注正文')
    await failureTa.blur()
    await expect(win.getByText('标注保存失败')).toBeVisible({ timeout: 10_000 })
    // 拒写判据：一笔原号真实失败终态、无同号传输重试（观察——不解除：挂载编辑器
    // 失败写有产品自动重试，首笔失败即解除会让重试在定稿前写回、失败窗塌掉）
    const rejection = await waitAnnotationRejectionObserved(app, { paperId: PAPER_ID, annotationId: failureTargetId })
    expect(rejection.receive.id, '同号终态=原请求号').toBe(rejection.failedResult.id)
    expect(rejection.failedResult.gen, '外层信封代际非空').toBeTruthy()
    expect(rejection.failedResult.gen, '代际属于目标会话').toBe(await sessionGenerationOf(win))
    await win.getByRole('button', { name: '脉络' }).click()
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹未定稿', { timeout: 10_000 })
    const failedSnapshot = await topicSnapshot(win)
    expect(failedSnapshot.past.length + failedSnapshot.future.length).toBeGreaterThan(0)
    // 失败写零业务回滚：库行 comment 保持库内旧值（行数不变）
    expect(await annotationRows(userData)).toHaveLength(1)
    expect((await annotationRows(userData))[0]?.comment).toBe('')
    // 失败窗断言完成——解除触发器（武装窗内空闲重试被拒、逐笔归属目标行）；恢复
    // 路径真实落库：回 reader 重开该批注编辑器（重挂恢复 failed 草稿=原值）→失焦
    // 重试原脏稿→观察实际落库（恢复写真实发生，不伪作「定稿不写 SQL」证据）→再
    // 按原主钮成功清两侧
    await disarmAnnotationWriteRejection(userData)
    // [W11-T 回炉 B2·主控裁决] 武装窗收口归属断言：首发＋产品级自动重试逐笔归属
    // 目标行（恢复腿=解除后用户显式重写落库——重开编辑器失焦，非重试在途点定稿）
    const rejectedCount = await assertRejectionsAttributed(app, { paperId: PAPER_ID, annotationId: failureTargetId })
    expect(rejectedCount, '武装窗被拒笔数≥1（首发，含解除前自动重试）').toBeGreaterThanOrEqual(1)
    await win.getByRole('button', { name: '阅读器' }).click()
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const retryEditor = win.getByTestId('annotation-editor')
    await expect(retryEditor.getByRole('textbox', { name: '批注内容' })).toBeVisible({ timeout: 10_000 })
    await retryEditor.getByRole('textbox', { name: '批注内容' }).blur()
    await expect.poll(async () => (await annotationRows(userData))[0]?.comment, { timeout: 15_000 })
      .toBe('W11-T 失败窗批注正文')
    await win.getByRole('button', { name: '脉络' }).click()
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 10_000 })
    const finalSnapshot = await topicSnapshot(win)
    expect(finalSnapshot.past).toHaveLength(0)
    expect(finalSnapshot.future).toHaveLength(0)
    // 定稿零业务回滚：库行=真实端态（第三段高亮已被受控撤销删除=1 行）
    expect(await annotationRows(userData)).toHaveLength(1)
  } finally {
    await app.close()
  }
})


// [W11-T] 定稿竞态真窗旅程（真实 IO 测试世界；旅程体=兄弟件
// w11-t-finalize-races-journey——每旅程独立夹=每旅程新 profile）
test('W11-T 定稿竞态旅程：扣甲篇真实写→乙篇改文字→主钮忙态拒切篇且不提前封口→放甲后仅一次定稿', { tag: '@history-isolation' }, async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w11t-races-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seedFinalizeRacesFixture(userData)
  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await runFinalizeRacesJourney(app, win, userData)
  } finally {
    await app.close()
  }
})

test('W11-T partial 对照旅程：甲篇批注写一次被拒＋悬浮笔记分支实际提交→partial', { tag: '@history-isolation' }, async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w11t-partial-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seedFinalizePartialFixture(userData)
  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await runFinalizePartialJourney(app, win, userData)
  } finally {
    await app.close()
  }
})


// [W12-E3 §6.1] regular 相：旧「reader/off 无桥/无文案/旧写」前提随唯一交付档
// 死亡（批00 h-w5.log 首败实况），按表重写为「默认与显式 lineage 各一独立
// profile」：两次启动同参数、真高亮/实字与 DB、S busy 真实扣回执观察、R 不清
// 全局→真实图主钮/快捷键 S 清、七方法可调用、无第二按钮、零工作定稿对照、旧
// 通道零到达。R 入场一组逐篇按钮、一组 Ctrl+S；S 入场对应图主钮/图域 Ctrl+S。
async function seedW5RegularProfile(userData: string): Promise<void> {
  const bytes = createTinyPdf()
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, 'W5 隔离定稿文献', PAPER_ID)
  await seedLineageGraph(userData, {
    folders: [{ id: 'w5-folder', name: 'W5 定稿图' }],
    nodes: [{ paperId: PAPER_ID, title: 'W5 定稿节点', year: 2026, folderId: 'w5-folder' }]
  })
}

/** 七方法可调用（常显唯一桥——start/submit/snapshot/acknowledge/cancel/scopeBoundary/onEvicted）。 */
async function sevenMethodsPresent(win: Page): Promise<string[]> {
  return win.evaluate(() => {
    const api = window.apiHistoryIsolation as Record<string, unknown> | undefined
    if (api === undefined) throw new Error('课题历史桥缺失（唯一交付档下恒常显）')
    return ['start', 'submit', 'snapshot', 'acknowledge', 'cancel', 'scopeBoundary', 'onEvicted']
      .map((k) => typeof api[k])
  })
}

async function runW5RegularJourney(app: ElectronApplication, win: Page, userData: string, rVia: 'button' | 'ctrls', sVia: 'button' | 'ctrls'): Promise<void> {
  // J 共享观测门：全程 submit 观测＋旧通道透传计数（无扣——扣闸只用于 busy 窗）
  await installTopicGate(app)
  try {
    // 不向应用漏旧参数：缺省=env 无 SYNAPSE_UNDO_ROLLOUT；显式=恰 'lineage'
    const envRollout = await app.evaluate(() => process.env.SYNAPSE_UNDO_ROLLOUT)
    expect(envRollout === undefined || envRollout === 'lineage', `rollout env=${String(envRollout)}`).toBe(true)
    // 七方法可调用（唯一交付档常显桥）
    expect(await sevenMethodsPresent(win)).toEqual(Array<string>(7).fill('function'))
    // 无第二按钮（W5 薄钮退役后负锚——旧定稿专用入口不复辟）
    await win.getByRole('button', { name: '脉络' }).click()
    await expect(win.getByTestId('lineage-finalize-btn')).toHaveCount(0)
    // 零工作定稿对照：不发令、不报成功，版本及双侧不变，零业务行、零提交单元
    const graphSave = win.getByTestId('lineage-save-btn')
    await expect(graphSave).toBeVisible({ timeout: 10_000 })
    expect(await graphSave.textContent()).toContain('定稿当前文件夹')
    const descId = await graphSave.getAttribute('aria-describedby')
    expect(descId).not.toBeNull()
    await expect(win.locator(`#${descId}`)).toContainText('清空当前文件夹的撤销和重做')
    await graphSave.scrollIntoViewIfNeeded()
    const initial = await topicSnapshot(win)
    await expect(graphSave).toBeDisabled()
    if (sVia === 'button') {
      const box = await graphSave.boundingBox()
      if (!box) throw new Error('图页定稿按钮不可见')
      await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    } else await win.keyboard.press('Control+s')
    await expect(win.getByTestId('workspace-bar')).toContainText('无需定稿')
    await expect(win.getByTestId('lineage-finalize-result')).toHaveCount(0)
    const emptySides = await topicSnapshot(win)
    expect(emptySides).toEqual(initial)
    expect((await topicGateTrace(app)).filter(e => e.ch === 'submit' && e.where === 'receive')).toEqual([])
    expect(emptySides.past).toHaveLength(0)
    expect(emptySides.future).toHaveLength(0)
    expect(await annotationRows(userData)).toHaveLength(0)
    // 真高亮/实字与 DB（唯一交付档正向成员真实入链）——零工作定稿先于开篇，
    // 阅读器无页签：回文献库经唯一选夹入口进 w5-folder 后真实双击开篇
    // [T6.1-B 等强对照：普通列表无虚拟行——常规两种启动空工作对照后先入夹再双击]
    await win.getByRole('button', { name: '文献库' }).click()
    await win.locator('.lib-fn-row[data-folder-id="w5-folder"]').click()
    await expect(win.getByText('W5 隔离定稿文献')).toBeVisible({ timeout: 10_000 })
    await win.getByText('W5 隔离定稿文献').first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(1)
    const afterHighlight = await topicSnapshot(win)
    expect(afterHighlight.past).toEqual(['annotation-create'])
    expect(afterHighlight.future).toHaveLength(0)
    // R 观察：label 恒「保存本篇」（title+sr-only 实字——非四态旧语义）
    const readerSave = win.getByTestId('reader-toolbar-save')
    await expect(readerSave).toHaveAttribute('title', '保存本篇', { timeout: 5_000 })
    expect(await readerSave.textContent()).toContain('保存本篇')
    await expect(readerSave.locator('span.sr-only')).toHaveText('保存本篇')
    // R 真实写完成＋全局双侧不被清才证成功（逐篇保存不转接全局清史）。
    // R 完成锚=U 轴灰点清（label 恒「保存本篇」——旧四态 aria 已随 E2 退役；
    // idle 落库不清灰点＝R2 契约，显式保存才清）
    const w5TabBar = win.getByRole('tablist', { name: '打开的文献' })
    await expect(w5TabBar.getByTestId('tab-dirty-dot')).toHaveCount(1, { timeout: 10_000 })
    if (rVia === 'button') {
      await readerSave.scrollIntoViewIfNeeded()
      await readerSave.click()
    } else {
      await readerSave.scrollIntoViewIfNeeded()
      await win.keyboard.press('Control+s')
    }
    await expect(w5TabBar.getByTestId('tab-dirty-dot')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(async () => (await topicSnapshot(win)).past, { timeout: 10_000 }).toEqual(['annotation-create'])
    expect(await annotationRows(userData)).toHaveLength(1)
    // S（真实图主钮/快捷键）清两侧：busy 用真实扣回执观察——扣 finalize-folder
    // committed 回执期间主钮 busy 恒禁用；不能把普通写已落定当成无需定稿
    await installFinalizeIoGate(app, { holdReplyOp: 'finalize-folder' })
    await win.getByRole('button', { name: '脉络' }).click()
    const mainBtn = win.getByTestId('lineage-save-btn')
    await mainBtn.scrollIntoViewIfNeeded()
    if (sVia === 'button') await mainBtn.click()
    else await win.keyboard.press('Control+s')
    await expect(mainBtn).toBeDisabled({ timeout: 10_000 })
    await expect(mainBtn).toHaveAttribute('aria-busy', 'true')
    await releaseFinalizeGate(app)
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
    await expect.poll(async () => (await topicSnapshot(win)).past, { timeout: 10_000 }).toHaveLength(0)
    await expect.poll(async () => (await topicSnapshot(win)).future, { timeout: 10_000 }).toHaveLength(0)
    // 定稿零业务回滚：高亮行保留
    expect(await annotationRows(userData)).toHaveLength(1)
    // 正向恰一预期成员（annotation-create 收=1）＋旧通道零到达（全程）
    expect((await topicGateTrace(app)).filter((e) => e.op === 'annotation-create' && e.where === 'receive')).toHaveLength(1)
    const legacy = (await topicGateTrace(app)).filter(
      (e) => e.where === 'receive' && (DEFAULT_LEGACY_CHANNELS as readonly string[]).includes(e.ch)
    )
    expect(legacy, '旧通道零到达').toHaveLength(0)
  } finally {
    await releaseAllFinalizeGate(app).catch(() => undefined)
    await app.close()
  }
}

test('W5 常规默认启动真实窗口：零工作定稿对照＋逐篇按钮 R 不清全局→图主钮 S 清两侧＋七方法＋零旧写', { tag: '@history-regular' }, async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w5-regular-default-'))
  // 首跳建库迁移→种子→重启（两次启动同参数：缺省=不传 rollout）
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seedW5RegularProfile(userData)
  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await runW5RegularJourney(app, win, userData, 'button', 'button')
})

test('W5 常规显式 lineage 启动真实窗口：零工作定稿对照＋Ctrl+S 逐篇不清全局→图域快捷键 S 清两侧＋七方法＋零旧写', { tag: '@history-regular' }, async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w5-regular-lineage-'))
  // 首跳建库迁移→种子→重启（两次启动同参数：显式对照仅 lineage）
  const migrationApp = await launchIsolation(userData, true)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seedW5RegularProfile(userData)
  const app = await launchIsolation(userData, true)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  expect(await app.evaluate(() => process.env.SYNAPSE_UNDO_ROLLOUT)).toBe('lineage')
  await runW5RegularJourney(app, win, userData, 'ctrls', 'ctrls')
})
