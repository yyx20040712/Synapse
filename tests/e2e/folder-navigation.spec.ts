import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph } from './e2e-env'
import { switchGraphViaDirectory } from './helpers/directory-graph'
import { annotationRowsOf, highlightOnce, seedPaperPdf, topicSnapshot } from './helpers/w8-history-fixture'
import { readerRedoButton, readerUndoButton } from './helpers/w11-t-history-controls'
import { noteBody, openNotesPanel, readNoteRow } from './helpers/reader-scope-fixture'
import { expectNoteLoaded, expectNoteSaved } from './helpers/save-feedback'
import { expectEmptyGraph, renameGraphColor, finalizeTopicS } from './helpers/lineage-finalize-s'
import { installT3Observer, readTaps, tapsOf, uninstallT3Observer } from './helpers/lineage-t3-observe'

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

test('未读主图时先看另一空图：回库改主夹文献标题和年月，再进空图只在实际编辑后定稿', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-unread-'))
  await bootstrapMigrations(dir)
  await seedPaperPdf(dir, a.id, a.title, a.text)
  await seedLineageGraph(dir, {
    folders: [bay], nodes: [{ paperId: a.id, title: a.title, year: 2025, folderId: '__main__' }]
  })
  const app = await launch(dir)
  try {
    const win = await app.firstWindow()
    await installT3Observer(app)
    const list = win.locator('.lib-row .lib-r-title')
    const title = win.getByTestId('lineage-graph-title')
    const openBay = async () => {
      await row(win, bay.id).scrollIntoViewIfNeeded()
      await row(win, bay.id).click({ button: 'right' })
      await win.getByTestId('folder-menu').getByRole('menuitem', { name: '在脉络图中打开' }).click()
      await expect(title).toHaveText(bay.name)
      await expect(win.locator('.tl-content')).toBeVisible()
      await expect(win.locator('.tl-card')).toHaveCount(0)
    }
    await expect(list).toHaveText([a.title])
    await openBay()
    await rail(win, '文献库').click()
    await expect(row(win, bay.id)).toHaveAttribute('aria-current', 'true')
    await expect(list).toHaveCount(0)
    // 回库只显示空夹。要编辑主夹文献，必须先选主夹，但不必打开主图。
    await row(win, '__main__').click()
    await expect(list).toHaveText([a.title])
    await list.click()
    if (await win.locator('.lib-drawer').count() === 0) await win.locator('.lib-detail-toggle').click()
    await win.getByRole('button', { name: '编辑元数据' }).click()
    const dialog = win.getByRole('dialog')
    const revised = '修订径流年表'
    await dialog.getByLabel('标题').fill(revised)
    await dialog.getByLabel('年份').fill('2020')
    await dialog.getByLabel('月份').fill('5')
    const prior = tapsOf(readTaps(), 'graph-return').length
    expect(prior).toBeGreaterThan(0)
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(list).toHaveText([revised])
    expect(await liveDbScript(dir, 'get',
      'SELECT p.title, p.folder_id, n.year, n.month FROM papers p JOIN lineage_nodes n ON n.paper_id = p.id WHERE p.id = ?',
      [a.id])).toEqual({ title: revised, folder_id: '__main__', year: 2020, month: 5 })
    await expect.poll(() => tapsOf(readTaps(), 'graph-return').length).toBeGreaterThan(prior)
    await openBay()
    const before = await topicSnapshot(win)
    expect(before.past).toEqual([])
    expect(before.future).toEqual([])
    const source = await currentFolder(win, before.workspaceId)
    expect(source.folderId).toBe(bay.id)
    await expectEmptyGraph(win)
    expect(tapsOf(readTaps(), 'submit-return')).toEqual([])
    expect(await currentFolder(win, before.workspaceId)).toEqual(source)
    await renameGraphColor(win)
    const edited = await topicSnapshot(win)
    await finalizeTopicS(win)
    await expect(title).toHaveText(bay.name)
    expect(await currentFolder(win, before.workspaceId)).toEqual(source)
    expect(await topicSnapshot(win)).toEqual({ ...before, version: edited.version + 1 })
    const taps = readTaps()
    const reads = tapsOf(taps, 'graph-ask')
    expect([...new Set(reads.map(r => r.folderId))]).toEqual([bay.id])
    expect(tapsOf(taps, 'graph-return').map(r => [r.id, r.ok, r.slots])).toEqual(reads.map(r => [r.id, true, []]))
  } finally {
    try { await uninstallT3Observer(app) } finally { await app.close() }
  }
})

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
    await switchGraphViaDirectory(win, bay.id, bay.name)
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

// 读主端实际夹和序号，能识别误入后又跳回来源的情况。
async function currentFolder(win: Page, workspaceId: string) {
  return win.evaluate(async id => {
    const result = await window.api.workspaces.folderContext({ kind: 'resolve', workspaceId: id })
    if (!result.ok) throw new Error(result.error.message)
    return result.data
  }, workspaceId)
}

test('清空已有总评并撤销重做：取消旧签切换，定稿后手动重选才进入一次', async () => {
  const { app, dir } = await scene()
  try {
    const win = await app.firstWindow()
    await read(win, c)
    await rail(win, '文献库').click()
    await read(win, a)
    // [UX6-A/R21] 首读完成=IO 位 saved 且静默＋「笔记正文」可编辑、原文为空
    const panel = await openNotesPanel(win, '')
    const body = noteBody(win)
    const text = '年径流总量已复核'
    await body.fill(text)
    await body.press('Control+s')
    await expectNoteSaved(panel, 10_000)
    const saved = await readNoteRow(dir, a.id)
    if (!saved) throw new Error('保存后缺少原篇总评')
    expect(saved.contentMd).toBe(text)
    const empty = { id: saved.id, contentMd: '' }
    await body.fill('')
    await body.blur()
    await expect.poll(() => readNoteRow(dir, a.id)).toEqual(empty)
    await expectNoteSaved(panel, 10_000)
    const cleared = await topicSnapshot(win)
    expect(cleared.past.map(u => [u.command, ...u.scopeId])).toEqual([
      ['paper-note-save', a.id], ['paper-note-save', a.id]
    ])
    await readerUndoButton(win).click()
    await expect(body).toHaveValue(text)
    expect(await readNoteRow(dir, a.id)).toEqual(saved)
    expect((await topicSnapshot(win)).future).toEqual(cleared.past.slice(1))
    await readerRedoButton(win).click()
    await expect(body).toHaveValue('')
    expect(await readNoteRow(dir, a.id)).toEqual(empty)
    const before = await topicSnapshot(win)
    expect(before.past).toEqual(cleared.past)
    expect(before.future).toEqual([])

    const context = () => currentFolder(win, before.workspaceId)
    const source = await context()
    expect(source.folderId).toBe(delta.id)
    await tab(win, c.id).click()
    await cancel(win)
    await active(win, a)
    await expect(win.getByText(c.text)).toHaveCount(0)
    expect(await context()).toEqual(source)
    expect(await topicSnapshot(win)).toEqual(before)
    await rail(win, '脉络').click()
    const title = win.getByTestId('lineage-graph-title')
    await expect(title).toHaveText(delta.name)
    await finalizeTopicS(win)
    await expect(title).toHaveText(delta.name)
    expect(await context()).toEqual(source)
    const sealed = await topicSnapshot(win)
    expect(sealed).toEqual({ ...before, version: before.version + 1, past: [], future: [] })
    await rail(win, '阅读器').click()
    await active(win, a)
    await expect(tab(win, c.id)).toHaveAttribute('aria-selected', 'false')
    expect(await context()).toEqual(source)
    await tab(win, c.id).click()
    await active(win, c)
    await expect(win.getByText(a.text)).toHaveCount(0)
    expect(await context()).toEqual({ ...source, folderId: bay.id, folderEpoch: source.folderEpoch + 1 })
    expect(await topicSnapshot(win)).toEqual(sealed)
    expect(await readNoteRow(dir, a.id)).toEqual(empty)
    expect(await readNoteRow(dir, c.id)).toBeNull()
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
    // [UX6-A/R21] 首读完成=IO 位 saved 且静默＋「笔记正文」可编辑、原文为空
    await expectNoteLoaded(panel, '', 10_000)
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
