/**
 * [F-ANCHFIX-01 批 1b] 锚级一致 e2e（常设化——设计书 v1.2 §3.5 销项判据）。
 *
 * ── 夹具协议（沿承 lineage-route-slots.spec.ts 同型：launch/seedLineageGraph/
 *    openLineage/waitForPaths——W12-E3 02a 起迁驻 helpers/lineage-anchor-fixture
 *    单源，R-锚级一致①-⑤ 在 lineage-anchor-pinned.spec）──
 * - 视口 1280×860；一切期望几何**实测派生**（卡 rect÷z 内容坐标+selectAnchor
 *   规则金标镜像 in-page 复算），零硬编码坐标。
 * - 金标 Oracle（设计 §3.3）：期望锚=路由侧 selectAnchor 规则（主向定边
 *   |dx|≥|dy| 取横并列取横+侧内投影 ¼/½/¾ 最近并列取小序）**镜像重实现**
 *   于 in-page evaluate——禁 import anchors.ts（契约=路由行为契约）。
 *
 * ── R-零跳动（[F-VISFB-66] 钉定基座改写）──
 * 画线拖拽末帧读 draw-preview line x1/y1/x2/y2（内容坐标 attribute）→up 建边
 * →断言新边 path 首末点与预览两端各距 ≤0.5px。钉定模型下两端零跳动=
 * **结构性承诺**：预览起点恒=按下锚、终点=命中锚；落边双端=同两锚（持久
 * 化钉定→装配→routeAll 直取）——同锚恒等不再依赖「预览模拟 selectAnchor
 * 规则」的同源耦合（裁决 D 翻案：两端锚用户钉定，预览不 morph）。from 侧
 * 恒等新增格：mid-drag 掠动后 x1 恒=按下锚。散开态（多边同锚）=域外沿承。
 *
 * ── R-锚级一致（可行走线锚几何+blocked 安全网）──
 * 可行走线边断言：data-route 非空+path 首末点对持卡 rect 法向距 ≤1+沿框
 * 命中 ¼/½/¾ 位 ±1（无桩族 direct/h-slip/manual-override——端点=锚直落）
 * +带桩族（band/detour）首段方向沿命中边外法线（|sin|≤0.0349=±2°——
 * stripCollinear+圆角切点截短使「次点=stubEnd」结构性不成立，改断首段方向）。
 * R1 的 overlap 竖段穿目标月标，按最终门合同改断真实提示文本+两层 path 撤销。
 * zoom 三档 {1.0, 0.8, 1.5}（0.75 不可达——badge 步进 0.1，探针 P2 实测）。
 *
 * ── R-占用协同（批 1c——呈裁 C 落点：armed 12 锚小型化全显+占用槽高亮）──
 * armed 态每卡 .card-anchor-dot 恰 12；解析全 path data-anchors→逐锚断言
 * 对应卡 dot[data-anchor-side][data-anchor-slot] 挂 data-occupied="1"、无锚
 * 不挂（占用集精确相等——INV-120 强制方式承载面）。SYNAPSE_SHOT_DIR 环境
 * 变量在场时顺带落两态视觉存证截图（仓外档案区通道——CI 未设即跳过）。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { launch } from './e2e-env'
// [W12-E3 02a 中性拆件] 夹具协议迁驻 helpers/lineage-anchor-fixture（seedGhosts/
// seedFixture/openLineage/waitForPaths/contentZ/cardContentRect/contentOrigin 逐字
// 迁出）；R-锚级一致①-⑤ 同步迁驻 lineage-anchor-pinned.spec（标题映射零丢失）。
// 本宿主保留 R-零跳动①-③（本批 J→S 迁移面）与 1c 占用协同 describe。
import { cardContentRect, contentOrigin, openLineage, seedFixture, waitForPaths } from './helpers/lineage-anchor-fixture'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { DEFAULT_LEGACY_CHANNELS, installTopicGate, topicGateTrace } from './helpers/topic-submit-gate'

/**
 * [F-VISFB-66] 钉定画线手势：源卡右中锚按下→move 至目标卡左中锚（两锚
 * 均为刻意按落位——非规则锚）→返回末帧预览两端与两锚期望（own 域）。
 */
async function dragPreviewEnds(
  win: Page,
  srcTitle: string,
  tgtTitle: string
): Promise<{ x1: number; y1: number; x2: number; y2: number; fromAnchor: { x: number; y: number }; toAnchor: { x: number; y: number } }> {
  await win.getByTestId('lineage-mode-edit').click()
  await win.getByTestId('lineage-tool-solid').click()
  await win.locator('.tl-card', { hasText: srcTitle }).first().scrollIntoViewIfNeeded()
  await win.locator('.tl-card', { hasText: tgtTitle }).first().scrollIntoViewIfNeeded()
  const src = await cardContentRect(win, srcTitle)
  const tgt = await cardContentRect(win, tgtTitle)
  // 按下锚=源右中；落点锚=目标左中（钉定模型：两锚即端点）
  const fromAnchor = { x: src.x + src.w, y: src.y + src.h / 2 }
  const toAnchor = { x: tgt.x, y: tgt.y + tgt.h / 2 }
  const o = await contentOrigin(win)
  await win.mouse.move(o.left + fromAnchor.x * o.z - 2, o.top + fromAnchor.y * o.z)
  await win.mouse.down()
  await win.mouse.move(o.left + toAnchor.x * o.z + 3, o.top + (toAnchor.y - 2) * o.z, { steps: 8 })
  const ends = await win
    .getByTestId('draw-preview')
    .locator('line')
    .evaluate((el) => ({
      x1: Number(el.getAttribute('x1')),
      y1: Number(el.getAttribute('y1')),
      x2: Number(el.getAttribute('x2')),
      y2: Number(el.getAttribute('y2'))
    }))
  return { ...ends, fromAnchor, toAnchor }
}

/**
 * [W12-E3 §3.1 J] 真实落边观测（三格共用）：恰一笔 edge-draw 提交且真实终态
 * committed、旧通道（lineage/upsert-edge 等）零到达——正向恰一预期成员。
 */
async function expectEdgeDrawJ(app: ElectronApplication): Promise<void> {
  const trace = await topicGateTrace(app)
  const receives = trace.filter((e) => e.op === 'edge-draw' && e.where === 'receive')
  expect(receives, '落边恰一笔 edge-draw 提交（正向恰一预期成员）').toHaveLength(1)
  const result = trace.find((e) => e.op === 'edge-draw' && e.where === 'result')
  expect(result?.status, '落边真实终态 committed').toBe('committed')
  const legacyNames = DEFAULT_LEGACY_CHANNELS as readonly string[]
  expect(
    trace.filter((e) => e.where === 'receive' && legacyNames.includes(e.ch)),
    '旧 IPC 通道零到达（lineage/upsert-edge 等）'
  ).toHaveLength(0)
}

/** 收尾显式定稿 S＋关窗（落边 dirty→图主钮定稿→课题已定稿结果行——§3.1 S；
 * 旧「点击后恒 disabled」完成锚已随 W5 薄钮退役——定稿可重复发起，按钮不禁用） */
async function finalizeSAndClose(win: Page, app: Awaited<ReturnType<typeof launch>>): Promise<void> {
  await finalizeTopicS(win, app)
  await app.close()
}

test.describe('F-ANCHFIX-01 批 1b 锚级一致（R-零跳动+R-锚级一致）', () => {
  /**
   * R-零跳动①竖向同列跨行（[F-SLOTGRID-01 U2] 夹具迁移——原「竖向跨月」
   * 同柱跨框对在网格时代 ½ 入桩锚恒被月标注膨胀带封堵〔标签宽 65.1>卡 ½
   * 偏移 64+PAD——实测锚定〕→band 散开 ¾=INV-119 域外〔预览无法模拟全图
   * 路由〕；直连族零跳动承诺面迁至同列跨行对：row0 col0→row2 col0〔奇行
   * φ=100 错位不拦 col0 竖线〕，route=direct 预览锚≡路由锚）。
   */
  test('R-零跳动①竖向同列跨行（网格直连族）：预览端点=落边端点（两端 ≤0.5px）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r0a-'))
    await seedFixture(
      userData,
      ['af-v-src', 'af-v-f1', 'af-v-f2', 'af-v-f3', 'af-v-f4', 'af-v-tgt'],
      ['竖向源卡', '竖向占位一', '竖向占位二', '竖向占位三', '竖向占位四', '竖向目标卡'],
      {
        nodes: [
          { paperId: 'af-v-src', title: '竖向源卡', year: 2020, month: 5, slot: 1 },
          { paperId: 'af-v-f1', title: '竖向占位一', year: 2020, month: 5, slot: 2 },
          { paperId: 'af-v-f2', title: '竖向占位二', year: 2020, month: 5, slot: 3 },
          { paperId: 'af-v-f3', title: '竖向占位三', year: 2020, month: 5, slot: 4 },
          { paperId: 'af-v-f4', title: '竖向占位四', year: 2020, month: 5, slot: 5 },
          { paperId: 'af-v-tgt', title: '竖向目标卡', year: 2020, month: 5, slot: 6 }
        ],
        edges: []
      }
    )
    const app = await launch(userData)
    await installTopicGate(app) // [§3.1 J] 写观测门（落边提交/旧通道零）
    const win = await app.firstWindow()
    await openLineage(win, '竖向源卡')
    const ends = await dragPreviewEnds(win, '竖向源卡', '竖向目标卡')
    // [F-VISFB-66] 预览末帧=两钉定锚（按下锚/命中锚——源卡须滚动可见：6 卡跨三行占位链）
    expect(Math.abs(ends.x1 - ends.fromAnchor.x), '预览起点 x=按下锚（恒定）').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.y1 - ends.fromAnchor.y), '预览起点 y=按下锚（恒定）').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.x2 - ends.toAnchor.x), '预览吸附端 x=命中锚').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.y2 - ends.toAnchor.y), '预览吸附端 y=命中锚').toBeLessThanOrEqual(0.5)
    // [F-VISFB-66] from 侧恒等新增格：掠离命中锚后 x1/y1 恒=按下锚（钉定端
    // 不随 move 重算——fromEff morph 面已删）
    const o = await contentOrigin(win)
    const fromAnchor = ends.fromAnchor
    await win.mouse.move(o.left + 400 * o.z, o.top + 520 * o.z, { steps: 4 })
    const endsAfter = await win
      .getByTestId('draw-preview')
      .locator('line')
      .evaluate((el) => ({ x1: Number(el.getAttribute('x1')), y1: Number(el.getAttribute('y1')) }))
    expect(Math.abs(endsAfter.x1 - fromAnchor.x), '掠动后预览起点 x 仍=按下锚（恒定）').toBeLessThanOrEqual(0.5)
    expect(Math.abs(endsAfter.y1 - fromAnchor.y), '掠动后预览起点 y 仍=按下锚（恒定）').toBeLessThanOrEqual(0.5)
    // 回目标锚再松手（掠动段=恒等观测，非落点——落点回命中锚）
    const tgt2 = { x: o.left + ends.toAnchor.x * o.z, y: o.top + ends.toAnchor.y * o.z }
    await win.mouse.move(tgt2.x + 3, tgt2.y - 2, { steps: 4 })
    await win.mouse.up()
    await waitForPaths(win, 1)
    await expectEdgeDrawJ(app) // [§3.1 J] 真实落边提交恰一+committed+旧通道零
    // [§4.1 #1-3] 两卡实字不动（锚不动=预览/落边两端 ≤0.5px 同锚已断）
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: '竖向源卡' })).toBeVisible()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: '竖向目标卡' })).toBeVisible()
    const route = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? '')
    expect(route, 'R0a route 非空卫').not.toBe('')
    const ends2 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((p) => {
      const el = p as SVGPathElement
      const total = el.getTotalLength()
      const a = el.getPointAtLength(0)
      const b = el.getPointAtLength(total)
      return { fx: a.x, fy: a.y, lx: b.x, ly: b.y }
    })
    expect(Math.hypot(ends2.fx - ends.x1, ends2.fy - ends.y1), `R0a route=${route} 起端零跳动（首点(${ends2.fx},${ends2.fy}) vs 预览(${ends.x1},${ends.y1})）`).toBeLessThanOrEqual(0.5)
    expect(Math.hypot(ends2.lx - ends.x2, ends2.ly - ends.y2), `R0a route=${route} 末端零跳动（末点(${ends2.lx},${ends2.ly}) vs 预览(${ends.x2},${ends.y2})）`).toBeLessThanOrEqual(0.5)
    await finalizeSAndClose(win, app)
  })

  /**
   * R-零跳动②同月横邻：slot 相邻画线（h-slip 族——缝单元直连）。
   */
  test('R-零跳动②同月横邻：预览端点=落边端点（两端 ≤0.5px）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r0b-'))
    await seedFixture(userData, ['af-h-src', 'af-h-tgt'], ['横邻源卡', '横邻目标卡'], {
      nodes: [
        { paperId: 'af-h-src', title: '横邻源卡', year: 2020, month: 8, slot: 1 },
        { paperId: 'af-h-tgt', title: '横邻目标卡', year: 2020, month: 8, slot: 2 }
      ],
      edges: []
    })
    const app = await launch(userData)
    await installTopicGate(app) // [§3.1 J] 写观测门（落边提交/旧通道零）
    const win = await app.firstWindow()
    await openLineage(win, '横邻源卡')
    const ends = await dragPreviewEnds(win, '横邻源卡', '横邻目标卡')
    expect(Math.abs(ends.x1 - ends.fromAnchor.x), '预览起点 x=按下锚').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.y1 - ends.fromAnchor.y), '预览起点 y=按下锚').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.x2 - ends.toAnchor.x), '预览吸附端 x=命中锚').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.y2 - ends.toAnchor.y), '预览吸附端 y=命中锚').toBeLessThanOrEqual(0.5)
    await win.mouse.up()
    await waitForPaths(win, 1)
    await expectEdgeDrawJ(app) // [§3.1 J] 真实落边提交恰一+committed+旧通道零
    // [§4.1 #1-3] 两卡实字不动（锚不动=预览/落边两端 ≤0.5px 同锚已断）
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: '横邻源卡' })).toBeVisible()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: '横邻目标卡' })).toBeVisible()
    const route = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? '')
    expect(route, 'R0b route 非空卫').not.toBe('')
    const ends2 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((p) => {
      const el = p as SVGPathElement
      const total = el.getTotalLength()
      const a = el.getPointAtLength(0)
      const b = el.getPointAtLength(total)
      return { fx: a.x, fy: a.y, lx: b.x, ly: b.y }
    })
    expect(Math.hypot(ends2.fx - ends.x1, ends2.fy - ends.y1), `R0b route=${route} 起端零跳动`).toBeLessThanOrEqual(0.5)
    expect(Math.hypot(ends2.lx - ends.x2, ends2.ly - ends.y2), `R0b route=${route} 末端零跳动`).toBeLessThanOrEqual(0.5)
    await finalizeSAndClose(win, app)
  })

  /**
   * R-零跳动③斜跨（[F-SLOTGRID-01 U2] 夹具迁移——原跨月+slot 错位对在网格
   * 时代 x 带分离恒触发 h-slip〔侧锚〕而预览=竖向主向 selectAnchor〔顶/底
   * 锚〕——两锚族互斥=INV-119 等价性前提〔主向与态族一致〕破坏；斜跨零跳动
   * 承诺面迁至同框跨行错列对：row0 col0→row1 col0〔φ=100 错位 100px——
   * dx<dy 竖向主向，x_s≠x_t→band 竖向定边 sideAnchor≡竖向主向
   * selectAnchor，无月标注封堵〔row1 无标注带〕→无散开〕）。
   */
  test('R-零跳动③斜跨（同框跨行错列——竖向主向 band 族）：预览端点=落边端点（两端 ≤0.5px）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-r0c-'))
    await seedFixture(
      userData,
      ['af-d-src', 'af-d-f1', 'af-d-f2', 'af-d-tgt'],
      ['斜跨源卡', '斜跨占位一', '斜跨占位二', '斜跨目标卡'],
      {
        nodes: [
          { paperId: 'af-d-src', title: '斜跨源卡', year: 2020, month: 5, slot: 1 },
          { paperId: 'af-d-f1', title: '斜跨占位一', year: 2020, month: 5, slot: 2 },
          { paperId: 'af-d-f2', title: '斜跨占位二', year: 2020, month: 5, slot: 3 },
          { paperId: 'af-d-tgt', title: '斜跨目标卡', year: 2020, month: 5, slot: 4 }
        ],
        edges: []
      }
    )
    const app = await launch(userData)
    await installTopicGate(app) // [§3.1 J] 写观测门（落边提交/旧通道零）
    const win = await app.firstWindow()
    await openLineage(win, '斜跨源卡')
    const ends = await dragPreviewEnds(win, '斜跨源卡', '斜跨目标卡')
    expect(Math.abs(ends.x1 - ends.fromAnchor.x), '预览起点 x=按下锚').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.y1 - ends.fromAnchor.y), '预览起点 y=按下锚').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.x2 - ends.toAnchor.x), '预览吸附端 x=命中锚').toBeLessThanOrEqual(0.5)
    expect(Math.abs(ends.y2 - ends.toAnchor.y), '预览吸附端 y=命中锚').toBeLessThanOrEqual(0.5)
    await win.mouse.up()
    await waitForPaths(win, 1)
    await expectEdgeDrawJ(app) // [§3.1 J] 真实落边提交恰一+committed+旧通道零
    // [§4.1 #1-3] 两卡实字不动（锚不动=预览/落边两端 ≤0.5px 同锚已断）
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: '斜跨源卡' })).toBeVisible()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: '斜跨目标卡' })).toBeVisible()
    const route = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((el) => (el as SVGPathElement).dataset.route ?? '')
    expect(route, 'R0c route 非空卫').not.toBe('')
    const ends2 = await win.locator('svg.tl-edges path.tl-edge').first().evaluate((p) => {
      const el = p as SVGPathElement
      const total = el.getTotalLength()
      const a = el.getPointAtLength(0)
      const b = el.getPointAtLength(total)
      return { fx: a.x, fy: a.y, lx: b.x, ly: b.y }
    })
    expect(Math.hypot(ends2.fx - ends.x1, ends2.fy - ends.y1), `R0c route=${route} 起端零跳动`).toBeLessThanOrEqual(0.5)
    expect(Math.hypot(ends2.lx - ends.x2, ends2.ly - ends.y2), `R0c route=${route} 末端零跳动`).toBeLessThanOrEqual(0.5)
    await finalizeSAndClose(win, app)
  })
})

test.describe('F-ANCHFIX-01 批 1c 占用协同（armed 12 锚全显+占用槽高亮）', () => {
  /**
   * R-占用协同：armed 态每卡 .card-anchor-dot 恰 12（INV-120 显示域=可吸附
   * 判定域）；解析全 path data-anchors→逐锚断言对应卡 dot[data-anchor-side]
   * [data-anchor-slot] 挂 data-occupied="1"；无锚 dot 不挂（占用集精确相等
   * ——多标/漏标即红）。占用标记单源=routeAll anchorMarks（EdgeOverlay
   * data-anchors 透出，blocked 边由无几何元数据节点保留）。SYNAPSE_SHOT_DIR 在场时落 armed/edit-hover 两态
   * 视觉存证截图（⑤b——CI 未设即跳过）。
   */
  test('1c 占用协同：armed 每卡 12 dot+data-anchors 逐锚占用标记+无锚不挂', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-1c-'))
    await seedFixture(userData, ['af-o1-a', 'af-o1-b'], ['占协甲', '占协乙'], {
      nodes: [
        { paperId: 'af-o1-a', title: '占协甲', year: 2020, month: 5, slot: 1 },
        { paperId: 'af-o1-b', title: '占协乙', year: 2020, month: 7, slot: 1 }
      ],
      edges: [{ from: 'af-o1-a', to: 'af-o1-b', label: '' }]
    })
    // [F-VISFB-66] 扩展：钉定锚预注册占用（§F——routeAll 阶段 0 pin→dot 高亮）
    const wsDb0 = join(userData, 'workspaces', 'default', 'synapse.db')
    const db0 = new Database(existsSync(wsDb0) ? wsDb0 : join(userData, 'synapse.db'))
    try {
      const r0 = db0
        .prepare(
          `UPDATE lineage_edges SET from_anchor = ?, to_anchor = ?
           WHERE id IN (
             SELECT e.id FROM lineage_edges e
             JOIN lineage_nodes fn ON fn.id = e.from_node
             JOIN lineage_nodes tn ON tn.id = e.to_node
             WHERE fn.paper_id = 'af-o1-a' AND tn.paper_id = 'af-o1-b'
           )`
        )
        .run(JSON.stringify({ side: 'bottom', slot: 1 }), JSON.stringify({ side: 'top', slot: 1 }))
      if (r0.changes !== 1) throw new Error(`1c 钉定直写 ${r0.changes} 行（期望 1）`)
    } finally {
      db0.close()
    }
    const app = await launch(userData)
    const win = await app.firstWindow()
    await openLineage(win, '占协甲')
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    // armed：每卡恰 12 dot 且可见（显示域=判定域）
    for (const title of ['占协甲', '占协乙']) {
      const card = win.locator('.tl-card', { hasText: title }).first()
      await expect(card.locator('.card-anchor-dot')).toHaveCount(12)
      await expect(card.locator('.card-anchor-dot[data-anchor-side="top"][data-anchor-slot="0"]')).toBeVisible()
      await expect(card.locator('.card-anchor-dot[data-anchor-side="right"][data-anchor-slot="2"]')).toBeVisible()
    }
    // 占用发布 settle（rAF 单写者→订阅重渲一拍余量）
    await expect
      .poll(async () => await win.evaluate(() => document.querySelectorAll('.card-anchor-dot[data-occupied="1"]').length), { timeout: 10_000 })
      .toBeGreaterThan(0)
    // in-page 取数：每卡占用标记清单（side 名→字母映射=data-anchors token 形）
    // +可见线/blocked 元数据节点的 data-anchors
    // blocked 边也须有一个无几何 data-anchors 节点；空集合不得进入后续映射。
    await expect(win.locator('svg.tl-edges [data-anchors]')).toHaveCount(1)
    const data = await win.evaluate(() => {
      const LETTER: Record<string, string> = { top: 't', bottom: 'b', left: 'l', right: 'r' }
      const cards = Array.from(document.querySelectorAll('.tl-card[data-node-id]')) as HTMLElement[]
      const occ: Record<string, string[]> = {}
      for (const c of cards) {
        occ[c.dataset.nodeId ?? ''] = Array.from(c.querySelectorAll('.card-anchor-dot[data-occupied="1"]')).map(
          (d) => `${LETTER[(d as HTMLElement).dataset.anchorSide ?? ''] ?? '?'}${(d as HTMLElement).dataset.anchorSlot}`
        )
      }
      const anchors = Array.from(document.querySelectorAll('svg.tl-edges [data-anchors]')).map((p) => (p as SVGElement).dataset.anchors ?? '')
      return { occ, anchors }
    })
    // 期望占用集=解析 data-anchors（token=cardId:side字母+slot——末冒号切分）
    const expected: Record<string, string[]> = {}
    for (const marks of data.anchors) {
      expect(marks, '1c data-anchors 非空卫（占用单源在场）').not.toBe('')
      for (const tok of marks.split(',')) {
        const i = tok.lastIndexOf(':')
        expect(i, `1c token 形卫（cardId:side+slot）：${tok}`).toBeGreaterThan(0)
        const nodeId = tok.slice(0, i)
        const mark = tok.slice(i + 1)
        ;(expected[nodeId] ??= []).push(mark)
      }
    }
    expect(Object.keys(expected).length, '1c 占用卡数=2（边两端卡）').toBe(2)
    for (const [nodeId, marks] of Object.entries(expected)) {
      const got = [...data.occ[nodeId] ?? []].sort()
      // 逐锚协同（data-anchors 每锚↔dot 占用标记）+无锚不挂（集精确相等）
      expect(got, `1c 卡 ${nodeId} 占用标记集=期望（逐锚协同+无锚不挂）`).toEqual([...marks].sort())
    }

    // ⑤b 视觉存证（env 门控——CI 未设即跳过）
    const shotDir = process.env.SYNAPSE_SHOT_DIR
    if (shotDir !== undefined && shotDir !== '') {
      await win.screenshot({ path: join(shotDir, 'b1c-shot-armed.png') })
    }
    // edit-hover 态存证：中点 4 锚（slot1——hover 通道 ½ 子集沿承）
    await win.getByTestId('lineage-tool-select').click()
    const cardA = win.locator('.tl-card', { hasText: '占协甲' }).first()
    const rb = await cardA.boundingBox()
    if (rb === null) throw new Error('1c hover 态卡不可见')
    await win.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2)
    await expect(cardA.locator('.card-anchor-dot[data-anchor-slot="1"]').first()).toBeVisible()
    if (shotDir !== undefined && shotDir !== '') {
      await win.screenshot({ path: join(shotDir, 'b1c-shot-hover.png') })
    }
    await app.close()
  })

  /**
   * [F-VISFB-66 §F 扩展+回炉 R14-①] 钉定注册占用直证（独立用例——基线 1c
   * 增强断言外迁：routeAll 阶段 0 pin→dot 避让可见性）。
   */
  test('1c 钉定注册占用直证：钉定锚 dot（b1/t1）恒挂 data-occupied（[F-VISFB-66] 扩展）', async () => {
    test.slow()
    const userData = await mkdtemp(join(tmpdir(), 'anchfix-1c-pin-'))
    await seedFixture(userData, ['af-o2-a', 'af-o2-b'], ['钉占甲', '钉占乙'], {
      nodes: [
        { paperId: 'af-o2-a', title: '钉占甲', year: 2020, month: 5, slot: 1 },
        { paperId: 'af-o2-b', title: '钉占乙', year: 2020, month: 7, slot: 1 }
      ],
      edges: [{ from: 'af-o2-a', to: 'af-o2-b', label: '' }]
    })
    const wsDb = join(userData, 'workspaces', 'default', 'synapse.db')
    const db = new Database(existsSync(wsDb) ? wsDb : join(userData, 'synapse.db'))
    try {
      const r0 = db
        .prepare(
          `UPDATE lineage_edges SET from_anchor = ?, to_anchor = ?
           WHERE id IN (
             SELECT e.id FROM lineage_edges e
             JOIN lineage_nodes fn ON fn.id = e.from_node
             JOIN lineage_nodes tn ON tn.id = e.to_node
             WHERE fn.paper_id = 'af-o2-a' AND tn.paper_id = 'af-o2-b'
           )`
        )
        .run(JSON.stringify({ side: 'bottom', slot: 1 }), JSON.stringify({ side: 'top', slot: 1 }))
      if (r0.changes !== 1) throw new Error(`钉定直写 ${r0.changes} 行（期望 1）`)
    } finally {
      db.close()
    }
    const app = await launch(userData)
    const win = await app.firstWindow()
    await openLineage(win, '钉占甲')
    await win.getByTestId('lineage-mode-edit').click()
    await win.getByTestId('lineage-tool-solid').click()
    await expect
      .poll(async () => await win.evaluate(() => document.querySelectorAll('.card-anchor-dot[data-occupied="1"]').length), { timeout: 10_000 })
      .toBeGreaterThan(0)
    const pinned = await win.evaluate(() => {
      const out: string[] = []
      for (const d of Array.from(document.querySelectorAll('.card-anchor-dot[data-occupied="1"]'))) {
        const el = d as HTMLElement
        if (el.dataset.anchorSide === 'bottom' && el.dataset.anchorSlot === '1') out.push('b1')
        if (el.dataset.anchorSide === 'top' && el.dataset.anchorSlot === '1') out.push('t1')
      }
      return out.sort()
    })
    expect(pinned, '钉定锚 dot 占用直证（b1/t1 双在场——阶段 0 pin）').toEqual(['b1', 't1'])
    await app.close()
  })
})
