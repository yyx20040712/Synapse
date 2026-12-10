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

const PAPER_ID = 'w5-isolation-paper'

interface W5TestHooks {
  injectReaderTabFlushFailure(paperId: string): void
  state(): { phase: string; busy: boolean }
}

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

async function topicSnapshot(win: Page): Promise<{ version: number; past: string[]; future: string[] }> {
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
    expect(await topicSnapshot(win)).toEqual({ version: 1, past: ['annotation-create'], future: [] })

    // 第二段高亮+受控撤销（不同 ID）——首次清史前双侧同时非空
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 2 条')).toBeVisible({ timeout: 10_000 })
    await win.evaluate(async (paperId) => {
      const commands = (window as unknown as {
        __synapseW2TopicHistory?: { undo(paperId: string): Promise<boolean> }
      }).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W2 受控逆向入口缺失')
      if (!await commands.undo(paperId)) throw new Error('构造撤销失败')
    }, PAPER_ID)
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

    // 逐篇不清：受控撤销构造 future→真实键盘 Ctrl+S（本篇显式保存）
    await win.evaluate(async (paperId) => {
      const commands = (window as unknown as {
        __synapseW2TopicHistory?: { undo(paperId: string): Promise<boolean> }
      }).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W4 隔离逆向入口缺失')
      if (!await commands.undo(paperId)) throw new Error('W5 构造撤销失败')
    }, PAPER_ID)
    const afterUndo = await topicSnapshot(win)
    expect(afterUndo.future).toEqual(['annotation-create'])
    // 真实键盘 Ctrl+S（本篇语义面）：future 不清（逐篇不转接全局清史）
    await win.locator('[data-testid="reader-toolbar-save"]').scrollIntoViewIfNeeded()
    await win.keyboard.press('Control+s')
    await expect.poll(async () => (await topicSnapshot(win)).future, { timeout: 10_000 })
      .toEqual(['annotation-create'])
    // 失败注入：定稿呈现「课题未定稿」，撤销/重做未清可显式重试成功
    await win.getByRole('button', { name: '脉络' }).click()
    await win.evaluate(() => {
      const hooks = (window as unknown as { __synapseW5FinalizeTestHooks?: W5TestHooks }).__synapseW5FinalizeTestHooks
      if (hooks === undefined) throw new Error('W5 失败注入钩子缺失（隔离构建应装配）')
      hooks.injectReaderTabFlushFailure('w5-isolation-paper')
    })
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题未定稿', { timeout: 10_000 })
    const failedSnapshot = await topicSnapshot(win)
    expect(failedSnapshot.past.length + failedSnapshot.future.length).toBeGreaterThan(0)
    // 显式重试（主保存钮同一入口）成功；清两侧
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 10_000 })
    const finalSnapshot = await topicSnapshot(win)
    expect(finalSnapshot.past).toHaveLength(0)
    expect(finalSnapshot.future).toHaveLength(0)
    // 定稿零业务回滚：库行=真实端态（第三段高亮已被受控撤销删除=1 行；定稿零新 SQL）
    expect(await annotationRows(userData)).toHaveLength(1)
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
