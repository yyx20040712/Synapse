// UI02 第 4 项（专项验收 1）
/**
 * [UI02 脉络图直接操作·专项验收 1] 真窗公用帮手——tests/e2e/lineage-ui02-direct.spec.ts 两题共用。
 * 需求：docs/design/2026-12-14_folder-workflow-requirements.md「专项验收 UI02」第 1 条。
 *
 * - 只做定位、真实指针手势与终态读取；不调产品接口（store、window.api、IPC 均不经）。
 *   写入终局经共享写观测门 topic-submit-gate 读取结果事件。
 * - 定位：每个手势前滚动锚定再实测矩形（F-CIFLK-01——禁拖前快照）。手势两端须落在画布
 *   可视区内，失守即抛错：夹具前提问题不得计为产品红。
 * - 终局：一律等可观察终态（文本、类名、属性、结果事件），不设固定睡眠。
 * - 种子：三篇同月（2020-05）槽 0/1/2，单行相邻；文献各带真实 PDF（seedPaperPdf，正文以
 *   PDF_KNOWN_TEXT 开头并各带不同的篇号 ASCII 片段——sha256 唯一约束下不能多篇共用一份 PDF）。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, liveDbScript, seedLineageGraph } from '../e2e-env'
import { PDF_KNOWN_TEXT } from '../../utils/pdf-factory'
import { seedPaperPdf } from './w8-history-fixture'
import { B5_NARROW, nodeG } from './lineage-b5-fixtures'
import { topicGateTrace } from './topic-submit-gate'

/** 三篇题名（甲、乙、丙——同月槽 0/1/2） */
export const UI02_TITLES = ['河流泥沙输移规律', '城市管网漏损控制', 'Seasonal river flow'] as const

const PAPERS = [
  { id: 'e2e-ui02-a', title: UI02_TITLES[0], slot: 0 },
  { id: 'e2e-ui02-b', title: UI02_TITLES[1], slot: 1 },
  { id: 'e2e-ui02-c', title: UI02_TITLES[2], slot: 2 }
]

/** 边端=[起点卡 id, 起点锚, 终点卡 id, 终点锚]（线上 data-anchors=<id>:<锚>,<id>:<锚>） */
export type EdgeEnds = [fromId: string, fromAnchor: string, toId: string, toAnchor: string]

interface Pt {
  x: number
  y: number
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

const timeline = (win: Page) => win.getByTestId('lineage-timeline')
const tool = (win: Page, id: string) => win.getByTestId(id)

/** 手势端点须在画布可视区内（四周各留 24px——不落到导航或详情栏上） */
function inView(pt: Pt, view: Box, label: string): Pt {
  if (pt.x - view.x < 24 || view.x + view.width - pt.x < 24 || pt.y - view.y < 24 || view.y + view.height - pt.y < 24) {
    throw new Error(`锚点不在画布可视区内（窄窗共视前提失守）：${label}`)
  }
  return pt
}

/** 独立数据目录：建库迁移→三篇真实 PDF→同月单行图种子（无初始边） */
export async function ui02FreshDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-ui02-direct-'))
  await bootstrapMigrations(dir)
  // 每篇 PDF 正文带各自不同的 ASCII 片段：papers.sha256 有唯一约束，同一份字节的 PDF 不能复用给多篇
  for (const p of PAPERS) await seedPaperPdf(dir, p.id, p.title, `${PDF_KNOWN_TEXT} ${p.id}`)
  await seedLineageGraph(dir, {
    nodes: PAPERS.map((p) => ({ paperId: p.id, title: p.title, year: 2020, month: 5, slot: p.slot }))
  })
  return dir
}

/** 钉 1024×768 窄窗后进脉络页并等首卡在场；视口读数不符即抛错（夹具前提） */
export async function ui02OpenNarrow(app: ElectronApplication): Promise<Page> {
  const win = await app.firstWindow()
  await win.setViewportSize(B5_NARROW)
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(nodeG(win, UI02_TITLES[0])).toBeVisible({ timeout: 10_000 })
  expect(await win.evaluate(() => [window.innerWidth, window.innerHeight]), '真实 1024×768 窄窗').toEqual([1024, 768])
  return win
}

/** 首次进图即可直接选虚线；不通过其他按钮预设画布。 */
export async function selectDashedOnce(win: Page): Promise<void> {
  await expect(win.locator('[data-testid^="lineage-mode-"]')).toHaveCount(0)
  await expect(tool(win, 'lineage-tool-dashed')).toBeEnabled()
  await tool(win, 'lineage-tool-dashed').click()
  await expect(tool(win, 'lineage-tool-dashed')).toHaveClass(/\bon\b/)
}

/** 选中和聚焦不替代所选线型。 */
export async function expectDashedHeld(win: Page): Promise<void> {
  await expect(tool(win, 'lineage-tool-select')).toHaveAttribute('aria-pressed', 'false')
  await expect(tool(win, 'lineage-tool-solid')).toHaveAttribute('aria-pressed', 'false')
  await expect(tool(win, 'lineage-tool-dashed')).toHaveClass(/\bon\b/)
  await expect(tool(win, 'lineage-tool-dashed')).toHaveAttribute('aria-pressed', 'true')
  await expect(tool(win, 'lineage-tool-solid')).not.toHaveClass(/\bon\b/)
}

/** 卡边中点锚（右中/左中）的屏幕坐标：滚动锚定后实测，且须落在画布可视区内 */
export async function edgePoint(win: Page, title: string, side: 'left' | 'right'): Promise<Pt> {
  const card = nodeG(win, title)
  await card.scrollIntoViewIfNeeded()
  const [box, view] = await Promise.all([card.boundingBox(), timeline(win).boundingBox()])
  if (box === null || view === null) throw new Error(`卡或画布不可见：${title}`)
  return inView({ x: side === 'right' ? box.x + box.width : box.x, y: box.y + box.height / 2 }, view, title)
}

/** 两卡相邻面中点锚：先把两卡都滚入可视区再一起实测（后一次滚动不使先量的矩形过期） */
async function anchorPair(win: Page, from: string, to: string): Promise<[Pt, Pt]> {
  const a = nodeG(win, from)
  const b = nodeG(win, to)
  await a.scrollIntoViewIfNeeded()
  await b.scrollIntoViewIfNeeded()
  const [ra, rb, view] = await Promise.all([a.boundingBox(), b.boundingBox(), timeline(win).boundingBox()])
  if (ra === null || rb === null || view === null) throw new Error(`卡或画布不可见：${from}／${to}`)
  return [
    inView({ x: ra.x + ra.width, y: ra.y + ra.height / 2 }, view, from),
    inView({ x: rb.x, y: rb.y + rb.height / 2 }, view, to)
  ]
}

/** 从一张卡的右中锚拖到另一张卡的左中锚（真实指针）；起拖前吸附指示在场＝所见即可拖 */
export async function dragAnchorToAnchor(win: Page, from: string, to: string): Promise<void> {
  const [a, b] = await anchorPair(win, from, to)
  await win.mouse.move(a.x - 2, a.y)
  await expect(win.getByTestId('draw-anchor-hint')).toHaveCount(1)
  await win.mouse.down()
  await win.mouse.move(b.x + 2, b.y, { steps: 8 })
  await win.mouse.up()
}

/** 月框下方空白点的屏幕坐标（在内容层内、距各卡下缘 24px 以上）；横向取画布可视区左/中/右 */
export async function blankBelowFrame(win: Page, at: 'left' | 'middle' | 'right'): Promise<Pt> {
  const [frame, view] = await Promise.all([win.locator('.month-frame').first().boundingBox(), timeline(win).boundingBox()])
  if (frame === null || view === null) throw new Error('月框或画布不可见')
  const x = at === 'left' ? view.x + 60 : at === 'right' ? view.x + view.width - 40 : view.x + view.width / 2
  return { x, y: frame.y + frame.height + 24 }
}

/** 月内卡序（真实题名）——第一个月框内的卡顺序 */
export const monthTitles = (win: Page): Promise<string[]> =>
  win
    .locator('.month-frame')
    .first()
    .locator('.tl-card')
    .evaluateAll((els, titles) => els.map((e) => titles.find((t) => (e.textContent ?? '').includes(t)) ?? ''), [
      ...UI02_TITLES
    ])

export async function nodeIdOf(win: Page, title: string): Promise<string> {
  const id = await nodeG(win, title).getAttribute('data-node-id')
  if (id === null || id === '') throw new Error(`卡缺 data-node-id：${title}`)
  return id
}

/** 边端与条数：可见线恰 pairs.length 条、全为虚线（data-dashed=1），端锚逐条等于各笔的右中/左中 */
export async function expectDashedEdges(win: Page, pairs: EdgeEnds[]): Promise<void> {
  const edges = win.locator('path.tl-edge')
  await expect(edges).toHaveCount(pairs.length)
  await expect(win.locator('path.tl-edge[data-dashed="1"]')).toHaveCount(pairs.length)
  const marks = await edges.evaluateAll((els) => els.map((e) => (e as SVGPathElement).dataset.anchors ?? ''))
  expect([...marks].sort()).toEqual(pairs.map(([a, fa, b, tb]) => `${a}:${fa},${b}:${tb}`).sort())
}

/** 写观测门：op 的结果事件恰 n 笔且逐笔 committed（真实终局——不由 DOM 推断） */
export async function expectCommitted(app: ElectronApplication, op: string, n: number): Promise<void> {
  const results = async (): Promise<number> =>
    (await topicGateTrace(app)).filter((e) => e.op === op && e.where === 'result').length
  await expect.poll(results, { timeout: 12_000 }).toBe(n)
  for (const e of (await topicGateTrace(app)).filter((x) => x.op === op && x.where === 'result')) {
    expect(e.status, `${op} 真实终态`).toBe('committed')
  }
}

/** 活库回读（定稿后）：连线行数、端点与虚线标记 */
export async function expectEdgeRows(dir: string, pairs: EdgeEnds[]): Promise<void> {
  const rows = (await liveDbScript(dir, 'all', 'SELECT from_node, to_node, dashed FROM lineage_edges')) as Array<{
    from_node: string
    to_node: string
    dashed: number
  }>
  expect(rows.map((r) => `${r.from_node}>${r.to_node}:${String(r.dashed)}`).sort()).toEqual(
    pairs.map(([a, , b]) => `${a}>${b}:1`).sort()
  )
}

/** 真实线身中点：path.tl-edge 按弧长取中点再换算屏幕坐标（不假设走线形状） */
export async function lineMid(win: Page): Promise<Pt> {
  const pt = await win.locator('path.tl-edge').first().evaluate((el) => {
    const path = el as SVGPathElement
    const ctm = path.getScreenCTM()
    if (ctm === null) return null
    const m = path.getPointAtLength(path.getTotalLength() / 2)
    return { x: m.x * ctm.a + m.y * ctm.c + ctm.e, y: m.x * ctm.b + m.y * ctm.d + ctm.f }
  })
  if (pt === null) throw new Error('线身不可量测')
  return pt
}

/**
 * 拖动画布空白（月框下方）＝平移：内容随指针，滚动读数同向变化。无可平移余量即抛错（夹具前提）。
 * 先移 6px 过激活阈，再移 dx：激活帧以当时指针为基点，这段 6px 是否计入随实现——判据取
 * 「沿拖动方向滚动约 |dx|」（容差：少 4px、多 10px）。
 */
export async function panBlank(win: Page, dx: number): Promise<void> {
  const scroller = timeline(win)
  const at = await blankBelowFrame(win, 'middle')
  const before = await scroller.evaluate((el) => ({ left: el.scrollLeft, room: el.scrollWidth - el.clientWidth }))
  if (before.room < Math.abs(dx) + 10) throw new Error(`画布无可平移余量（${String(before.room)}px）——窄窗夹具前提失守`)
  const dir = Math.sign(dx)
  await win.mouse.move(at.x, at.y)
  await win.mouse.down()
  await win.mouse.move(at.x + dir * 6, at.y)
  await win.mouse.move(at.x + dir * 6 + dx, at.y, { steps: 6 })
  await expect(scroller).toHaveClass(/\bpanning\b/)
  await win.mouse.up()
  await expect(scroller).not.toHaveClass(/\bpanning\b/)
  const after = await scroller.evaluate((el) => el.scrollLeft)
  const moved = (after - before.left) * -dir // 内容随指针：向左拖＝scrollLeft 增
  expect(moved, `拖空白平移：scrollLeft ${String(before.left)}→${String(after)}`).toBeGreaterThanOrEqual(Math.abs(dx) - 4)
  expect(moved, `拖空白平移：scrollLeft ${String(before.left)}→${String(after)}`).toBeLessThanOrEqual(Math.abs(dx) + 10)
}

/** 窄窗单排工具栏：各工具所在行组的垂直中心与定稿按钮相差 ≤1px（同排不折行）；滚入后中心命中自身（可点） */
export async function expectSameRowReachable(win: Page, ids: readonly string[]): Promise<void> {
  await expect(tool(win, 'lineage-toolbar')).toBeVisible()
  for (const id of ids) {
    const el = tool(win, id)
    await el.scrollIntoViewIfNeeded()
    const geo = await el.evaluate((node) => {
      const mid = (e: Element): number => {
        const r = e.getBoundingClientRect()
        return r.y + r.height / 2
      }
      let group: Element = node
      while (group.parentElement !== null && !group.parentElement.classList.contains('lg-toolbar')) {
        group = group.parentElement
      }
      const ref = document.querySelector('[data-testid="lineage-save-btn"]')
      const r = node.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { dy: Math.abs(mid(group) - (ref === null ? Number.NaN : mid(ref))), hit: hit !== null && node.contains(hit) }
    })
    expect(geo.dy, `${id} 与定稿按钮同排（垂直中心差 px）`).toBeLessThanOrEqual(1)
    expect(geo.hit, `${id} 窄窗滚入后中心可点`).toBe(true)
  }
}
