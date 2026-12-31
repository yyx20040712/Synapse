import { expect, test, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph } from './e2e-env'
import { switchGraphViaDirectory } from './helpers/directory-graph'
import { seedPaperPdf, topicSnapshot } from './helpers/w8-history-fixture'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { expectNoteLoaded } from './helpers/save-feedback'

const source = { id: 'delta', name: '三角洲' }
const other = { id: 'estuary', name: '河口' }
const title = '三角洲径流记录'
const otherTitle = '河口输沙记录'
const rail = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
const sourceRow = (win: Page) => win.locator(`[data-folder-id="${source.id}"].lib-fn-row`)
const sourceCard = (win: Page) => win.locator('.tl-card[data-node-id]', { hasText: title })

const earlierMonths = Array.from({ length: 8 }, (_, i) => ({
  paperId: `delta-${i + 1}`, title: `三角洲第${i + 1}月观测`, year: 2022, month: i + 1, folderId: source.id
}))

async function scene(withTimeline = false) {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-graph-entry-'))
  await bootstrapMigrations(dir)
  await seedPaperPdf(dir, 'delta-paper', title)
  await seedPaperPdf(dir, 'estuary-paper', otherTitle, 'ESTUARY')
  const earlier = withTimeline ? earlierMonths : []
  for (const node of earlier) await seedPaperPdf(dir, node.paperId, node.title, `DELTA ${node.month}`)
  await seedLineageGraph(dir, {
    folders: [source, other],
    nodes: [
      ...earlier,
      { paperId: 'delta-paper', title, year: 2022, month: withTimeline ? 9 : null, folderId: source.id },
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
      // [UX6-A/R21] 首读完成=IO 位 saved 且静默＋「笔记正文」可编辑、原文为空
      await expectNoteLoaded(panel, '', 10_000)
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

test('UI01 从空主图回库，经目录进三角洲图：年月与实卡同属目标夹，回库不产生历史', async () => {
  const { app } = await scene(true)
  try {
    const win = await app.firstWindow()
    await expect(sourceRow(win)).toContainText(source.name, { timeout: 20_000 })
    await rail(win, '脉络').click()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
    const index = win.getByTestId('lineage-nav-index')
    await expect(index).toHaveText('暂无时间线')
    await expect(win.getByTestId('lineage-nav-pane').locator('select, [aria-haspopup="listbox"]')).toHaveCount(0)
    await expect(win.locator('.tl-card')).toHaveCount(0)
    await rail(win, '文献库').click()
    const current = win.locator('.lib-fn-row[aria-current="true"]')
    await expect(current).toContainText('主图')
    await sourceRow(win).scrollIntoViewIfNeeded()
    await sourceRow(win).click({ button: 'right' })
    await expect(current).toContainText('主图')
    await win.getByTestId('folder-menu').getByRole('menuitem', { name: '在脉络图中打开' }).click()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText(source.name)
    await expect(win.locator('.workspace-path span').last()).toHaveText(source.name)
    await expect(index.locator('.nav-year-num')).toHaveText('2022')
    const months = index.locator('.nav-month')
    await expect(months.locator('.nm')).toHaveText(['01', '02', '03', '04', '05', '06', '07', '08', '09'])
    // 先证明九月实卡已渲染但不在视口，避免把首屏可见误当作定位成功。
    await expect(sourceCard(win)).toBeVisible()
    await expect(sourceCard(win)).not.toBeInViewport()
    await months.last().click()
    await expect(sourceCard(win)).toBeInViewport()
    await expect(win.locator('.tl-card', { hasText: otherTitle })).toHaveCount(0)
    await win.screenshot({ path: test.info().outputPath('directory-graph.png') })
    await index.locator('.nav-year-btn').click()
    await expect(win.locator('.tl-card', { hasText: '三角洲第1月观测' })).toBeInViewport()
    await expect(sourceCard(win)).not.toBeInViewport()
    await rail(win, '文献库').click()
    await expect(current).toHaveCount(1)
    await expect(sourceRow(win)).toHaveAttribute('aria-current', 'true')
    await expect(win.locator('.lib-import-target')).toContainText(source.name)
    const rows = win.locator('.lib-row .lib-r-title')
    await expect.poll(async () => (await rows.allTextContents()).sort()).toEqual([title, ...earlierMonths.map((m) => m.title)].sort())
    const snapshot = await topicSnapshot(win)
    expect(snapshot.past).toHaveLength(0)
    expect(snapshot.future).toHaveLength(0)
  } finally {
    await app.close()
  }
})

test('空主图选择另一图，再点侧栏回库：范围跟随所选图，不混入另一夹', async () => {
  const { app } = await scene()
  try {
    const win = await app.firstWindow()
    await expect(sourceRow(win)).toContainText(source.name, { timeout: 20_000 })
    await rail(win, '脉络').click()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
    await switchGraphViaDirectory(win, source.id, source.name)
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
