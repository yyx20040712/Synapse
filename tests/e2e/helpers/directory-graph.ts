import { expect, type Page } from '@playwright/test'

/** [UI01] 从已打开的目录按夹 ID 进入图，不按名称或清单次序猜目标。 */
export async function openDirectoryGraph(win: Page, folderId: string): Promise<void> {
  const row = win.locator(`.lib-fn-row[data-folder-id="${folderId}"]`)
  await row.scrollIntoViewIfNeeded()
  await row.click({ button: 'right' })
  const menu = win.getByTestId('folder-menu')
  await menu.getByRole('menuitem', { name: '在脉络图中打开', exact: true }).click()
  await expect(menu).toHaveCount(0)
}

export async function switchGraphViaDirectory(win: Page, folderId: string, name: string): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await openDirectoryGraph(win, folderId)
  await expect(win.getByTestId('lineage-graph-title')).toHaveText(name, { timeout: 10_000 })
}

/** 同夹回库不受阻。拒绝发生在目标夹的右键命令，结束后仍在来源夹的文献库。 */
export async function expectGraphSwitchBlocked(win: Page, sourceId: string, targetId: string): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  const toast = win.getByText('请先在文献库、阅读器或脉络图定稿当前文件夹，再切换', { exact: true })
  // 不能借用上一次拒绝的同文提示。
  await expect(toast).toBeHidden({ timeout: 10_000 })
  await openDirectoryGraph(win, targetId)
  await expect(toast).toBeVisible()
  await expect(win.locator('.lib-fn-row[aria-current="true"]')).toHaveAttribute('data-folder-id', sourceId)
  await expect(win.getByTestId('lineage-graph-title')).toHaveCount(0)
}

export async function reopenSourceGraph(win: Page, name: string): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByTestId('lineage-graph-title')).toHaveText(name)
}
