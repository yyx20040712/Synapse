// UI02 第 7 项（专项验收 3）
/**
 * [UI02 脉络图直接操作·专项验收 3] 按落位后的实际几何核对连线——真窗公用帮手，
 * tests/e2e/lineage-ui02-obstacles.spec.ts 使用。
 * 需求：docs/design/2026-12-14_folder-workflow-requirements.md「按实际占槽寻路」与「专项验收 UI02」第 3 条；
 * 计划：docs/superpowers/plans/2026-12-14-folder-workflow.md「整体界面改造与专项验收」第 7 项。
 *
 * - 只做定位、真实指针手势与几何读取；不调产品接口（store、window.api、IPC 均不经）。场景专用的受控初态
 *   设计、活库读写和旅程断言在 spec 内。
 * - 坐标一律内容层 px（.tl-content 左上为原点，已除画布缩放）：元素的 getBoundingClientRect 相对内容层
 *   原点换算，与 svg.tl-edges 内 path 的用户坐标同系，getPointAtLength 的取样点可直接比对。
 * - 净空判据：可见 path 沿弧长每 1px 取一点，相邻两点的连线段对障碍矩形外扩 6px 判相交（Liang-Barsky，
 *   贴边算碰）。6 与 avoid.ts 的 PAD 同值（R2-C4 裁决）；判读再留 0.5px 给圆角取样差。不 import 产品模块：
 *   第 7 项实施期间路由件在 src/shared 与 renderer 之间迁驻。障碍集与 EdgeOverlay 快照同族——第三方卡、
 *   .month-tag、.tl-year-num 与 .tl-year-meta；本边两端卡只在首末各 10px 桩区内豁免。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, seedLineageGraph } from '../e2e-env'
import { PDF_KNOWN_TEXT } from '../../utils/pdf-factory'
import { nodeG } from './lineage-b5-fixtures'
import { UI02_TITLES, ui02OpenNarrow } from './lineage-ui02'
import { seedPaperPdf } from './w8-history-fixture'

export interface Pt {
  x: number
  y: number
}
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface Anchor {
  side: 'top' | 'bottom' | 'left' | 'right'
  slot: number
}

/** 场景八篇文献（各带真实 PDF——sha256 唯一约束下正文各异）。甲、乙、丙沿用 helpers/lineage-ui02 的三篇。 */
export const PAPER = {
  jia: { id: 'e2e-ui02-a', title: UI02_TITLES[0], year: 2020, month: 5, slot: 0 },
  yi: { id: 'e2e-ui02-b', title: UI02_TITLES[1], year: 2020, month: 5, slot: 1 },
  bing: { id: 'e2e-ui02-c', title: UI02_TITLES[2], year: 2020, month: 5, slot: 2 },
  xin: { id: 'e2e-ob-xin', title: '供水水质研究', year: 2020, month: 5, slot: 3 },
  ding: { id: 'e2e-ob-ding', title: '六月径流预报', year: 2020, month: 6, slot: 0 },
  wu: { id: 'e2e-ob-wu', title: '七月中期评估', year: 2020, month: 7, slot: 0 },
  geng: { id: 'e2e-ob-geng', title: '一月障碍文献', year: 2021, month: 1, slot: 0 },
  ji: { id: 'e2e-ob-ji', title: '三月下游应用', year: 2021, month: 3, slot: 0 }
} as const
type PaperKey = keyof typeof PAPER

/** 线名在库内唯一，也用于按名定位边行。month=甲→七月卡（中间隔着六月卡），year=七月卡→次年三月卡（中间隔着次年一月卡）。 */
export const LINE = { cross: '穿槽手调线', safe: '无关手调线', month: '跨月连线', year: '跨年连线' } as const
type LineKey = keyof typeof LINE
const ENDS = { cross: ['yi', 'jia'], safe: ['jia', 'xin'], month: ['jia', 'wu'], year: ['wu', 'ji'] } as const

export const paper = (key: PaperKey): string => PAPER[key].title
/** 各线两端的题名 [起点, 终点] */
export const ends = (key: LineKey): readonly [string, string] => {
  const [from, to] = ENDS[key]
  return [paper(from), paper(to)]
}

/** 相对首格的网格字面值（派工给定：卡 128×72、节距 200×144、错位行相位 100） */
export const CARD_W = 128
export const CARD_H = 72
export const PITCH_X = 200
export const PITCH_Y = 144
export const PHASE_ODD = 100
/** 净空判据的外扩量（avoid.ts PAD 同值）与留给圆角取样差的余量 */
export const CLEARANCE = 6
const SLACK = 0.5
/** 两端桩区长：本边两端卡在此之内不计 */
const STUB = 10
const SAMPLE_STEP = 1
/** 下拉深度：越过拖前月框底缘的像素 */
const PULL_DEPTH = 40
/** 画布自动滚动带（容器宽、高各 20%）与指针避让余量 */
const ZONE_RATIO = 0.2
const ZONE_MARGIN = 8
const EDGE_MARGIN = 24

/** 独立数据目录：建库迁移→八篇真实 PDF→图种子（四条线，尚无手调折点） */
export async function obstacleDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-ui02-obstacles-'))
  await bootstrapMigrations(dir)
  for (const p of Object.values(PAPER)) await seedPaperPdf(dir, p.id, p.title, `${PDF_KNOWN_TEXT} ${p.id}`)
  const edgeKeys: LineKey[] = ['cross', 'safe', 'month', 'year']
  await seedLineageGraph(dir, {
    nodes: Object.values(PAPER).map((p) => ({ paperId: p.id, title: p.title, year: p.year, month: p.month, slot: p.slot })),
    edges: edgeKeys.map((key) => {
      const [from, to] = ENDS[key]
      return { from: PAPER[from].id, to: PAPER[to].id, label: LINE[key] }
    })
  })
  return dir
}

// ── 场景几何（内容层 px） ──

export interface SceneGeo {
  /** 各卡（题名→矩形），不含拖起中的卡 */
  cards: Record<string, Rect>
  /** 月框，键=data-frame-key（「年|月」） */
  frames: Record<string, Rect>
  tags: Array<{ frame: string; rect: Rect }>
  yearHeads: Rect[]
  /** 画布滚动容器的视口矩形与可滚动余量（px） */
  timeline: Rect & { room: number; vroom: number }
}

/** 一次读齐卡、月框、月标、年份文字的内容层矩形（与 EdgeOverlay 快照同选择器） */
export async function readScene(win: Page): Promise<SceneGeo> {
  return win.evaluate((): SceneGeo => {
    const content = document.querySelector('.tl-content')
    const timeline = document.querySelector('.timeline')
    if (!(content instanceof HTMLElement) || !(timeline instanceof HTMLElement)) throw new Error('未见内容层或画布')
    const base = content.getBoundingClientRect()
    const m = /matrix\(([\d.-]+),/.exec(getComputedStyle(content).transform)
    const s = m === null ? 1 : Number(m[1])
    const box = (el: Element): Rect => {
      const r = el.getBoundingClientRect()
      return { x: (r.left - base.left) / s, y: (r.top - base.top) / s, w: r.width / s, h: r.height / s }
    }
    const cards: Record<string, Rect> = {}
    for (const el of Array.from(content.querySelectorAll('.tl-card[data-node-id]'))) {
      if (!el.classList.contains('dragging')) cards[el.querySelector('.c-title')?.textContent ?? ''] = box(el)
    }
    const frames: Record<string, Rect> = {}
    const tags: SceneGeo['tags'] = []
    for (const el of Array.from(content.querySelectorAll('.month-frame'))) {
      const key = el.getAttribute('data-frame-key') ?? ''
      frames[key] = box(el)
      const tag = el.parentElement?.querySelector('.month-tag')
      if (tag) tags.push({ frame: key, rect: box(tag) })
    }
    const tb = timeline.getBoundingClientRect()
    return {
      cards,
      frames,
      tags,
      yearHeads: Array.from(content.querySelectorAll('.tl-year-num, .tl-year-meta')).map(box),
      timeline: {
        x: tb.x,
        y: tb.y,
        w: tb.width,
        h: tb.height,
        room: timeline.scrollWidth - timeline.clientWidth,
        vroom: timeline.scrollHeight - timeline.clientHeight
      }
    }
  })
}

// ── 可见 SVG 路径取样与净空判定 ──

export interface EdgePath {
  edgeId: string
  /** 受阻边只有占位节点、没有可见 path */
  blocked: boolean
  route: string
  d: string
  /** 沿弧长每 1px 一点（内容层 px），首末点即线端 */
  pts: Pt[]
}

/** 全部可见 path.tl-edge 逐点取样，受阻边 g.tl-edge-blocked 记为 blocked */
export async function samplePaths(win: Page): Promise<EdgePath[]> {
  return win.locator('svg.tl-edges').evaluate((svg, step): EdgePath[] => {
    const snap = (q: DOMPoint): Pt => ({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 })
    const out: EdgePath[] = []
    for (const g of Array.from(svg.querySelectorAll('g.tl-edge-blocked'))) {
      out.push({ edgeId: g.getAttribute('data-edge-id') ?? '', blocked: true, route: '', d: '', pts: [] })
    }
    for (const path of Array.from(svg.querySelectorAll<SVGPathElement>('path.tl-edge'))) {
      const total = path.getTotalLength()
      const pts: Pt[] = []
      for (let s = 0; s < total; s += step) pts.push(snap(path.getPointAtLength(s)))
      pts.push(snap(path.getPointAtLength(total)))
      out.push({ edgeId: path.dataset.edgeId ?? '', blocked: false, route: path.dataset.route ?? '', d: path.getAttribute('d') ?? '', pts })
    }
    return out
  }, SAMPLE_STEP)
}

/** 等连线渲染稳定：边数到位，且全体渲染结果相隔 150ms 的两次读数全等；返回按边 id 排序的取样 */
export async function stablePaths(win: Page, count: number): Promise<EdgePath[]> {
  const sorted = async (): Promise<EdgePath[]> => (await samplePaths(win)).sort((a, b) => a.edgeId.localeCompare(b.edgeId))
  const stamp = (paths: EdgePath[]): string => JSON.stringify(paths.map((p) => [p.edgeId, p.blocked, p.route, p.d]))
  await expect
    .poll(async () => (await samplePaths(win)).length, { timeout: 10_000, message: `${String(count)} 条边各有渲染节点` })
    .toBe(count)
  for (let i = 0; i < 20; i++) {
    const a = await sorted()
    await win.waitForTimeout(150)
    const b = await sorted()
    if (stamp(a) === stamp(b)) return b
  }
  throw new Error('连线 3 秒内未稳定（渲染结果持续变化）')
}

/** 各边路由态恰为 expected（「边id:路由态」或「边id:blocked」，排序后比较）；返回稳定取样 */
export async function expectRoutes(win: Page, expected: readonly string[]): Promise<EdgePath[]> {
  const paths = await stablePaths(win, expected.length)
  expect(paths.map((p) => `${p.edgeId}:${p.blocked ? 'blocked' : p.route}`), '各边路由态').toEqual([...expected].sort())
  return paths
}

export const pathOf = (paths: readonly EdgePath[], edgeId: string): EdgePath => {
  const path = paths.find((p) => p.edgeId === edgeId)
  if (path === undefined) throw new Error(`未渲染边 ${edgeId}`)
  return path
}

/** 线段 a→b 与矩形外扩 pad 后是否相交（Liang-Barsky；贴边算相交——与 avoid.segHitsRect 同式） */
export function segHitsRect(a: Pt, b: Pt, r: Rect, pad: number): boolean {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const edges: Array<[number, number]> = [
    [-dx, a.x - (r.x - pad)],
    [dx, r.x + r.w + pad - a.x],
    [-dy, a.y - (r.y - pad)],
    [dy, r.y + r.h + pad - a.y]
  ]
  for (const [den, num] of edges) {
    const q = den === 0 ? Number.NaN : num / den
    if (den === 0 ? num < 0 : den < 0 ? q > t1 : q < t0) return false
    if (den < 0 && q > t0) t0 = q
    if (den > 0 && q < t1) t1 = q
  }
  return true
}

export interface Obstacle {
  name: string
  rect: Rect
}

/** 取样折线对障碍集的首次碰点说明（外扩 pad）；null=净空 */
export function firstHit(pts: readonly Pt[], obstacles: readonly Obstacle[], pad: number): string | null {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    for (const o of obstacles) {
      if (segHitsRect(a, b, o.rect, pad)) return `取样段 (${String(a.x)},${String(a.y)})→(${String(b.x)},${String(b.y)}) 碰到${o.name}`
    }
  }
  return null
}

/** 障碍集（EdgeOverlay 快照同族）：除排除集之外的卡、全部月标、全部年份文字 */
export function obstaclesOf(scene: SceneGeo, except: ReadonlySet<string> = new Set()): Obstacle[] {
  const cards = Object.entries(scene.cards)
    .filter(([title]) => !except.has(title))
    .map(([title, rect]) => ({ name: `卡「${title}」`, rect }))
  const tags = scene.tags.map((t) => ({ name: `月标「${t.frame}」`, rect: t.rect }))
  const heads = scene.yearHeads.map((rect, i) => ({ name: `年份文字 ${String(i + 1)}`, rect }))
  return [...cards, ...tags, ...heads]
}

export const ownObstacles = (scene: SceneGeo, own: readonly string[]): Obstacle[] =>
  own.flatMap((title) => {
    const rect = scene.cards[title]
    return rect === undefined ? [] : [{ name: `本端卡「${title}」`, rect }]
  })

/** 两端桩区（首末各 10px）之外的取样 */
const middleOf = (pts: readonly Pt[]): Pt[] => {
  const stub = Math.ceil(STUB / SAMPLE_STEP)
  return pts.length > 2 * stub ? pts.slice(stub, pts.length - stub) : []
}

export interface EdgeView {
  path: EdgePath | null
  scene: SceneGeo
  /** 第三方障碍的首次碰点；null=净空 */
  hit: string | null
  /** 两端卡在桩区之外的首次碰点；null=净空 */
  ownHit: string | null
}

/** 一条边的净空视图（场景与取样由调用方同批读取）：受阻或未渲染时两项碰点为空，先判可见 */
export function viewOf(path: EdgePath | null, scene: SceneGeo, own: readonly string[]): EdgeView {
  if (path === null || path.blocked || path.pts.length === 0) return { path, scene, hit: null, ownHit: null }
  return {
    path,
    scene,
    hit: firstHit(path.pts, obstaclesOf(scene, new Set(own)), CLEARANCE - SLACK),
    ownHit: firstHit(middleOf(path.pts), ownObstacles(scene, own), CLEARANCE - SLACK)
  }
}

/** 可见边须净空：第三方卡、月标、年份文字都不碰，两端卡桩区之外也不穿回本端卡 */
export function expectClear(view: EdgeView, label: string): void {
  expect(view.path, `${label}：有可见 path`).not.toBeNull()
  expect(view.path?.blocked, `${label}：不是 blocked（有可行走线）`).toBe(false)
  expect(view.hit, `${label}：取样不碰第三方卡、月标和年份文字`).toBeNull()
  expect(view.ownHit, `${label}：桩区之外不穿回本端卡`).toBeNull()
}

/** 等到一条边可见、路由态为 route 且净空，返回当时的视图（落槽后修复折点回灌显示链需要时间） */
export async function waitClearEdge(win: Page, edgeId: string, own: readonly string[], route: string, label: string): Promise<EdgeView> {
  let view: EdgeView = { path: null, scene: await readScene(win), hit: null, ownHit: null }
  const state = async (): Promise<string> => {
    const [scene, paths] = await Promise.all([readScene(win), samplePaths(win)])
    view = viewOf(paths.find((p) => p.edgeId === edgeId) ?? null, scene, own)
    const p = view.path
    if (p === null) return '未渲染'
    if (p.blocked) return 'blocked（无可行走线）'
    if (p.route !== route) return `路由态 ${p.route}`
    return view.hit ?? view.ownHit ?? '净空'
  }
  await expect.poll(state, { timeout: 10_000, message: `${label}：可见、${route}、净空` }).toBe('净空')
  return view
}

/** 首末两点的直线连接碰到的障碍名（不外扩）——证明只看端点不够 */
export function chordHits(path: EdgePath, scene: SceneGeo, own: readonly string[]): string[] {
  const first = path.pts[0]
  const last = path.pts[path.pts.length - 1]
  if (first === undefined || last === undefined) return []
  return obstaclesOf(scene, new Set(own))
    .filter((o) => segHitsRect(first, last, o.rect, 0))
    .map((o) => o.name)
}

export const near = (p: Pt | undefined, q: Pt | undefined, tol = 1): boolean =>
  p !== undefined && q !== undefined && Math.abs(p.x - q.x) <= tol && Math.abs(p.y - q.y) <= tol

export const inRect = (p: Pt | undefined, r: Rect | undefined, tol = 1): boolean =>
  p !== undefined &&
  r !== undefined &&
  p.x >= r.x - tol &&
  p.x <= r.x + r.w + tol &&
  p.y >= r.y - tol &&
  p.y <= r.y + r.h + tol

// ── 打开与真实指针手势 ──

/** 1024×768 进脉络、收起详情面板（画布容得下整个月框，无横滚），等四条线的渲染稳定 */
export async function openObstacles(app: ElectronApplication): Promise<Page> {
  const win = await ui02OpenNarrow(app)
  const collapse = win.getByTestId('lineage-sidebar-collapse')
  if ((await collapse.count()) > 0) await collapse.click()
  await expect(win.getByTestId('lineage-sidebar')).toHaveCount(0)
  await expect(win.getByTestId('lineage-sidebar-expand')).toBeVisible()
  const nav = win.getByTestId('lineage-nav-collapse')
  if (await nav.count()) await nav.click()
  await expect(win.getByTestId('lineage-nav-expand')).toBeVisible()
  // 本件的坐标换算只除画布缩放；界面缩放须在 100%
  await expect(win.locator('.app-content-row')).toHaveCSS('zoom', '1')
  await expect
    .poll(async () => (await readScene(win)).timeline.room, { timeout: 8_000, message: '夹具前提：收起详情后画布无横滚余量' })
    .toBeLessThanOrEqual(2)
  await stablePaths(win, Object.keys(LINE).length)
  return win
}

interface DragWorld {
  first: Rect | null
  drag: Rect | null
  frame: Rect | null
  scale: number
  timeline: Rect & { room: number; vroom: number }
}

/** 拖中读数（视口 px）：首卡、被拖卡及其月框、内容层缩放与画布 */
async function dragWorld(win: Page, firstTitle: string, dragTitle: string): Promise<DragWorld> {
  return win.evaluate(
    ({ firstTitle, dragTitle }): DragWorld => {
      const box = (el: Element): Rect => {
        const r = el.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }
      const card = (title: string): HTMLElement | null =>
        Array.from(document.querySelectorAll<HTMLElement>('.tl-card[data-node-id]')).find((e) => e.querySelector('.c-title')?.textContent === title) ??
        null
      const first = card(firstTitle)
      const drag = card(dragTitle)
      const frame = drag?.closest('.month-frame') ?? null
      const content = document.querySelector('.tl-content')
      const timeline = document.querySelector('.timeline')
      if (!(content instanceof HTMLElement) || !(timeline instanceof HTMLElement)) throw new Error('未见内容层或画布')
      const m = /matrix\(([\d.-]+),/.exec(getComputedStyle(content).transform)
      const t = box(timeline)
      return {
        first: first && box(first),
        drag: drag && box(drag),
        frame: frame && box(frame),
        scale: m === null ? 1 : Number(m[1]),
        timeline: { ...t, room: timeline.scrollWidth - timeline.clientWidth, vroom: timeline.scrollHeight - timeline.clientHeight }
      }
    },
    { firstTitle, dragTitle }
  )
}

/** 指针落点须在画布可视区内，且不落在会触发自动滚动的带上；失守=夹具前提问题 */
function guardPoint(w: DragWorld, pt: Pt, label: string): void {
  const t = w.timeline
  if (pt.x - t.x < EDGE_MARGIN || t.x + t.w - pt.x < EDGE_MARGIN || pt.y - t.y < EDGE_MARGIN || t.y + t.h - pt.y < EDGE_MARGIN) {
    throw new Error(`夹具前提失守：${label} (${String(Math.round(pt.x))}, ${String(Math.round(pt.y))}) 不在画布可视区内`)
  }
  const band = t.w * ZONE_RATIO + ZONE_MARGIN
  if (t.room > 2 && (pt.x - t.x < band || t.x + t.w - pt.x < band)) {
    throw new Error(`夹具前提失守：${label} 落在左右自动滚动带内（画布横滚余量 ${String(t.room)}px）`)
  }
  if (t.vroom > 2 && t.y + t.h - pt.y < t.h * ZONE_RATIO + ZONE_MARGIN) throw new Error(`夹具前提失守：${label} 落在底部自动滚动带内`)
}

/**
 * 真实拖 dragTitle 卡到原月框底缘下拉带，月框扩出一行后移到第二行中格中心并松手。
 * 松手前核对：月框比拖前至少高一个行节距；全 DOM 唯一目标槽（.drag-slot.target）就在第二行中格。
 * onHeld 在仍按住时调用（截图用）。
 */
export async function dropIntoSecondRowMiddle(win: Page, dragTitle: string, firstTitle: string, onHeld?: () => Promise<void>): Promise<void> {
  await nodeG(win, dragTitle).scrollIntoViewIfNeeded()
  const w0 = await dragWorld(win, firstTitle, dragTitle)
  const { drag, frame } = w0
  if (w0.timeline.room > 2) throw new Error(`夹具前提失守：画布仍有横滚余量 ${String(w0.timeline.room)}px——先收起详情面板`)
  if (drag === null || frame === null) throw new Error(`起拖前提失守：未见「${dragTitle}」或其月框`)
  const grab = { x: drag.x + drag.w / 2, y: drag.y + drag.h / 2 }
  const pull = { x: grab.x, y: frame.y + frame.h + PULL_DEPTH * w0.scale }
  guardPoint(w0, grab, '抓取点')
  guardPoint(w0, pull, '下拉带落点')
  await win.mouse.move(grab.x, grab.y)
  await win.mouse.down()
  await win.mouse.move(pull.x, pull.y, { steps: 8 })
  await expect(win.locator('.tl-card.dragging'), '过阈值后拖卡离流').toHaveCount(1, { timeout: 5_000 })
  const frameHeight = async (): Promise<number> => (await dragWorld(win, firstTitle, dragTitle)).frame?.h ?? 0
  await expect
    .poll(frameHeight, { timeout: 5_000, message: '下拉后月框向下扩展至少一个行节距' })
    .toBeGreaterThanOrEqual(frame.h + PITCH_Y * w0.scale - 2)
  const w1 = await dragWorld(win, firstTitle, dragTitle)
  const first = w1.first
  if (first === null) throw new Error('拖中未见首卡')
  const { scale } = w1
  const target = { x: first.x + (PHASE_ODD + PITCH_X + CARD_W / 2) * scale, y: first.y + (PITCH_Y + CARD_H / 2) * scale }
  guardPoint(w1, target, '第二行中格落点')
  await win.mouse.move(target.x, target.y, { steps: 6 })
  const slot = win.locator('.drag-slot.target')
  await expect(slot, '全 DOM 唯一目标槽').toHaveCount(1, { timeout: 5_000 })
  const box = await slot.boundingBox()
  if (box === null) throw new Error('目标槽无布局盒')
  const want = { x: first.x + (PHASE_ODD + PITCH_X) * scale, y: first.y + PITCH_Y * scale, width: CARD_W * scale, height: CARD_H * scale }
  for (const dim of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(box[dim] - want[dim]), `目标槽在第二行中格：${dim} 实测 ${String(box[dim])}，期望 ${String(want[dim])}`).toBeLessThanOrEqual(1)
  }
  await onHeld?.()
  await win.mouse.up()
  await expect(win.locator('.drag-slot'), '松手后不留占位、候选或目标槽').toHaveCount(0, { timeout: 10_000 })
  await expect(win.locator('.tl-card.dragging')).toHaveCount(0)
}

export async function shot(win: Page, name: string): Promise<void> {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `obstacles-${name}.png`) })
}
