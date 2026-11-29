/**
 * W2 隔离验收：显式隔离构建 + 临时 SYNAPSE_USER_DATA。真实标题入口打开 PDF，
 * 真实划选工具条按钮新增批注；受控入口驱动逆向。断言真实提示、SQLite 行、
 * 隔离代际栈和无重复本地业务 push。
 */
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow } from './e2e-env'

const PAPER_ID = 'w2-isolation-paper'

interface IsolationTestWindow {
  __synapseW2TopicHistory?: {
    undo(paperId: string): Promise<boolean>
    redo(paperId: string): Promise<boolean>
  }
}
async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // 主控实证：cwd=隔离根 + "." 让 Electron 读隔离 package.json 的 main。
  const app = await _electron.launch({
    cwd: join(process.cwd(), 'test-results', 'w2-isolation-build'),
    args: ['.'],
    env: {
      ...process.env,
      SYNAPSE_USER_DATA: userData,
      SYNAPSE_UNDO_ROLLOUT: 'reader',
      SYNAPSE_E2E_QUIT_AUTOCONFIRM: '1'
    } as Record<string, string>
  })
  const win = await app.firstWindow()
  // Xvfb 夹具专用：首窗系统隐藏态时真实 dblclick/PDF 文本不可交互。
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.show()
  })
  await win.waitForLoadState('domcontentloaded')
  return app
}

async function annotationRows(userData: string): Promise<Array<{ id: string; quote_text: string; comment: string }>> {
  const rows = await import('./e2e-env').then((mod) => mod.liveDbScript(
    userData,
    'all',
    'SELECT id, quote_text, comment FROM annotations WHERE paper_id = ? ORDER BY created_at',
    [PAPER_ID]
  )) as Array<{ id: string; quote_text: string; comment: string }>
  return rows
}

async function topicStack(win: Page): Promise<{ version: number; past: number; future: number }> {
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
      past: snapshot.data.past.length,
      future: snapshot.data.future.length
    }
  })
}

test('W2 隔离真实批注新增、撤销、重做和按新 ID 再撤销', async () => {
  test.skip(process.env.SYNAPSE_W2_ISOLATION_E2E !== '1', 'W2 隔离 e2e 由 node scripts/run-w2-isolation-e2e.mjs 显式启用')
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w2-isolation-'))
  // 首跳也走隔离根：避免常规 out 启动，同时让真实应用完成建库迁移。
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
  await seedPaperRow(userData, fileRef, sha, 'W2 隔离真实批注文献', PAPER_ID)

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W2 隔离真实批注文献').first().dblclick()

    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()

    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const rowsAfterCreate = await annotationRows(userData)
    expect(rowsAfterCreate).toHaveLength(1)
    expect(rowsAfterCreate[0]?.quote_text).toBe(PDF_KNOWN_TEXT)
    const firstId = rowsAfterCreate[0]?.id
    expect(firstId).not.toBeUndefined()
    // B8 本地栈未入项：隔离正向成功后既有 reader 撤销钮保持禁用。
    await expect(win.getByTitle('撤销')).toBeDisabled({ timeout: 5_000 })
    expect(await topicStack(win)).toEqual({ version: 1, past: 1, future: 0 })

    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W2 隔离逆向入口缺失')
      if (!await commands.undo(paperId)) throw new Error('W2 隔离撤销失败')
    }, PAPER_ID)
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(0)
    expect(await topicStack(win)).toEqual({ version: 2, past: 0, future: 1 })

    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W2 隔离逆向入口缺失')
      if (!await commands.redo(paperId)) throw new Error('W2 隔离重做失败')
    }, PAPER_ID)
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const rebuilt = await annotationRows(userData)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]?.quote_text).toBe(PDF_KNOWN_TEXT)
    expect(rebuilt[0]?.id).not.toBe(firstId)
    expect(await topicStack(win)).toEqual({ version: 3, past: 1, future: 0 })

    await win.evaluate(async (paperId) => {
      const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
      if (commands === undefined) throw new Error('W2 隔离逆向入口缺失')
      if (!await commands.undo(paperId)) throw new Error('W2 隔离撤销失败')
    }, PAPER_ID)
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(0)
    expect(await topicStack(win)).toEqual({ version: 4, past: 0, future: 1 })
  } finally {
    await app.close()
  }
})
