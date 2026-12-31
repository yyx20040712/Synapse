// [F-ANCHFIX-01 批 1b] R-锚级一致①-⑤（钉定基座）——W12-E3 02a 中性拆件：自
// lineage-anchor-consistency.spec 逐字迁驻（原 test 注册与标题映射零丢失）；
// 宿主行数锁内承接 R-零跳动①-③ J→S 迁移增量。迁驻注释随代码迁移。
import { test, expect, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { launch } from './e2e-env'
import { zoomProbe } from './geo-probes'
import { cardContentRect, openLineage, seedFixture, waitForPaths } from './helpers/lineage-anchor-fixture'

test.describe('F-ANCHFIX-01 批 1b 锚级一致·钉定基座（R-锚级一致①-⑤）', () => {
  /**
   * [F-VISFB-66] R-锚级①-⑤改写=落端钉定锚×5（等势置换：同点数同强度换
   * 基座——豁免#8 置换说明附档）：种子边经 spec 直写锚列（better-sqlite3
   * ——迁移 025 列），断言路径首末点=两钉定锚几何点 ±1（zoom 三档恒等）；
   * route 实测非空卫沿承（钉定端直取仍走六态链——走线仍自动）。
   */
  const seedPinned = async (
    userData: string,
    fromTitle: string,
    toTitle: string,
    fa: { side: string; slot: number },
    ta: { side: string; slot: number }
  ): Promise<void> => {
    const wsDb = join(userData, 'workspaces', 'default', 'synapse.db')
    const db = new Database(existsSync(wsDb) ? wsDb : join(userData, 'synapse.db'))
    try {
      const res = db
        .prepare(
          `UPDATE lineage_edges SET from_anchor = ?, to_anchor = ?
           WHERE id IN (
             SELECT e.id FROM lineage_edges e
             JOIN lineage_nodes fn ON fn.id = e.from_node
             JOIN lineage_nodes tn ON tn.id = e.to_node
             WHERE fn.title = ? AND tn.title = ?
           )`
        )
        .run(JSON.stringify(fa), JSON.stringify(ta), fromTitle, toTitle)
      if (res.changes !== 1) throw new Error(`锚列直写 ${res.changes} 行（期望 1）`)
    } finally {
      db.close()
    }
  }

  /**
   * 钉定端点断言体（[回炉 R4] 恢复强度）：每案预期路由态断言+首末点=
   * anchorPoint ±1（own 域）+带桩族（band/detour）首段沿命中边外法线
   * |sin|≤0.0349（±2°——v1.2 随裁修正①）。
   */
  const expectPinnedEndpoints = async (
    win: Page,
    spec: Array<{
      fromTitle: string
      toTitle: string
      fa: { side: string; slot: number }
      ta: { side: string; slot: number }
      /** 预期路由态（undefined=非空卫；数组=限定族） */
      expectRoute?: string | string[]
    }>,
    tag: string
  ): Promise<void> => {
    const ends = await win.evaluate(() => {
      const paths = Array.from(document.querySelectorAll('svg.tl-edges path.tl-edge')) as SVGPathElement[]
      return paths.map((p) => {
        const total = p.getTotalLength()
        const p0 = p.getPointAtLength(0)
        const p1 = p.getPointAtLength(2)
        const pe = p.getPointAtLength(total)
        return { route: p.dataset.route ?? '', first: { x: p0.x, y: p0.y }, last: { x: pe.x, y: pe.y }, dir: { x: p1.x - p0.x, y: p1.y - p0.y } }
      })
    })
    expect(ends.length, `${tag}：边数=播种数`).toBe(spec.length)
    const ptOf = (r: { x: number; y: number; w: number; h: number }, side: string, slot: number): { x: number; y: number } => {
      const f = [0.25, 0.5, 0.75][slot]!
      if (side === 'top') return { x: r.x + r.w * f, y: r.y }
      if (side === 'bottom') return { x: r.x + r.w * f, y: r.y + r.h }
      if (side === 'left') return { x: r.x, y: r.y + r.h * f }
      return { x: r.x + r.w, y: r.y + r.h * f }
    }
    for (let i = 0; i < spec.length; i++) {
      const e = ends[i]!
      const sp = spec[i]!
      if (typeof sp.expectRoute === 'string') {
        expect(e.route, `${tag} 边${i} route=${sp.expectRoute}（[回炉 R4] 预期路由态恢复）`).toBe(sp.expectRoute)
      } else if (Array.isArray(sp.expectRoute)) {
        expect(sp.expectRoute, `${tag} 边${i} route=${e.route}∈限定族`).toContain(e.route)
      } else {
        expect(e.route, `${tag} 边${i} data-route 非空卫（钉定端直取仍走六态链）`).not.toBe('')
      }
      const from = await cardContentRect(win, sp.fromTitle)
      const to = await cardContentRect(win, sp.toTitle)
      const fa = ptOf(from, sp.fa.side, sp.fa.slot)
      const ta = ptOf(to, sp.ta.side, sp.ta.slot)
      expect(Math.hypot(e.first.x - fa.x, e.first.y - fa.y), `${tag} 边${i}（${e.route}）首点=from 钉定锚 ±1`).toBeLessThanOrEqual(1)
      expect(Math.hypot(e.last.x - ta.x, e.last.y - ta.y), `${tag} 边${i}（${e.route}）末点=to 钉定锚 ±1`).toBeLessThanOrEqual(1)
      // 〔F-LANEGRID-01 B4〕grid 态首段=源锚外法线桩（构造保证，chain.ts 头注）；
      // manual-override 不入此判定，保持原语义
      if (e.route === 'grid') {
        const nrm = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }[sp.fa.side as 'top' | 'bottom' | 'left' | 'right']!
        const len = Math.hypot(e.dir.x, e.dir.y)
        const sin = Math.abs((e.dir.x * nrm.y - e.dir.y * nrm.x) / len)
        expect(sin, `${tag} 边${i}（${e.route}）首段沿 ${sp.fa.side} 边外法线 |sin|≤0.0349（±2°）`).toBeLessThanOrEqual(0.0349)
      }
    }
  }

  test('R-锚级一致①（不可布通安全网）：manual via 穿第三方卡→终门 blocked 两层撤销（zoom 三档）——〔F-LANEGRID-01 B4〕月标骑线后钉定穿月标场景解封，安全网改由 via 碰障承接（R2-C3 合同）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r1-'))
    await seedFixture(userData, ['af-c1-a', 'af-c1-o', 'af-c1-b'], ['穿障甲', '穿障障', '穿障乙'], {
      nodes: [
        { paperId: 'af-c1-a', title: '穿障甲', year: 2020, month: 5, slot: 1 },
        { paperId: 'af-c1-o', title: '穿障障', year: 2020, month: 6, slot: 1 },
        { paperId: 'af-c1-b', title: '穿障乙', year: 2020, month: 7, slot: 1 }
      ],
      edges: [{ from: 'af-c1-a', to: 'af-c1-b', label: '' }]
    })
    // 相位一：量障碍卡内容 rect（via 折线水平段目标域——R5 两相位先例）
    const app = await launch(userData)
    const win = await app.firstWindow()
    await openLineage(win, '穿障甲')
    const ro = await cardContentRect(win, '穿障障')
    await app.close()
    // 相位二：直写 via 两点（同 y=障碍中心 y，x=障碍左缘−60/右缘+60——折线水平段
    // 穿障碍卡中心）；锚不钉定（from_anchor/to_anchor 不写）。R2-C3 合同：
    // via 折线碰第三方障碍=blocked 空 d——数据保留、提示一次。
    const wsDb = join(userData, 'workspaces', 'default', 'synapse.db')
    const db = new Database(existsSync(wsDb) ? wsDb : join(userData, 'synapse.db'))
    try {
      const res = db
        .prepare(
          `UPDATE lineage_edges SET via = ?
           WHERE id IN (
             SELECT e.id FROM lineage_edges e
             JOIN lineage_nodes fn ON fn.id = e.from_node
             JOIN lineage_nodes tn ON tn.id = e.to_node
             WHERE fn.title = '穿障甲' AND tn.title = '穿障乙'
           )`
        )
        .run(
          JSON.stringify([
            { x: ro.x - 60, y: ro.y + ro.h / 2 },
            { x: ro.x + ro.w + 60, y: ro.y + ro.h / 2 }
          ])
        )
      if (res.changes !== 1) throw new Error(`R1：via 写入 ${res.changes} 行（期望 1）`)
    } finally {
      db.close()
    }
    // 相位三：二次 launch 冷读→终门 blocked 断言。等待真实提示文本以确认首轮
    // 路由已完成，避免空 NodeList 假绿。
    const app2 = await launch(userData)
    const win2 = await app2.firstWindow()
    await openLineage(win2, '穿障甲')
    await expect(win2.getByText('该连线暂无可行走线', { exact: true })).toBeVisible({ timeout: 10_000 })
    for (const z of [1.0, 0.8, 1.5]) {
      await zoomProbe(win2, z, async () => {
        await expect(win2.locator('svg.tl-edges path.tl-edge'), `R1 z=${z} blocked 可见层撤销`).toHaveCount(0)
        await expect(win2.locator('svg.tl-edge-hits path.tl-edge-hit'), `R1 z=${z} blocked 命中层撤销`).toHaveCount(0)
      })
    }
    await app2.close()
  })

  test('R-锚级一致②（钉定基座）：横邻对落端=钉定锚（zoom 三档）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r2-'))
    await seedFixture(userData, ['af-c2-a', 'af-c2-b'], ['横邻甲', '横邻乙'], {
      nodes: [
        { paperId: 'af-c2-a', title: '横邻甲', year: 2020, month: 8, slot: 1 },
        { paperId: 'af-c2-b', title: '横邻乙', year: 2020, month: 8, slot: 2 }
      ],
      edges: [{ from: 'af-c2-a', to: 'af-c2-b', label: '' }]
    })
    await seedPinned(userData, '横邻甲', '横邻乙', { side: 'right', slot: 1 }, { side: 'left', slot: 1 })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await openLineage(win, '横邻甲')
    await waitForPaths(win, 1)
    const route0 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? '')
    expect(route0, 'R2 实测 route=grid（横邻缝直连在新链=0 拐直连族——〔F-LANEGRID-01 B4〕车道网格单态）').toBe('grid')
    for (const z of [1.0, 0.8, 1.5]) {
      await zoomProbe(win, z, async () => {
        await expectPinnedEndpoints(win, [{ fromTitle: '横邻甲', toTitle: '横邻乙', fa: { side: 'right', slot: 1 }, ta: { side: 'left', slot: 1 }, expectRoute: 'grid' }], `R2 z=${z}`)
      })
    }
    await app.close()
  })

  test('R-锚级一致③（钉定基座）：带桩族（双障夹中——绕行族）落端=钉定锚+首段外法线（zoom 三档）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r3-'))
    await seedFixture(userData, ['af-c3-a', 'af-c3-o1', 'af-c3-o2', 'af-c3-b'], ['带桩甲', '带桩障一', '带桩障二', '带桩乙'], {
      nodes: [
        { paperId: 'af-c3-a', title: '带桩甲', year: 2020, month: 5, slot: 1 },
        { paperId: 'af-c3-o1', title: '带桩障一', year: 2020, month: 6, slot: 0 },
        { paperId: 'af-c3-o2', title: '带桩障二', year: 2020, month: 6, slot: 2 },
        { paperId: 'af-c3-b', title: '带桩乙', year: 2020, month: 7, slot: 1 }
      ],
      edges: [{ from: 'af-c3-a', to: 'af-c3-b', label: '' }]
    })
    // 钉定：fa=b1/ta=t2（探针实证 band 可达槽对——t1 被月标注带拦）
    await seedPinned(userData, '带桩甲', '带桩乙', { side: 'bottom', slot: 1 }, { side: 'top', slot: 2 })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await openLineage(win, '带桩甲')
    await waitForPaths(win, 1)
    const route0 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? '')
    expect(route0, 'R3 实测 route=grid（双障夹中=绕行族——〔F-LANEGRID-01 B4〕车道网格单态；钉定=b1/t2）').toBe('grid')
    for (const z of [1.0, 0.8, 1.5]) {
      await zoomProbe(win, z, async () => {
        await expectPinnedEndpoints(win, [{ fromTitle: '带桩甲', toTitle: '带桩乙', fa: { side: 'bottom', slot: 1 }, ta: { side: 'top', slot: 2 }, expectRoute: 'grid' }], `R3 z=${z}`)
      })
    }
    await app.close()
  })

  test('R-锚级一致④（钉定基座）：跨年绕行族落端=钉定锚（zoom 三档）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r4-'))
    await seedFixture(userData, ['af-c4-a', 'af-c4-o', 'af-c4-b'], ['跨年甲', '跨年障', '跨年乙'], {
      nodes: [
        { paperId: 'af-c4-a', title: '跨年甲', year: 2020, month: 12, slot: 1 },
        { paperId: 'af-c4-o', title: '跨年障', year: 2021, month: 1, slot: 1 },
        { paperId: 'af-c4-b', title: '跨年乙', year: 2022, month: 5, slot: 1 }
      ],
      edges: [{ from: 'af-c4-a', to: 'af-c4-b', label: '' }]
    })
    await seedPinned(userData, '跨年甲', '跨年乙', { side: 'bottom', slot: 0 }, { side: 'top', slot: 2 })
    const app = await launch(userData)
    const win = await app.firstWindow()
    await openLineage(win, '跨年甲')
    await waitForPaths(win, 1)
    const route0 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? '')
    // 跨年绕行族=车道网格多拐路径（〔F-LANEGRID-01 B4〕RouteTag 单态化——六态链
    // 退役；钉定端点不变量由 zoom 循环承载）
    expect(route0, 'R4 实测 route=grid（跨年绕行族=车道网格多拐路径——〔F-LANEGRID-01 B4〕单态化）').toBe('grid')
    for (const z of [1.0, 0.8, 1.5]) {
      await zoomProbe(win, z, async () => {
        await expectPinnedEndpoints(win, [{ fromTitle: '跨年甲', toTitle: '跨年乙', fa: { side: 'bottom', slot: 0 }, ta: { side: 'top', slot: 2 }, expectRoute: 'grid' }], `R4 z=${z}`)
      })
    }
    await app.close()
  })

  test('R-锚级一致⑤（钉定基座）：manual-override via 直写+钉定锚（优先级=钉定＞主向——W-04 e2e 面）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r5-'))
    await seedFixture(userData, ['af-c5-a', 'af-c5-b'], ['手动甲', '手动乙'], {
      nodes: [
        { paperId: 'af-c5-a', title: '手动甲', year: 2020, month: 8, slot: 1 },
        { paperId: 'af-c5-b', title: '手动乙', year: 2020, month: 8, slot: 2 }
      ],
      edges: [{ from: 'af-c5-a', to: 'af-c5-b', label: '' }]
    })
    // 相位一：量两卡内容 rect
    const app = await launch(userData)
    const win = await app.firstWindow()
    await openLineage(win, '手动甲')
    const [ra, rb] = await Promise.all([cardContentRect(win, '手动甲'), cardContentRect(win, '手动乙')])
    await app.close()
    // 相位二：直写 via+钉定锚（from=左 ½/to=右 ½——非主向规则锚=判别位）
    const wsDb = join(userData, 'workspaces', 'default', 'synapse.db')
    const db = new Database(existsSync(wsDb) ? wsDb : join(userData, 'synapse.db'))
    try {
      const res = db
        .prepare(
          `UPDATE lineage_edges SET via = ?, from_anchor = ?, to_anchor = ?
           WHERE id IN (
             SELECT e.id FROM lineage_edges e
             JOIN lineage_nodes fn ON fn.id = e.from_node
             JOIN lineage_nodes tn ON tn.id = e.to_node
             WHERE fn.title = '手动甲' AND tn.title = '手动乙'
           )`
        )
        .run(
          JSON.stringify([
            { x: ra.x - 60, y: ra.y + ra.h / 2 },
            { x: rb.x + rb.w + 60, y: rb.y + rb.h / 2 }
          ]),
          JSON.stringify({ side: 'left', slot: 1 }),
          JSON.stringify({ side: 'right', slot: 1 })
        )
      if (res.changes !== 1) throw new Error(`R5：via+锚写入 ${res.changes} 行（期望 1）`)
    } finally {
      db.close()
    }
    // 相位三：二次 launch 冷读→manual-override 钉定端点断言（zoom 三档）
    const app2 = await launch(userData)
    const win2 = await app2.firstWindow()
    await openLineage(win2, '手动甲')
    await waitForPaths(win2, 1)
    const route0 = await win2.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? '')
    expect(route0, 'R5 实测 route=manual-override（via 冷读）').toBe('manual-override')
    for (const z of [1.0, 0.8, 1.5]) {
      await zoomProbe(win2, z, async () => {
        await expectPinnedEndpoints(win2, [{ fromTitle: '手动甲', toTitle: '手动乙', fa: { side: 'left', slot: 1 }, ta: { side: 'right', slot: 1 }, expectRoute: 'manual-override' }], `R5 z=${z}`)
      })
    }
    await app2.close()
  })
})
