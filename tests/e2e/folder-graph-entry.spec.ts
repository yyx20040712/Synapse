import { expect, test, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph, switchLineageGraph } from './e2e-env'
import { seedPaperPdf, topicSnapshot } from './helpers/w8-history-fixture'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'

const source = { id: 'delta', name: '三角洲' }
const other = { id: 'estuary', name: '河口' }
const title = '三角洲径流记录'
const otherTitle = '河口输沙记录'
const rail = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
const sourceRow = (win: Page) => win.locator(`[data-folder-id="${source.id}"].lib-fn-row`)
const sourceCard = (win: Page) => win.locator('.tl-card[data-node-id]', { hasText: title })

async function scene() {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-graph-entry-'))
  await bootstrapMigrations(dir)
  await seedPaperPdf(dir, 'delta-paper', title)
  await seedPaperPdf(dir, 'estuary-paper', otherTitle, 'ESTUARY')
  await seedLineageGraph(dir, {
    folders: [source, other],
    nodes: [
      { paperId: 'delta-paper', title, year: 2022, folderId: source.id },
      { paperId: 'estuary-paper', title: otherTitle, year: 2023, folderId: other.id }
    ]
  })
  return { app: await launch(dir), dir }
}

async function expectSourceList(win: Page) {
  await expect(sourceRow(win)).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('.lib-row .lib-r-title')).toHaveText([title])
  await expect(win.locator('.lib-import-target')).toContainText(source.name)
}

// 未访问过图。在非主夹先编辑文献，不应为了显示它所在的图而清掉这次编辑的历史。
for (const via of ['侧栏', '右键'] as const) {
  test(`${via}进入本夹图：立即交接总评，仅保留该篇一次写入，侧板可定位回原篇`, async () => {
    const { app, dir } = await scene()
    try {
      const win = await app.firstWindow()
      await expect(sourceRow(win)).toContainText(source.name, { timeout: 20_000 })
      await sourceRow(win).click()
      await expectSourceList(win)
      await win.locator('.lib-row', { hasText: title }).dblclick()
      await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
      await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
      const panel = win.getByTestId('reader-notes-panel')
      await expect(panel.getByText('已保存')).toBeVisible()
      const text = `从${via}查看三角洲脉络`
      await panel.getByLabel('笔记正文').fill(text)
      if (via === '侧栏') {
        await rail(win, '脉络').click()
      } else {
        await rail(win, '文献库').click()
        await expectSourceList(win)
        await sourceRow(win).click({ button: 'right' })
        await win.getByTestId('folder-menu').getByRole('menuitem', { name: '在脉络图中打开' }).click()
      }
      await expect(win.getByTestId('lineage-graph-title')).toHaveText(source.name)
      await expect(sourceCard(win)).toBeVisible()
      await expect(win.locator('.tl-card', { hasText: otherTitle })).toHaveCount(0)
      await expect.poll(() => liveDbScript(dir, 'all', 'SELECT paper_id, content_md FROM notes')).toEqual([
        { paper_id: 'delta-paper', content_md: text }
      ])
      const before = await topicSnapshot(win)
      expect(before.past.map((unit) => [unit.command, ...unit.scopeId])).toEqual([['paper-note-save', 'delta-paper']])
      expect(before.future).toHaveLength(0)
      await sourceCard(win).click()
      await win.getByTestId('card-goto-library').click()
      await expectSourceList(win)
      await expect(win.locator('.lib-row.sel .lib-r-title')).toHaveText(title)
      expect(await topicSnapshot(win)).toEqual(before)
    } finally {
      await app.close()
    }
  })
}

test('空主图选择另一图，再点侧栏回库：范围跟随所选图，不混入另一夹', async () => {
  const { app } = await scene()
  try {
    const win = await app.firstWindow()
    await expect(sourceRow(win)).toContainText(source.name, { timeout: 20_000 })
    await rail(win, '脉络').click()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
    await switchLineageGraph(win, source.id, source.name)
    await expect(sourceCard(win)).toBeVisible()
    await rail(win, '文献库').click()
    await expectSourceList(win)
    const snapshot = await topicSnapshot(win)
    expect(snapshot.past).toHaveLength(0)
    expect(snapshot.future).toHaveLength(0)
  } finally {
    await app.close()
  }
})
