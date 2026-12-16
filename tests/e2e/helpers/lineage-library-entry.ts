import { expect, type Page } from '@playwright/test'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'

/** C3：根在水处理夹，甲在主图。先核实库页确实换夹，再从侧栏进图。 */
export async function enterCardGraph(win: Page, target: '水处理' | '主图'): Promise<void> {
  const main = target === '主图'
  const row = win.locator(`.lib-fn-row[data-folder-id="${main ? MAIN_GRAPH_ID : 'e2e-lg-folder'}"]`)
  await expect(row.locator('.lib-fn-nm')).toHaveText(target)
  await row.click()
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('.lib-fn-row[aria-current="true"]')).toHaveCount(1)
  await expect(win.locator('.lib-row', { hasText: main ? '脉络甲文献' : '脉络根文献' })).toBeVisible()
  await expect(win.locator('.lib-row', { hasText: main ? '脉络根文献' : '脉络甲文献' })).toHaveCount(0)
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByTestId('lineage-graph-title')).toHaveText(target)
}
