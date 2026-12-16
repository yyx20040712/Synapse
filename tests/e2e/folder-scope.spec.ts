import { expect, test, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch } from './e2e-env'
import {
  createWorkspaceAndSwitch, currentWsCard, L2_FOLDER_A, L2_FOLDER_B, L2_PAPER, railWsName, seedL2Fixture
} from './workspaces-l2-fixture'

// R16：课题卡统计整库，夹行统计本夹，普通列表只显示本夹命中文献。
const main = '__main__'
const folder = (win: Page, id: string) => win.locator(`.lib-fn-row[data-folder-id="${id}"]`)
const titles = (win: Page) => win.locator('.lib-row .lib-r-title')

async function seed(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-folder-scope-'))
  await bootstrapMigrations(dir)
  await seedL2Fixture(dir)
  return dir
}

async function expectFolder(win: Page, id: string, name: string, papers: string[]): Promise<void> {
  const current = win.locator('.lib-fn-row[aria-current="true"]')
  await expect(current).toHaveCount(1)
  await expect(current).toHaveAttribute('data-folder-id', id)
  await expect(current.locator('.lib-fn-nm')).toHaveText(name)
  await expect(current.locator('.lib-fn-ct')).toHaveText(String(papers.length))
  await expect(win.locator('.lib-fn-row:not([data-folder-id])')).toHaveCount(0)
  await expect(win.locator('.lib-import-target')).toContainText(name)
  if (papers.length === 0) await expect(win.getByText('暂无文献', { exact: true })).toBeVisible()
  await expect(titles(win)).toHaveCount(papers.length)
  for (const paper of papers) await expect(titles(win).filter({ hasText: paper })).toHaveText(paper)
}

async function selectWorkspace(win: Page, name: string): Promise<void> {
  await win.getByRole('button', { name: '课题', exact: true }).click()
  await win.locator('.ws-card', { hasText: name }).click()
  await expect(railWsName(win)).toHaveText(name, { timeout: 20_000 })
}

test('当前夹只在本次运行按课题恢复，重载、同名夹和改名主图不混列', async () => {
  const dir = await seed()
  const app = await launch(dir)
  try {
    const win = await app.firstWindow()
    await expect(railWsName(win)).toHaveText('默认课题', { timeout: 20_000 })
    await expect(titles(win).filter({ hasText: L2_PAPER.title })).toBeVisible()
    await expect(titles(win)).toHaveText([L2_PAPER.title])
    await expectFolder(win, main, '主图', [L2_PAPER.title])
    await folder(win, main).click({ button: 'right' })
    await win.getByTestId('folder-menu').getByRole('menuitem', { name: '重命名' }).click()
    const rename = win.getByLabel('重命名文件夹名')
    await rename.fill('基础资料')
    await rename.press('Enter')
    await expectFolder(win, main, '基础资料', [L2_PAPER.title])
    await folder(win, L2_FOLDER_B.id).click()
    await expectFolder(win, L2_FOLDER_B.id, L2_FOLDER_B.name, ['乙图文献'])
    await win.reload()
    await expectFolder(win, L2_FOLDER_B.id, L2_FOLDER_B.name, ['乙图文献'])
    await win.getByRole('button', { name: '课题', exact: true }).click()
    await expect(currentWsCard(win)).toContainText('默认课题')
    await expect(currentWsCard(win).locator('.ct')).toHaveText('3 篇')
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await createWorkspaceAndSwitch(win, '另一课题')
    await expect(railWsName(win)).toHaveText('另一课题', { timeout: 20_000 })
    await expectFolder(win, main, '主图', [])
    await win.getByRole('button', { name: '新建文件夹', exact: true }).click()
    const input = win.getByLabel('新文件夹名')
    await input.fill(L2_FOLDER_B.name)
    await input.press('Enter')
    const sameName = win.locator('.lib-fn-row', { hasText: L2_FOLDER_B.name })
    await sameName.click()
    const id = await sameName.getAttribute('data-folder-id')
    if (!id || id === L2_FOLDER_B.id) throw new Error('两个课题的同名夹必须可区分')
    await expectFolder(win, id, L2_FOLDER_B.name, [])
    await selectWorkspace(win, '默认课题')
    await expectFolder(win, L2_FOLDER_B.id, L2_FOLDER_B.name, ['乙图文献'])
    await selectWorkspace(win, '另一课题')
    await expectFolder(win, id, L2_FOLDER_B.name, [])
    await selectWorkspace(win, '默认课题')
    await expectFolder(win, L2_FOLDER_B.id, L2_FOLDER_B.name, ['乙图文献'])
  } finally {
    await app.close()
  }
  const restarted = await launch(dir)
  try {
    const win = await restarted.firstWindow()
    await expect(railWsName(win)).toHaveText('默认课题', { timeout: 20_000 })
    await expectFolder(win, main, '基础资料', [L2_PAPER.title])
  } finally {
    await restarted.close()
  }
})

test('删除当前夹后只回主图，保留异夹文献并更新课题总数', async () => {
  const app = await launch(await seed())
  try {
    const win = await app.firstWindow()
    await expect(railWsName(win)).toHaveText('默认课题', { timeout: 20_000 })
    const row = folder(win, L2_FOLDER_A.id)
    await row.click()
    await expect(titles(win)).toHaveText(['甲图文献'])
    await row.click({ button: 'right' })
    await win.getByTestId('folder-menu').getByRole('menuitem', { name: '删除文件夹' }).click()
    const dialog = win.getByRole('dialog')
    await expect(dialog).toContainText('将永久删除该文件夹内的 1 篇文献')
    await dialog.getByRole('button', { name: '删除文件夹' }).click()
    await expect(row).toHaveCount(0)
    await expectFolder(win, main, '主图', [L2_PAPER.title])
    await folder(win, L2_FOLDER_B.id).click()
    await expectFolder(win, L2_FOLDER_B.id, L2_FOLDER_B.name, ['乙图文献'])
    await win.getByRole('button', { name: '课题', exact: true }).click()
    await expect(currentWsCard(win).locator('.ct')).toHaveText('2 篇')
  } finally {
    await app.close()
  }
})

test('移动文献后来源夹不再展示它，目标夹读到移入篇与原篇', async () => {
  const app = await launch(await seed())
  try {
    const win = await app.firstWindow()
    await expect(railWsName(win)).toHaveText('默认课题', { timeout: 20_000 })
    const row = win.locator('.lib-row', { hasText: L2_PAPER.title })
    await expect(row.locator('.lib-r-title')).toHaveText(L2_PAPER.title)
    await row.click({ button: 'right' })
    await win.getByTestId('paper-row-menu').getByRole('menuitem', { name: '移动到文件夹' }).click()
    await win.getByTestId('paper-move-sub').getByRole('menuitem', { name: L2_FOLDER_B.name }).click()
    await expect(folder(win, L2_FOLDER_B.id).locator('.lib-fn-ct')).toHaveText('2')
    await expect(row).toHaveCount(0)
    await expectFolder(win, main, '主图', [])
    await folder(win, L2_FOLDER_B.id).click()
    await expectFolder(win, L2_FOLDER_B.id, L2_FOLDER_B.name, ['乙图文献', L2_PAPER.title])
  } finally {
    await app.close()
  }
})
