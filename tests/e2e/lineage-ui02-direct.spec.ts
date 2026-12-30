// UI02 第 4 项（专项验收 1）
/**
 * [UI02 脉络图直接操作·专项验收 1] 选一次虚线，两笔之间不切模式。
 * 需求：docs/design/2026-12-14_folder-workflow-requirements.md「专项验收 UI02」第 1 条。
 * 从首次进图直接选虚线一次，其后不再重选。
 * 帮手 ./helpers/lineage-ui02（定位、真实指针手势与终态读取——零产品接口直调）。
 *
 * - UI02-1 锚点显隐与连续两笔：指针远离卡边时静态锚隐藏，接近右中/左中时该卡 12 锚可见并出
 *   吸附指示；甲→乙、乙→丙两笔都落成虚线，起终点逐笔由用户拖出；落空不建边，线型沿用。
 * - UI02-2 两笔之间穿插：卡身单击出真实详情、专用钮聚焦/取消/清除、双击开原文后返回同图线型
 *   仍在、调已有线、空白平移、右键建笔记、原月实拖调序；各步之后边端与条数不变。
 *
 * Esc、近边只亮本卡与三档缩放下的交叉拖动见 lineage-ui02-origin；落点容差、重复拒绝
 * 与主动取消线型见 lineage.spec 的 T3/T12b/C2a/E-ESC-01。
 */
import { join } from 'node:path'
import { test, expect, type Locator } from '@playwright/test'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { launch } from './e2e-env'
import { dragCardOntoCard } from './helpers/w8-graph-gestures'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { installTopicGate } from './helpers/topic-submit-gate'
import { nodeG, settleFrames } from './helpers/lineage-b5-fixtures'
import {
  UI02_TITLES,
  blankBelowFrame,
  dragAnchorToAnchor,
  edgePoint,
  selectDashedOnce,
  expectCommitted,
  expectDashedEdges,
  expectDashedHeld,
  expectEdgeRows,
  expectSameRowReachable,
  lineMid,
  monthTitles,
  nodeIdOf,
  panBlank,
  ui02FreshDir,
  ui02OpenNarrow,
  type EdgeEnds
} from './helpers/lineage-ui02'

const NOTE_TEXT = 'UI02 两笔之间的笔记'

test('UI02-8 首次进图即可画线，标记两卡后能查看线名和调线，清空不撤销选择或线型', async () => {
  const app = await launch(await ui02FreshDir())
  try {
    await installTopicGate(app)
    const win = await ui02OpenNarrow(app)
    const [A, B] = UI02_TITLES
    const dashed = win.getByTestId('lineage-tool-dashed')
    const toggle = win.getByTestId('lineage-focus-toggle')
    const count = win.getByTestId('lineage-focus-count')
    const clear = win.getByTestId('lineage-focus-clear')
    await expect(dashed).toBeEnabled()
    await expect(toggle).toBeDisabled()
    await expect(clear).toBeDisabled()
    await dashed.click()
    await dragAnchorToAnchor(win, A, B)
    await expectCommitted(app, 'edge-draw', 1)
    for (const title of [A, B]) {
      const card = nodeG(win, title)
      await card.click()
      await expect(card).not.toHaveClass(/\bfocused\b/)
      await expect(win.locator('.insp-title')).toHaveText(title)
      await toggle.click()
      await expect(card).toHaveClass(/\bfocused\b/)
    }
    await expect(count).toHaveText('聚焦 2')
    await expectSameRowReachable(win, ['lineage-tool-dashed', 'lineage-focus-toggle', 'lineage-focus-clear'])
    await clear.click()
    await expect(count).toHaveCount(0)
    await expect(clear).toBeDisabled()
    await expect(nodeG(win, B)).toHaveClass(/\bsel\b/)
    await expect(dashed).toHaveAttribute('aria-pressed', 'true')

    // 用菜单真实改名；提示不能挡住该线的下一次选择。
    const { x, y } = await lineMid(win)
    await win.mouse.click(x, y, { button: 'right' })
    await win.getByRole('menuitem', { name: '命名' }).click()
    const input = win.getByTestId('edge-rename-input')
    await input.fill('管网研究的依据')
    await input.press('Enter')
    await expect(win.getByTestId('edge-menu')).toHaveCount(0)
    await win.keyboard.press('Escape')
    const away = await blankBelowFrame(win, 'left')
    await win.mouse.move(away.x, away.y)
    await win.mouse.move(x, y)
    await expect(win.getByTestId('tl-edge-tooltip')).toHaveText('管网研究的依据')
    await win.mouse.click(x, y)
    await expect(win.getByTestId('edge-handles')).toBeVisible()
    await expect(dashed).toHaveAttribute('aria-pressed', 'true')
    await finalizeTopicS(win)
  } finally {
    await app.close()
  }
})

test('UI02-1 锚点平时隐藏、近卡边才显示：选一次虚线连续画两笔，落空不建边且线型沿用', async () => {
  test.slow()
  const dir = await ui02FreshDir()
  const app = await launch(dir)
  try {
    await installTopicGate(app)
    const win = await ui02OpenNarrow(app)
    await selectDashedOnce(win)
    const [A, B, C] = UI02_TITLES
    const card = (title: string): Locator => nodeG(win, title)
    const dots = (title: string): Locator => card(title).locator('.card-anchor-dot:visible')
    const hint = win.getByTestId('draw-anchor-hint')
    const far = async () => await blankBelowFrame(win, 'middle')

    // 指针远离卡边（月框下方空白）：静态锚全部隐藏
    let blank = await far()
    await win.mouse.move(blank.x, blank.y)
    await settleFrames(win)
    await expect(win.locator('.card-anchor-dot:visible')).toHaveCount(0)

    // 接近甲右中 → 该卡 12 锚可见＋吸附指示；移到乙左中 → 乙同之
    await card(A).scrollIntoViewIfNeeded()
    await card(B).scrollIntoViewIfNeeded()
    const [ra, rb] = await Promise.all([card(A).boundingBox(), card(B).boundingBox()])
    if (ra === null || rb === null) throw new Error('甲/乙卡不可见')
    await win.mouse.move(ra.x + ra.width - 2, ra.y + ra.height / 2)
    await expect(dots(A)).toHaveCount(12)
    await expect(hint).toHaveCount(1)
    await win.mouse.move(rb.x + 2, rb.y + rb.height / 2)
    await expect(dots(B)).toHaveCount(12)
    await expect(hint).toHaveCount(1)
    // 再次远离 → 两卡锚与吸附指示都收起
    await win.mouse.move(blank.x, blank.y)
    await expect(dots(A)).toHaveCount(0)
    await expect(dots(B)).toHaveCount(0)
    await expect(hint).toHaveCount(0)

    // 第一笔：甲右中 → 乙左中
    await dragAnchorToAnchor(win, A, B)
    const pairs: EdgeEnds[] = [[await nodeIdOf(win, A), 'r1', await nodeIdOf(win, B), 'l1']]
    await expectDashedEdges(win, pairs)
    await expectCommitted(app, 'edge-draw', 1)

    // 落空：乙右中拖到空白松手 → 不建边、无提示、线型沿用
    const start = await edgePoint(win, B, 'right')
    blank = await far()
    await win.mouse.move(start.x - 2, start.y)
    await expect(hint).toHaveCount(1)
    await win.mouse.down()
    await win.mouse.move(blank.x, blank.y, { steps: 6 })
    await win.mouse.up()
    await settleFrames(win)
    await expect(win.getByText('落点未在连接点上，未创建连线')).toHaveCount(0)
    await expectDashedEdges(win, pairs)
    await expectDashedHeld(win)

    // 第二笔：新起点（乙右中）新终点（丙左中）→ 仍是虚线
    await dragAnchorToAnchor(win, B, C)
    pairs.push([await nodeIdOf(win, B), 'r1', await nodeIdOf(win, C), 'l1'])
    await expectDashedEdges(win, pairs)
    await expectCommitted(app, 'edge-draw', 2) // 落空零提交：两笔恰两次提交
    await expectDashedHeld(win)

    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
    await finalizeTopicS(win)
    await expectEdgeRows(dir, pairs)
  } finally {
    await app.close()
  }
})

test('UI02-2 两笔之间不切模式：选卡看详情、专用钮聚焦与清除、开原文返回线型仍在、调已有线、空白平移、右键建笔记、原月实拖调序', async () => {
  test.slow()
  const dir = await ui02FreshDir()
  const app = await launch(dir)
  try {
    await installTopicGate(app)
    const win = await ui02OpenNarrow(app)
    const [A, B, C] = UI02_TITLES
    const cardA = nodeG(win, A)
    const cardB = nodeG(win, B)
    const graphTitle = win.getByTestId('lineage-graph-title')
    await expect(graphTitle).toHaveText('主图')
    await selectDashedOnce(win)

    // 第一笔：甲右中 → 乙左中（虚线）
    await dragAnchorToAnchor(win, A, B)
    const idB = await nodeIdOf(win, B)
    const pairs: EdgeEnds[] = [[await nodeIdOf(win, A), 'r1', idB, 'l1']]
    await expectDashedEdges(win, pairs)
    await expectCommitted(app, 'edge-draw', 1)

    // 卡身单击：未命中锚点（无吸附指示）→ 选中并显示真实详情；不建边
    await cardB.click()
    await expect(cardB).toHaveClass(/\bsel\b/)
    const panel = win.getByTestId('lineage-side-panel')
    await expect(panel.locator('.insp-title')).toHaveText(B)
    await expect(panel).toContainText('2020-05')
    await expect(win.getByTestId('card-goto-reader')).toBeVisible()
    await expect(win.getByTestId('draw-anchor-hint')).toHaveCount(0)
    await expectDashedEdges(win, pairs)
    await expectDashedHeld(win)

    // 专用聚焦钮：加聚焦（不压暗其他文献）→ 再选不改聚焦标记 → 取消 → 再加 → 清空
    const toggle = win.getByTestId('lineage-focus-toggle')
    await toggle.click()
    await expect(cardB).toHaveClass(/\bfocused\b/)
    await expect(cardB).toHaveCSS('outline-style', 'solid')
    await expect(cardB).toHaveCSS('outline-width', '2px')
    await expect(cardB).toHaveCSS('outline-offset', '1px')
    const shotDir = process.env.SYNAPSE_SHOT_DIR
    if (shotDir) await win.screenshot({ path: join(shotDir, 'ui02-focus.png') })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(win.getByRole('tooltip')).toContainText('取消')
    await expect(win.locator('.tl-card.focused')).toHaveCount(1)
    const opacity = await win.locator('.tl-card').evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity))
    expect(opacity, '聚焦不降低其他文献的可读性').toEqual(['1', '1', '1'])
    await expect(win.locator('.tl-card.dim, .tl-edge.dim')).toHaveCount(0)
    await cardB.click()
    await expect(cardB).toHaveClass(/\bfocused\b/)
    await toggle.click()
    await expect(cardB).not.toHaveClass(/\bfocused\b/)
    await toggle.click()
    await expect(cardB).toHaveClass(/\bfocused\b/)
    await win.getByTestId('lineage-focus-clear').click()
    await expect(win.locator('.tl-card.focused')).toHaveCount(0)
    await expectDashedEdges(win, pairs)
    // 窄窗：选择、实线、虚线、聚焦、清空聚焦同排，滚入后可点
    await expectSameRowReachable(win, [
      'lineage-tool-select',
      'lineage-tool-solid',
      'lineage-tool-dashed',
      'lineage-focus-toggle',
      'lineage-focus-clear'
    ])

    // 双击卡身开原文 → 返回同一图：线型仍在
    await cardA.dblclick()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(cardA).toBeVisible({ timeout: 10_000 })
    await expect(graphTitle).toHaveText('主图')
    await expectDashedHeld(win)
    await expectDashedEdges(win, pairs)

    // 调已有线：单击线身出调整手柄 → 双击加控制点 → 拖手柄；端与条数不变
    await cardA.scrollIntoViewIfNeeded()
    const line = win.locator('path.tl-edge').first()
    const mid = await lineMid(win)
    const length = (): Promise<number> => line.evaluate((p) => (p as SVGPathElement).getTotalLength())
    const lengthBefore = await length()
    await win.mouse.click(mid.x, mid.y)
    await expect(win.getByTestId('edge-handles')).toBeVisible({ timeout: 5_000 })
    await expect(win.locator('[data-testid="edge-handle-end"]')).toHaveCount(2)
    await win.mouse.dblclick(mid.x, mid.y)
    const vertex = win.locator('[data-testid="edge-handle-vertex"]')
    await expect(vertex).toHaveCount(1, { timeout: 5_000 })
    await expectCommitted(app, 'edge-via', 1)
    const vb = await vertex.boundingBox()
    if (vb === null) throw new Error('顶点柄不可见')
    const vx = vb.x + vb.width / 2
    const vy = vb.y + vb.height / 2
    await win.mouse.move(vx, vy)
    await win.mouse.down()
    // 此处两锚同高，唯一控制点的 y 受两端约束。水平拖出吸附区，核对手柄确实移动，
    // 不能拿仍然共线的 path 形状是否变化代替控制点位置。
    await win.mouse.move(vx + 16, vy, { steps: 5 })
    await win.mouse.up()
    await expect.poll(() => line.getAttribute('data-route'), { timeout: 10_000 }).toBe('manual-override')
    await expectCommitted(app, 'edge-via', 2)
    await expect.poll(async () => (await vertex.boundingBox())?.x ?? 0).toBeGreaterThan(vb.x + 8)
    expect(await length()).toBeCloseTo(lengthBefore, 1)
    await expectDashedEdges(win, pairs)

    // 拖空白平移画布
    await panBlank(win, -80)
    await expectDashedEdges(win, pairs)

    // 右键空白新建悬浮笔记 → 输入 → 空白单击收口提交
    const at = await blankBelowFrame(win, 'right')
    await win.mouse.click(at.x, at.y, { button: 'right' })
    const menu = win.getByTestId('note-anchor-menu')
    await expect(menu).toBeVisible({ timeout: 5_000 })
    await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
    await win.locator('.tl-note-input').fill(NOTE_TEXT)
    const away = await blankBelowFrame(win, 'left')
    await win.mouse.click(away.x, away.y)
    await expect(win.locator('.tl-note-text')).toHaveText(NOTE_TEXT)
    await expectCommitted(app, 'floating-note-add', 1)
    await expectDashedEdges(win, pairs)

    // 调序的 DOM 可先于落库变化；核实这次落位确实已写入后，再起下一笔。
    await dragCardOntoCard(win, A, B, 0.75)
    await expect.poll(() => monthTitles(win), { timeout: 10_000 }).toEqual([B, A, C])
    await expectCommitted(app, 'slot-reroute', 1)
    await expect(win.locator('.month-frame')).toHaveCount(1)
    await expectDashedEdges(win, pairs)
    await expectDashedHeld(win)

    // 明确从调序后的甲重新起笔，不继承上一笔的乙端。
    await dragAnchorToAnchor(win, A, C)
    pairs.push([await nodeIdOf(win, A), 'r1', await nodeIdOf(win, C), 'l1'])
    await expectDashedEdges(win, pairs)
    await expectCommitted(app, 'edge-draw', 2)
    await expectDashedHeld(win)

    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
    await finalizeTopicS(win)
    await expectEdgeRows(dir, pairs)
  } finally {
    await app.close()
  }
})
