// UI02 第 6 项（专项验收 2）
/**
 * [UI02 脉络图直接操作·专项验收 2] 月内落槽：原末行已满时实拖下拉，月框扩展的同时新行整排可选；同序异位写入、保留与读回。
 * 需求：docs/design/2026-12-14_folder-workflow-requirements.md「专项验收 UI02」第 2 条。
 * 帮手 ./helpers/ui02-slots（定位、真实指针手势、几何与活库回读——零产品接口直调）。
 *
 * - 槽1 主旅程：1024×768 甲乙丙同月首行三卡。丙拖到原框底下拉带，新行整排两槽与月框扩展同时可见；左右切换各有
 *   唯一目标（实字「置 入」＋相对首格 +100/+300、y+144；拉深 24 与 64 都是 +144）；源位预留不是卡。松手后首行留
 *   甲乙、丙在第二行右槽，库里 slot=0/1/4、slot_width=528。其后收放详情、收起导航窗格跨到首行 4 槽段再展开、
 *   窄窗横滚都不改位、不改库；按钮与键盘各撤重一轮；定稿后关窗重开，按真实题名与库行读回。
 * - 槽2 残行再下拉出满三格的第三行：Esc 取消、框外松手都回弹原位，库行（含 updated_at）与提交数不动。
 * - 槽3 真选空槽：第三行中格（非组末）与前一个空格都能落；丙跨行插到乙前，乙让到空出的第三格。落成紧凑排布
 *   仍是手调，slot_width 仍为 528。
 * - 槽4 展开详情后有横滚余量：拖到画布右缘自动横滚、到左缘滚回，回第三行中格松手仍落所选格。
 *
 * 库里 slot_width 记同一容量对的最小月框内容宽（3/2 即 528）；撤销回自动布局后为空。
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launch } from './e2e-env'
import { settleFrames } from './helpers/lineage-b5-fixtures'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { expectCommitted, panBlank, ui02FreshDir } from './helpers/lineage-ui02'
import { installTopicGate } from './helpers/topic-submit-gate'
import {
  SLOT_WIDTH,
  TITLE_A,
  TITLE_B,
  TITLE_C,
  beginDrag,
  collapseDetails,
  collapseNav,
  contentWidthOf,
  dropIntoNewRowRight,
  expandDetails,
  expandNav,
  expectCardInView,
  expectCellEmpty,
  expectDragging,
  expectFrameGrown,
  expectFrameHeight,
  expectGhostAtPointer,
  expectGrid,
  expectLayout,
  expectRow,
  expectSettled,
  expectTargetAt,
  grabToBand,
  hoverCard,
  hoverCell,
  openSlots,
  outOfFramePoint,
  pullTo,
  readWorld,
  scrollLeftOf,
  scrollSettledAt,
  shot,
  slotRows,
  type GridPair,
  type Placed
} from './helpers/ui02-slots'

const at = (title: string, dx: number, dy: number): Placed => ({ title, dx, dy })
/** 自动布局：首行三卡 */
const AUTO = [at(TITLE_A, 0, 0), at(TITLE_B, 200, 0), at(TITLE_C, 400, 0)]
/** 甲、乙留在首行；拖丙时仍在流内的两张卡 */
const ROW0_AB = AUTO.slice(0, 2)
/** 丙换到第二行右槽：次序仍是甲乙丙，位置变了 */
const MANUAL_RIGHT = [...ROW0_AB, at(TITLE_C, 300, 144)]
const THIRD_MIDDLE = [...ROW0_AB, at(TITLE_C, 200, 288)]
const ROW1_LEFT = [...ROW0_AB, at(TITLE_C, 100, 144)]
/** 丙插到乙前：乙让到空出的第三格 */
const YIELD = [at(TITLE_A, 0, 0), at(TITLE_C, 200, 0), at(TITLE_B, 400, 0)]
const grid = (...pairs: Array<[string, number | null]>): GridPair[] => pairs
// 槽号按行容量顺排：首行 3 格（0–2）、第二行 2 格（3–4）、第三行 3 格（5–7）
const AUTO_GRID = grid([TITLE_A, 0], [TITLE_B, 1], [TITLE_C, 2])
const RIGHT_GRID = grid([TITLE_A, 0], [TITLE_B, 1], [TITLE_C, 4])
const ROW1_LEFT_GRID = grid([TITLE_A, 0], [TITLE_B, 1], [TITLE_C, 3])
const THIRD_MIDDLE_GRID = grid([TITLE_A, 0], [TITLE_B, 1], [TITLE_C, 6])
const YIELD_GRID = grid([TITLE_A, 0], [TITLE_C, 1], [TITLE_B, 2])
/** 月框内容宽所在容量段的界：行容量 N=⌊(W+72)/200⌋、错位行 M=⌊(W−28)/200⌋——3/2 为 528≤W<628，首行 4 槽自 728 起 */
const PAIR_32_MIN = 528
const PAIR_32_MAX = 628
const FOUR_COL_MIN = 728

interface World {
  dir: string
  app: ElectronApplication
  win: Page
}

/** 每题独立数据目录与进程：种子→启动→写观测门→1024×768 进脉络编辑态并收起详情→首行三卡；结束关当前进程 */
async function withWorld(body: (w: World) => Promise<void>): Promise<void> {
  const dir = await ui02FreshDir()
  const app = await launch(dir)
  const w: World = { dir, app, win: await app.firstWindow() }
  try {
    await installTopicGate(app)
    w.win = await openSlots(app)
    await expectLayout(w.win, AUTO)
    await body(w)
  } finally {
    await w.app.close()
  }
}

/** 关掉当前进程，用同一数据目录重开并回到同一入口（定稿重开用） */
async function reopen(w: World): Promise<void> {
  await w.app.close()
  w.app = await launch(w.dir)
  w.win = await openSlots(w.app)
}

/** 第 n 笔 op 提交 committed，且库内格位相符 */
async function expectCommittedGrid(w: World, op: string, n: number, pairs: readonly GridPair[], width: number | null = SLOT_WIDTH): Promise<void> {
  await expectCommitted(w.app, op, n)
  expectGrid(await slotRows(w.dir), pairs, width)
}

/** 松手后的终局：落定、落位、第 n 笔落槽提交与库内格位 */
async function landed(w: World, expected: Placed[], n: number, pairs: readonly GridPair[]): Promise<void> {
  await expectSettled(w.win, TITLE_C)
  await expectLayout(w.win, expected)
  await expectCommittedGrid(w, 'slot-reroute', n, pairs)
}

/** 取消或框外回弹后的终局：落定、月框高度回拖前、丙回第二行右槽 */
async function bouncedBack(win: Page, frameHeight: number): Promise<void> {
  await expectSettled(win, TITLE_C)
  await expectFrameHeight(win, frameHeight)
  await expectLayout(win, MANUAL_RIGHT)
}

/** 首拖：丙落到新行右槽并写库 */
async function droppedRight(w: World): Promise<void> {
  await dropIntoNewRowRight(w.win)
  await landed(w, MANUAL_RIGHT, 1, RIGHT_GRID)
}

/** 落位后的两个空位：首行第三格与第二行左格 */
async function expectGapsKept(win: Page): Promise<void> {
  await expectCellEmpty(win, 400, 0)
  await expectCellEmpty(win, 100, 144)
}

test('UI02-槽1 丙拖到原框底下拉带：新行整排两槽与月框扩展同时可见，左右切换各有唯一目标；松手首行留甲乙、丙落第二行右槽并写库；收放详情、收放导航窗格跨容量段与窄窗横滚不丢位，按钮和键盘撤重，定稿重开读回', async () => {
  test.slow()
  await withWorld(async (w) => {
    const win = w.win

    // 实拖丙到原框底下拉带：月框扩展与整排新行同时出现，拉深 24 与 64 都是首格下 144；源位预留不是卡（首行只留甲、乙）
    const held = await beginDrag(win, TITLE_C)
    for (const depth of [24, 64]) {
      await pullTo(win, held, depth)
      await expectRow(win, 1, 2)
      await expectFrameGrown(win, held, 1)
    }
    await expectDragging(win, TITLE_C, ROW0_AB)
    for (const [dx, name] of [
      [100, 'left'],
      [300, 'right'],
      [100, 'left-again'],
      [300, 'right-again']
    ] as const) {
      await hoverCell(win, held, dx)
      await expectRow(win, 1, 2, dx)
      await expectGhostAtPointer(win, held)
      if (name === 'left' || name === 'right') await shot(win, `new-row-${name}`)
    }

    // 真实松手：首行留甲乙、第二行左槽留空、丙在第二行右槽；同序异位写库
    await win.mouse.up()
    await landed(w, MANUAL_RIGHT, 1, RIGHT_GRID)
    await expectGapsKept(win)
    await shot(win, 'dropped')

    // 收放详情：可视宽度变了，行列与空位不变
    await expandDetails(win)
    await expectLayout(win, MANUAL_RIGHT)
    await collapseDetails(win)
    await expectLayout(win, MANUAL_RIGHT)

    // 跨容量段反例：收起导航窗格后内容宽进入首行 4 槽段——按实时宽度重排会把丙挪到第二行左格；行列、空位仍按落位的 3/2
    await collapseNav(win)
    expect(await contentWidthOf(win), '夹具前提：收起导航窗格后月框内容宽进入首行 4 槽段').toBeGreaterThanOrEqual(FOUR_COL_MIN)
    await expectLayout(win, MANUAL_RIGHT)
    await expectGapsKept(win)
    await expandNav(win)
    const back = await contentWidthOf(win)
    expect(back, '夹具前提：展开导航窗格后回到 3/2 段（下界）').toBeGreaterThanOrEqual(PAIR_32_MIN)
    expect(back, '夹具前提：展开导航窗格后回到 3/2 段（上界）').toBeLessThan(PAIR_32_MAX)
    await expectLayout(win, MANUAL_RIGHT)

    // 窄窗横滚：拖空白平移画布，丙仍实字可见、相对首格不动；收放与横滚都不改库、不提交
    await expandDetails(win)
    await panBlank(win, -80)
    await expectLayout(win, MANUAL_RIGHT)
    await expectCardInView(win, TITLE_C)
    await panBlank(win, 80)
    await expectLayout(win, MANUAL_RIGHT)
    await settleFrames(win)
    await expectCommittedGrid(w, 'slot-reroute', 1, RIGHT_GRID)

    // 撤重：按钮一轮、键盘一轮。撤销回自动布局（不固化槽宽），重做回手动排布
    const undo = win.getByTestId('lineage-undo')
    const redo = win.getByTestId('lineage-redo')
    const roundTrip = async (byButton: boolean, n: number): Promise<void> => {
      if (byButton) {
        await expect(undo).toBeEnabled()
        await undo.click()
      } else await win.keyboard.press('Control+z')
      await expectCommittedGrid(w, 'undo', n, AUTO_GRID, null)
      await expectLayout(win, AUTO)
      if (byButton) {
        await expect(redo).toBeEnabled()
        await redo.click()
      } else await win.keyboard.press('Control+Shift+z')
      await expectCommittedGrid(w, 'redo', n, RIGHT_GRID)
      await expectLayout(win, MANUAL_RIGHT)
    }
    await roundTrip(true, 1)
    await roundTrip(false, 2)

    // 定稿后关窗重开：真实题名、空位与库行读回
    await finalizeTopicS(win, w.app)
    await expect(undo).toBeDisabled()
    await reopen(w)
    await expectLayout(w.win, MANUAL_RIGHT)
    await expectGapsKept(w.win)
    await expect(w.win.locator('.month-tag')).toHaveText('5 月 · 3 篇')
    expectGrid(await slotRows(w.dir), RIGHT_GRID)
    await shot(w.win, 'reopened')
  })
})

test('UI02-槽2 残行再下拉出满三格的第三行：Esc 取消和框外松手都回弹原位、临时行撤下，零写入', async () => {
  test.slow()
  await withWorld(async (w) => {
    const win = w.win
    await droppedRight(w)
    const before = await slotRows(w.dir)

    // Esc 取消（仍按着鼠标）：新行与目标全撤，丙回第二行右槽
    const esc = await grabToBand(win, TITLE_C)
    await expectRow(win, 2, 3)
    await shot(win, 'third-row')
    await win.keyboard.press('Escape')
    await win.mouse.up()
    await bouncedBack(win, esc.frameHeight)

    // 框外松手：移出月框后没有有效目标，回弹原位
    const out = await grabToBand(win, TITLE_C)
    await expectRow(win, 2, 3)
    const outside = await outOfFramePoint(win, out.pointer.y)
    await win.mouse.move(outside.x, outside.y, { steps: 6 })
    await expect(win.locator('.drag-slot.target'), '框外没有有效落点').toHaveCount(0)
    await win.mouse.up()
    await bouncedBack(win, out.frameHeight)

    await settleFrames(win)
    await expectCommitted(w.app, 'slot-reroute', 1)
    expect(await slotRows(w.dir), 'Esc 与框外回弹零写入（含 updated_at）').toEqual(before)
  })
})

test('UI02-槽3 真选空槽：第三行中格与前一个空格都能落；丙跨行插到乙前时乙让位到空出的第三格', async () => {
  test.slow()
  await withWorld(async (w) => {
    const win = w.win
    await droppedRight(w)

    // 第三行中格（不是组末）
    const held = await grabToBand(win, TITLE_C)
    await expectRow(win, 2, 3)
    await hoverCell(win, held, 200)
    await expectRow(win, 2, 3, 200)
    await shot(win, 'third-middle')
    await win.mouse.up()
    await landed(w, THIRD_MIDDLE, 2, THIRD_MIDDLE_GRID)

    // 前一个空格：第二行左格。次序不变，只动丙
    const left = await beginDrag(win, TITLE_C)
    await hoverCell(win, left, 100, 144)
    await expectTargetAt(win, 100, 144)
    await win.mouse.up()
    await landed(w, ROW1_LEFT, 3, ROW1_LEFT_GRID)

    // 跨行让位：丙从第二行插到乙前，乙让到首行空出的第三格（拖中已预览），月框收回一行；紧凑排布仍是手调
    await beginDrag(win, TITLE_C)
    await hoverCard(win, TITLE_B, 0.25)
    await expectTargetAt(win, 200, 0)
    await expectDragging(win, TITLE_C, [at(TITLE_A, 0, 0), at(TITLE_B, 400, 0)])
    await shot(win, 'yield-preview')
    await win.mouse.up()
    await landed(w, YIELD, 4, YIELD_GRID)
  })
})

test('UI02-槽4 拖到画布左右缘自动横滚：回到第三行中格松手仍落在所选格', async () => {
  test.slow()
  await withWorld(async (w) => {
    const win = w.win
    await droppedRight(w)

    // 展开详情后画布比月框窄：贴丙左缘抓取（抓中心会落进右侧滚动带）
    await expandDetails(win)
    const canvas = (await readWorld(win)).timeline
    if (canvas === null) throw new Error('未见画布')
    expect(canvas.room, '夹具前提：展开详情后画布有横滚余量').toBeGreaterThanOrEqual(150)
    const held = await grabToBand(win, TITLE_C, 40, 14)
    await expectRow(win, 2, 3)

    // 停在画布右缘自动横滚到头；再停到左缘滚回
    const start = await scrollLeftOf(win)
    const band = held.pointer.y
    await win.mouse.move(canvas.x + canvas.width - 8, band, { steps: 4 })
    await expect.poll(() => scrollLeftOf(win), { timeout: 5_000, message: '停在画布右缘时画布自动横滚' }).toBeGreaterThan(start + 20)
    const right = await scrollSettledAt(win)
    expect(right, '右缘自动横滚的幅度').toBeGreaterThanOrEqual(start + 60)
    await win.mouse.move(canvas.x + 40, band, { steps: 6 })
    await expect.poll(() => scrollLeftOf(win), { timeout: 5_000, message: '停在画布左缘时画布自动横滚回' }).toBeLessThan(right - 20)
    const left = await scrollSettledAt(win)
    expect(left, '左缘自动横滚回的幅度').toBeLessThanOrEqual(right - 60)

    // 内容已随横滚移动：按甲卡当前位置回到第三行中格再松手
    await hoverCell(win, held, 200)
    await expectRow(win, 2, 3, 200)
    await shot(win, 'autoscroll-third-middle')
    await win.mouse.up()
    await landed(w, THIRD_MIDDLE, 2, THIRD_MIDDLE_GRID)
  })
})
