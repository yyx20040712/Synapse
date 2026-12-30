// UI02 第 6 项（专项验收 2）
/**
 * [UI02 脉络图直接操作·专项验收 2] 月内落槽真窗公用帮手——tests/e2e/lineage-ui02-slots.spec.ts 共用。
 * 需求：docs/design/2026-12-14_folder-workflow-requirements.md「专项验收 UI02」第 2 条。
 *
 * - 只做定位、真实指针手势与终态读取；不调产品接口（store、window.api、IPC 均不经）。提交终局经共享写观测门
 *   topic-submit-gate 读结果事件，行数据经活库子进程只读回读。
 * - 几何期望都是相对首格（甲卡左上角）的字面值：横节距 200、纵节距 144、错位行相位 100、槽 128×72；不从产品
 *   capacity 模块推导期望。
 * - 库内 slot_width 记同一容量对的最小月框内容宽：首行 3 槽、错位行 2 槽（3/2）对应 528，与落位时的实际像素宽
 *   无关；撤销回自动布局后为空。月框内容宽只在测试里独立复算，用作容量段前提。
 * - 自动滚动：卡拖会话里指针停在画布左右各 20%、底部 20% 的带内且该向有滚动余量时，画布逐帧自动滚动，拖中读数
 *   会漂移。有滚动余量时抓取点与悬停点须避开对应带；手势入口核对，失守即抛错——夹具前提问题不计为产品红。
 * - 1024×768 展开详情时画布 476px、月框 577px（地板）：新行右槽中心落在右带内且有横滚余量，抓取点与两槽
 *   无法同时避开左右带。拖动一律在收起详情下进行（画布 732px，无横滚余量）；展开详情只用于横滚与边缘自动滚动。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { join } from 'node:path'
import { liveDbScript } from '../e2e-env'
import { nodeG } from './lineage-b5-fixtures'
import { UI02_TITLES, ui02OpenNarrow } from './lineage-ui02'

/** 三篇题名（甲、乙、丙——同月槽 0/1/2；种子沿用 helpers/lineage-ui02 的 ui02FreshDir） */
export const [TITLE_A, TITLE_B, TITLE_C] = UI02_TITLES
/** 目标槽实字（去空白后）——与既有置入占位同一标签；空文本不过关 */
export const SLOT_LABEL = '置入'
/** 容量对 3/2 的最小月框内容宽：手动落槽后各卡同记此值（落成紧凑排布的手调同样记） */
export const SLOT_WIDTH = 528
// 相对首格的字面几何
const PITCH_X = 200
const PITCH_Y = 144
const PHASE_ODD = 100
const SLOT_W = 128
const SLOT_H = 72
// 画布自动滚动带：容器宽、高各 20%；指针与带界、画布边缘的避让余量
const ZONE_RATIO = 0.2
const ZONE_MARGIN = 8
const EDGE_MARGIN = 24
/** 几何读数容差（px） */
const TOL = 1

interface Box {
  x: number
  y: number
  width: number
  height: number
}
export interface Pt {
  x: number
  y: number
}
interface CardBox extends Box {
  title: string
  dragging: boolean
}
interface SlotBox extends Box {
  kind: 'target' | 'cand' | 'other'
  text: string
}
interface World {
  cards: CardBox[]
  slots: SlotBox[]
  frame: Box | null
  timeline: (Box & { scrollLeft: number; room: number; vroom: number }) | null
}

/** 一次 evaluate 读齐拖中快照（卡、槽、月框、画布同帧——相对几何不跨帧拼接；题名取 .c-title 实字） */
export async function readWorld(win: Page): Promise<World> {
  return win.evaluate((titles): World => {
    const box = (e: Element): Box => {
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    const frame = document.querySelector('.month-frame')
    const tl = document.querySelector('.timeline')
    const cards = Array.from(document.querySelectorAll('.month-frame .tl-card[data-node-id]')).map((e) => {
      const text = e.querySelector('.c-title')?.textContent ?? ''
      return { title: titles.find((t) => t === text) ?? '', ...box(e), dragging: e.classList.contains('dragging') }
    })
    const slots = Array.from(document.querySelectorAll('.drag-slot')).map(
      (e): SlotBox => ({
        ...box(e),
        text: (e.textContent ?? '').replace(/\s+/g, ''),
        kind: e.classList.contains('target') ? 'target' : e.classList.contains('cand') ? 'cand' : 'other'
      })
    )
    return {
      cards,
      slots,
      frame: frame === null ? null : box(frame),
      timeline: tl instanceof HTMLElement
        ? { ...box(tl), scrollLeft: tl.scrollLeft, room: tl.scrollWidth - tl.clientWidth, vroom: tl.scrollHeight - tl.clientHeight }
        : null
    }
  }, [...UI02_TITLES])
}

const r0 = (n: number): number => Math.round(n)
const firstOf = (w: World): CardBox | undefined => w.cards.find((c) => c.title === TITLE_A && !c.dragging)

// ── 落位（相对首格）──

export interface Placed {
  title: string
  dx: number
  dy: number
}

/** 非拖动卡相对首格的落位（DOM 序）。甲不在场时为空数组，交给轮询重试。 */
export function layoutOf(w: World): Placed[] {
  const a = firstOf(w)
  if (a === undefined) return []
  return w.cards.filter((c) => !c.dragging).map((c) => ({ title: c.title, dx: r0(c.x - a.x), dy: r0(c.y - a.y) }))
}

export function layoutDiff(actual: Placed[], expected: Placed[]): string | null {
  if (actual.length !== expected.length) return `卡数 ${actual.length}，应为 ${expected.length}：${JSON.stringify(actual)}`
  for (const [i, e] of expected.entries()) {
    const a = actual[i]
    if (a === undefined || a.title !== e.title || Math.abs(a.dx - e.dx) > TOL || Math.abs(a.dy - e.dy) > TOL) {
      return `第 ${i + 1} 张 ${JSON.stringify(a)}，应为 ${JSON.stringify(e)}`
    }
  }
  return null
}

export async function expectLayout(win: Page, expected: Placed[]): Promise<void> {
  await expect.poll(async () => layoutDiff(layoutOf(await readWorld(win)), expected), { timeout: 10_000, message: '落位（相对首格）' }).toBeNull()
}

/** 首格右侧 dx、下方 dy 的格子中心没有卡（几何判断，不被遮挡层影响） */
export async function expectCellEmpty(win: Page, dx: number, dy: number): Promise<void> {
  const w = await readWorld(win)
  const a = firstOf(w)
  if (a === undefined) throw new Error('未见甲卡')
  const px = a.x + dx + SLOT_W / 2
  const py = a.y + dy + SLOT_H / 2
  const hit = w.cards.filter((c) => !c.dragging && px >= c.x && px <= c.x + c.width && py >= c.y && py <= c.y + c.height)
  expect(hit.map((c) => c.title), `首格右 ${dx}、下 ${dy} 的格子应留空`).toEqual([])
}

/** 卡整体在画布可视区内（实字可见的几何前提；题名已由 layoutOf 核实） */
export async function expectCardInView(win: Page, title: string): Promise<void> {
  const w = await readWorld(win)
  const c = w.cards.find((x) => x.title === title && !x.dragging)
  const t = w.timeline
  if (c === undefined || t === null) throw new Error(`未见「${title}」或画布`)
  expect(c.x, `${title} 可见（左缘）`).toBeGreaterThanOrEqual(t.x - TOL)
  expect(c.y, `${title} 可见（上缘）`).toBeGreaterThanOrEqual(t.y - TOL)
  expect(c.x + c.width, `${title} 可见（右缘）`).toBeLessThanOrEqual(t.x + t.width + TOL)
  expect(c.y + c.height, `${title} 可见（下缘）`).toBeLessThanOrEqual(t.y + t.height + TOL)
}

/** 松手落定：占位、候选、目标槽全撤；拖卡离流结束且 inline 样式清空；拖后不触发单击选中 */
export async function expectSettled(win: Page, dragged: string): Promise<void> {
  await expect(win.locator('.drag-slot'), '松手后不留占位、候选或目标槽').toHaveCount(0, { timeout: 10_000 })
  await expect(win.locator('.tl-card.dragging')).toHaveCount(0)
  await expect(win.locator('.tl-card.sel'), '拖完不触发单击选中').toHaveCount(0)
  const inline = (): Promise<boolean> =>
    win.evaluate(
      (title) =>
        Array.from(document.querySelectorAll('.month-frame .tl-card[data-node-id]')).some(
          (e) => (e.querySelector('.c-title')?.textContent ?? '') === title && (e as HTMLElement).getAttribute('style') !== null && (e as HTMLElement).getAttribute('style') !== ''
        ),
      dragged
    )
  await expect.poll(inline, { timeout: 10_000, message: '落位飞行结束：拖卡 inline 样式清空' }).toBe(false)
}

// ── 拖中：可选槽行与目标 ──

interface RelSlot {
  dx: number
  dy: number
  w: number
  h: number
  kind: string
  text: string
}
const relSlots = (w: World, a: CardBox): RelSlot[] =>
  w.slots.map((s) => ({ dx: r0(s.x - a.x), dy: r0(s.y - a.y), w: r0(s.width), h: r0(s.height), kind: s.kind, text: s.text }))

/** 全 DOM 恰一个目标槽且实字为「置 入」：返回该槽；不符时返回说明 */
function soleTarget(w: World, a: CardBox): SlotBox | string {
  const targets = w.slots.filter((s) => s.kind === 'target')
  if (targets.length !== 1) return `全 DOM 目标槽（.drag-slot.target）数 ${targets.length}，应为 1；全部槽 ${JSON.stringify(relSlots(w, a))}`
  const t = targets[0]!
  return t.text === SLOT_LABEL ? t : `目标槽实字「${t.text}」，应为「置 入」`
}

/**
 * 拖中某一行（row=1 即首行下 144px 的新行，row=2 再下一行）整排可选槽的核对：槽位数、横坐标（错位行相位＋节距）、
 * 尺寸、非空实字；唯一目标在该行（targetDx 非空时还须落在该列）；其余槽全是候选。返回不符说明，null=相符。
 */
async function rowHeld(win: Page, row: number, count: number, targetDx: number | null): Promise<string | null> {
  const w = await readWorld(win)
  const a = firstOf(w)
  if (a === undefined) return '拖中未见甲卡'
  const dy = PITCH_Y * row
  const want = Array.from({ length: count }, (_, k) => (row % 2 === 1 ? PHASE_ODD : 0) + PITCH_X * k)
  const mine = w.slots.filter((s) => Math.abs(s.y - a.y - dy) <= TOL).sort((p, q) => p.x - q.x)
  const all = relSlots(w, a)
  if (mine.length !== count) return `第 ${row + 1} 行（首格下 ${dy}px）槽位数 ${mine.length}，应为 ${count}；全部槽 ${JSON.stringify(all)}`
  const dxs = mine.map((s) => r0(s.x - a.x))
  if (dxs.some((dx, k) => Math.abs(dx - (want[k] ?? Number.NaN)) > TOL)) {
    return `第 ${row + 1} 行槽位横坐标 ${JSON.stringify(dxs)}，应为 ${JSON.stringify(want)}`
  }
  const t = soleTarget(w, a)
  if (typeof t === 'string') return t
  if (!mine.includes(t)) return `目标槽不在第 ${row + 1} 行；全部槽 ${JSON.stringify(all)}`
  for (const s of mine) {
    if (s.text === '') return `第 ${row + 1} 行横坐标 ${r0(s.x - a.x)} 的槽是空文本`
    if (Math.abs(s.width - SLOT_W) > TOL || Math.abs(s.height - SLOT_H) > TOL) return `槽尺寸 ${s.width}×${s.height}，应为 ${SLOT_W}×${SLOT_H}`
  }
  if (mine.some((s) => s !== t && s.kind !== 'cand')) return `第 ${row + 1} 行非目标槽应全为候选 .drag-slot.cand；全部槽 ${JSON.stringify(all)}`
  if (targetDx !== null && Math.abs(t.x - a.x - targetDx) > TOL) return `目标槽横坐标 ${r0(t.x - a.x)}，应为 ${targetDx}`
  return null
}

export const expectRow = async (win: Page, row: number, count: number, targetDx: number | null = null): Promise<void> => {
  await expect.poll(() => rowHeld(win, row, count, targetDx), { timeout: 5_000, message: `拖中第 ${row + 1} 行整排可选槽与唯一目标` }).toBeNull()
}

/** 拖中唯一目标槽落在相对首格 (dx, dy)、实字「置 入」 */
export async function expectTargetAt(win: Page, dx: number, dy: number): Promise<void> {
  const check = async (): Promise<string | null> => {
    const w = await readWorld(win)
    const a = firstOf(w)
    if (a === undefined) return '拖中未见甲卡'
    const t = soleTarget(w, a)
    if (typeof t === 'string') return t
    if (Math.abs(t.x - a.x - dx) > TOL || Math.abs(t.y - a.y - dy) > TOL) {
      return `目标槽相对首格 (${r0(t.x - a.x)}, ${r0(t.y - a.y)})，应为 (${dx}, ${dy})`
    }
    return null
  }
  await expect.poll(check, { timeout: 5_000 }).toBeNull()
}

/** 拖中恰有被拖卡离流，其余卡（源位预留不是卡）停在 rest 给的位置 */
export async function expectDragging(win: Page, dragged: string, rest: Placed[]): Promise<void> {
  const check = async (): Promise<string | null> => {
    const w = await readWorld(win)
    const moving = w.cards.filter((c) => c.dragging).map((c) => c.title)
    if (moving.length !== 1 || moving[0] !== dragged) return `离流拖卡 ${JSON.stringify(moving)}，应恰为「${dragged}」`
    const diff = layoutDiff(layoutOf(w), rest)
    return diff === null ? null : `拖中其余卡：${diff}`
  }
  await expect.poll(check, { timeout: 5_000 }).toBeNull()
}

/** 下拉后月框比拖前至少高一个行节距，且该行整排在扩展后的月框内、画布可视区内 */
export async function expectFrameGrown(win: Page, held: Held, row: number): Promise<void> {
  const w = await readWorld(win)
  const a = firstOf(w)
  if (a === undefined || w.frame === null || w.timeline === null) throw new Error('未见甲卡、月框或画布')
  expect(r0(w.frame.height), '下拉后月框向下扩展至少一个行节距 144').toBeGreaterThanOrEqual(r0(held.frameHeight) + PITCH_Y - 2)
  const rowSlots = w.slots.filter((s) => Math.abs(s.y - a.y - PITCH_Y * row) <= TOL)
  for (const s of rowSlots) {
    expect(s.y + s.height, '新行在扩展后的月框内').toBeLessThanOrEqual(w.frame.y + w.frame.height + TOL)
    expect(s.x, '新行在画布可视区内（左缘）').toBeGreaterThanOrEqual(w.timeline.x - TOL)
    expect(s.x + s.width, '新行在画布可视区内（右缘）').toBeLessThanOrEqual(w.timeline.x + w.timeline.width + TOL)
  }
}

/** 月框高度回到给定值（临时行撤下） */
export async function expectFrameHeight(win: Page, height: number): Promise<void> {
  const diff = async (): Promise<number> => Math.abs(((await readWorld(win)).frame?.height ?? 0) - height)
  await expect.poll(diff, { timeout: 5_000, message: '月框高度回到拖前' }).toBeLessThanOrEqual(2)
}

// ── 真实指针手势 ──

export interface Held {
  /** 当前指针位置（每次移动后更新） */
  pointer: Pt
  /** 抓取点相对卡左上角的偏移 */
  grab: Pt
  frameBottom: number
  frameHeight: number
}

/** 指针端点须在画布可视区内，且不落在本例会被自动滚动带走的边上；失守=夹具前提问题 */
function guardPoint(w: World, pt: Pt, label: string): void {
  const t = w.timeline
  if (t === null) throw new Error(`夹具前提失守：画布不可见（${label}）`)
  if (pt.x - t.x < EDGE_MARGIN || t.x + t.width - pt.x < EDGE_MARGIN || pt.y - t.y < EDGE_MARGIN || t.y + t.height - pt.y < EDGE_MARGIN) {
    throw new Error(`夹具前提失守：${label} (${r0(pt.x)}, ${r0(pt.y)}) 不在画布可视区内`)
  }
  const zx = t.width * ZONE_RATIO + ZONE_MARGIN
  if (t.room > 2 && (pt.x - t.x < zx || t.x + t.width - pt.x < zx)) {
    throw new Error(`夹具前提失守：${label} 落在左右自动滚动带内（画布横滚余量 ${t.room}px，拖中读数会漂移）`)
  }
  if (t.vroom > 2 && t.y + t.height - pt.y < t.height * ZONE_RATIO + ZONE_MARGIN) {
    throw new Error(`夹具前提失守：${label} 落在底部自动滚动带内`)
  }
}

/** 真实按下：窄窗先滚锚再实测。fromLeft=抓取点距卡左缘的像素（缺省取卡中心；贴左缘抓取用于避开右侧滚动带） */
export async function beginDrag(win: Page, title: string, fromLeft?: number): Promise<Held> {
  await nodeG(win, title).scrollIntoViewIfNeeded()
  const w = await readWorld(win)
  const c = w.cards.find((x) => x.title === title && !x.dragging)
  const a = firstOf(w)
  if (c === undefined || a === undefined || w.frame === null) throw new Error(`起拖前提失守：未见「${title}」、甲卡或月框`)
  const grab = { x: fromLeft ?? c.width / 2, y: c.height / 2 }
  const pointer = { x: c.x + grab.x, y: c.y + grab.y }
  guardPoint(w, pointer, '抓取点')
  await win.mouse.move(pointer.x, pointer.y)
  await win.mouse.down()
  return { pointer, grab, frameBottom: w.frame.y + w.frame.height, frameHeight: w.frame.height }
}

/** 仍按住：移到原框底下拉带。depth=越过拖前月框底缘的像素 */
export async function pullTo(win: Page, held: Held, depth: number): Promise<void> {
  const at = { x: held.pointer.x, y: held.frameBottom + depth }
  guardPoint(await readWorld(win), at, '下拉带落点')
  await win.mouse.move(at.x, at.y, { steps: 8 })
  held.pointer = at
  await expect(win.locator('.tl-card.dragging'), '过阈值后拖卡离流').toHaveCount(1, { timeout: 5_000 })
}

export async function grabToBand(win: Page, title: string, depth = 40, fromLeft?: number): Promise<Held> {
  const held = await beginDrag(win, title, fromLeft)
  await pullTo(win, held, depth)
  return held
}

/** 仍按住：按甲卡当前实测位置移到首格右 dx 的槽位中线。dy 缺省=沿用当前纵深（下拉带内）；给 dy=移到该格中心 */
export async function hoverCell(win: Page, held: Held, dx: number, dy?: number): Promise<void> {
  const w = await readWorld(win)
  const a = firstOf(w)
  if (a === undefined) throw new Error('拖中未见甲卡')
  const at = { x: a.x + dx + SLOT_W / 2, y: dy === undefined ? held.pointer.y : a.y + dy + SLOT_H / 2 }
  guardPoint(w, at, '悬停点')
  await win.mouse.move(at.x, at.y, { steps: 4 })
  held.pointer = at
}

/** 仍按住：移到某卡横向比例处（0.25=左半，落其前） */
export async function hoverCard(win: Page, title: string, fraction: number): Promise<void> {
  const w = await readWorld(win)
  const c = w.cards.find((x) => x.title === title && !x.dragging)
  if (c === undefined) throw new Error(`拖中未见「${title}」`)
  const at = { x: c.x + c.width * fraction, y: c.y + c.height / 2 }
  guardPoint(w, at, `悬停「${title}」`)
  await win.mouse.move(at.x, at.y, { steps: 8 })
}

/** 拖影跟随指针：拖卡中心＝指针＋（半槽减抓取偏移） */
export async function expectGhostAtPointer(win: Page, held: Held): Promise<void> {
  const c = (await readWorld(win)).cards.find((x) => x.dragging)
  if (c === undefined) throw new Error('拖中未见离流拖卡')
  const offX = c.x + c.width / 2 - (held.pointer.x + SLOT_W / 2 - held.grab.x)
  const offY = c.y + c.height / 2 - (held.pointer.y + SLOT_H / 2 - held.grab.y)
  expect(Math.abs(offX), '拖影中心跟随指针（横）').toBeLessThanOrEqual(4)
  expect(Math.abs(offY), '拖影中心跟随指针（纵）').toBeLessThanOrEqual(4)
}

/** 月框右侧 40px 的框外空白点（与下拉带同高）——须在画布可视区内 */
export async function outOfFramePoint(win: Page, y: number): Promise<Pt> {
  const w = await readWorld(win)
  if (w.frame === null || w.timeline === null) throw new Error('未见月框或画布')
  const at = { x: w.frame.x + w.frame.width + 40, y }
  if (at.x > w.timeline.x + w.timeline.width - EDGE_MARGIN) throw new Error('夹具前提失守：月框右侧没有框外空白落点')
  return at
}

export const scrollLeftOf = async (win: Page): Promise<number> => (await readWorld(win)).timeline?.scrollLeft ?? Number.NaN

/** 等自动滚动停稳：相邻两次读数（间隔 120ms）相等才算停；超时抛错，不把仍在滚动的读数当终态 */
export async function scrollSettledAt(win: Page, timeout = 4_000): Promise<number> {
  const until = Date.now() + timeout
  let last = await scrollLeftOf(win)
  while (Date.now() < until) {
    await win.waitForTimeout(120)
    const now = await scrollLeftOf(win)
    if (now === last) return now
    last = now
  }
  throw new Error(`画布横滚 ${String(timeout)}ms 内未停稳（scrollLeft=${String(last)}）`)
}

/** 首拖：丙拖到原框底下拉带的新行右槽并松手。落定与写库由调用方核 */
export async function dropIntoNewRowRight(win: Page): Promise<void> {
  const held = await grabToBand(win, TITLE_C)
  await expectRow(win, 1, 2)
  await hoverCell(win, held, PHASE_ODD + PITCH_X)
  await expectRow(win, 1, 2, PHASE_ODD + PITCH_X)
  await win.mouse.up()
}

// ── 画布与窗格 ──

/** 月框内容盒宽（独立复算：computed width 减横内边距与边框——不经产品函数），只用作容量段前提 */
export const contentWidthOf = (win: Page): Promise<number> =>
  win.evaluate(() => {
    const f = document.querySelector('.month-frame')
    if (!(f instanceof HTMLElement)) return 0
    const cs = getComputedStyle(f)
    return parseFloat(cs.width) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)
  })

const PANES = {
  nav: { toggle: 'lineage-nav', pane: 'lineage-nav-pane' },
  sidebar: { toggle: 'lineage-sidebar', pane: 'lineage-sidebar' }
} as const
type Pane = keyof typeof PANES

/** 窗格开关是动态 testid（展开时只有收起钮，收起时只有展开钮）：等恰一个在场，目标钮在场才点——幂等 */
async function setPane(win: Page, pane: Pane, collapsed: boolean): Promise<void> {
  const { toggle, pane: paneId } = PANES[pane]
  await expect(win.locator(`[data-testid="${toggle}-collapse"], [data-testid="${toggle}-expand"]`)).toHaveCount(1)
  const btn = win.getByTestId(`${toggle}-${collapsed ? 'collapse' : 'expand'}`)
  if ((await btn.count()) > 0) await btn.click()
  const el = win.getByTestId(paneId)
  if (collapsed) await expect(el).toBeHidden()
  else await expect(el).toBeVisible()
}

export const collapseDetails = (win: Page): Promise<void> => setPane(win, 'sidebar', true)
export const expandDetails = (win: Page): Promise<void> => setPane(win, 'sidebar', false)
/** 1024×768 且详情已收起时，收起导航窗格使月框内容宽离开 3/2 段、进入首行 4 槽段 */
export const collapseNav = (win: Page): Promise<void> => setPane(win, 'nav', true)
export const expandNav = (win: Page): Promise<void> => setPane(win, 'nav', false)

/** 1024×768 进脉络、收起详情（见头注）。指针端点与自动滚动带的核对在各手势入口（guardPoint） */
export async function openSlots(app: ElectronApplication): Promise<Page> {
  const win = await ui02OpenNarrow(app)
  await collapseDetails(win)
  return win
}

// ── 活库回读 ──

export interface SlotRow {
  title: string
  slot: number | null
  slotWidth: number | null
  updatedAt: string
}
export type GridPair = readonly [title: string, slot: number | null]

export const slotRows = (dir: string): Promise<SlotRow[]> =>
  liveDbScript(dir, 'all', 'SELECT title, slot, slot_width AS slotWidth, updated_at AS updatedAt FROM lineage_nodes ORDER BY slot, title') as Promise<SlotRow[]>

/** 库内格位：按 slot 排序的 (题名, 槽) 逐行相等；slot_width 缺省核 SLOT_WIDTH，给 null＝自动布局不固化槽宽 */
export function expectGrid(rows: SlotRow[], pairs: readonly GridPair[], width: number | null = SLOT_WIDTH): void {
  expect(rows.map((r) => [r.title, r.slot]), '库内槽位（按 slot 排序）').toEqual(pairs)
  for (const r of rows) {
    if (width === null) expect(r.slotWidth, `${r.title} 自动布局不固化槽宽`).toBeNull()
    else expect(r.slotWidth, `${r.title} 的 slot_width＝同一容量对的最小内容宽`).toBe(width)
  }
}

export async function shot(win: Page, name: string): Promise<void> {
  const dir = process.env.SYNAPSE_SHOT_DIR
  if (dir) await win.screenshot({ path: join(dir, `slots-${name}.png`) })
}
