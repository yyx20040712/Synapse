/**
 * [W11-G 回炉 B1] 画线（edge-draw）真实旅程（兄弟 helper——不注册 test、不
 * import .spec.ts；由登记 spec tests/e2e/w3-lineage-isolation.spec.ts 发起，
 * w9-edge-reconnect-journey 同型）。真实指针链：编辑模式选画线工具（实线）→
 * 源卡右中锚按下→拖到目标卡左中锚→松手=画线（useDrawLine/anchor-consistency
 * 同径——W1 隔离档此前无真实画线手势证据，B1 闭合面）。断言：恰一条
 * edge-draw W1 单元（past 恰一＋unitId=UUID 形唯一单元标识；B8 零入项由
 * w11-u-lineage-toolbar/w9-edge 单测件锁，e2e 面=版本恰进——w3 spec W11-U 注
 * 同款口径）＋SQLite 行端态（from/to/label/dashed/color）＋真实键撤/重往返
 * （undo 行消失、redo 同 id 复行）＋真实卡题实字。断言写前自检：种子初态先
 * poll 成立、poll 断言全 await、键间留 settle 拍（⑦续派修复同款防御垫）。
 */
import { expect, type Page } from '@playwright/test'
import { liveDbScript } from './e2e-env'
import { nodeRows, topicSnapshot } from './helpers/w8-history-fixture'

interface EdgeRow { id: string; from_node: string; to_node: string; label: string; dashed: number; color: string }

const gotoLineage = async (win: Page): Promise<void> => {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
}

const card = (win: Page, title: string) =>
  win.locator('.tl-card[data-node-id]').filter({ hasText: title })

/** 全边行实读（独立夹零种子边——在场的边恒为本旅程所画）。 */
const edgeRowsOf = async (userData: string): Promise<EdgeRow[]> =>
  (await liveDbScript(userData, 'all', 'SELECT id, from_node, to_node, label, dashed, color FROM lineage_edges', [])) as EdgeRow[]

/**
 * 旅程主体（种子=两卡＋零边，由登记 spec 的 setupStage seed 注入；主图缺省视
 * 图零切换——W9④ 同口径）。断言：真实拖拽画线入链（恰一条 edge-draw）＋SQLite
 * 行；Ctrl+Z 行消失；Ctrl+Y 同 id 复行。
 */
export async function runEdgeDrawJourney(win: Page, userData: string, titles: [string, string]): Promise<void> {
  const [titleA, titleB] = titles
  await gotoLineage(win)
  await expect(card(win, titleA!)).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('lineage-mode-edit').click()
  // 种子自检：两卡行在、零边（画线前的空基线）
  await expect.poll(async () => (await nodeRows(userData, titleA!)).length, { timeout: 10_000 }).toBe(1)
  await expect.poll(async () => (await nodeRows(userData, titleB!)).length, { timeout: 10_000 }).toBe(1)
  await expect.poll(async () => (await edgeRowsOf(userData)).length, { timeout: 10_000 }).toBe(0)
  const beforeSnap = await topicSnapshot(win)
  expect(beforeSnap.past).toHaveLength(0)

  // 真实指针链画线（lineage-anchor-consistency 同径：实线工具→源右中锚按下→
  // 目标左中锚松手；两卡同行 1024 视口全可见——零缩放零滚动）
  await win.getByTestId('lineage-tool-solid').click()
  const srcBox = await card(win, titleA!).boundingBox()
  const tgtBox = await card(win, titleB!).boundingBox()
  if (srcBox === null || tgtBox === null) throw new Error('卡不可见')
  await win.mouse.move(srcBox.x + srcBox.width, srcBox.y + srcBox.height / 2)
  await win.mouse.down()
  await win.mouse.move(tgtBox.x, tgtBox.y + tgtBox.height / 2, { steps: 8 })
  await expect(win.getByTestId('draw-preview')).toBeAttached({ timeout: 5_000 }) // 画线会话预览在场（真实手势中段证据）
  await win.waitForTimeout(150) // 末帧解锚提交拍（换端旅程同款防御垫）
  await win.mouse.up()
  // 画线端态：恰一条 edge-draw 单元（唯一 unitId=UUID 形）＋SQLite 行
  await expect.poll(async () => (await edgeRowsOf(userData)).length, { timeout: 10_000 }).toBe(1)
  const row = (await edgeRowsOf(userData))[0]!
  const aNodeId = (await nodeRows(userData, titleA!))[0]!.id
  const bNodeId = (await nodeRows(userData, titleB!))[0]!.id
  expect(row.from_node).toBe(aNodeId)
  expect(row.to_node).toBe(bNodeId)
  expect(row.label).toBe('待命名') // label=当前色行名快照（P-14 继承制——新库缺省首行名）
  expect(row.dashed).toBe(0) // 实线工具
  const afterSnap = await topicSnapshot(win)
  expect(afterSnap.version).toBe(beforeSnap.version + 1)
  expect(afterSnap.past.map((u) => u.command)).toEqual(['edge-draw'])
  expect(afterSnap.past[0]!.unitId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) // 唯一单元标识=UUID 形
  expect(afterSnap.future).toHaveLength(0)
  await expect(card(win, titleA!)).toContainText(titleA!) // 真实卡题实字（非几何全绿）
  await expect(card(win, titleB!)).toContainText(titleB!)

  // Ctrl+Z：行消失（撤画边=删除端态）；Ctrl+Y：同 id 复行
  await win.keyboard.press('Control+z')
  await win.waitForTimeout(1200) // undo 尾链 settle 拍（⑦续派修复同款防御垫）
  await expect.poll(async () => (await edgeRowsOf(userData)).length, { timeout: 10_000 }).toBe(0)
  const undoneSnap = await topicSnapshot(win)
  expect(undoneSnap.past).toHaveLength(0)
  expect(undoneSnap.future).toHaveLength(1)
  await win.keyboard.press('Control+y')
  await win.waitForTimeout(1200)
  await expect.poll(async () => (await edgeRowsOf(userData)).length, { timeout: 10_000 }).toBe(1)
  const redone = (await edgeRowsOf(userData))[0]!
  expect(redone.id).toBe(row.id) // 撤/重恢复原 id（非重建）
  expect(redone.from_node).toBe(aNodeId)
  expect(redone.to_node).toBe(bNodeId)
  const snapEnd = await topicSnapshot(win)
  expect(snapEnd.past.map((u) => u.command)).toEqual(['edge-draw'])
  expect(snapEnd.future).toHaveLength(0)
}
