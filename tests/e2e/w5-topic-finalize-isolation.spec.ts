/**
 * W5 隔离验收：显式隔离构建 + 临时课题目录。真实工具栏与真实快捷键驱动课题
 * 全局定稿（不用新桥代按——桥只作 W1 snapshot/失败注入检查面）：范围实字可见
 * （定稿本篇/定稿课题+清双侧说明）、显式全局定稿清 W1 两侧且零新 SQL、逐篇保
 * 存不清全局 future、失败注入呈现「课题未定稿」且可显式重试成功、定稿后文章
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
  sessionGenerationOf,
  assertRejectionsAttributed,
  waitAnnotationRejectionObserved
} from './helpers/w11-t-finalize-io'
import {
  runFinalizePartialJourney,
  runFinalizeRacesJourney,
  seedFinalizePartialFixture,
  seedFinalizeRacesFixture
} from './w11-t-finalize-races-journey'

const PAPER_ID = 'w5-isolation-paper'

async function launchIsolation(userData: string, rollout = 'reader'): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 两相口径保留：本文件横跨 isolation/regular 两档（每例 @history tag＋守卫），
  // 包目录按 activeCell 固定布局派生（③-B historyActiveRuntime——旧互斥标志
  // 判定随协议切换退役），各 cwd＋args:['.']、rollout 透传、退出确认 seam 默认
  // 开、首窗显式 show 兜底＋DOMContentLoaded 等待。组相标识=w5-isolation/regular。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    rollout,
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
    // 「定稿本篇」只以 title+sr-only 承载（无可见实字）
    const readerSave = win.getByTestId('reader-toolbar-save')
    await expect(readerSave).toHaveAttribute('title', '定稿本篇', { timeout: 5_000 })
    expect(await readerSave.textContent()).toContain('定稿本篇')
    await expect(readerSave.locator('span.sr-only')).toHaveText('定稿本篇')

    // 去脉络：主保存钮（W11 片 F 隔离档定稿面——W5 薄钮退役）定稿课题文案可见+说明可发现（清双侧说明）
    await win.getByRole('button', { name: '脉络' }).click()
    const finalizeButton = win.getByTestId('lineage-save-btn')
    await expect(finalizeButton).toBeVisible({ timeout: 10_000 })
    expect(await finalizeButton.textContent()).toContain('定稿课题')
    await expect(finalizeButton.locator('span.sr-only')).toHaveText('定稿课题')
    await expect(win.getByTestId('lineage-finalize-btn')).toHaveCount(0)
    // 清双侧说明=accessible description（aria-describedby 指向的说明可发现）
    const descId = await finalizeButton.getAttribute('aria-describedby')
    expect(descId).not.toBeNull()
    await expect(win.locator(`#${descId}`)).toContainText('清空本课题的全局撤销和重做')

    // 全局定稿（真实图页 Ctrl+S——隔离档与按钮同命令；按钮 click 在失败注入段另行使用）
    await finalizeButton.scrollIntoViewIfNeeded()
    await win.keyboard.press('Control+s')
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 10_000 })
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
    // 武装窗内产品级新号重试逐笔归属断言）：定稿呈现「课题未定稿」，撤销/重做未清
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
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题未定稿', { timeout: 10_000 })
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
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 10_000 })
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
test('W11-T 定稿竞态旅程：扣甲篇真实写→主钮忙态封口未派发→乙篇改文字→放甲 changed→Ctrl+S 显式重发成功', { tag: '@history-isolation' }, async () => {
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


test('W5 常规 reader 档真实窗口：原保存链真实执行、无 W5 文案与隔离命令', { tag: '@history-regular' }, async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w5-regular-reader-'))
  // 首跳建库迁移（常规构建产物）→种子→重启
  const migrationApp = await launchIsolation(userData, 'reader')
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
  const app = await launchIsolation(userData, 'reader')
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W5 隔离定稿文献').first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    // 原保存链真实执行：画高亮→常规档落库（annotations 行真实写入）
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(1)
    // 无 W5 文案：reader 保存钮保持四态语义（title 非「定稿本篇」）
    const readerSave = win.getByTestId('reader-toolbar-save')
    await expect(readerSave).toBeVisible({ timeout: 5_000 })
    expect(await readerSave.getAttribute('title')).not.toContain('定稿本篇')
    expect(await readerSave.textContent()).not.toContain('定稿本篇')
    // 无隔离桥与定稿命令注册
    const bridge = await win.evaluate(() => window.apiHistoryIsolation === undefined)
    expect(bridge).toBe(true)
    // 去脉络：无定稿课题按钮/结果行
    await win.getByRole('button', { name: '脉络' }).click()
    // 常规档主保存钮保持四态原语义（无定稿课题文案）；结果行不渲染（W5 薄钮已退役——负锚迁主钮）
    const graphSave = win.getByTestId('lineage-save-btn')
    await expect(graphSave).toBeVisible({ timeout: 5_000 })
    expect(await graphSave.getAttribute('title')).not.toContain('定稿课题')
    expect(await graphSave.textContent()).not.toContain('定稿课题')
    await expect(win.getByTestId('lineage-finalize-result')).toHaveCount(0, { timeout: 5_000 })
  } finally {
    await app.close()
  }
})

test('W5 常规 off 档真实窗口：原保存链真实执行、无 W5 文案与隔离命令', { tag: '@history-regular' }, async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w5-regular-off-'))
  // 首跳建库迁移（常规构建产物）→种子→重启
  const migrationApp = await launchIsolation(userData, 'off')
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
  const app = await launchIsolation(userData, 'off')
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W5 隔离定稿文献').first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    // off 档原保存链真实执行（旧后端直写）
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(1)
    const readerSave = win.getByTestId('reader-toolbar-save')
    await expect(readerSave).toBeVisible({ timeout: 5_000 })
    expect(await readerSave.getAttribute('title')).not.toContain('定稿本篇')
    const bridge = await win.evaluate(() => window.apiHistoryIsolation === undefined)
    expect(bridge).toBe(true)
    await win.getByRole('button', { name: '脉络' }).click()
    // 常规档主保存钮保持四态原语义（无定稿课题文案）；结果行不渲染（W5 薄钮已退役——负锚迁主钮）
    const graphSave = win.getByTestId('lineage-save-btn')
    await expect(graphSave).toBeVisible({ timeout: 5_000 })
    expect(await graphSave.getAttribute('title')).not.toContain('定稿课题')
    expect(await graphSave.textContent()).not.toContain('定稿课题')
    await expect(win.getByTestId('lineage-finalize-result')).toHaveCount(0, { timeout: 5_000 })
  } finally {
    await app.close()
  }
})
