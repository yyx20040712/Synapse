import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedPaperRow, seedLineageGraph, liveDbScript } from './e2e-env'

/**
 * [W10-MH] 元数据：挂起图恢复 e2e（w10-impl-plan §3 MH——Electron 运行由主控跑；
 * 「已缓存 B 切 A，B 的改年同时改 A 的 pubNo，再返回 B」旅程，w10 计划 §4 真窗
 * 证据行）。旅程：①先访夹乙再回主图——A/B 各有缓存会话，A 活动挂起；
 * ②图页在场直调真实 window.api.library.updateMeta 改 B 篇年/月（跨库编号变动）：
 * A 的可见编号库级重排（·001→·002）而节点题名不串、卡元素不重建（探针放不换组的
 * A 卡）；③经 picker 正常返回 B：此时才读到新 year/month/slot/pubNo（2019 年组、
 * ·001、5 月框）；④独立 SQLite 回读两篇和节点（排序键/独立题名/slot）。后台强取
 * 与旧读身份格由单测件 w10-meta-suspended.test.ts 承担（e2e 不数 IPC）。
 * 断言锚=真实渲染文本/类（.tl-card[data-node-id]、.c-no/.c-title、.tl-year-num、
 * .month-tag、[data-testid="lineage-nav-graph(-menu)"]）。
 * [T6.2，#61] 只读切换不先定稿。首访和回访都核真实图名与卡片，切走的图
 * 保留会话；元数据修改后的重排与挂起图回读仍由后两段验证。
 */

const P1 = { id: 'e2e-w10-mh-1', title: 'MH排序论文甲', year: 2021 } as const
const P2 = { id: 'e2e-w10-mh-2', title: 'MH排序论文乙', year: 2023 } as const
const NODE_A = 'MH节点甲（独立题）'
const NODE_B = 'MH节点乙（独立题）'
const MAIN = '主图'
const FB = '夹乙'

const cardOf = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

async function pickGraph(win: Page, name: string): Promise<void> {
  await win.getByTestId('lineage-nav-graph').click()
  await win.getByTestId('lineage-nav-graph-menu').getByRole('option', { name, exact: true }).click()
}

test('挂起图恢复：A 活动时改 B 篇年/月——A 编号库级重排题名不串；返回 B 才读新 year/month/slot/pubNo；SQLite 核两篇和节点', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-mh-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', `sha-${P1.id}`, P1.title, P1.id, { year: P1.year })
  await seedPaperRow(userData, 'b.pdf', `sha-${P2.id}`, P2.title, P2.id, { year: P2.year })
  await seedLineageGraph(userData, {
    // 不播 __main__：migrations 已自建默认「主图」collection，再插撞 UNIQUE
    // （首跑 seed-lineage.mjs 退出码 1 即此因——主控修刀申报）；只播第二图
    folders: [
      { id: 'f-b', name: FB }
    ],
    nodes: [
      { paperId: P1.id, title: NODE_A, year: P1.year, month: 3 },
      { paperId: P2.id, title: NODE_B, year: P2.year, month: 9, folderId: 'f-b' }
    ]
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

    // ── ① 先访 B 再回 A：A/B 各有缓存会话，A 活动、B 挂起 ──
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(cardOf(win, NODE_A)).toBeVisible({ timeout: 15_000 }) // 主图首拉（A 会话 ready）
    await expect(win.locator('.tl-year-num')).toHaveText(['2021'])
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·001') // 2021 早于 2023：甲 ·001
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(MAIN)
    await expect(cardOf(win, NODE_B)).toHaveCount(0)
    await pickGraph(win, FB)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(FB)
    await expect(win.getByTestId('lineage-nav-graph-menu')).toHaveCount(0)
    await expect(cardOf(win, NODE_A)).toHaveCount(0)
    await expect(cardOf(win, NODE_B)).toBeVisible({ timeout: 15_000 })
    await expect(win.locator('.tl-year-num')).toHaveText(['2023'])
    await expect(cardOf(win, NODE_B).locator('.c-no')).toHaveText('·002')
    await pickGraph(win, MAIN)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(MAIN)
    await expect(cardOf(win, NODE_B)).toHaveCount(0)
    await expect(cardOf(win, NODE_A)).toBeVisible({ timeout: 15_000 })
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·001')
    // 元素存活探针放不换组的 A 卡（2021 组跨写不动；MA 件修刀教训同款）
    await cardOf(win, NODE_A).evaluate((el: HTMLElement) => el.setAttribute('data-w10-mh-probe', '1'))

    // ── ② A 在场直调真实 IPC：改 B 篇 year/month（跨库编号变动） ──
    const res = (await win.evaluate(
      // evaluate 回调在页面上下文执行，Node 侧常量须经参数传入（MA 件修刀教训）
      (paperId: string) => window.api.library.updateMeta({ paperId, patch: { year: 2019, month: 5 } }),
      P2.id
    )) as { ok: boolean }
    expect(res.ok, '真实 updateMeta 回执成功').toBe(true)

    // A 的可见编号库级重排（乙 2019 跃居首位：甲 ·001→·002）而题名不串、组不动
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·002', { timeout: 15_000 })
    await expect(cardOf(win, NODE_A).locator('.c-title')).toHaveText(NODE_A)
    await expect(win.locator('.tl-year-num')).toHaveText(['2021'])
    await expect(win.locator('.tl-card')).toHaveCount(1) // A 图不串入 B 的卡/题名
    await expect(cardOf(win, NODE_A)).toHaveAttribute('data-w10-mh-probe', '1', { timeout: 10_000 }) // 就地和和不整树重挂

    // ── ③ 经 picker 正常返回 B：此时才读到新 year/month/slot/pubNo ──
    await pickGraph(win, FB)
    await expect(cardOf(win, NODE_B)).toBeVisible({ timeout: 15_000 })
    await expect(win.locator('.tl-year-num')).toHaveText(['2019'])
    await expect(win.locator('[data-year="2019"] .month-tag')).toHaveText('5 月 · 1 篇')
    await expect(cardOf(win, NODE_B).locator('.c-no')).toHaveText('·001')
    await expect(cardOf(win, NODE_B).locator('.c-title')).toHaveText(NODE_B)
    await expect(win.locator('.tl-card')).toHaveCount(1) // B 图不串入 A 的卡/题名

    // ── ④ 独立 SQLite 回读：两篇和节点（排序键/独立题名/slot 归一） ──
    const paperB = (await liveDbScript(userData, 'get', 'SELECT title, year, folder_id FROM papers WHERE id = ?', [P2.id])) as {
      title: string
      year: number
      folder_id: string
    }
    expect(paperB).toEqual({ title: P2.title, year: 2019, folder_id: 'f-b' })
    const nodeB = (await liveDbScript(userData, 'get', 'SELECT title, year, month, slot FROM lineage_nodes WHERE paper_id = ?', [P2.id])) as {
      title: string
      year: number
      month: number
      slot: number
    }
    expect(nodeB, '节点独立题保留；排序键=新年月；slot=目标组 max+1').toEqual({ title: NODE_B, year: 2019, month: 5, slot: 1 })
    const paperA = (await liveDbScript(userData, 'get', 'SELECT title, year FROM papers WHERE id = ?', [P1.id])) as { title: string; year: number }
    expect(paperA, 'A 篇零触碰').toEqual({ title: P1.title, year: P1.year })
    const nodeA = (await liveDbScript(userData, 'get', 'SELECT title, year, month, slot FROM lineage_nodes WHERE paper_id = ?', [P1.id])) as {
      title: string
      year: number
      month: number
      slot: number
    }
    expect(nodeA, 'A 节点零触碰').toEqual({ title: NODE_A, year: P1.year, month: 3, slot: 1 })

    // ── ⑤ 回 A：编号重排保持（B 往返不扰动 A 的和解结果） ──
    await pickGraph(win, MAIN)
    await expect(cardOf(win, NODE_A)).toBeVisible({ timeout: 15_000 })
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·002')
    await expect(cardOf(win, NODE_A).locator('.c-title')).toHaveText(NODE_A)
  } finally {
    await app.close()
  }
})
