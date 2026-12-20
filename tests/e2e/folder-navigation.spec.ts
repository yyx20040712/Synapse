import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph, switchLineageGraph } from './e2e-env'
import { annotationRowsOf, highlightOnce, seedPaperPdf, topicSnapshot } from './helpers/w8-history-fixture'
import { readerRedoButton, readerUndoButton } from './helpers/w11-t-history-controls'

const delta = { id: 'delta', name: '河口调查' }
const bay = { id: 'bay', name: '湾区调查' }
const a = { id: 'a', title: '径流年表', text: 'FLOW RECORD', folder: delta }
const b = { id: 'b', title: '泥沙年表', text: 'SAND RECORD', folder: delta }
const c = { id: 'c', title: '潮汐年表', text: 'TIDE RECORD', folder: bay }
const rail = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
const row = (win: Page, id: string) => win.locator(`.lib-fn-row[data-folder-id="${id}"]`)
const tab = (win: Page, id: string) => win.locator(`.rdr-tab[data-tab-id="${id}"]`)

async function scene() {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-nav-'))
  await bootstrapMigrations(dir)
  const papers = [a, b, c]
  for (const paper of papers) await seedPaperPdf(dir, paper.id, paper.title, paper.text)
  await seedLineageGraph(dir, {
    folders: [delta, bay],
    nodes: papers.map(({ id, title, folder }) => ({ paperId: id, title, folderId: folder.id, year: 2025 }))
  })
  return { app: await launch(dir), dir }
}

async function enter(win: Page, folder: typeof delta) {
  const button = row(win, folder.id)
  await expect(button).toContainText(folder.name, { timeout: 20_000 })
  await button.scrollIntoViewIfNeeded()
  await button.click()
  await expect(button).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('.lib-row .lib-r-title', { hasText: folder === delta ? a.title : c.title })).toBeVisible()
  await expect(win.locator('.lib-row .lib-r-title', { hasText: folder === delta ? c.title : a.title })).toHaveCount(0)
}

async function active(win: Page, paper: typeof a) {
  await expect(tab(win, paper.id)).toHaveAttribute('aria-selected', 'true')
  await expect(win.getByText(paper.text).first()).toBeVisible({ timeout: 20_000 })
}

async function read(win: Page, paper: typeof a) {
  await enter(win, paper.folder)
  await win.locator('.lib-row', { hasText: paper.title }).dblclick()
  await active(win, paper)
}

async function cancel(win: Page) {
  const notice = win.getByTestId('folder-navigation-notice')
  await expect(notice).toContainText(delta.name)
  await expect(notice).toContainText('重做')
  await notice.getByRole('button', { name: '取消', exact: true }).click()
  await expect(notice).toHaveCount(0)
}

test('只读切夹、旧标签回选与关页：跳过异夹邻篇，最后回本夹文献库，不发空定稿', async () => {
  const { app } = await scene()
  try {
    const win = await app.firstWindow()
    await read(win, a)
    const before = await topicSnapshot(win)
    await rail(win, '文献库').click()
    await read(win, c)
    await tab(win, a.id).press('Enter')
    await active(win, a)
    await rail(win, '脉络').click()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText(delta.name)
    await expect(win.locator('.tl-card', { hasText: a.title })).toBeVisible()
    await switchLineageGraph(win, bay.id, bay.name)
    await expect(win.locator('.tl-card', { hasText: c.title })).toBeVisible()
    await rail(win, '文献库').click()
    await read(win, b)
    // 顺序为 A、C、B。关 B 不能先激活相邻的 C，关 A 也不能自动换夹。
    await tab(win, b.id).getByRole('button', { name: `关闭 ${b.title}` }).click()
    await active(win, a)
    await expect(tab(win, c.id)).toHaveAttribute('aria-selected', 'false')
    await expect(win.getByText(c.text)).toHaveCount(0)
    await tab(win, a.id).press('Delete')
    await expect(row(win, delta.id)).toHaveAttribute('aria-current', 'true')
    await expect(win.locator('.lib-row .lib-r-title', { hasText: a.title })).toBeVisible()
    await expect(win.getByText(c.text)).toHaveCount(0)
    expect(await topicSnapshot(win)).toEqual(before)
  } finally {
    await app.close()
  }
})

test('有实际修改时点击异夹旧标签：就地取消，保留活动篇、数据库和原撤销记录', async () => {
  const { app, dir } = await scene()
  try {
    const win = await app.firstWindow()
    await read(win, c)
    await rail(win, '文献库').click()
    await enter(win, delta)
    await highlightOnce(win, a.title, a.text)
    const before = await topicSnapshot(win)
    expect(before.past.map((u) => u.scopeId)).toEqual([[a.id]])
    const rows = await annotationRowsOf(dir, a.id)
    expect(rows).toHaveLength(1)
    await tab(win, c.id).click()
    await cancel(win)
    await active(win, a)
    await expect(win.getByText(c.text)).toHaveCount(0)
    expect(await topicSnapshot(win)).toEqual(before)
    expect(await annotationRowsOf(dir, a.id)).toEqual(rows)
    expect(await annotationRowsOf(dir, c.id)).toHaveLength(0)
    await rail(win, '文献库').click()
    await expect(row(win, delta.id)).toHaveAttribute('aria-current', 'true')
  } finally {
    await app.close()
  }
})

test('局部撤销后双侧为空：取消跨夹后仍能在原篇重做总评，恢复同一历史单元', async () => {
  const { app, dir } = await scene()
  const text = '年径流总量核对'
  const notes = () => liveDbScript(dir, 'all', 'SELECT paper_id, content_md FROM notes')
  try {
    const win = await app.firstWindow()
    await read(win, a)
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    const panel = win.getByTestId('reader-notes-panel')
    const body = panel.getByLabel('笔记正文')
    await expect(panel.getByText('已保存')).toBeVisible()
    await body.fill(text)
    await expect.poll(notes).toEqual([{ paper_id: a.id, content_md: text }])
    const before = await topicSnapshot(win)
    expect(before.past.map((u) => u.command)).toEqual(['paper-note-save'])
    await body.press('Control+z')
    await expect(body).toHaveValue('')
    await expect.poll(notes).toEqual([{ paper_id: a.id, content_md: '' }])
    await expect.poll(async () => (await topicSnapshot(win)).past.length).toBe(0)
    const removed = await topicSnapshot(win)
    expect(removed.future).toHaveLength(0)
    await rail(win, '文献库').click()
    await row(win, bay.id).click()
    await cancel(win)
    await expect(row(win, delta.id)).toHaveAttribute('aria-current', 'true')
    expect(await topicSnapshot(win)).toEqual(removed)
    expect(await notes()).toEqual([{ paper_id: a.id, content_md: '' }])
    await rail(win, '阅读器').click()
    await active(win, a)
    await expect(body).toHaveValue('')
    await body.press('Control+Shift+z')
    await expect(body).toHaveValue(text)
    await expect.poll(notes).toEqual([{ paper_id: a.id, content_md: text }])
    await expect.poll(async () => (await topicSnapshot(win)).past).toEqual(before.past)
    expect((await topicSnapshot(win)).future).toHaveLength(0)
  } finally {
    await app.close()
  }
})

test('只剩重做时跨夹取消：保留来源列表和历史，仍能在原篇重做高亮', async () => {
  const { app, dir } = await scene()
  try {
    const win = await app.firstWindow()
    await enter(win, delta)
    await highlightOnce(win, a.title, a.text)
    await readerUndoButton(win).click()
    await expect(readerRedoButton(win)).toBeEnabled()
    const undone = await topicSnapshot(win)
    expect(undone.past).toHaveLength(0)
    expect(undone.future.map((u) => u.scopeId)).toEqual([[a.id]])
    expect(await annotationRowsOf(dir, a.id)).toHaveLength(0)
    await rail(win, '文献库').click()
    await row(win, bay.id).click()
    await cancel(win)
    await expect(row(win, delta.id)).toHaveAttribute('aria-current', 'true')
    await expect(win.locator('.lib-row .lib-r-title', { hasText: a.title })).toBeVisible()
    await expect(win.getByText(c.title)).toHaveCount(0)
    expect(await topicSnapshot(win)).toEqual(undone)
    expect(await annotationRowsOf(dir, a.id)).toHaveLength(0)
    await rail(win, '阅读器').click()
    await active(win, a)
    await readerRedoButton(win).click()
    await expect(win.getByText('标注 1 条')).toBeVisible()
    expect((await topicSnapshot(win)).past.map((u) => u.unitId)).toEqual(undone.future.map((u) => u.unitId))
    expect((await annotationRowsOf(dir, a.id)).map((ann) => ann.quote_text)).toEqual([a.text])
    expect(await annotationRowsOf(dir, c.id)).toHaveLength(0)
  } finally {
    await app.close()
  }
})
