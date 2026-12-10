/**
 * [W11-G] 换端（edge-reconnect）真实旅程（兄弟 helper——不注册 test、不 import
 * .spec.ts；由登记 spec tests/e2e/w3-lineage-isolation.spec.ts 发起，w9-remove-
 * node-journey 同型）。真实指针链：编辑模式左键选边→双击加点（真实 via 手势
 * ——不直写 via 坐标，直写造 blocked 路由无命中层）→端点圆柄按下→拖到第三卡
 * 左中锚→松手=换端（use-edge-edit onEndDown 同径）；断言隔离链恰一条
 * edge-reconnect 单元＋SQLite 双锚/via/label 端态同步（被抓端新锚、固定端保持、
 * 换端清 via、label 从实际行保持）＋W8 键盘撤/重（undo 恢复旧端锚与原 via、
 * redo 复换端复清）＋真实卡题实字。断言写前自检（slice7 §8 教训）：种子初态先
 * poll 成立、poll 断言全 await、键间留 settle 拍（⑦续派修复同款防御垫）。
 */
import { expect, type Page } from '@playwright/test'
import { liveDbScript, switchLineageGraph } from './e2e-env'
import { nodeRows, topicSnapshot } from './helpers/w8-history-fixture'

export const RC_FOLDER = 'w9-folder-rc'
const EDGE_LABEL = 'W11 换端边'

interface EdgeRow { id: string; from_node: string; to_node: string; label: string; via: string | null; from_anchor: string | null; to_anchor: string | null }

const gotoLineage = async (win: Page): Promise<void> => {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
}

const card = (win: Page, title: string) =>
  win.locator('.tl-card[data-node-id]').filter({ hasText: title })

const edgeRowByLabel = async (userData: string): Promise<EdgeRow> =>
  (await liveDbScript(userData, 'get', 'SELECT id, from_node, to_node, label, via, from_anchor, to_anchor FROM lineage_edges WHERE label = ?', [EDGE_LABEL])) as EdgeRow

/**
 * 旅程主体（种子=三卡＋甲→乙 manual 边，由登记 spec 的 setupStage seed 注入；
 * via 由旅程内双击真实手势落点）。断言：真实拖拽换端入链（恰一条
 * edge-reconnect）＋SQLite 端态；Ctrl+Z 恢复旧端锚与原 via；Ctrl+Y 复换端复清。
 */
export async function runEdgeReconnectJourney(win: Page, userData: string, titles: [string, string, string]): Promise<void> {
  const [titleA, , titleC] = titles // 乙卡身份只经 DB 行比对（before.to_node），无 DOM 断言需求
  await gotoLineage(win)
  await switchLineageGraph(win, RC_FOLDER, 'W11 换端图')
  await expect(card(win, titleA!)).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('lineage-mode-edit').click()
  // 种子自检：边行在、三卡行在（via 尚空——旅程内真实双击落点）
  await expect.poll(async () => (await edgeRowByLabel(userData))?.id ?? null, { timeout: 10_000 }).not.toBeNull()
  await expect.poll(async () => (await nodeRows(userData, titleA!)).length, { timeout: 10_000 }).toBe(1)
  await expect.poll(async () => (await nodeRows(userData, titleC!)).length, { timeout: 10_000 }).toBe(1)

  // 缩场：三卡同行在 1024×768（侧板占右缘）下丙卡越出可见内容域——逐档缩放
  // 使三卡全入视口，全程零滚动（滚动后解锚映射基不随滚重采——换端落点会静默
  // 取消；缩放触发路由重算=重采基，见 edge-overlay-geom/use-lineage-routes）
  const fitOnce = async (): Promise<{ ok: boolean; reason: string }> =>
    await win.evaluate(() => {
      const t = document.querySelector('.timeline')
      if (!(t instanceof HTMLElement)) return { ok: false, reason: 'timeline 缺失' }
      const tb = t.getBoundingClientRect()
      const cards = [...document.querySelectorAll('.tl-card[data-node-id]')].map((c) => c.getBoundingClientRect())
      const allInside = cards.every((r) => r.left >= tb.left && r.right <= tb.right)
      return { ok: allInside, reason: allInside ? 'fit' : `卡越界(${cards.map((r) => Math.round(r.right)).join(',')}>${Math.round(tb.right)})` }
    })
  for (let i = 0; i < 4; i += 1) {
    const fit = await fitOnce()
    if (fit.ok) break
    const zoomOut = win.getByTestId('lineage-zoom-out')
    if (await zoomOut.isDisabled()) throw new Error(`缩放下限仍越界：${fit.reason}`)
    await zoomOut.click()
  }
  const fit = await fitOnce()
  if (!fit.ok) throw new Error(`缩放后三卡未全入视口：${fit.reason}`)

  // 真实左键选边（命中层按几何直点——W9④ 同款；单拍 click=选中非双击加点）
  const hit = win.locator('[data-testid="tl-edge-hits"] path[data-edge-id]').first()
  await expect(hit).toBeAttached({ timeout: 10_000 })
  const hitBox = await hit.boundingBox()
  if (hitBox === null || hitBox.width <= 0) throw new Error('边命中层无几何')
  await win.mouse.click(hitBox.x + Math.min(20, hitBox.width / 2), hitBox.y + hitBox.height / 2)
  // 真实双击加点=via 手势（W9④ 同款：线段中点双击→via 落库；Esc 收线型选择器）
  const dblPoint = await hit.boundingBox()
  if (dblPoint === null || dblPoint.width <= 0) throw new Error('边命中层无几何（双击前）')
  await win.mouse.dblclick(dblPoint.x + Math.min(36, dblPoint.width / 2), dblPoint.y + dblPoint.height / 2)
  await expect.poll(async () => (await edgeRowByLabel(userData)).via, { timeout: 10_000 }).not.toBeNull()
  // Esc 收双击首拍开的线型选择器（Esc 同时清选中态——W-5；重选后再抓柄）
  await win.keyboard.press('Escape')
  const before = await edgeRowByLabel(userData)
  expect(before.from_node).not.toBe(before.to_node) // 甲→乙
  // 重选（Esc 清选中；via 链后重读命中层几何——路由形状已变）
  const hitBox2 = await hit.boundingBox()
  if (hitBox2 === null || hitBox2.width <= 0) throw new Error('边命中层无几何（重选前）')
  await win.mouse.click(hitBox2.x + Math.min(20, hitBox2.width / 2), hitBox2.y + hitBox2.height / 2)
  // 端点圆柄在场（选中态手柄集）→ 抓 to 端柄
  const toHandle = win.locator('[data-testid="edge-handle-end"][data-end="to"]')
  await expect(toHandle).toBeAttached({ timeout: 10_000 })
  const handleBox = await toHandle.boundingBox()
  if (handleBox === null) throw new Error('端点柄无几何')
  // 目标丙卡几何（本段起零滚动/零缩放——抓柄与落点同一基）
  const cCard = card(win, titleC!)
  const cBox = await cCard.boundingBox()
  if (cBox === null) throw new Error('目标卡不可见')
  await win.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
  await win.mouse.down()
  await win.mouse.move(cBox.x + 2, cBox.y + cBox.height / 2, { steps: 10 })
  await expect(win.locator('[data-testid="edge-handle-end"][data-end="to"]')).toHaveAttribute('data-active', '1', { timeout: 5_000 }) // reconnect 会话已激活（phase=reconnect）
  await win.waitForTimeout(150) // 末拍解锚 setState 提交拍——finish 读 stateRef 须见末次解锚（否则 anchor=null=静默取消）
  await win.mouse.up()
  // 换端端态：SQLite 被抓端新锚＋固定端保持＋via 清＋label 保持；恰一条单元
  await expect.poll(async () => (await edgeRowByLabel(userData)).to_node, { timeout: 10_000 }).not.toBe(before.to_node)
  const after = await edgeRowByLabel(userData)
  expect(after.id).toBe(before.id) // 同一条边（非重建）
  expect(after.from_node).toBe(before.from_node) // 固定端保持
  expect(after.to_node).not.toBe(before.to_node) // 被抓端=第三卡
  expect(after.via).toBeNull() // 换端清 via（重算自动路径）
  expect(after.label).toBe(before.label) // label 从实际行保持
  expect(after.to_anchor).not.toBeNull() // 被抓端新锚=落点锚
  const cNodeId = (await nodeRows(userData, titleC!))[0]!.id
  expect(after.to_node).toBe(cNodeId)
  const afterCommit = await topicSnapshot(win)
  expect(afterCommit.past.at(-1)).toMatchObject({ command: 'edge-reconnect', domain: 'lineage', scopeId: [RC_FOLDER] })
  expect(afterCommit.past.some((u) => u.command === 'edge-via')).toBe(true) // 双击 via 单元在前（真实手势链）
  expect(afterCommit.future).toHaveLength(0)
  await expect(card(win, titleC!)).toContainText(titleC!) // 真实卡题实字（非几何全绿）

  // Ctrl+Z：恢复旧端锚（种子未钉定=null）与原 via
  await win.keyboard.press('Control+z')
  await win.waitForTimeout(1200) // undo 尾链 settle 拍（⑦续派修复同款防御垫）
  await expect.poll(async () => (await edgeRowByLabel(userData)).to_node, { timeout: 10_000 }).toBe(before.to_node)
  const undone = await edgeRowByLabel(userData)
  expect(undone.via).toBe(before.via) // 原 via（双击落点）恢复
  expect(undone.to_anchor ?? null).toEqual(before.to_anchor ?? null) // 冻结旧端锚精确恢复
  expect(undone.from_anchor ?? null).toEqual(before.from_anchor ?? null)
  const afterUndo = await topicSnapshot(win)
  expect(afterUndo.past.map((u) => u.command)).toEqual(['edge-via']) // 只撤换端（via 单元留 past）
  expect(afterUndo.future).toHaveLength(1)

  // Ctrl+Y 再换端对称（终态=换端端态）
  await win.keyboard.press('Control+y')
  await win.waitForTimeout(1200)
  await expect.poll(async () => (await edgeRowByLabel(userData)).to_node, { timeout: 10_000 }).toBe(cNodeId)
  const redone = await edgeRowByLabel(userData)
  expect(redone.via).toBeNull()
  expect(redone.to_anchor).not.toBeNull()
  const snapEnd = await topicSnapshot(win)
  expect(snapEnd.past.map((u) => u.command)).toEqual(['edge-via', 'edge-reconnect'])
  expect(snapEnd.future).toHaveLength(0)
  await expect(card(win, titleA!)).toContainText(titleA!)
  await expect(card(win, titleC!)).toContainText(titleC!)
}
