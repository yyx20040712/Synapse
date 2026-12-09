import { test, expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow } from './e2e-env'

/**
 * [W10-MC] DrCitation 引用预览对真实元数据提交的 e2e 联验（两宿主各一）：
 * 库域=详情抽屉引用节；图域=脉络侧板引用节（lineage-side-citation）。
 * 真实写来源=直调 window.api.library.updateMeta（真实 preload→IPC→main
 * 同事务写→提交后 F→L 双播——meta-year-month spec F-STRUCTGATE-01 同型旅
 * 程，不经弹窗/重开抽屉手刷）。断言锚=citation-text 真实渲染文本：更新前
 * 旧实字在场；更新后新实字替换且旧实字清退（修前红证=预览滞旧）。
 * 防呆：evaluate 闭包常量经参数传入；视图钮 exact:true；不移动卡；节点经
 * seedLineageGraph 直建（种子文献生于 __main__ 缺省家——自动建节点随 016
 * DEFAULT 收敛为 no-op，不 SQL 插 __main__ 节点）。
 */

const A = { id: 'e2e-w10-mc-a', title: '旧论文', year: 2024 } as const
const OLD_AUTHORS = ['张三', '李四']
const NEW = { title: '新论文', authors: ['新作者'], year: 2025 }
const OLD_TEXT = `${OLD_AUTHORS[0]}, ${OLD_AUTHORS[1]}. ${A.title}. ${A.year}.`
const NEW_TEXT = `${NEW.authors[0]}. ${NEW.title}. ${NEW.year}.`

async function seedFixture(userData: string): Promise<void> {
  const sha = createHash('sha256').update(`w10-mc-${A.id}`).digest('hex')
  await seedPaperRow(
    userData,
    `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`,
    sha,
    A.title,
    A.id,
    { year: A.year }
  )
  await seedLineageGraph(userData, {
    nodes: [{ paperId: A.id, title: A.title, year: A.year, authors: [...OLD_AUTHORS] }],
    edges: []
  })
}

/** 直调真实 IPC：只这一笔写，无任何 UI 编辑手势（evaluate 参数传入常量） */
async function updateMetaViaIpc(win: Page): Promise<void> {
  const res = (await win.evaluate(
    ({ paperId, patch }) => window.api.library.updateMeta({ paperId, patch }),
    { paperId: A.id, patch: NEW }
  )) as { ok: boolean }
  expect(res.ok, '真实 updateMeta 回执成功').toBe(true)
}

test('库域：抽屉引用节旧实字→直调真实 updateMeta→新实字替换且旧实字清退', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-mc-lib-'))
  await bootstrapMigrations(userData)
  await seedFixture(userData)
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.setViewportSize({ width: 1280, height: 860 })
  await win.locator('.lib-row', { hasText: A.title }).click()
  // [011b3892 状态机适配] 窄视口首进抽屉默认收起——不在场才点「详情」展开
  if ((await win.locator('.lib-drawer').count()) === 0) {
    await win.locator('.lib-detail-toggle').click()
  }
  const text = win.getByTestId('citation-text')
  await expect(text).toBeVisible({ timeout: 10_000 })
  await expect(text).toContainText(OLD_TEXT)
  await updateMetaViaIpc(win)
  await expect(text).toContainText(NEW_TEXT, { timeout: 10_000 })
  await expect(text).not.toContainText(A.title)
  await app.close()
})

test('图域：侧板引用节旧实字→直调真实 updateMeta→新实字替换且旧实字清退', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-mc-lg-'))
  await bootstrapMigrations(userData)
  await seedFixture(userData)
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.setViewportSize({ width: 1280, height: 860 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await win.locator('.tl-card[data-node-id]').filter({ hasText: A.title }).click()
  await expect(win.getByTestId('lineage-side-citation')).toBeVisible({ timeout: 10_000 })
  const text = win.getByTestId('citation-text')
  await expect(text).toBeVisible()
  await expect(text).toContainText(OLD_TEXT)
  await updateMetaViaIpc(win)
  await expect(text).toContainText(NEW_TEXT, { timeout: 10_000 })
  await expect(text).not.toContainText(A.title)
  await app.close()
})
