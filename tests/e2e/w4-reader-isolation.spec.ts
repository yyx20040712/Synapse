/**
 * W4 隔离验收：显式隔离构建 + 临时课题目录。真实编辑器失焦（真实 DOM blur）→
 * 真实画高亮；断言真实批注文字可见、高亮可见、W1 写入顺序（comment-save 先于
 * 后续 annotation-create）、B8 撤销钮不接新面（无重复业务 push）与全局撤销/
 * 重做按真实顶推进。
 */
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, liveDbScript } from './e2e-env'

const PAPER_ID = 'w4-isolation-paper'
const COMMENT_TEXT = 'W4 失焦因果批注'

interface IsolationTestWindow {
  __synapseW2TopicHistory?: {
    undo(paperId: string): Promise<boolean>
    redo(paperId: string): Promise<boolean>
  }
}

async function launchIsolation(userData: string): Promise<ElectronApplication> {
  const app = await _electron.launch({
    cwd: join(process.cwd(), 'test-results', 'w4-isolation-build'),
    args: ['.'],
    env: {
      ...process.env,
      SYNAPSE_USER_DATA: userData,
      SYNAPSE_UNDO_ROLLOUT: 'reader',
      SYNAPSE_E2E_QUIT_AUTOCONFIRM: '1'
    } as Record<string, string>
  })
  const win = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.show()
  })
  await win.waitForLoadState('domcontentloaded')
  return app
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
  test.skip(process.env.SYNAPSE_W4_ISOLATION_E2E !== '1', 'W4 隔离 e2e 由 node scripts/run-w4-isolation-e2e.mjs 显式启用')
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

    // B8 撤销钮不接新面（无重复业务 push）
    await expect(win.getByTitle('撤销')).toBeDisabled({ timeout: 5_000 })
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
