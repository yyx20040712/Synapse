import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedPaperRow, seedLineageGraph, liveDbScript } from './e2e-env'

/**
 * [W10-MA] 元数据：已加载活动图＋草稿联验 e2e（w10-impl-plan §3 MA——Electron
 * 运行由主控跑；「原图已显示旧组再真实 IPC」旅程，w10 计划 §4 真窗证据行）。
 * 条件挂载如实（ViewHost.tsx:43-50）：先入脉络页让原活动图显示旧组，再直调
 * 真实 window.api.library.updateMeta——图页在场的就地消费：
 * ①节点卡仍是原节点题（论文改题不驱动节点改题——P3 语义）；
 * ②年/月分组重排（2019 年组头+8 月框）、pubNo 库级重派生（INV-92：·002→·001）、
 *   卡面 venue/IF 新值（含金量摘要随图读 join）；
 * ③卡 DOM 元素不换（探针属性跨写存活=无整页刷新）、选中态（.sel）保留；
 * ④切回文献库：列表行/抽屉题名/YEAR-MO/VENUE 各自新值（库面新读）；
 * ⑤独立 SQLite 回读：papers 新列值+节点排序键/独立题名/slot 变组归一。
 * 断言锚=真实渲染文本/类（.tl-card[data-node-id]、卡面 .c-no/.c-venue/.c-if、
 * .tl-year-num/.month-tag/.lib-r-title/.lib-dr-title/.lib-fld）。
 */

const P1 = { id: 'e2e-w10-ma-1', title: 'MA排序论文甲', year: 2023 } as const
const P2 = { id: 'e2e-w10-ma-2', title: 'MA排序论文乙', year: 2021 } as const
const NODE_TITLE = '节点独立题（不随论文改题）'
const NEW_TITLE = 'MA排序论文甲（直调改）'

const cardOf = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

async function expandDrawer(win: Page): Promise<void> {
  if ((await win.locator('.lib-drawer').count()) === 0) await win.locator('.lib-detail-toggle').click()
}

test('原活动图在场直调 updateMeta：节点题不变/年月分组/pubNo重派生/指标新值/不重挂选区保留；库面新值跟随', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-ma-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', `sha-${P1.id}`, P1.title, P1.id, { year: P1.year, venue: '旧刊', impact: 3.7 })
  await seedPaperRow(userData, 'a.pdf', `sha-${P2.id}`, P2.title, P2.id, { year: P2.year, venue: '乙刊', impact: 1.5 })
  await seedLineageGraph(userData, {
    nodes: [
      { paperId: P1.id, title: NODE_TITLE, year: P1.year, month: 7 },
      { paperId: P2.id, title: '乙节点', year: P2.year, month: 3 }
    ]
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

    // ── 先入脉络页：原活动图显示旧组旧实字（条件挂载——图面先在场） ──
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const p1Card = cardOf(win, NODE_TITLE)
    await expect(p1Card).toBeVisible({ timeout: 15_000 })
    await expect(win.locator('.tl-year-num')).toHaveText(['2021', '2023'])
    await expect(win.locator('[data-year="2023"] .month-tag')).toHaveText('7 月 · 1 篇')
    await expect(p1Card.locator('.c-no')).toHaveText('·002') // 库级全序：乙 2021 在前
    await expect(p1Card.locator('.c-venue')).toHaveText('旧刊')
    await expect(p1Card.locator('.c-if')).toHaveText('IF 3.7')
    await p1Card.click()
    await expect(p1Card).toHaveClass(/sel/, { timeout: 5_000 })
    // 整树重挂探针：落在**不换组**的乙卡（2021 组跨写不动）——P1 卡将跨年组移动
    // （2023→2019 框），React 换父重建其 DOM 元素属正常，元素级存活断言对跨组旅程
    // 前提不成立（主控修刀申报）；乙卡元素存活=时间线未整树重挂的判别器
    const p2Card = cardOf(win, '乙节点')
    await expect(p2Card).toBeVisible()
    await p2Card.evaluate((el: HTMLElement) => el.setAttribute('data-w10-ma-probe', '1'))

    // ── 图页在场直调真实 IPC：题+年+月+期刊+IF 一批 ──
    const res = (await win.evaluate(
      // evaluate 回调在页面上下文执行，Node 侧常量须经参数传入（首跑 NEW_TITLE
      // 未定义红即此因——主控修刀申报）
      ({ paperId, title }) => window.api.library.updateMeta({
        paperId,
        patch: { title, year: 2019, month: 8, venue: '新刊', impactFactor: 9.9 }
      }),
      { paperId: P1.id, title: NEW_TITLE }
    )) as { ok: boolean }
    expect(res.ok, '真实 updateMeta 回执成功').toBe(true)

    // 节点题不变（论文改题不驱动节点改题——P3 语义）；年/月分组/编号/指标新值
    await expect(cardOf(win, NODE_TITLE)).toBeVisible({ timeout: 15_000 })
    await expect(cardOf(win, NEW_TITLE)).toHaveCount(0) // 论文新题不上卡（负锚）
    await expect(win.locator('.tl-year-num')).toHaveText(['2019', '2021'])
    const p1CardAfter = cardOf(win, NODE_TITLE)
    await expect(win.locator('[data-year="2019"] .month-tag')).toHaveText('8 月 · 1 篇')
    await expect(p1CardAfter.locator('.c-no')).toHaveText('·001') // 2019 跃居首位
    await expect(cardOf(win, '乙节点').locator('.c-no')).toHaveText('·002')
    await expect(p1CardAfter.locator('.c-venue')).toHaveText('新刊')
    await expect(p1CardAfter.locator('.c-if')).toHaveText('IF 9.9')
    // 不整树重挂+选区保留：乙卡（同组不动）元素探针存活；P1 卡跨组移动数据级断言
    // （同 node-id 定位+title 已含于 cardOf）＋选中态 .sel 不丢
    await expect(cardOf(win, '乙节点')).toHaveAttribute('data-w10-ma-probe', '1', { timeout: 10_000 })
    await expect(p1CardAfter).toHaveClass(/sel/, { timeout: 10_000 })

    // ── 切回文献库（条件切换）：库面新读——列表/抽屉/YEAR-MO/VENUE 新值 ──
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(win.locator('.lib-r-title').filter({ hasText: NEW_TITLE })).toBeVisible({ timeout: 15_000 })
    await win.getByText(NEW_TITLE).first().click()
    await expandDrawer(win)
    await expect(win.locator('.lib-drawer h2.lib-dr-title')).toHaveText(NEW_TITLE, { timeout: 10_000 })
    const yearMo = win.locator('.lib-fld').filter({ hasText: 'YEAR-MO' })
    await expect(yearMo).toContainText('2019（脉络框：2019-08）')
    const venue = win.locator('.lib-fld').filter({ hasText: 'VENUE' })
    await expect(venue).toContainText('新刊')
    await expect(venue).toContainText('IF 9.9')

    // ── 独立 SQLite 回读：papers 新列+节点排序键/独立题名/slot 变组归一 ──
    const paper = (await liveDbScript(userData, 'get', 'SELECT title, year, venue, impact_factor FROM papers WHERE id = ?', [P1.id])) as {
      title: string
      year: number
      venue: string
      impact_factor: number
    }
    expect(paper).toEqual({ title: NEW_TITLE, year: 2019, venue: '新刊', impact_factor: 9.9 })
    const node = (await liveDbScript(userData, 'get', 'SELECT title, year, month, slot FROM lineage_nodes WHERE paper_id = ?', [P1.id])) as {
      title: string
      year: number
      month: number
      slot: number
    }
    expect(node, '节点独立题保留；排序键=新年月；slot=目标组 max+1 归一').toEqual({ title: NODE_TITLE, year: 2019, month: 8, slot: 1 })
    const edgeCount = (await liveDbScript(userData, 'get', 'SELECT COUNT(*) AS c FROM lineage_nodes', [])) as { c: number }
    expect(edgeCount.c, '节点数不变（不补建不误删）').toBe(2)
  } finally {
    await app.close()
  }
})
