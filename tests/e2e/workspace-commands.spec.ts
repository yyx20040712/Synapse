import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { bootstrapMigrations, launch, seedLineageGraph } from './e2e-env'
import { libraryTools } from './helpers/workspace-directory'
import {
  clickTab, closeScopeCase, DIRTY_DOT_HINT, dirtyDot, noteBody, openFromLibrary, openNotesPanel,
  openScopeCase, PAPER_A, PAPER_B, PDF_TEXT_A, PDF_TEXT_B, readNoteRow, TITLE_A, TITLE_B
} from './helpers/reader-scope-fixture'
import { highlightOnce, seedPaperPdf, topicSnapshot } from './helpers/w8-history-fixture'
import { installTopicGate, releaseAllTopicGate, topicGateTrace, waitForTopicGateEvent } from './helpers/topic-submit-gate'
import { installNoteWriteGate, readHeldNoteRequests, releaseNoteWrite, uninstallNoteWriteGate } from './helpers/lineage-note-write-gate'

const named = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
const bar = (win: Page) => win.getByTestId('workspace-bar')
const finalize = (win: Page) => named(win, '定稿当前文件夹')
const screenshot = (win: Page, file: string) => win.screenshot({ path: test.info().outputPath(file) })

// V08 同时核真实实字和可视范围。不能用 title、辅助文本或只核矩形代替。
async function readable(item: Locator, text: string): Promise<void> {
  await expect(item).toBeVisible()
  await expect(item).toContainText(text, { useInnerText: true })
  expect(await item.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return box.width > 2 && box.height > 2 && box.left >= 0 && box.top >= 0 &&
      box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 &&
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
  })).toBe(true)
}

async function unobscured(item: Locator): Promise<void> {
  expect(await item.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  }), '常显状态和操作不应被同时出现的通知挡住').toBe(true)
}

async function hint(win: Page, target: Locator, label: string, key?: string): Promise<void> {
  await target.scrollIntoViewIfNeeded()
  await target.hover()
  const tip = win.getByRole('tooltip').filter({ hasText: label })
  await readable(tip, label)
  if (key) await expect(tip).toContainText(key, { useInnerText: true })
  await win.mouse.move(2, 2)
}

test('V08 阅读器：前后台标签灰点只随确认清除，保存本篇不清历史，定稿期间不接受新命令', async () => {
  const { win, app, userData } = await openScopeCase()
  try {
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    const save = named(win, '保存本篇')
    await expect(save).toBeDisabled()
    await hint(win, save, '保存本篇', 'Ctrl+S')
    await expect(save).toHaveAttribute('title', '保存本篇')
    await expect(save.locator('span.sr-only')).toHaveText('保存本篇')
    await expect(finalize(win)).toHaveCount(1)
    await expect(finalize(win)).toHaveAccessibleDescription(/清空当前文件夹的撤销和重做/)
    await hint(win, finalize(win), '定稿当前文件夹')
    const panel = await openNotesPanel(win)
    const body = noteBody(win)
    const dot = dirtyDot(win, TITLE_A)
    await body.fill('甲篇保留撤销记录')
    await expect(bar(win)).toContainText('待保存')
    await expect(dot).toHaveAttribute('aria-label', DIRTY_DOT_HINT)
    await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd).toBe('甲篇保留撤销记录')
    await expect(panel.locator('[aria-live="polite"]')).toHaveAttribute('data-save-state', 'saved', { timeout: 10_000 })
    await expect(bar(win).locator('.workspace-progress')).toHaveAttribute('data-save-state', 'saved')
    await expect(bar(win)).toContainText('未定稿')
    await hint(win, dot, DIRTY_DOT_HINT)
    await openFromLibrary(win, TITLE_B, PDF_TEXT_B)
    await hint(win, dot, DIRTY_DOT_HINT)
    await openNotesPanel(win)
    await body.fill('乙篇主动保存')
    await body.press('Control+s')
    await expect(dirtyDot(win, TITLE_B)).toHaveCount(0)
    await expect(dot).toBeVisible()
    await expect.poll(async () => (await readNoteRow(userData, PAPER_B))?.contentMd).toBe('乙篇主动保存')
    await clickTab(win, TITLE_A)
    await save.focus()
    await readable(win.getByRole('tooltip'), '保存本篇')
    await expect(win.getByRole('tooltip')).toContainText('Ctrl+S')
    await screenshot(win, 'reader-save.png')
    await win.keyboard.press('Space')
    await expect(dot).toHaveCount(0)
    expect((await topicSnapshot(win)).past.map((u) => u.scopeId[0])).toEqual([PAPER_A, PAPER_B])
    await expect(bar(win)).toContainText('未定稿')
    const undo = win.getByTestId('reader-toolbar-undo')
    const redo = win.getByTestId('reader-toolbar-redo')
    await hint(win, undo, '撤销', 'Ctrl+Z')
    await undo.click()
    await expect(redo).toBeEnabled()
    await redo.focus()
    await readable(win.getByRole('tooltip'), '重做')
    await expect(win.getByRole('tooltip')).toContainText('Ctrl+Y')
    await win.keyboard.press('Enter')
    await expect(redo).toBeDisabled()
    await expect.poll(async () => (await readNoteRow(userData, PAPER_B))?.contentMd).toBe('乙篇主动保存')
    await installTopicGate(app, { holdBeforeOps: ['finalize-folder'] })
    await finalize(win).focus()
    await readable(win.getByRole('tooltip'), '定稿当前文件夹')
    await expect(win.getByRole('tooltip')).not.toContainText('Ctrl+S')
    await win.keyboard.press('Enter')
    await waitForTopicGateEvent(app, 'hold-before', 'finalize-folder')
    await expect(finalize(win)).toBeDisabled()
    await expect(undo).toBeDisabled()
    await expect(bar(win)).toContainText('定稿中')
    const initial = await body.inputValue()
    await body.focus()
    await win.keyboard.type('blocked')
    await win.keyboard.press('Control+s')
    await win.keyboard.press('Control+z')
    await win.keyboard.press('Control+y')
    await named(win, '文献库').click()
    await expect(body).toHaveValue(initial)
    await releaseAllTopicGate(app)
    await expect(bar(win)).toContainText('已定稿')
    await expect(body).toHaveValue(initial)
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0)
    expect((await topicGateTrace(app)).filter((e) => e.ch === 'submit' && e.where === 'receive').map((e) => e.op)).toEqual(['finalize-folder'])
    const snapshot = await topicSnapshot(win)
    expect([snapshot.past.length, snapshot.future.length]).toEqual([0, 0])
    await body.fill('定稿后的新修改')
    await expect(bar(win)).toContainText('未定稿')
    await expect(bar(win)).not.toContainText('已定稿')
    await save.click()
  } finally {
    await closeScopeCase(app)
  }
})

test('V08 文献库：异夹检索只定位，键盘定稿仍归当前夹且不续开，鼠标和键盘可读提示', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-tools-'))
  await bootstrapMigrations(dir)
  await seedPaperPdf(dir, PAPER_A, TITLE_A, PDF_TEXT_A)
  await seedPaperPdf(dir, PAPER_B, TITLE_B, PDF_TEXT_B)
  await seedLineageGraph(dir, {
    folders: [{ id: 'other', name: '另一工作夹' }],
    nodes: [
      { paperId: PAPER_A, title: TITLE_A, folderId: '__main__', year: 2026 },
      { paperId: PAPER_B, title: TITLE_B, folderId: 'other', year: 2026 }
    ]
  })
  const app = await launch(dir)
  try {
    const win = await app.firstWindow()
    await win.setViewportSize({ width: 1024, height: 768 })
    await expect(win.locator('.lib-row', { hasText: TITLE_A })).toBeVisible({ timeout: 20_000 })
    await readable(libraryTools(win), '默认课题')
    await readable(libraryTools(win), '主图')
    await expect(libraryTools(win).getByRole('combobox')).toHaveCount(0)
    await expect(win.getByTestId('workspace-undo')).toBeDisabled()
    await highlightOnce(win, TITLE_A, PDF_TEXT_A)
    await expect(win.getByTestId('reader-toolbar-undo')).toBeEnabled()
    await named(win, '文献库').click()
    await expect(win.getByTestId('workspace-undo')).toBeEnabled()
    await hint(win, win.getByTestId('workspace-undo'), '撤销', 'Ctrl+Z')
    const scope = named(win, '课题检索')
    await hint(win, scope, '课题检索')
    const input = win.getByRole('textbox', { name: '搜索文献', exact: true })
    await input.focus()
    await win.keyboard.press('Tab')
    await expect(scope).toBeFocused()
    await readable(win.getByRole('tooltip'), '课题检索')
    await win.keyboard.press('Enter')
    await input.fill(TITLE_B)
    const other = win.getByRole('option').filter({ hasText: TITLE_B })
    await other.click()
    await expect(other).toContainText('另一工作夹')
    await expect(libraryTools(win)).not.toContainText('另一工作夹')
    await other.press('Enter')
    await expect(win.getByTestId('folder-navigation-notice')).toContainText('撤销')
    await expect(win.getByText('请先在文献库、阅读器或脉络图定稿当前文件夹，再切换', { exact: true })).toBeVisible()
    await unobscured(finalize(win))
    await installTopicGate(app)
    await finalize(win).focus()
    await readable(win.getByRole('tooltip').filter({ hasText: '定稿当前文件夹' }), '定稿当前文件夹')
    await screenshot(win, 'library-scope.png')
    await win.keyboard.press('Space')
    const receipt = await waitForTopicGateEvent(app, 'result', 'finalize-folder')
    expect(receipt.status).toBe('committed')
    expect(receipt.source?.folderId).toBe('__main__')
    await expect(win.getByTestId('folder-navigation-notice')).toHaveCount(0)
    await expect(libraryTools(win)).toContainText('已定稿')
    await expect(input).toHaveValue(TITLE_B)
    await expect(other).toHaveAttribute('aria-selected', 'true')
    await expect(win.getByTestId('workspace-undo')).toBeDisabled()
    await expect(win.getByText(PDF_TEXT_B)).toHaveCount(0)
    await other.dblclick()
    await expect(win.getByText(PDF_TEXT_B).first()).toBeVisible({ timeout: 15_000 })
    await expect(bar(win)).toContainText('另一工作夹')
  } finally {
    await closeScopeCase(app)
  }
})

test('V08 库页有历史但无普通写时定稿：不可切入阅读器或图页，仍可查看设置，结算不重放导航', async () => {
  const { app, win } = await openScopeCase()
  try {
    await expect(libraryTools(win)).toContainText('无需定稿')
    await expect(finalize(win)).toBeDisabled()
    await highlightOnce(win, TITLE_A, PDF_TEXT_A)
    await expect(win.getByTestId('reader-toolbar-undo')).toBeEnabled()
    await named(win, '文献库').click()
    await expect(libraryTools(win).locator('.workspace-progress')).toHaveAttribute('data-save-state', 'saved')
    const before = await installTopicGate(app, { holdReplyOps: ['finalize-folder'] })
    expect(before.p.map(([, cmd]) => cmd)).toEqual(['annotation-create'])
    await finalize(win).click()
    await waitForTopicGateEvent(app, 'hold-reply', 'finalize-folder')
    await named(win, '阅读器').click()
    await named(win, '脉络').click()
    await expect(win.locator('.lib-row', { hasText: TITLE_A })).toBeVisible()
    await expect(finalize(win)).toBeDisabled()
    await named(win, '设置').click()
    await expect(win.getByText('数据与网络', { exact: true }).first()).toBeVisible()
    await releaseAllTopicGate(app)
    await waitForTopicGateEvent(app, 'return', 'finalize-folder')
    await expect(win.getByText('数据与网络', { exact: true }).first()).toBeVisible()
    expect((await topicGateTrace(app)).filter((e) => e.ch === 'submit' && e.where === 'receive').length).toBe(1)
  } finally {
    await closeScopeCase(app)
  }
})

test('V08 脉络图：创建回执不明时实字提示原操作核对，不把未知写成回滚，选择、实线和虚线共用定稿', async () => {
  const { app, win } = await openScopeCase()
  try {
    await named(win, '脉络').click()
    await expect(win.locator('.tl-card').first()).toBeVisible({ timeout: 15_000 })
    // [UI02] 三模式退役：定稿与画布工具态互不替代——原三模式矩阵改三种真实工具态
    // （实线、虚线、选择）。只读与有工作各走一遍，末态回到选择供下方建笔记。
    const checkTools = async (hasWork: boolean) => {
      for (const id of ['lineage-tool-solid', 'lineage-tool-dashed', 'lineage-tool-select']) {
        await win.getByTestId(id).click()
        await expect(win.getByTestId(id)).toHaveAttribute('aria-pressed', 'true')
        await expect(finalize(win)).toHaveCount(1)
        if (hasWork) await expect(finalize(win)).toBeEnabled()
        else await expect(finalize(win)).toBeDisabled()
      }
    }
    await checkTools(false)
    await hint(win, finalize(win), '定稿当前文件夹', 'Ctrl+S')
    await installNoteWriteGate(app, { mode: 'fail-first', message: '本次创建未收到回执' })
    const content = win.locator('.tl-content')
    const box = await content.boundingBox()
    if (!box) throw new Error('脉络图尚未显示')
    await content.click({ button: 'right', position: { x: box.width - 60, y: box.height - 60 } })
    await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '新建悬浮笔记' }).click()
    const row = win.getByTestId('lineage-save-error')
    await readable(row, '本次创建未收到回执')
    await readable(row, '保存结果待确认：')
    await expect(row).not.toContainText('保存失败：')
    await expect(bar(win)).toContainText('结果待确认')
    await unobscured(bar(win).getByText('本地结果待确认', { exact: true }))
    await screenshot(win, 'graph-unknown.png')
    await named(win, '文献库').click()
    const problem = libraryTools(win).getByRole('alert')
    await readable(problem, '脉络图「主图」')
    await expect(problem).toContainText('本次创建未收到回执')
    await problem.getByRole('button', { name: '返回原图处理' }).click()
    await readable(row, '保存结果待确认：')
    expect((await readHeldNoteRequests(app)).length, '离页和定位都不重试未决写').toBe(0)
    await named(win, '重试原操作').click()
    await expect(row).toHaveCount(0)
    // fail-first 的后续真实写在提交后扣回执。交付前只能显示在途，不能按 DB 终值提前报保存。
    await expect.poll(async () => (await readHeldNoteRequests(app)).length).toBe(1)
    await expect(bar(win)).toContainText('保存中')
    await releaseNoteWrite(app)
    await expect(bar(win).locator('.workspace-progress')).toHaveAttribute('data-save-state', 'saved')
    expect((await topicSnapshot(win)).past.map((unit) => unit.command)).toEqual(['floating-note-add'])
    await expect(row).toHaveCount(0)
    await expect(bar(win)).toContainText('未定稿')
    await checkTools(true)
    await win.keyboard.press('Control+s')
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿')
  } finally {
    await uninstallNoteWriteGate(app)
    await app.close()
  }
})
