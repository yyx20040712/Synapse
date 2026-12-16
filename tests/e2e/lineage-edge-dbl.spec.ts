// [F-EDGEDBL-01] lineage-edge-dbl —— 真实双击加点持久化（P2-D1/P2-D2）。
//
// [W12-E3 02a D5 分锁落格（主控已批）] 受控换靶不可达已实测定格（探针归档
// $W/e3/02a/logs/pw-edge-dbl-probe-r1.log）：回执时延 ~115ms＞双击识别窗
// （gap=205ms 处 detail=1、无 dblclick 事件），自然两拍（tap2 +3.6ms）
// detail=2 落 tl-edge-hit 且恰一笔 edge-via 提交——「自然两拍不重复」层
// 在本件落锁；「换靶凭据 adopt」层（lineage-edge-hit-double 真门链）由
// unit 契约承载（V 腿 v-gate-r1.log 11 件 99 例含本契约绿）。
//
// 修法真相源=src/renderer/features/lineage/use-edge-hit-gestures.ts 头注；
// 旧缺陷（仓外 20261207-p2/edge-dbl/ 两拍真窗探针）=已选自动线首拍零位移
// 物化一个 via 后，第二拍原生 mousedown/click/dblclick（detail=2）换靶落
// 新增顶点方柄，path 旧双击分派不在冒泡路径=漏消费。
// 断言面：文档级记录器核首按来源与第二拍真实目标/事件（恰一次原生
// dblclick）、恰原边恰一点、一步 undo 回初态+redo、按边 id 参数化 SELECT
// via 解析精确坐标、reload 再选同点与两端卡真标题。最终 DB/个数单独不足
// ——配套 D1 单测（tests/unit/renderer/lineage-edge-hit-double.test.tsx）
// 与因果变异（删除 svg 分派→D1/D2 红）共同承载。
import { test, expect, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph, seedPaperRow } from './e2e-env'
import { expectSegmentAt, readRoutePts } from './helpers/lineage-edge-geometry'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { DEFAULT_LEGACY_CHANNELS, installTopicGate, topicGateTrace, type TopicGateEvent } from './helpers/topic-submit-gate'

/** [§3.1 J] 边写核账（#13/#14 共用）：op 结果恰 n 笔且逐笔 committed、旧通道零到达 */
async function expectEdgeViaJ(app: Awaited<ReturnType<typeof launch>>, op: string, n: number): Promise<TopicGateEvent[]> {
  await expect
    .poll(async () => (await topicGateTrace(app)).filter((e) => e.op === op && e.where === 'result').length, { timeout: 10_000 })
    .toBe(n)
  const trace = await topicGateTrace(app)
  const results = trace.filter((e) => e.op === op && e.where === 'result')
  for (const e of results) expect(e.status, `${op} 真实终态 committed`).toBe('committed')
  const legacyNames = DEFAULT_LEGACY_CHANNELS as readonly string[]
  expect(trace.filter((e) => e.where === 'receive' && legacyNames.includes(e.ch)), '旧通道零到达').toHaveLength(0)
  return results
}

const NODES = [
  { paperId: 'e2e-lg-root', title: '脉络根文献', year: 2020 },
  { paperId: 'e2e-lg-a', title: '脉络甲文献', year: 2020 },
  { paperId: 'e2e-lg-b', title: '脉络乙文献', year: 2020 }
] as const

interface DomRec {
  k: string
  detail: number
  target: string
}

/** 文档级捕获记录器：mousedown/click/dblclick 序列（detail+target 归属） */
async function installDocRecorder(win: Page): Promise<void> {
  await win.evaluate(() => {
    const w = window as unknown as { __dblRec: DomRec[] }
    w.__dblRec = []
    const desc = (t: EventTarget | null): string =>
      t instanceof Element ? t.getAttribute('data-testid') ?? t.getAttribute('class') ?? t.tagName : String(t)
    for (const k of ['mousedown', 'click', 'dblclick']) {
      document.addEventListener(
        k,
        (e) => {
          const me = e as MouseEvent
          w.__dblRec.push({ k: 'dom:' + e.type, detail: me.detail ?? 0, target: desc(e.target) })
        },
        true
      )
    }
  })
}
const dumpRec = (win: Page): Promise<DomRec[]> =>
  win.evaluate(() => (window as unknown as { __dblRec: DomRec[] }).__dblRec)

async function seed(userData: string): Promise<void> {
  await bootstrapMigrations(userData)
  for (const p of NODES) {
    const sha = createHash('sha256').update(`p2-dbl-${p.paperId}`).digest('hex')
    await seedPaperRow(userData, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, p.title, p.paperId, { year: p.year })
  }
  await seedLineageGraph(userData, {
    nodes: NODES.map((p) => ({ ...p })),
    edges: [
      { from: 'e2e-lg-root', to: 'e2e-lg-a', label: '' },
      { from: 'e2e-lg-root', to: 'e2e-lg-b', label: '' }
    ]
  })
}

const cardNode = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

/** 进入脉络页编辑态（不选线） */
async function openLineage(win: Page): Promise<void> {
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(cardNode(win, '脉络根文献')).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('lineage-mode-edit').click()
  await win.getByTestId('lineage-tool-select').click()
}

/** 首次进入：选中第一条命中线（root→a——探针同径：段身中心可命中；W3 无 force=归属实证在先） */
async function openAndSelect(win: Page): Promise<{ edgeId: string }> {
  await openLineage(win)
  const hit = win.locator('.tl-edge-hit').nth(0)
  await hit.scrollIntoViewIfNeeded()
  const edgeId = await hit.evaluate((el) => (el as SVGPathElement).getAttribute('data-edge-id') ?? '')
  expect(edgeId, '命中线 data-edge-id 非空守卫').not.toBe('')
  const hb = (await hit.boundingBox())!
  await expectSegmentAt(win, hb.x + hb.width * 0.5, hb.y + hb.height / 2, edgeId)
  await win.mouse.click(hb.x + hb.width * 0.5, hb.y + hb.height / 2)
  await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
  return { edgeId }
}

/** 按 data-edge-id 选中该线（物化后 manual 边排 DOM 末位——nth(0) 会换成另
 *  一条自动边；atFrac=0.25 取锚端侧段身点避开顶点柄占位的中点） */
async function selectEdgeById(win: Page, edgeId: string, atFrac: number): Promise<void> {
  const hit = win.locator(`.tl-edge-hit[data-edge-id="${edgeId}"]`)
  await hit.scrollIntoViewIfNeeded()
  const hb = (await hit.boundingBox())!
  const px = hb.x + hb.width * atFrac
  const py = hb.y + hb.height / 2
  await expectSegmentAt(win, px, py, edgeId)
  await win.mouse.click(px, py)
  await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
}

/** 按边 id 真库回读 via（参数化 SELECT——JSON 解析为点列） */
async function readVia(userData: string, edgeId: string): Promise<Array<{ x: number; y: number }>> {
  const row = (await liveDbScript(userData, 'get', 'SELECT via FROM lineage_edges WHERE id = ?', [edgeId])) as {
    via: string | null
  }
  if (row.via === null || row.via === '') return []
  const parsed: unknown = JSON.parse(row.via)
  return Array.isArray(parsed) ? (parsed as Array<{ x: number; y: number }>) : []
}

test('P2-D1 已选自动线中点双击只物化一个点，冷读保留', async () => {
  test.slow()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-p2-dbl-d1-'))
  await seed(userData)
  const app = await launch(userData)
  await installTopicGate(app) // [#13 D5 分锁] 自然两拍恰一笔核账
  const win = await app.firstWindow()
  try {
    const { edgeId } = await openAndSelect(win)
    const hit = win.locator('.tl-edge-hit').nth(0)
    const hb = (await hit.boundingBox())!
    await installDocRecorder(win)
    // 原生两拍（Playwright dblclick=CDP 第二拍 clickCount=2——两拍均落命中层
    // 线身：回执时延（~115ms 实测）＞双击识别窗，第二拍先于回执/柄到达——
    // [D5 分锁·探针实测] pw-edge-dbl-probe-r1.log）
    await expectSegmentAt(win, hb.x + hb.width * 0.5, hb.y + hb.height / 2, edgeId)
    await win.mouse.dblclick(hb.x + hb.width * 0.5, hb.y + hb.height / 2)
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1, { timeout: 5_000 })
    // 因果面（自然两拍实况——探针同型事实）：首按来源=命中层线身 detail=1，
    // 第二拍 detail=2 真实 target=命中层线身（受控换靶不可达——柄未及到达），
    // 恰一次原生 dblclick
    const recs = await dumpRec(win)
    const downs = recs.filter((r) => r.k === 'dom:mousedown')
    expect(downs.length).toBeGreaterThanOrEqual(2)
    expect(downs[0]!.target).toContain('tl-edge-hit')
    expect(downs[0]!.detail).toBe(1)
    const lastDown = downs[downs.length - 1]!
    expect(lastDown.detail).toBe(2)
    expect(lastDown.target).toContain('tl-edge-hit')
    const dbls = recs.filter((r) => r.k === 'dom:dblclick')
    expect(dbls).toHaveLength(1)
    expect(dbls[0]!.target).toContain('tl-edge-hit')
    // [#13 D5 分锁] 自然两拍恰一笔 edge-via 提交（不重复写）＋旧通道零
    await expectEdgeViaJ(app, 'edge-via', 1)
    // 恰一点+一步撤销回初态+redo
    await win.getByTestId('lineage-undo').click()
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(0, { timeout: 5_000 })
    await win.getByTestId('lineage-redo').click()
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1, { timeout: 5_000 })
    // 显式定稿 S（封口后不产生重放提交——提交量仍恰一笔）
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 15_000 })
    await finalizeTopicS(win)
    await expectEdgeViaJ(app, 'edge-via', 1)
    const via = await readVia(userData, edgeId)
    expect(via, '真库 via 恰一点').toHaveLength(1)
    expect(Number.isFinite(via[0]!.x) && Number.isFinite(via[0]!.y)).toBe(true)
    // [P2 返工 W3] 新点=提交门算得的格点值（单源车道表）：物化点落在该边路线所在车道
    // 上——via.y 与 route d 车道 y 全等、x 在锚段内（D1 中点物化与直路共线，d 无弯顶点
    // 可查——route-diag 探针实测；车道值随缩放布局可为小数，非整数锁）
    const routePts = await readRoutePts(win, edgeId)
    const anchorA = routePts[0]!
    const anchorB = routePts[routePts.length - 1]!
    expect(routePts.length).toBeGreaterThanOrEqual(2)
    expect(via[0]!.y, '物化点 y=路线车道精确值').toBe(anchorA[1])
    expect(via[0]!.x, '物化点 x 在锚段内').toBeGreaterThan(Math.min(anchorA[0], anchorB[0]))
    expect(via[0]!.x, '物化点 x 在锚段内').toBeLessThan(Math.max(anchorA[0], anchorB[0]))
    // 冷读：reload 再选见同点（真库恒等）+两端卡真标题（物化后 manual 边按
    // id 定位；quarter 点避开顶点柄占位的中点）
    await win.reload()
    await openLineage(win)
    await selectEdgeById(win, edgeId, 0.25)
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1, { timeout: 5_000 })
    expect(await readVia(userData, edgeId)).toEqual(via)
    await expect(cardNode(win, '脉络根文献')).toBeVisible()
    await expect(cardNode(win, '脉络甲文献')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('P2-D2 已有 via 的另一条合法段单击不变、真实双击恰增一点', async () => {
  test.slow()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-p2-dbl-d2-'))
  await seed(userData)
  const app = await launch(userData)
  await installTopicGate(app) // [#14] 各段写核账
  const win = await app.firstWindow()
  try {
    const { edgeId } = await openAndSelect(win)
    // 前置：正向 UI 物化一点（中点双击=恰一点——不手写路由；无 force=归属实证在先）
    const hit = win.locator('.tl-edge-hit').nth(0)
    const hb0 = (await hit.boundingBox())!
    await expectSegmentAt(win, hb0.x + hb0.width * 0.5, hb0.y + hb0.height / 2, edgeId)
    await win.mouse.dblclick(hb0.x + hb0.width * 0.5, hb0.y + hb0.height / 2)
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1, { timeout: 5_000 })
    // [#14 §4.1] 初始一点后显式定稿 S＋J（恰一笔提交）
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 15_000 })
    await finalizeTopicS(win)
    await expectEdgeViaJ(app, 'edge-via', 1)
    const viaBefore = await readVia(userData, edgeId)
    expect(viaBefore).toHaveLength(1)
    // 另一条合法段=首点与锚端之间（按 id 定位+quarter 段身——非柄非首点；
    // 物化后该边排 DOM 末位，nth(0) 会换成另一条自动边）
    await selectEdgeById(win, edgeId, 0.25)
    const hit2 = win.locator(`.tl-edge-hit[data-edge-id="${edgeId}"]`)
    const hb = (await hit2.boundingBox())!
    // 单击不变：零写（按钮保持禁用）+DB 同一 via 数组+柄数不变（同点复点——归属实证在先）
    await win.mouse.click(hb.x + hb.width * 0.25, hb.y + hb.height / 2)
    await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1)
    // [#14 §4.1] 另一合法段单击=零写（J：edge-via 提交仍恰一笔）
    await expectEdgeViaJ(app, 'edge-via', 1)
    expect(await readVia(userData, edgeId)).toEqual(viaBefore)
    const oldHandle = (await win.locator('[data-testid="edge-handle-vertex"]').first().boundingBox())!
    // 真实双击恰增一点（同段）：保旧点+恰一撤销单元+redo（同点复双击——归属实证在先）
    await win.mouse.dblclick(hb.x + hb.width * 0.25, hb.y + hb.height / 2)
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(2, { timeout: 5_000 })
    const b0 = (await win.locator('[data-testid="edge-handle-vertex"]').nth(0).boundingBox())!
    const b1 = (await win.locator('[data-testid="edge-handle-vertex"]').nth(1).boundingBox())!
    const near = (b: { x: number; y: number }): boolean => Math.abs(b.x - oldHandle.x) < 2 && Math.abs(b.y - oldHandle.y) < 2
    expect(near(b0) || near(b1), '旧点柄保留（同位柄仍在场）').toBe(true)
    await win.getByTestId('lineage-undo').click()
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(1, { timeout: 5_000 })
    await win.getByTestId('lineage-redo').click()
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(2, { timeout: 5_000 })
    // [#14] 二次双击恰一笔新单元（首次已 S 封口）→显式定稿 S＋J 恰两笔
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 15_000 })
    await finalizeTopicS(win)
    await expectEdgeViaJ(app, 'edge-via', 2)
    // 按 id 真库回读：保旧点精确坐标恒等+恰两点；reload 同两点+两端卡真标题
    const viaAfter = await readVia(userData, edgeId)
    expect(viaAfter).toHaveLength(2)
    // 新点插入在被点段（锚端→首点）的段首——旧点保序断言用坐标恒等（与序无关）
    const keptPoint = viaAfter.some((pt) => pt.x === viaBefore[0]!.x && pt.y === viaBefore[0]!.y)
    expect(keptPoint, '保旧点（精确坐标恒等）').toBe(true)
    expect(viaAfter[0]).not.toEqual(viaAfter[1])
    await win.reload()
    await openLineage(win)
    await selectEdgeById(win, edgeId, 0.25)
    await expect(win.locator('[data-testid="edge-handle-vertex"]')).toHaveCount(2, { timeout: 5_000 })
    expect(await readVia(userData, edgeId)).toEqual(viaAfter)
    await expect(cardNode(win, '脉络根文献')).toBeVisible()
    await expect(cardNode(win, '脉络甲文献')).toBeVisible()
  } finally {
    await app.close()
  }
})
