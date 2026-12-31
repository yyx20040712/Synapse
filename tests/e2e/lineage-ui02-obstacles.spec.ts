// UI02 第 7 项（专项验收 3）
/**
 * [UI02 脉络图直接操作·专项验收 3] 让一条线穿过空槽，再将卡片放入该槽。
 * 需求：docs/design/2026-12-14_folder-workflow-requirements.md「专项验收 UI02」第 3 条与「按实际占槽寻路」。
 * 计划：docs/superpowers/plans/2026-12-14-folder-workflow.md「整体界面改造与专项验收」第 7 项。
 * 帮手 ./helpers/ui02-obstacles（定位、真实指针手势、路径取样与净空判定——零产品接口直调）。
 *
 * 场景：1024×768 窄窗。2020-05 首行甲、乙、丙；下方 2020-06、2020-07、2021-01、2021-03 各一张卡。
 * - 穿槽手调线（乙→甲，钉定锚）：从乙底下到首行之下，向右下穿过丙将要落入的第二行中槽，再从甲乙间隙回到甲。
 * - 无关手调线（甲→辛，钉定锚）：从两张卡上方、月标之下越过，落槽前后都碰不到任何东西。
 * - 跨月线（甲→七月卡）：两端连线穿过中间的六月卡。跨年线（七月卡→次年三月卡）：两端连线穿过中间的次年一月卡。
 *   两条都是自动走线；「两端连线穿实卡」不随文字宽度变化，用来说明只看端点不够。
 * 两条手调线按 lineage-anchor-pinned 同型置受控初态：先在真窗量矩形并预检几何，关窗后写本用例的临时库，重开冷读。
 *
 * 核对：丙实拖到原框底下拉带的新行中格并松手后——
 * - 穿槽线绕开丙、两端不动，仍是手调；库内折点已改、钉定锚不变。
 * - 无关线的库内折点、锚和显示路径逐字不变。
 * - 下方月份整体下移一个行节距后，跨月、跨年线避开实卡、月标和年份文字。
 * - 撤销与重做同时恢复卡位、折点和显示路径；定稿后关窗重开读回一致。
 * 净空一律取可见 SVG path 的实际取样，不以条数或端点代替。
 *
 * 同一条线内未被压折点的保留、无法局部修复时转自动、原有非法折点仍 blocked，见单测
 * tests/unit/renderer/lineage-ui02-via.test.ts 与 lineage-anchor-pinned.spec，本件不重复。
 */
import { expect, test, type Page } from '@playwright/test'
import { launch, liveDbScript } from './e2e-env'
import { nodeG, settleFrames } from './helpers/lineage-b5-fixtures'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { expectCommitted } from './helpers/lineage-ui02'
import { installTopicGate } from './helpers/topic-submit-gate'
import {
  CARD_H,
  CARD_W,
  CLEARANCE,
  LINE,
  PHASE_ODD,
  PITCH_X,
  PITCH_Y,
  chordHits,
  dropIntoSecondRowMiddle,
  ends,
  expectClear,
  expectRoutes,
  firstHit,
  inRect,
  near,
  obstacleDir,
  obstaclesOf,
  openObstacles,
  ownObstacles,
  paper,
  pathOf,
  readScene,
  samplePaths,
  shot,
  viewOf,
  waitClearEdge,
  type Anchor,
  type EdgePath,
  type Obstacle,
  type Pt,
  type Rect,
  type SceneGeo
} from './helpers/ui02-obstacles'

const JIA = paper('jia')
const YI = paper('yi')
const BING = paper('bing')
/** 首月四张卡；下方四个月的各一张卡 */
const XIN = paper('xin')
const MONTH = [JIA, YI, BING, XIN]
const LOWER = [paper('ding'), paper('wu'), paper('geng'), paper('ji')]
/** 各卡相对甲左上角的落位 [dx, dy]（px，取整） */
const FIRST_ROW = [[0, 0], [PITCH_X, 0], [2 * PITCH_X, 0], [3 * PITCH_X, 0]]
/** 甲、乙留在首行，第二行左槽留空，丙在第二行中槽 */
const SECOND_ROW_MIDDLE = [[0, 0], [PITCH_X, 0], [PHASE_ODD + PITCH_X, PITCH_Y], [3 * PITCH_X, 0]]

// ── 落位与活库回读 ──

interface EdgeRow {
  id: string
  label: string
  via: Pt[] | null
  fromAnchor: Anchor | null
  toAnchor: Anchor | null
}
interface NodeRow {
  title: string
  slot: number | null
  slotWidth: number | null
}

const parseJson = (raw: unknown): unknown => (raw === null || raw === undefined ? null : (JSON.parse(String(raw)) as unknown))

/** 全部边行（折点与锚按 JSON 解析，NULL 即 null） */
async function edgeRows(dir: string): Promise<EdgeRow[]> {
  type Row = { id: string; label: string; via: string | null; from_anchor: string | null; to_anchor: string | null }
  const rows = (await liveDbScript(
    dir,
    'all',
    'SELECT id, label, via, from_anchor, to_anchor FROM lineage_edges ORDER BY created_at, rowid'
  )) as Row[]
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    via: parseJson(r.via) as Pt[] | null,
    fromAnchor: parseJson(r.from_anchor) as Anchor | null,
    toAnchor: parseJson(r.to_anchor) as Anchor | null
  }))
}

function edgeRow(rows: readonly EdgeRow[], label: string): EdgeRow {
  const row = rows.find((r) => r.label === label)
  if (row === undefined) throw new Error(`库内没有线「${label}」`)
  return row
}

/** 指定题名的节点行，按 slot 排序 */
async function nodeRows(dir: string, titles: readonly string[]): Promise<NodeRow[]> {
  type Row = { title: string; slot: number | null; slot_width: number | null }
  const rows = (await liveDbScript(
    dir,
    'all',
    'SELECT title, slot, slot_width FROM lineage_nodes WHERE title IN (?, ?, ?, ?) ORDER BY slot, title',
    [...titles]
  )) as Row[]
  return rows.map((r) => ({ title: r.title, slot: r.slot, slotWidth: r.slot_width }))
}

const slotsOf = (rows: readonly NodeRow[]): Array<[string, number | null]> => rows.map((r) => [r.title, r.slot])

// ── 受控初态：两条手调线的折点与钉定锚（全部由量到的矩形派生） ──

interface ManualSpec {
  via: Pt[]
  from: Anchor
  to: Anchor
}
interface ManualPlan {
  cross: ManualSpec
  safe: ManualSpec
  /** 丙将落入的空槽：相对甲左上 (错位相位+节距, 节距)，即第二行中格 */
  cell: Rect
}

/** 钉定锚的几何点（¼/½/¾——与路由层 anchorPoint 同式） */
function anchorOf(rect: Rect, a: Anchor): Pt {
  const f = [0.25, 0.5, 0.75][a.slot] ?? 0.5
  if (a.side === 'top') return { x: rect.x + rect.w * f, y: rect.y }
  if (a.side === 'bottom') return { x: rect.x + rect.w * f, y: rect.y + rect.h }
  if (a.side === 'left') return { x: rect.x, y: rect.y + rect.h * f }
  return { x: rect.x + rect.w, y: rect.y + rect.h * f }
}

/** 手调线的折线骨架：起点锚、各折点、终点锚（与路由层 manual 分支同构——只用于预检） */
function skeleton(spec: ManualSpec, from: Rect | undefined, to: Rect | undefined): Pt[] {
  if (from === undefined || to === undefined) throw new Error('手调线两端卡不在场')
  return [anchorOf(from, spec.from), ...spec.via, anchorOf(to, spec.to)]
}

/** 折线按弧长每 1px 取一点（与 path 取样同口径） */
function densify(pts: readonly Pt[]): Pt[] {
  const out: Pt[] = []
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)))
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  const last = pts[pts.length - 1]
  if (last !== undefined) out.push(last)
  return out
}

/** 穿槽线：乙底右段下到首行之下 54（空槽上缘之上 18），右行到空槽中线，下探入空槽 16，左行到甲乙间隙中线，上行到甲右侧 ¾ 高度。
 *  无关线：甲、辛顶 ¼ 上翻到月标膨胀下缘与卡膨胀上缘之间的带。 */
function planManual(scene: SceneGeo): ManualPlan {
  const a = scene.cards[JIA]
  const b = scene.cards[YI]
  const fourth = scene.cards[XIN]
  if (a === undefined || b === undefined || fourth === undefined) throw new Error('未见甲、乙卡')
  if (Math.abs(a.w - CARD_W) > 1 || Math.abs(a.h - CARD_H) > 1) {
    throw new Error(`夹具前提失守：卡不是 ${String(CARD_W)}×${String(CARD_H)}（实测 ${String(a.w)}×${String(a.h)}）`)
  }
  const tag5 = scene.tags.find((t) => t.frame === '2020|5')?.rect
  if (tag5 === undefined) throw new Error('未见 2020-05 月标')
  const cell = { x: a.x + PHASE_ODD + PITCH_X, y: a.y + PITCH_Y, w: CARD_W, h: CARD_H }
  const laneY = a.y + a.h + 54
  // 月标膨胀下缘与卡膨胀上缘之间的带的中线，再向下 3px 给圆角留余量；同时至少高出卡顶 8px
  const topY = Math.min((tag5.y + tag5.h + a.y) / 2 + 3, a.y - 8)
  return {
    cell,
    cross: {
      from: { side: 'bottom', slot: 2 },
      to: { side: 'right', slot: 2 },
      via: [
        { x: b.x + b.w * 0.75, y: laneY },
        { x: cell.x + CARD_W / 2, y: laneY },
        { x: cell.x + CARD_W / 2, y: cell.y + 16 },
        { x: (a.x + a.w + b.x) / 2, y: cell.y + 16 },
        { x: (a.x + a.w + b.x) / 2, y: a.y + a.h * 0.75 }
      ]
    },
    safe: {
      from: { side: 'top', slot: 0 },
      to: { side: 'top', slot: 0 },
      via: [
        { x: a.x + a.w * 0.25, y: topY },
        { x: fourth.x + fourth.w * 0.25, y: topY }
      ]
    }
  }
}

/** 受控初态预检（都用实测矩形）：落槽前两条手调线净空（第三方障碍，以及首末 10px 桩区之外不穿回本端卡），
 *  且穿槽线确实经过空槽；丙放进空槽后穿槽线原路必被压住、无关线仍净空。失守即抛错——夹具问题不计为产品红。 */
function checkPlan(plan: ManualPlan, scene: SceneGeo): void {
  const ownOf = (key: 'cross' | 'safe'): readonly [string, string] => ends(key)
  const skel = (key: 'cross' | 'safe'): Pt[] => densify(skeleton(plan[key], scene.cards[ownOf(key)[0]], scene.cards[ownOf(key)[1]]))
  const others = (key: 'cross' | 'safe'): Obstacle[] => obstaclesOf(scene, new Set(ownOf(key)))
  const beyondStub = (pts: readonly Pt[]): Pt[] => pts.slice(10, Math.max(10, pts.length - 10))
  const landed = { name: '丙落槽后', rect: plan.cell }
  for (const key of ['cross', 'safe'] as const) {
    const hit =
      firstHit(skel(key), others(key), CLEARANCE) ??
      firstHit(beyondStub(skel(key)), ownObstacles(scene, ownOf(key)), CLEARANCE) ??
      null
    if (hit !== null) throw new Error(`夹具前提失守：${LINE[key]}落槽前已碰障——${hit}`)
  }
  if (firstHit(skel('cross'), [{ name: '空槽', rect: plan.cell }], 0) === null) throw new Error('夹具前提失守：穿槽手调线没有经过丙的空槽')
  if (firstHit(skel('cross'), [...others('cross'), landed], CLEARANCE) === null) {
    throw new Error('夹具前提失守：丙落槽后穿槽手调线原路仍净空，场景没有判别力')
  }
  const safeAfter = firstHit(skel('safe'), [...others('safe'), landed], CLEARANCE)
  if (safeAfter !== null) throw new Error(`夹具前提失守：丙落槽后无关手调线会被压住——${safeAfter}`)
}

/** 应用关闭后把两条手调线的折点与钉定锚写进本用例的临时库（按线名定位，恰改一行） */
async function writeManualLines(dir: string, plan: ManualPlan): Promise<void> {
  for (const [key, spec] of [
    ['cross', plan.cross],
    ['safe', plan.safe]
  ] as const) {
    const res = await liveDbScript(dir, 'run', 'UPDATE lineage_edges SET via = ?, from_anchor = ?, to_anchor = ? WHERE label = ?', [
      JSON.stringify(spec.via),
      JSON.stringify(spec.from),
      JSON.stringify(spec.to),
      LINE[key]
    ])
    expect(res, `${LINE[key]}：折点与锚写入`).toMatchObject({ changes: 1 })
  }
}

/** 相位一：开窗量真窗矩形，预检受控初态的几何（此时四条线都还是自动走线），关窗后返回 */
async function measurePlan(dir: string): Promise<ManualPlan> {
  const app = await launch(dir)
  try {
    const scene = await readScene(await openObstacles(app))
    const plan = planManual(scene)
    checkPlan(plan, scene)
    return plan
  } finally {
    await app.close()
  }
}

test('UI02-线1 空槽穿线后放卡：穿槽手调线绕开新卡且两端不动，同月无关手调线不变；下方月份下移后跨月跨年线避开实卡与年月文字；撤重与定稿重开同时恢复卡位、折点和显示路径', async () => {
  test.slow()
  const dir = await obstacleDir()
  const seeded = await edgeRows(dir)
  const idOf = (key: keyof typeof LINE): string => edgeRow(seeded, LINE[key]).id
  const ids = { cross: idOf('cross'), safe: idOf('safe'), month: idOf('month'), year: idOf('year') }
  const CROSS_OWN = ends('cross')
  const SAFE_OWN = ends('safe')
  const ROUTES = [`${ids.cross}:manual-override`, `${ids.safe}:manual-override`, `${ids.month}:grid`, `${ids.year}:grid`]
  /** 各卡相对甲左上角的落位 [dx, dy]（px，取整）；甲不在场时为空数组，交给轮询重试 */
  const layoutOf = async (win: Page, titles: readonly string[]): Promise<number[][]> => {
    const cards = (await readScene(win)).cards
    const a = cards[JIA]
    if (a === undefined) return []
    return titles.map((title) => {
      const r = cards[title]
      return r === undefined ? [Number.NaN, Number.NaN] : [Math.round(r.x - a.x), Math.round(r.y - a.y)]
    })
  }

  /** 等首月四卡相对甲的落位等于 expected（[dx, dy] 列表）；甲不在场或仍在飞行时读数不符即重试 */
  const expectLayout = async (win: Page, expected: number[][], label: string): Promise<void> => {
    await expect.poll(() => layoutOf(win, MONTH), { timeout: 10_000, message: label }).toEqual(expected)
  }

  const plan = await measurePlan(dir)

  // 相位二：应用已关，把两条手调线的折点与钉定锚写进本用例的临时库
  await writeManualLines(dir, plan)

  // 相位三：重开冷读
  let app = await launch(dir)
  let win: Page
  try {
    await installTopicGate(app)
    win = await openObstacles(app)
    const paths = await expectRoutes(win, ROUTES)
    const scene = await readScene(win)
    checkPlan(plan, scene) // 重开后几何与相位一相同
    await expectLayout(win, FIRST_ROW, '落槽前：首行四卡')
    const gridInitial = await nodeRows(dir, MONTH)
    const rowsInitial = await edgeRows(dir)
    const crossRow0 = edgeRow(rowsInitial, LINE.cross)
    expect([crossRow0.via, crossRow0.fromAnchor, crossRow0.toAnchor], '库内读回受控初态').toEqual([plan.cross.via, plan.cross.from, plan.cross.to])

    // 落槽前：两条手调线可见、两端在钉定锚上、净空；穿槽线的实际取样确实经过丙的空槽
    const cross0 = pathOf(paths, ids.cross)
    const safe0 = pathOf(paths, ids.safe)
    expectClear(viewOf(cross0, scene, CROSS_OWN), '落槽前的穿槽手调线')
    expectClear(viewOf(safe0, scene, SAFE_OWN), '落槽前的无关手调线')
    const onAnchors = (path: EdgePath, own: readonly [string, string], spec: ManualSpec): boolean => {
      const start = scene.cards[own[0]]
      const end = scene.cards[own[1]]
      return (
        start !== undefined &&
        end !== undefined &&
        near(path.pts[0], anchorOf(start, spec.from)) &&
        near(path.pts[path.pts.length - 1], anchorOf(end, spec.to))
      )
    }
    expect(onAnchors(cross0, CROSS_OWN, plan.cross), '穿槽线两端落在钉定锚上').toBe(true)
    expect(onAnchors(safe0, SAFE_OWN, plan.safe), '无关线两端落在钉定锚上').toBe(true)
    expect(firstHit(cross0.pts, [{ name: '空槽', rect: plan.cell }], 0), '落槽前穿槽线的实际路径经过丙的空槽').not.toBeNull()

    // 跨月、跨年：两端连线穿过中间的实卡（只看端点不够），实际路径避开实卡、月标和年份文字
    const checkAuto = (path: EdgePath, own: readonly [string, string], mustHit: string, label: string): void => {
      const hits = chordHits(path, scene, own)
      expect(hits.length, `${label}：两端直线连接碰到障碍`).toBeGreaterThan(0)
      expect(hits.some((h) => h.includes(mustHit)), `${label}：两端直线连接碰到${mustHit}（实际碰到：${hits.join('、')}）`).toBe(true)
      expectClear(viewOf(path, scene, own), label)
      const last = path.pts[path.pts.length - 1]
      expect([inRect(path.pts[0], scene.cards[own[0]]), inRect(last, scene.cards[own[1]])], `${label}：线端在两端卡上`).toEqual([true, true])
    }
    checkAuto(pathOf(paths, ids.month), ends('month'), `卡「${paper('ding')}」`, '落槽前的跨月线')
    checkAuto(pathOf(paths, ids.year), ends('year'), `卡「${paper('geng')}」`, '落槽前的跨年线')
    const frameHeight0 = scene.frames['2020|5']?.h ?? 0
    const lower0 = await layoutOf(win, LOWER)
    await shot(win, 'initial')

    // 实拖丙：到原框底下拉带，月框扩出一行，移到新行中格松手
    await dropIntoSecondRowMiddle(win, BING, JIA, () => shot(win, 'dragging'))
    await expectCommitted(app, 'slot-reroute', 1)

    // 落槽后：穿槽线可见、仍是手调、绕开丙；两端不动
    const landed = await waitClearEdge(win, ids.cross, CROSS_OWN, 'manual-override', '落槽后的穿槽手调线')
    const cross1 = landed.path
    if (cross1 === null) throw new Error('落槽后的穿槽手调线未渲染')
    await expectLayout(win, SECOND_ROW_MIDDLE, '落槽后：甲乙在首行，丙在第二行中槽，左槽留空')
    expect(Math.round((landed.scene.frames['2020|5']?.h ?? 0) - frameHeight0), '月框向下扩出一个行节距').toBe(PITCH_Y)
    const lower1 = await layoutOf(win, LOWER)
    expect(
      lower1.map((p, i) => (p[1] ?? Number.NaN) - (lower0[i]?.[1] ?? Number.NaN)),
      '下方月份整体下移一个行节距'
    ).toEqual(LOWER.map(() => PITCH_Y))
    expect(
      [near(cross1.pts[0], cross0.pts[0]), near(cross1.pts[cross1.pts.length - 1], cross0.pts[cross0.pts.length - 1])],
      '穿槽线两端未动'
    ).toEqual([true, true])
    expect(cross1.d, '穿槽线的路径已绕开丙').not.toBe(cross0.d)

    // 无关线：显示路径逐字不变
    const safeLanded = await waitClearEdge(win, ids.safe, SAFE_OWN, 'manual-override', '落槽后的无关手调线')
    expect(safeLanded.path?.d, '同月无关手调线的显示路径不变').toBe(safe0.d)

    // 跨月、跨年：下方月份位移后线端跟随两端卡，仍避开实卡、月标和年份文字
    for (const [edgeId, own, label] of [
      [ids.month, ends('month'), '落槽后的跨月线'],
      [ids.year, ends('year'), '落槽后的跨年线']
    ] as const) {
      const view = await waitClearEdge(win, edgeId, own, 'grid', label)
      const path = view.path
      if (path === null) throw new Error(`${label}未渲染`)
      const last = path.pts[path.pts.length - 1]
      expect([inRect(path.pts[0], view.scene.cards[own[0]]), inRect(last, view.scene.cards[own[1]])], `${label}：线端跟随两端卡`).toEqual([true, true])
    }

    // 库内：折点与槽位同批写入；无关线与自动线原值保留
    const rows1 = await edgeRows(dir)
    const crossRow1 = edgeRow(rows1, LINE.cross)
    expect(crossRow1.via, '落槽后穿槽线仍是手调（折点非空）').not.toBeNull()
    expect(crossRow1.via, '受新卡影响的折点随落槽一同写入').not.toEqual(plan.cross.via)
    expect([crossRow1.fromAnchor, crossRow1.toAnchor], '钉定锚不迁移').toEqual([plan.cross.from, plan.cross.to])
    const safeRow1 = edgeRow(rows1, LINE.safe)
    expect([safeRow1.via, safeRow1.fromAnchor, safeRow1.toAnchor], '同月无关手调线的折点与锚原值保留').toEqual([
      plan.safe.via,
      plan.safe.from,
      plan.safe.to
    ])
    const autoRows = (rows: readonly EdgeRow[]): EdgeRow[] => rows.filter((r) => r.label === LINE.month || r.label === LINE.year)
    expect(autoRows(rows1), '自动线不带折点，不被改写').toEqual(autoRows(rowsInitial))
    const grid1 = await nodeRows(dir, MONTH)
    expect(slotsOf(grid1), '库内槽位：甲、乙在首行，丙在第二行中格').toEqual([
      [JIA, 0],
      [YI, 1],
      [XIN, 3],
      [BING, 5]
    ])
    const widths = new Set(grid1.map((n) => n.slotWidth))
    expect([...widths], '同月四卡共同冻结 4/3 容量').toEqual([728])
    await shot(win, 'landed')

    // 跨年线全貌：把七月卡滚到画布顶部，让 2020-07 到 2021-03 的一段进入视口
    await nodeG(win, paper('wu')).evaluate((el) => el.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' }))
    await settleFrames(win)
    await shot(win, 'crossyear')

    // 撤销：卡位、折点与显示路径一起回到落槽前
    const undo = win.getByTestId('lineage-undo')
    const redo = win.getByTestId('lineage-redo')
    const dOf = async (edgeId: string): Promise<string> => ((await samplePaths(win)).find((p) => p.edgeId === edgeId)?.d ?? '')
    await expect(undo).toBeEnabled()
    await undo.click()
    await expectCommitted(app, 'undo', 1)
    await expect.poll(() => dOf(ids.cross), { timeout: 10_000, message: '撤销：穿槽线显示路径回到落槽前' }).toBe(cross0.d)
    await expectLayout(win, FIRST_ROW, '撤销：首行四卡复位')
    expect(await edgeRows(dir), '撤销：全部边行回到落槽前').toEqual(rowsInitial)
    expect(await nodeRows(dir, MONTH), '撤销：槽位回到落槽前').toEqual(gridInitial)

    // 重做：卡位、折点与显示路径一起回到落槽后
    await expect(redo).toBeEnabled()
    await redo.click()
    await expectCommitted(app, 'redo', 1)
    await expect.poll(() => dOf(ids.cross), { timeout: 10_000, message: '重做：穿槽线显示路径回到落槽后' }).toBe(cross1.d)
    await expectLayout(win, SECOND_ROW_MIDDLE, '重做：丙回到第二行中槽')
    expect(await edgeRows(dir), '重做：全部边行回到落槽后').toEqual(rows1)
    expect(await nodeRows(dir, MONTH), '重做：槽位回到落槽后').toEqual(grid1)

    // 定稿后关窗重开：卡位、折点与显示路径读回一致
    await finalizeTopicS(win, app)
    expect(await edgeRows(dir), '定稿不改正文').toEqual(rows1)
    await app.close()
    app = await launch(dir)
    win = await openObstacles(app)
    const reopened = await expectRoutes(win, ROUTES)
    const sceneR = await readScene(win)
    await expectLayout(win, SECOND_ROW_MIDDLE, '重开：手动排布读回')
    expect(pathOf(reopened, ids.cross).d, '重开：穿槽线显示路径与落槽后一致').toBe(cross1.d)
    expect(pathOf(reopened, ids.safe).d, '重开：无关线显示路径不变').toBe(safe0.d)
    for (const [edgeId, own, label] of [
      [ids.cross, CROSS_OWN, '重开后的穿槽手调线'],
      [ids.safe, SAFE_OWN, '重开后的无关手调线'],
      [ids.month, ends('month'), '重开后的跨月线'],
      [ids.year, ends('year'), '重开后的跨年线']
    ] as const) {
      expectClear(viewOf(pathOf(reopened, edgeId), sceneR, own), label)
    }
    expect(await edgeRows(dir), '重开：边行与定稿时一致').toEqual(rows1)
    expect(await nodeRows(dir, MONTH), '重开：槽位读回').toEqual(grid1)
    await shot(win, 'reopened')
  } finally {
    await app.close()
  }
})
