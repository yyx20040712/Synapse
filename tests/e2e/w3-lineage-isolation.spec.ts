/**
 * W3 隔离验收：显式隔离构建 + 临时课题目录。真实阅读器批注后，经受控入口调用
 * 现有图 store.moveNode；断言真实图卡文本、SQLite 坐标、批注留存和课题栈。
 */
import { test, expect, _electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, seedLineageGraph, liveDbScript } from './e2e-env'

const PAPER_ID = 'w3-isolation-paper'
const NODE_TITLE = 'W3 隔离图卡'

interface IsolationTestWindow {
  __synapseW3TopicHistory?: {
    moveNode(nodeId: string, x: number, y: number): void
    undo(): Promise<boolean>
    redo(): Promise<boolean>
  }
}

async function launchIsolation(userData: string): Promise<ElectronApplication> {
  const app = await _electron.launch({
    cwd: join(process.cwd(), 'test-results', 'w3-isolation-build'),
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

async function graphRows(userData: string): Promise<Array<{ id: string; title: string; x: number | null; y: number | null }>> {
  return await liveDbScript(
    userData, 'all',
    'SELECT id, title, x, y FROM lineage_nodes WHERE title = ?',
    [NODE_TITLE]
  ) as Array<{ id: string; title: string; x: number | null; y: number | null }>
}

async function annotationCount(userData: string): Promise<number> {
  const rows = await liveDbScript(
    userData, 'all', 'SELECT id FROM annotations WHERE paper_id = ?', [PAPER_ID]
  ) as Array<{ id: string }>
  return rows.length
}

async function topicStack(win: Page): Promise<{ version: number; past: number; future: number }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    return {
      version: snapshot.data.version, past: snapshot.data.past.length, future: snapshot.data.future.length
    }
  })
}

test('W3 隔离真实图位移与批注保持同一权威顺序', async () => {
  test.skip(process.env.SYNAPSE_W3_ISOLATION_E2E !== '1', 'W3 隔离 e2e 由 node scripts/run-w3-isolation-e2e.mjs 显式启用')
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w3-isolation-'))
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
  await seedPaperRow(userData, fileRef, sha, NODE_TITLE, PAPER_ID)
  await seedLineageGraph(userData, {
    nodes: [{ paperId: PAPER_ID, title: NODE_TITLE, year: 2026 }]
  })

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText(NODE_TITLE).first().dblclick()
    const line = win.getByText(PDF_KNOWN_TEXT).first()
    await expect(line).toBeVisible({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
    await line.selectText()
    await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
    await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })

    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const card = win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_TITLE })
    await expect(card).toBeVisible({ timeout: 10_000 })
    await expect(card).toContainText(NODE_TITLE)
    const nodeId = await card.getAttribute('data-node-id')
    expect(nodeId).toBeTruthy()
    await win.evaluate(async (id) => {
      const commands = (window as IsolationTestWindow).__synapseW3TopicHistory
      if (commands === undefined) throw new Error('W3 图隔离入口缺失')
      commands.moveNode(id, 25, 35)
    }, nodeId!)
    await expect.poll(async () => (await graphRows(userData))[0]).toMatchObject({ id: nodeId, x: 25, y: 35 })
    expect(await topicStack(win)).toEqual({ version: 2, past: 2, future: 0 })
    expect(await annotationCount(userData)).toBe(1)
    await expect(win.getByTitle('撤销')).toBeDisabled({ timeout: 5_000 })

    const undone = await win.evaluate(async () => {
      const commands = (window as IsolationTestWindow).__synapseW3TopicHistory
      if (commands === undefined) throw new Error('W3 图隔离入口缺失')
      return commands.undo()
    })
    expect(undone).toBe(true)
    await expect.poll(async () => (await graphRows(userData))[0]).toMatchObject({ x: null, y: null })
    expect(await annotationCount(userData)).toBe(1)

    const redone = await win.evaluate(async () => {
      const commands = (window as IsolationTestWindow).__synapseW3TopicHistory
      if (commands === undefined) throw new Error('W3 图隔离入口缺失')
      return commands.redo()
    })
    expect(redone).toBe(true)
    await expect.poll(async () => (await graphRows(userData))[0]).toMatchObject({ id: nodeId, x: 25, y: 35 })
    await expect(card).toContainText(NODE_TITLE)
    expect(await topicStack(win)).toEqual({ version: 4, past: 2, future: 0 })
    expect(await annotationCount(userData)).toBe(1)
  } finally {
    await app.close()
  }
})
