import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { bootstrapMigrations, launch, seedPaperRow, seedLineageGraph } from './e2e-env'

/**
 * [W10-SG] 图卡/侧板接收投影 e2e（w10-impl-plan §3 SG——本件只写；Electron 运行由主控跑）。
 * 暖图前置（防首拉假绿）：先进脉络预热 ready 会话，再返库改星——返回同图断言的是投影
 * 路径而非首拉。真 IPC 全链（S0 写边界+SG 接收器+读合并）：
 * ①先暖图（卡/侧板星态=未标）→「文献库」行首菜单改星→返回同图：卡与侧板同一篇的题名
 *   实字在场、星态均新（库发起 settled(confirmed) 命中已加载节点——挂起期间不双取）；
 * ②反向（S0 原链）：图卡星标改回→切库行星态跟随（SQLite 对读）。
 * 断言锚=真实渲染文本/类/aria + window.api 读库回对（w10-star-library 同型）。
 */

interface SummaryFace {
  id: string
  isStarred: boolean
}

const PID = 'e2e-w10-sg'
const TITLE = 'W10暖图星文献'

const summaryOf = (win: Page): Promise<SummaryFace | null> =>
  win.evaluate(async (pid: string) => {
    const r = await window.api.library.list({ sort: 'added_desc', limit: 50 })
    if (!r.ok) return null
    return (r.data.items as SummaryFace[]).find((p) => p.id === pid) ?? null
  }, PID)

async function setup(): Promise<{ app: Awaited<ReturnType<typeof launch>> }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-sg-'))
  await bootstrapMigrations(userData)
  const sha = createHash('sha256').update(`w10-sg-${PID}`).digest('hex')
  await seedPaperRow(userData, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, TITLE, PID, { year: 2024 })
  await seedLineageGraph(userData, { nodes: [{ paperId: PID, title: TITLE, year: 2024 }], edges: [] })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  return { app }
}

test('先暖图→库改星→返回同图：卡/侧板题名实字在场且星态均新；反向改回库行跟随', async () => {
  const { app } = await setup()
  const win = await app.firstWindow()
  // ① 暖图前置：先预热 ready 会话（首拉）——后续返回验收的是投影，不是首拉
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const card = win.locator('.tl-card[data-node-id]').filter({ hasText: TITLE })
  await expect(card).toBeVisible({ timeout: 15_000 })
  const cardStar = card.locator('[data-testid="card-star"]')
  await expect(cardStar).toHaveAttribute('title', '星标')
  await card.click() // 选中卡——侧板挂载（同一篇的骑缝行星标面）
  const panel = win.getByTestId('lineage-side-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('panel-star')).toHaveAttribute('title', '星标')
  // ② 返库改星：行首右键菜单「星标」→落库+行 on
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  const row = win.locator('.lib-row', { hasText: TITLE })
  await expect(row).toBeVisible({ timeout: 10_000 })
  await expect(row.locator('.lib-r-star')).toHaveAttribute('title', '星标')
  await row.click({ button: 'right' })
  const menu = win.getByTestId('paper-row-menu')
  await expect(menu).toBeVisible()
  await menu.getByTestId('menu-toggle-star').click()
  await expect(menu).toBeHidden()
  await expect(row.locator('.lib-r-star')).toHaveClass(/on/)
  await expect.poll(async () => (await summaryOf(win))?.isStarred).toBe(true) // SQLite 终值
  // ③ 返回同图（暖图）：题名实字在场、卡与侧板星态均新（库发起跨页投影）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await expect(card.locator('.c-title')).toHaveText(TITLE)
  await expect(cardStar).toHaveAttribute('title', '取消星标')
  await expect(cardStar).toHaveAttribute('aria-pressed', 'true')
  await card.click()
  await expect(panel).toBeVisible({ timeout: 10_000 })
  const panelStar = win.getByTestId('panel-star')
  await expect(panelStar).toHaveAttribute('title', '取消星标')
  await expect(panelStar).toHaveAttribute('aria-pressed', 'true')
  // ④ 反向（S0 原链）：图卡改回→切库行跟随（SQLite 对读）
  await cardStar.click()
  await expect(cardStar).toHaveAttribute('title', '星标')
  await expect.poll(async () => (await summaryOf(win))?.isStarred).toBe(false) // SQLite 终值
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  const rowBack = win.locator('.lib-row', { hasText: TITLE })
  await expect(rowBack).toBeVisible({ timeout: 10_000 })
  await expect(rowBack.locator('.lib-r-star')).not.toHaveClass(/on/)
  await expect.poll(async () => (await summaryOf(win))?.isStarred).toBe(false)
  await app.close()
})
