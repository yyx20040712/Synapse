/**
 * W4 隔离验收：显式隔离构建 + 临时课题目录。真实编辑器失焦（真实 DOM blur）→
 * 真实画高亮；断言真实批注文字可见、高亮可见、W1 写入顺序（comment-save 先于
 * 后续 annotation-create）、B8 撤销钮不接新面（无重复业务 push）与全局撤销/
 * 重做按真实顶推进。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { guardHistoryCase, historyActiveRuntime } from '../utils/history-e2e-case'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, liveDbScript } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'

const PAPER_ID = 'w4-isolation-paper'
const COMMENT_TEXT = 'W4 失焦因果批注'

interface IsolationTestWindow {
  __synapseW2TopicHistory?: {
    undo(paperId: string): Promise<boolean>
    redo(paperId: string): Promise<boolean>
  }
}

async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // ③-B：包目录由选择协议固定布局派生（historyActiveRuntime——守卫通过后才到
  // 达）。隔离档口径保留：cwd＋args:['.']、rollout=reader、退出确认 seam 默认
  // 开、首窗显式 show 兜底＋DOMContentLoaded 等待。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    rollout: 'reader',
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

async function topicStack(win: Page): Promise<{ version: number; commands: string[] }> {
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
      commands: snapshot.data.past.map((unit) => unit.command)
    }
  })
}

test('W4 隔离真实失焦保存批注文字后立即画高亮，顺序与文本可核', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w4-isolation-'))
  // 首跳也走隔离根：让真实应用完成建库迁移。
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
  await seedPaperRow(userData, fileRef, sha, 'W4 隔离真实失焦文献', PAPER_ID)

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W4 隔离真实失焦文献').first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()

    // 第一段高亮（annotation-create）
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    expect(await topicStack(win)).toEqual({ version: 1, commands: ['annotation-create'] })

    // 真实编辑器输入 + 真实 DOM blur（失焦因果边界），并立即画第二段高亮：
    // 高亮在文字收口前派发，等待面把它排在文字提交之后（写入顺序实证）
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const editor = win.getByTestId('annotation-editor')
    await expect(editor).toBeVisible()
    const ta = editor.getByRole('textbox', { name: '批注内容' })
    await ta.fill(COMMENT_TEXT)
    await ta.blur()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 2 条')).toBeVisible({ timeout: 10_000 })
    // 文字已随收口提交（恰一条单元，先于第二段高亮）
    await expect(editor.getByTestId('annotation-saved-flag')).toBeVisible({ timeout: 10_000 })
    await ta.press('Escape')
    await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
    expect(await topicStack(win)).toEqual({
      version: 3,
      commands: ['annotation-create', 'annotation-comment-save', 'annotation-create']
    })

    // 真实文本可见：批注色块 title 属性渲染真实批注内容（与两段高亮同行重叠，
    // 经属性断言取值，不做被覆盖色块的点击）
    const commentedRect = win.locator(`[data-testid="annotation-rect"][title="${COMMENT_TEXT}"]`)
    await expect(commentedRect).toHaveCount(1)
    await expect(commentedRect).toHaveAttribute('title', COMMENT_TEXT)

    // [W11 片 U] 隔离档 reader 撤销/重做钮与 W8 键面同头：钮态=课题级方向可执行
    // 态——三笔正向在账（version 3）撤销有顶可点、重做无顶禁。旧负锚「B8 撤销钮
    // 不接新面/无重复业务 push」等价保有：隔离正向零 pushUndo（B8 栈深恒 0 锁在
    // 单元件 w11-u-toolbar-topic-history）；下方 W2 驱动逆向仍走唯一课题头（版本
    // 恰进 1）。
    await expect(win.getByTitle('撤销')).toBeEnabled({ timeout: 5_000 })
    await expect(win.getByTitle('重做')).toBeDisabled()
    const rows = await annotationRows(userData)
    expect(rows).toHaveLength(2)
    expect(rows[0]?.comment).toBe(COMMENT_TEXT)
    expect(rows[1]?.comment).toBe('')

    // 依次撤高亮、撤文字：受控逆向按真实顶推进，文字回读真实可见
    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W4 隔离逆向入口缺失')
      if (!await commands.undo(paperId)) throw new Error('W4 隔离撤销失败')
    }, PAPER_ID)
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    expect(await topicStack(win)).toEqual({ version: 4, commands: ['annotation-create', 'annotation-comment-save'] })
    expect(await annotationRows(userData)).toHaveLength(1)
    expect((await annotationRows(userData))[0]?.comment).toBe(COMMENT_TEXT)

    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W4 隔离逆向入口缺失')
      if (!await commands.undo(paperId)) throw new Error('W4 隔离撤销文字失败')
    }, PAPER_ID)
    expect(await topicStack(win)).toEqual({ version: 5, commands: ['annotation-create'] })
    expect((await annotationRows(userData))[0]?.comment).toBe('')

    // 文字撤销后的可见回读：重开编辑器显示已恢复的空文本
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const editorAfterUndo = win.getByTestId('annotation-editor')
    await expect(editorAfterUndo.getByRole('textbox', { name: '批注内容' })).toHaveValue('', { timeout: 10_000 })
    await editorAfterUndo.getByRole('textbox', { name: '批注内容' }).press('Escape')
    await expect(win.getByTestId('annotation-editor')).toHaveCount(0)

    // 重做文字：SQLite 与可见文本均恢复批注内容
    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W4 隔离逆向入口缺失')
      if (!await commands.redo(paperId)) throw new Error('W4 隔离重做文字失败')
    }, PAPER_ID)
    expect(await topicStack(win)).toEqual({ version: 6, commands: ['annotation-create', 'annotation-comment-save'] })
    expect((await annotationRows(userData))[0]?.comment).toBe(COMMENT_TEXT)
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    await expect(win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })).toHaveValue(COMMENT_TEXT, { timeout: 10_000 })
    await win.keyboard.press('Escape')
  } finally {
    await app.close()
  }
})

// W9①：总评（全文笔记）普通写入 W1。真实全文笔记输入与实字、真实 DOM blur
// 收口、独立 SQLite notes 行核读、每次实际保存恰一条 paper-note-save 单元
// （相邻两次保存两项）、W8 键撤销/重做按真实顶推进且回显采纳到可见正文。
const NOTE_TEXT_A = 'W9 总评实字甲'
const NOTE_TEXT_B = 'W9 总评实字乙'

async function noteRows(userData: string): Promise<Array<{ paper_id: string; content_md: string }>> {
  return await liveDbScript(
    userData, 'all',
    'SELECT paper_id, content_md FROM notes WHERE paper_id = ?',
    [PAPER_ID]
  ) as Array<{ paper_id: string; content_md: string }>
}

test('W9 隔离总评真实全文笔记输入落库，撤销/重做按 W8 键推进且实字可见', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w9-note-isolation-'))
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
  await seedPaperRow(userData, fileRef, sha, 'W9 隔离总评文献', PAPER_ID)

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W9 隔离总评文献').first().dblclick()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    // 打开右栏研究面板笔记页签（总评层宿主=ReaderNotesPanel）
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    const panel = win.getByTestId('reader-notes-panel')
    await expect(panel).toBeVisible()

    // 缺行起步首写：真实输入 + 真实 blur 收口 → 恰一条单元、实字落库
    const body = panel.getByLabel('笔记正文')
    await body.fill(NOTE_TEXT_A)
    await body.blur()
    await expect(panel.getByText('已保存')).toBeVisible({ timeout: 15_000 })
    expect(await topicStack(win)).toEqual({ version: 1, commands: ['paper-note-save'] })
    expect(await noteRows(userData)).toEqual([{ paper_id: PAPER_ID, content_md: NOTE_TEXT_A }])

    // 相邻两次自动保存 A→B 也两项（真实 blur 各一次收口）
    await body.fill(NOTE_TEXT_B)
    await body.blur()
    await expect(panel.getByText('已保存')).toBeVisible({ timeout: 15_000 })
    expect(await topicStack(win)).toEqual({
      version: 2,
      commands: ['paper-note-save', 'paper-note-save']
    })
    expect(await noteRows(userData)).toEqual([{ paper_id: PAPER_ID, content_md: NOTE_TEXT_B }])

    // W8 键撤销：SQLite 回前值、可见正文采纳已落库反向值、不产生批注面
    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('隔离逆向入口缺失')
      if (!await commands.undo(paperId)) throw new Error('W9 隔离撤销总评失败')
    }, PAPER_ID)
    expect(await topicStack(win)).toEqual({ version: 3, commands: ['paper-note-save'] })
    expect(await noteRows(userData)).toEqual([{ paper_id: PAPER_ID, content_md: NOTE_TEXT_A }])
    await expect(body).toHaveValue(NOTE_TEXT_A, { timeout: 10_000 })

    // 重做对称：写回 B、实字可见
    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('隔离逆向入口缺失')
      if (!await commands.redo(paperId)) throw new Error('W9 隔离重做总评失败')
    }, PAPER_ID)
    expect(await topicStack(win)).toEqual({
      version: 4,
      commands: ['paper-note-save', 'paper-note-save']
    })
    expect(await noteRows(userData)).toEqual([{ paper_id: PAPER_ID, content_md: NOTE_TEXT_B }])
    await expect(body).toHaveValue(NOTE_TEXT_B, { timeout: 10_000 })
  } finally {
    await app.close()
  }
})

// W9②：批注文字真实失焦收口＋切篇往返晚回显旅程。真实输入 blur 后立刻切篇再切
// 回：原 tab 实字保持（回显按篇寻址不串篇）、关联高亮等待文字收口（comment-save
// 先于第二段 annotation-create）、零重复单元（切篇往返不二次结算同一收口）、
// 独立 SQLite 行与 W1 栈逐项可核。
const W9_ANNO_COMMENT = 'W9② 切篇晚回显批注'
const PAPER_A_ID = 'w9-anno-paper-a'
const PAPER_A_TITLE = 'W9② 切篇批注文献甲'
const PAPER_B_ID = 'w9-anno-paper-b'
const PAPER_B_TITLE = 'W9② 切篇批注文献乙'

async function annotationRowsOf(
  userData: string,
  paperId: string
): Promise<Array<{ id: string; comment: string; quote_text: string }>> {
  return await liveDbScript(
    userData, 'all',
    'SELECT id, comment, quote_text FROM annotations WHERE paper_id = ? ORDER BY created_at',
    [paperId]
  ) as Array<{ id: string; comment: string; quote_text: string }>
}

test('W9② 隔离批注文字失焦收口后切篇往返：原 tab 实字保持、关联高亮有序、零重复单元', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w9-anno-isolation-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()

  for (const [paperId, title, marker] of [
    [PAPER_A_ID, PAPER_A_TITLE, 'W9 ANNO A'],
    [PAPER_B_ID, PAPER_B_TITLE, 'W9 ANNO B']
  ] as const) {
    // 独立 marker 文本：工厂默认文本逐字节相同→同 sha 触发 papers 唯一约束
    const bytes = createTinyPdf(`${marker} ${PDF_KNOWN_TEXT}`)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, title, paperId)
  }

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText(PAPER_A_TITLE).first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()

    // 第一段高亮，随后真实输入 + 真实 DOM blur（文字收口派发）
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('annotation-rect').first().click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const editor = win.getByTestId('annotation-editor')
    await expect(editor).toBeVisible()
    const ta = editor.getByRole('textbox', { name: '批注内容' })
    await ta.fill(W9_ANNO_COMMENT)
    await ta.blur()

    // blur 后立刻切篇（晚回显窗）：文献库 → 打开乙篇
    await win.getByRole('button', { name: '文献库' }).click()
    await win.getByText(PAPER_B_TITLE).first().dblclick()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    // 切回甲篇：原 tab 收到回显，实字可见
    await win.getByRole('tab').filter({ hasText: PAPER_A_TITLE }).click()
    await expect(win.getByTestId('annotation-rect').first()).toBeVisible({ timeout: 10_000 })
    await expect(
      win.locator(`[data-testid="annotation-rect"][title="${W9_ANNO_COMMENT}"]`)
    ).toHaveCount(1)

    // 关联高亮：等待面把第二段高亮排在文字收口之后（顺序实证）
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 2 条')).toBeVisible({ timeout: 10_000 })

    // 零重复单元：恰三条命令、版本 3（切篇往返未二次结算同一收口）
    expect(await topicStack(win)).toEqual({
      version: 3,
      commands: ['annotation-create', 'annotation-comment-save', 'annotation-create']
    })
    // 独立 SQLite 行：甲篇两行（首行=批注文字、次行=第二段高亮空文），乙篇零行
    const rowsA = await annotationRowsOf(userData, PAPER_A_ID)
    expect(rowsA).toHaveLength(2)
    expect(rowsA[0]?.comment).toBe(W9_ANNO_COMMENT)
    expect(rowsA[1]?.comment).toBe('')
    expect(await annotationRowsOf(userData, PAPER_B_ID)).toHaveLength(0)
    // 原篇实字保持：批注色块 title 渲染真实批注内容
    await expect(
      win.locator(`[data-testid="annotation-rect"][title="${W9_ANNO_COMMENT}"]`)
    ).toHaveAttribute('title', W9_ANNO_COMMENT)
  } finally {
    await app.close()
  }
})

// [W11 片 R] annotation-comment-save 成员正常发布签收（零测试驱动）：真实输入
// 失焦提交后，双方向经 W11-U 工具栏真实钮（与键面同一入场槽）写回——SQLite
// 同行实值＋重开编辑器渲染真实文本（DOM 文本面）＋权威栈命令序列；分支清理
// （撤出 redo 分支后同成员新正向输入清 redo）。既有 W4/W9② 例的逆向为隔离
// 阶段驱动遗留，本例为正常钮同链正锚。
const W11_R_COMMENT_1 = 'W11R 失焦批注甲'
const W11_R_COMMENT_2 = 'W11R 失焦批注乙'

/** 权威两侧计数（隔离桥快照——main 权威）。 */
async function w11RStackCounts(win: Page): Promise<{ past: number; future: number }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    return { past: snapshot.data.past.length, future: snapshot.data.future.length }
  })
}

/** 真实打开批注编辑器（rect→菜单→添加笔记）。 */
async function w11ROpenEditor(win: Page): Promise<void> {
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await expect(win.getByTestId('annotation-editor')).toBeVisible({ timeout: 10_000 })
}

/** 编辑器值断言后 Escape 收起（真实文本面）。 */
async function w11REditorValue(win: Page, value: string): Promise<void> {
  const ta = win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })
  await expect(ta).toHaveValue(value, { timeout: 10_000 })
  await ta.press('Escape')
  await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
}

/** 编辑器内输入→失焦收口→已保存旗标→Escape 收起（真实文本链）。 */
async function w11RTypeCommit(win: Page, value: string): Promise<void> {
  const ta = win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })
  await ta.fill(value)
  await ta.blur()
  await expect(win.getByTestId('annotation-editor').getByTestId('annotation-saved-flag')).toBeVisible({ timeout: 10_000 })
  await ta.press('Escape')
  await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
}

test('W11-R 批注文字真实钮撤/重做写回同 ID 行实字、分支清理（零测试驱动）', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w11-r-comment-'))
  const migrationApp = await launchIsolation(userData)
  await expect((await migrationApp.firstWindow()).getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()

  const bytes = createTinyPdf()
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, 'W11R 批注文字文献', PAPER_ID)

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  const undoBtn = win.getByTestId('reader-toolbar-undo')
  const redoBtn = win.getByTestId('reader-toolbar-redo')
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W11R 批注文字文献').first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()

    // 正向：真实高亮＋真实输入失焦收口（前置——正向正锚=上方 W4 例）
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    await w11ROpenEditor(win)
    await w11RTypeCommit(win, W11_R_COMMENT_1)
    expect(await topicStack(win)).toEqual({ version: 2, commands: ['annotation-create', 'annotation-comment-save'] })
    const committedRows = await annotationRows(userData)
    expect(committedRows).toHaveLength(1)
    expect(committedRows[0]!.comment).toBe(W11_R_COMMENT_1)
    expect(committedRows[0]!.quote_text).toBe(PDF_KNOWN_TEXT)
    await expect(undoBtn).toBeEnabled()
    await expect(redoBtn).toBeDisabled()

    // ── undo（真实钮）：SQLite 同行回空＋重开编辑器渲染空值＋redo 钮有顶可点 ──
    await undoBtn.click()
    await expect.poll(async () => (await annotationRows(userData))[0]!.comment, { timeout: 10_000 }).toBe('')
    await w11ROpenEditor(win)
    await w11REditorValue(win, '')
    expect(await topicStack(win)).toEqual({ version: 3, commands: ['annotation-create'] })
    expect(await w11RStackCounts(win)).toEqual({ past: 1, future: 1 })
    await expect(undoBtn).toBeEnabled()
    await expect(redoBtn).toBeEnabled()

    // ── redo（真实钮）：同行实值写回＋DOM 双面（rect title＋编辑器值）──
    await redoBtn.click()
    await expect.poll(async () => (await annotationRows(userData))[0]!.comment, { timeout: 10_000 }).toBe(W11_R_COMMENT_1)
    await expect(win.locator(`[data-testid="annotation-rect"][title="${W11_R_COMMENT_1}"]`)).toHaveCount(1)
    await w11ROpenEditor(win)
    await w11REditorValue(win, W11_R_COMMENT_1)
    expect(await topicStack(win)).toEqual({ version: 4, commands: ['annotation-create', 'annotation-comment-save'] })
    await expect(redoBtn).toBeDisabled()

    // ── 分支清理：再撤出 redo 分支后同成员新正向输入（真实失焦）清 redo ──
    await undoBtn.click()
    await expect.poll(async () => (await annotationRows(userData))[0]!.comment, { timeout: 10_000 }).toBe('')
    await expect(redoBtn).toBeEnabled()
    await w11ROpenEditor(win)
    await w11RTypeCommit(win, W11_R_COMMENT_2)
    await expect(redoBtn).toBeDisabled({ timeout: 10_000 })
    expect(await topicStack(win)).toEqual({ version: 6, commands: ['annotation-create', 'annotation-comment-save'] })
    expect(await w11RStackCounts(win)).toEqual({ past: 2, future: 0 })
    expect((await annotationRows(userData))[0]!.comment).toBe(W11_R_COMMENT_2)
  } finally {
    await app.close()
  }
})
