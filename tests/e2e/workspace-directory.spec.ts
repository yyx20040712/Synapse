import { expect, test, type Page } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph } from './e2e-env'
import { libraryTools } from './helpers/workspace-directory'
import { seedPaperPdf } from './helpers/w8-history-fixture'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'

const directory = (win: Page) => win.locator('.lib-fnav')
const topic = (win: Page, name: string) => directory(win).locator('.ws-tree-topic', { hasText: name })
const folder = (win: Page, name: string) => directory(win).locator('.lib-fn-row', { hasText: name })
const shot = (win: Page, file: string) => win.screenshot({ path: test.info().outputPath(file) })
const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })

async function expectPath(win: Page, workspace: string, name: string, inLibrary = true): Promise<void> {
  const path = (inLibrary ? libraryTools(win) : win.getByTestId('workspace-bar')).locator('.workspace-path')
  await expect(path.locator('span')).toHaveText([workspace, name])
  await expect(path.locator('button, a, input, select, [tabindex]')).toHaveCount(0)
}

test('UI01 首次进入在库内改名升格；键盘新建课题，右键异课题不切换，手动回选恢复原夹', async () => {
  const app = await launch(await mkdtemp(join(tmpdir(), 'synapse-directory-')))
  try {
    const win = await app.firstWindow()
    await expect(topic(win, '默认课题')).toBeVisible({ timeout: 10_000 })
    await expect(directory(win)).toContainText('待选择')
    await expect(directory(win)).toContainText('0 篇')
    await expect(win.getByTestId('workspace-bar')).toHaveCount(0)
    await expect(win.locator('.workspace-tools,.workspace-path,.workspace-actions')).toHaveCount(0)
    await expect(directory(win).locator('.lib-fn-row')).toHaveCount(0)
    await expect(button(win, '新建文件夹')).toHaveCount(0)
    await shot(win, 'directory-guide.png')
    await topic(win, '默认课题').press('F2')
    await win.getByLabel('课题名称', { exact: true }).fill('流域水文研究')
    await win.keyboard.press('Enter')
    await expectPath(win, '流域水文研究', '主图')
    await expect(directory(win).locator('.lib-fnav-head')).toContainText('新建')
    await button(win, '新建文件夹').click()
    await win.getByLabel('新文件夹名').fill('径流模拟')
    await win.keyboard.press('Enter')
    await folder(win, '径流模拟').click()
    await expectPath(win, '流域水文研究', '径流模拟')
    await button(win, '新建').press('Enter')
    await win.getByRole('menuitem', { name: '新建课题', exact: true }).press('Enter')
    await win.getByLabel('新课题名称').fill('城市内涝研究')
    await win.keyboard.press('Enter')
    await expectPath(win, '城市内涝研究', '主图')
    await expect(folder(win, '径流模拟')).toHaveCount(0)
    const first = topic(win, '流域水文研究')
    await first.click({ button: 'right' })
    await expect(win.getByRole('menu', { name: /流域水文研究/ })).toBeVisible()
    await expectPath(win, '城市内涝研究', '主图')
    await win.keyboard.press('Escape')
    await first.press('Enter')
    await expectPath(win, '流域水文研究', '径流模拟')
    await expect(folder(win, '径流模拟')).toHaveAttribute('aria-current', 'true')
    await shot(win, 'directory-return.png')
  } finally {
    await app.close()
  }
})

test('UI01 首次进入可直接创建并切换；新课题下可建夹，原默认课题保持空库', async () => {
  const app = await launch(await mkdtemp(join(tmpdir(), 'synapse-directory-new-')))
  try {
    const win = await app.firstWindow()
    await expect(directory(win).getByRole('button', { name: '新建课题', exact: true })).toBeVisible({ timeout: 10_000 })
    await directory(win).getByRole('button', { name: '新建课题', exact: true }).click()
    await win.getByLabel('新课题名称').fill('水质模型课题')
    await button(win, '创建并切换').click()
    await expectPath(win, '水质模型课题', '主图')
    await expect(topic(win, '默认课题')).toContainText('0 篇')
    await expect(topic(win, '水质模型课题')).toHaveAttribute('aria-expanded', 'true')
    await expect(button(win, '新建文件夹')).toBeEnabled()
    await expect(button(win, '阅读器')).toBeEnabled()
    // 两次先导点击只收展当前课题。双击进入改名，不离开已核实的库。
    const original = await win.evaluate(() => performance.timeOrigin)
    await topic(win, '水质模型课题').dblclick()
    const edit = win.getByLabel('课题名称', { exact: true })
    await expect(edit).toBeFocused()
    await expect(edit).toHaveValue('水质模型课题')
    await edit.press('Escape')
    await expect(topic(win, '水质模型课题')).toHaveAttribute('aria-expanded', 'true')
    await expectPath(win, '水质模型课题', '主图')
    expect(await win.evaluate(() => performance.timeOrigin)).toBe(original)
  } finally {
    await app.close()
  }
})

test('UI01 切库装配失败时隐藏正文，从目录刷新清单后只允许回选原库', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-directory-return-'))
  await bootstrapMigrations(dir)
  const title = '原课题的水质记录'
  await seedPaperPdf(dir, 'water-quality', title)
  // 同 workspace-switch-ack 的坏库夹具：能列出目标，指针写入后才在装配时失败。
  const bad = join(dir, 'workspaces', 'ws-000def01')
  await mkdir(bad, { recursive: true })
  const meta = { name: '待修复的课题', createdAt: new Date().toISOString() }
  await writeFile(join(bad, 'meta.json'), JSON.stringify(meta), { flag: 'wx' })
  await writeFile(join(bad, 'synapse.db'), 'invalid database in isolated test profile', { flag: 'wx' })
  const app = await launch(dir)
  try {
    const win = await app.firstWindow()
    await expect(win.locator('.lib-r-title')).toHaveText([title], { timeout: 20_000 })
    const initial = await win.evaluate(() => performance.timeOrigin)
    await topic(win, meta.name).click()
    await expect(win.locator('main [role="alert"]')).toContainText('无法核实当前文件夹')
    await expect(button(win, '重试')).toBeVisible()
    await expect(win.locator('.lib-row,.lib-fn-row,.workspace-bar,.workspace-tools,.workspace-path,.workspace-actions')).toHaveCount(0)
    await button(win, '刷新课题清单').click()
    await expect(topic(win, meta.name)).toBeDisabled()
    await expect(topic(win, '默认课题')).toBeEnabled()
    await expect(win.locator('.lib-row,.lib-fn-row,.workspace-bar,.workspace-tools,.workspace-path,.workspace-actions')).toHaveCount(0)
    await shot(win, 'directory-recover.png')
    await topic(win, '默认课题').click()
    await expect(win.locator('.lib-r-title')).toHaveText([title], { timeout: 15_000 })
    await expectPath(win, '默认课题', '主图')
    expect(await win.evaluate(() => performance.timeOrigin)).toBeGreaterThan(initial)
  } finally {
    await app.close()
  }
})

test('UI01 窄窗临时展开、宽窗常驻；从目录用键盘进入异夹图，回库打开 PDF，三视图路径同源', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-directory-scope-'))
  await bootstrapMigrations(dir)
  const title = '三角洲径流与季节变化'
  await seedPaperPdf(dir, 'runoff', title)
  await seedLineageGraph(dir, {
    folders: [{ id: 'delta', name: '三角洲' }],
    nodes: [{ paperId: 'runoff', title, year: 2024, folderId: 'delta' }]
  })
  const app = await launch(dir)
  try {
    const win = await app.firstWindow()
    await win.setViewportSize({ width: 1024, height: 768 })
    await expect(topic(win, '默认课题')).toBeVisible({ timeout: 10_000 })
    await expectPath(win, '默认课题', '主图')
    await expect(directory(win).locator('.lib-fnav-head [aria-label="新建文件夹"]')).toBeInViewport()
    await button(win, '收起目录').click()
    await expect(directory(win)).toBeHidden()
    await button(win, '展开目录').press('Enter')
    await expect(folder(win, '三角洲')).toBeInViewport()
    await shot(win, 'directory-flyout.png')
    await win.keyboard.press('Escape')
    await expect(directory(win)).toBeHidden()
    await expect(button(win, '展开目录')).toBeFocused()
    await win.setViewportSize({ width: 1366, height: 800 })
    await expect(folder(win, '三角洲')).toBeVisible()
    await expect(button(win, '收起目录')).toBeHidden()
    await expect(win.locator('.rail-brand img')).toBeVisible()
    const weights = await win.locator('.rail .lb').evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).fontWeight))
    expect(weights.length).toBeGreaterThan(2)
    expect(new Set(weights).size).toBe(1)
    await shot(win, 'directory-wide.png')
    await folder(win, '三角洲').press('Shift+F10')
    await expect(win.getByTestId('folder-menu')).toBeVisible()
    await expectPath(win, '默认课题', '主图')
    await expect(win.getByRole('menuitem', { name: /重命名/ })).toBeFocused()
    await win.keyboard.press('ArrowUp')
    await expect(win.getByRole('menuitem', { name: '在脉络图中打开' })).toBeFocused()
    await win.keyboard.press('Enter')
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('三角洲')
    await expect(win.locator('.tl-card', { hasText: title })).toBeVisible()
    await expectPath(win, '默认课题', '三角洲', false)
    await button(win, '文献库').click()
    await expect(folder(win, '三角洲')).toHaveAttribute('aria-current', 'true')
    await win.setViewportSize({ width: 1024, height: 768 })
    await expect(win.locator('.lib-row .lib-r-title')).toHaveText([title])
    await shot(win, 'directory-library.png')
    await win.locator('.lib-row', { hasText: title }).dblclick()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await expectPath(win, '默认课题', '三角洲', false)
  } finally {
    await app.close()
  }
})
