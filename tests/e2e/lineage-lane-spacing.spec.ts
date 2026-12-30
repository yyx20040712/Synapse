import { expect, test, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from './e2e-env'
import { cardContentRect, openLineage, seedFixture, waitForPaths } from './helpers/lineage-anchor-fixture'

// 3/2 容量。上下两卡从左列相向起笔，终点分别是中排右卡左下、左上锚。
// 两条线在中排两卡之间反向并行，间隙中七条竖道都能贯通共同的 36px。
const titles = ['上游来水', '中段泵站', '汇流节点', '下游回水']
async function seed(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ux8-spacing-'))
  const ids = ['up', 'pump', 'merge', 'down']
  const slots = [0, 3, 4, 5]
  await seedFixture(dir, ids, titles, {
    nodes: ids.map((paperId, i) => ({ paperId, title: titles[i]!, year: 2020, month: 5, slot: slots[i]! })),
    edges: [{ from: 'up', to: 'merge' }, { from: 'down', to: 'merge' }]
  })
  const db = new Database(join(dir, 'synapse.db'), { fileMustExist: true })
  try {
    expect(db.prepare('UPDATE lineage_nodes SET slot_width = ? WHERE year = ? AND month = ?').run(528, 2020, 5).changes).toBe(4)
    const pin = db.prepare(`UPDATE lineage_edges SET from_anchor = ?, to_anchor = ?
      WHERE from_node = (SELECT id FROM lineage_nodes WHERE paper_id = ?)`)
    for (const [id, side, slot] of [['up', 'bottom', 2], ['down', 'top', 0]] as const) {
      expect(pin.run(JSON.stringify({ side, slot: 1 }), JSON.stringify({ side: 'left', slot }), id).changes).toBe(1)
    }
  } finally {
    db.close()
  }
  return dir
}

async function readLines(win: Page) {
  await waitForPaths(win, 2)
  for (const title of titles) await expect(win.locator('.tl-card .c-title', { hasText: title })).toHaveText(title)
  const pump = await cardContentRect(win, '中段泵站')
  const target = await cardContentRect(win, '汇流节点')
  const left = pump.x + pump.w
  expect(target.y).toBeCloseTo(pump.y, 1)
  expect(target.x - left).toBeCloseTo(72, 1)
  const paths = await win.locator('svg.tl-edges path.tl-edge').evaluateAll((els, mid) => els.map((el) => {
    const path = el as SVGPathElement
    const length = path.getTotalLength()
    const end = path.getPointAtLength(length)
    const xs: number[] = []
    for (let i = 0; i <= length; i++) {
      const p = path.getPointAtLength(i)
      if (Math.abs(p.y - mid) <= 8) xs.push(p.x)
    }
    return { d: path.getAttribute('d'), route: path.getAttribute('data-route'), x: end.x, y: end.y,
      min: Math.min(...xs), max: Math.max(...xs) }
  }), target.y + target.h / 2)
  for (const p of paths) {
    expect(p.route).toBe('grid')
    expect(p.x).toBeCloseTo(target.x, 1)
    expect(p.min).toBeCloseTo(p.max, 1)
  }
  expect(paths.map((p) => Math.round(p.y - target.y)).sort((a, b) => a - b)).toEqual([18, 54])
  const levels = paths.map((p) => Math.round(p.min - left)).sort((a, b) => a - b)
  const lanes = [10, 18, 26, 34, 42, 50, 58]
  for (const level of levels) expect(lanes).toContain(level)
  expect(lanes.some((x) => levels[0]! < x && x < levels[1]!), `实线相对泵站右缘 ${levels.join('/')} 之间有空道`).toBe(true)
  return paths.map((p) => p.d)
}

test('V08g 两条自动线在实卡之间反向并行：保留一条可用竖道，切回同图仍是原路径', async () => {
  const app = await launch(await seed())
  try {
    const win = await app.firstWindow()
    await openLineage(win, '上游来水')
    const first = await readLines(win)
    if (process.env.SYNAPSE_SHOT_DIR) await win.screenshot({ path: join(process.env.SYNAPSE_SHOT_DIR, 'lane-gap.png') })
    await win.getByRole('button', { name: '文献库', exact: true }).click()
    await expect(win.locator('svg.tl-edges')).toHaveCount(0)
    await openLineage(win, '上游来水')
    expect(await readLines(win)).toEqual(first)
  } finally {
    await app.close()
  }
})
