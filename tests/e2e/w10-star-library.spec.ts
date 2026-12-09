import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { bootstrapMigrations, launch, seedPaperRow, seedLineageGraph } from './e2e-env'

/**
 * [W10-SL] 库行/菜单接收投影 e2e（w10-impl-plan §3 SL——Electron 运行由主控跑）。
 * 真 IPC 全链（S0 写边界+SL 接收器+按 id 派生菜单）：
 * ①库行/菜单星标链：右键菜单「星标」→落库+行 .on；再开菜单=「取消星标」→落库 false
 *   （菜单文案按当前行派生，非按下快照）；
 * ②图发起（origin=lineage）→切库：脉络侧板 panel-star 写成功→切回文献库=行 .on+
 *   菜单「取消星标」→点击=对现值反转落库（跨页投影的用户可见旅程）。
 * 断言锚=真实渲染文本/类+window.api 读库回对（star-tag-dnd 同型；menu testid=
 * paper-row-menu/menu-toggle-star）。
 */

interface SummaryFace {
  id: string
  isStarred: boolean
}

const PID = 'e2e-w10-sl'
const TITLE = 'W10库星文献'

const summaryOf = (win: Page): Promise<SummaryFace | null> =>
  win.evaluate(async (pid: string) => {
    const r = await window.api.library.list({ sort: 'added_desc', limit: 50 })
    if (!r.ok) return null
    return (r.data.items as SummaryFace[]).find((p) => p.id === pid) ?? null
  }, PID)

async function setup(): Promise<{ app: Awaited<ReturnType<typeof launch>> }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-sl-'))
  await bootstrapMigrations(userData)
  const sha = createHash('sha256').update(`w10-sl-${PID}`).digest('hex')
  await seedPaperRow(userData, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, TITLE, PID, { year: 2024 })
  await seedLineageGraph(userData, { nodes: [{ paperId: PID, title: TITLE, year: 2024 }], edges: [] })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.setViewportSize({ width: 1280, height: 860 })
  return { app }
}

test('库行/菜单星标链：菜单「星标」落库+行 on；再开菜单「取消星标」派生当前行（非快照）', async () => {
  const { app } = await setup()
  const win = await app.firstWindow()
  const row = win.locator('.lib-row', { hasText: TITLE })
  await expect(row).toBeVisible({ timeout: 10_000 })
  const star = row.locator('.lib-r-star')
  await expect(star).toHaveAttribute('title', '星标')
  // 右键菜单「星标」→落库+行 on
  await row.click({ button: 'right' })
  const menu = win.getByTestId('paper-row-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByTestId('menu-toggle-star')).toHaveText('星标')
  await menu.getByTestId('menu-toggle-star').click()
  await expect(menu).toBeHidden()
  await expect(star).toHaveClass(/on/)
  await expect(star).toHaveAttribute('title', '取消星标')
  expect(await summaryOf(win)).toMatchObject({ isStarred: true })
  // 再开菜单=「取消星标」（按 id 派生当前行——W10-SL 菜单格）→点击=反转落库
  await win.locator('.lib-row', { hasText: TITLE }).click({ button: 'right' })
  const menu2 = win.getByTestId('paper-row-menu')
  await expect(menu2).toBeVisible()
  await expect(menu2.getByTestId('menu-toggle-star')).toHaveText('取消星标')
  await menu2.getByTestId('menu-toggle-star').click()
  await expect(menu2).toBeHidden()
  await expect(row.locator('.lib-r-star')).not.toHaveClass(/on/)
  expect(await summaryOf(win)).toMatchObject({ isStarred: false })
  await app.close()
})

test('图发起星标→切库：行实字/星钮 on/菜单「取消星标」再点反转（origin=lineage 跨页投影）', async () => {
  const { app } = await setup()
  const win = await app.firstWindow()
  // 前置：库行在场未星标（已加载行投影的对照起点）
  const row = win.locator('.lib-row', { hasText: TITLE })
  await expect(row).toBeVisible({ timeout: 10_000 })
  await expect(row.locator('.lib-r-star')).toHaveAttribute('title', '星标')
  // 进脉络（首拉）→选中卡→侧板 panel-star 写成功（真 IPC，S0 结算 origin=lineage）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const card = win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE })
  await expect(card).toBeVisible({ timeout: 15_000 })
  await card.click()
  const panel = win.getByTestId('lineage-side-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  const panelStar = win.getByTestId('panel-star')
  await expect(panelStar).toHaveAttribute('title', '星标')
  await panelStar.click()
  await expect(panelStar).toHaveAttribute('title', '取消星标')
  expect(await summaryOf(win)).toMatchObject({ isStarred: true })
  // 切回文献库：行 .on+菜单文案=「取消星标」（当前行派生）→点击=对现值反转
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  const rowBack = win.locator('.lib-row', { hasText: TITLE })
  await expect(rowBack).toBeVisible({ timeout: 10_000 })
  const starBack = rowBack.locator('.lib-r-star')
  await expect(starBack).toHaveClass(/on/)
  await rowBack.click({ button: 'right' })
  const menu = win.getByTestId('paper-row-menu')
  await expect(menu).toBeVisible()
  await expect(menu.getByTestId('menu-toggle-star')).toHaveText('取消星标')
  await menu.getByTestId('menu-toggle-star').click()
  await expect(menu).toBeHidden()
  await expect(rowBack.locator('.lib-r-star')).not.toHaveClass(/on/)
  expect(await summaryOf(win)).toMatchObject({ isStarred: false })
  await app.close()
})
