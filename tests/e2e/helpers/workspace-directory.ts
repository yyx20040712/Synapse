import { expect, type Locator, type Page } from '@playwright/test'

/** 仅已核实的工作区有路径和当前行。引导和装配失败时不能拿清单记录当作实际归属。 */
export const libraryTools = (win: Page): Locator => win.locator('.lib-filter-row .workspace-tools')
export const workspaceName = (win: Page): Locator => win.locator('.workspace-path span').first()
export const currentTopic = (win: Page): Locator => win.locator('.ws-tree-topic[aria-current="location"]')
export const topicRow = (win: Page, name: string): Locator => win.locator('.ws-tree-topic').filter({
  has: win.getByText(name, { exact: true })
})

/** [T6.1-B] 先核对当前夹和首屏列表，再原地核对整课题篇数，不重挂库页。 */
export async function expectTopicTotal(win: Page, name: string, total: string, stage = '课题目录'): Promise<void> {
  const row = currentTopic(win)
  await expect(row, `${stage}：唯一当前课题`).toHaveCount(1)
  await expect(row, `${stage}：当前行可见`).toBeVisible()
  await expect(row.locator('.ws-tree-name'), `${stage}：课题实名`).toHaveText(name)
  await expect(row.locator('.ws-tree-count'), `${stage}：整课题篇数`).toHaveText(total)
}

export async function openTopicCreate(win: Page): Promise<void> {
  const tree = win.locator('.ws-tree')
  await tree.getByRole('button', { name: '新建', exact: true }).click()
  await tree.getByRole('menuitem', { name: '新建课题', exact: true }).click()
  await expect(tree.getByLabel('新课题名称')).toBeFocused()
}

/** 只发起创建。由各场景分别核实成功进库、被拦留页或等待手动重选。 */
export async function createWorkspaceAndSwitch(win: Page, name: string): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await openTopicCreate(win)
  await win.getByLabel('新课题名称').fill(name)
  await win.getByRole('button', { name: '创建并切换', exact: true }).click()
}
