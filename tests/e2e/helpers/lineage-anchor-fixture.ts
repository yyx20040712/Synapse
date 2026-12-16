/**
 * [F-ANCHFIX-01 批 1b] 锚级一致夹具协议（W12-E3 02a 中性拆件——自
 * lineage-anchor-consistency.spec 逐字迁驻，标题映射零丢失；宿主行数锁内承接
 * J→S 迁移增量。原「第 2 份复制」注记随迁移失效：route-slots 同型夹具的抽共享
 * 涉 geo-probes 受锁扩面已由本件落地）。
 * - 视口 1280×860；一切期望几何**实测派生**（卡 rect÷z 内容坐标+selectAnchor
 *   规则金标镜像 in-page 复算），零硬编码坐标。
 * - 金标 Oracle（设计 §3.3）：期望锚=路由侧 selectAnchor 规则（主向定边
 *   |dx|≥|dy| 取横并列取横+侧内投影 ¼/½/¾ 最近并列取小序）**镜像重实现**
 *   于 in-page evaluate——禁 import anchors.ts（契约=路由行为契约）。
 */
import { expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { bootstrapMigrations, seedLineageGraph, seedPaperRow } from '../e2e-env'

/** 幽灵文献行（seedPaperRow——route-slots seedGhosts 同型） */
async function seedGhosts(userData: string, ids: string[], titles: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i++) {
    const sha = createHash('sha256').update(`anchfix1b-${ids[i]}`).digest('hex')
    await seedPaperRow(userData, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, titles[i]!, ids[i])
  }
}

/** 建库+种子一步（公共面） */
export async function seedFixture(
  userData: string,
  ids: string[],
  titles: string[],
  graph: Parameters<typeof seedLineageGraph>[1]
): Promise<void> {
  await bootstrapMigrations(userData)
  await seedGhosts(userData, ids, titles)
  await seedLineageGraph(userData, graph)
}

/** 进脉络视图+等首卡在场（route-slots openLineage 同型） */
export async function openLineage(win: Page, firstTitle: string): Promise<void> {
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.setViewportSize({ width: 1280, height: 860 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-card').first()).toContainText(firstTitle, { timeout: 10_000 })
}

/** 等连线渲染稳定（计数到位+d 双读全等——route-slots waitForPaths 同型） */
export async function waitForPaths(win: Page, count: number): Promise<void> {
  await expect
    .poll(async () => await win.locator('svg.tl-edges path.tl-edge').count(), { timeout: 10_000 })
    .toBe(count)
  const ds = (): Promise<string[]> => win.locator('svg.tl-edges path.tl-edge').evaluateAll((els) => els.map((e) => e.getAttribute('d') ?? ''))
  for (let i = 0; i < 20; i++) {
    const a = await ds()
    await win.waitForTimeout(120)
    if (JSON.stringify(a) === JSON.stringify(await ds())) return
  }
}

/** 内容缩放（.tl-content computed transform matrix——route-slots contentZ 同型） */
export async function contentZ(win: Page): Promise<number> {
  return win.evaluate(() => {
    const ct = document.querySelector('.tl-content')
    if (ct === null) throw new Error('.tl-content 不在场')
    const m = /matrix\(([\d.]+),/.exec(getComputedStyle(ct).transform)
    return m === null ? 1 : Number(m[1])
  })
}

/** 卡内容坐标 rect（标题定位+gBCR÷z——buildSnapshot toBox 同式） */
export async function cardContentRect(win: Page, title: string): Promise<{ x: number; y: number; w: number; h: number }> {
  const r = await win
    .locator('.tl-card', { hasText: title })
    .first()
    .evaluate((el) => el.getBoundingClientRect())
  const base = await win.evaluate(() => {
    const el = document.querySelector('.tl-content')
    if (el === null) throw new Error('.tl-content 不在场')
    const b = el.getBoundingClientRect()
    return { left: b.left, top: b.top }
  })
  const z = await contentZ(win)
  return { x: (r.left - base.left) / z, y: (r.top - base.top) / z, w: r.width / z, h: r.height / z }
}

/** 屏幕坐标换算（内容→视口：base+pt*z） */
export async function contentOrigin(win: Page): Promise<{ left: number; top: number; z: number }> {
  const [base, z] = await Promise.all([
    win.evaluate(() => {
      const el = document.querySelector('.tl-content')
      if (el === null) throw new Error('.tl-content 不在场')
      const b = el.getBoundingClientRect()
      return { left: b.left, top: b.top }
    }),
    contentZ(win)
  ])
  return { left: base.left, top: base.top, z }
}
