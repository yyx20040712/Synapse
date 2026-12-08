/**
 * [W9⑧] 删节点级联真实旅程（兄弟 helper——不注册 test、不 import .spec.ts；
 * 从登记 spec w8-graph-scope-isolation.ts 发起）。真实节点右键菜单「删除节点」
 * →隔离链恰一条 remove-node 单元＋SQLite 三集合端态同步（节点/级联边缺席、
 * 存留边 via 清）＋文献行原样；W8 键盘撤=恢复原 id 节点/级联边/原 via 且原卡
 * 题实字可见（恢复的原节点），重=再删。断言写前自检（slice7 §8 教训）：
 * 种子初序先 poll 成立、poll 断言全 await、键间留 settle 拍（undo 尾链多走两
 * 轮——⑦续派修复同款防御垫，非正确性依赖）。
 */
import { expect, type Page } from '@playwright/test'
import { liveDbScript, switchLineageGraph } from './e2e-env'
import { nodeRows, scalarQuery, topicSnapshot } from './helpers/w8-history-fixture'

export const RM_FOLDER = 'w9-folder-rm'
const EDGE_CASC = 'W9 删除级联边'
const EDGE_SURV = 'W9 删除存留边'

const gotoLineage = async (win: Page): Promise<void> => {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
}

const card = (win: Page, title: string) =>
  win.locator('.tl-card[data-node-id]').filter({ hasText: title })

/** 卡题序读口（page.evaluate——本 runner×Electron 组合下 locator 注入 eval 会
 *  触发主进程 close 误报，⑦同款规避；文本实字断言非几何全绿）。 */
const frameTitles = (win: Page, titles: string[]): Promise<string[]> =>
  win.evaluate((list) => {
    return [...document.querySelectorAll('.month-frame .tl-card')].map(
      (e) => list.find((t) => (e.textContent ?? '').includes(t)) ?? ''
    )
  }, titles)

const edgeRowByLabel = async (userData: string, label: string): Promise<{ id: string; via: string | null } | null> =>
  (await liveDbScript(userData, 'get', 'SELECT id, via FROM lineage_edges WHERE label = ?', [label])) as { id: string; via: string | null } | null

/**
 * 旅程主体（种子=独立夹三卡同年月 slot 0/1/2＋甲→乙级联边＋乙→丙存留 via 边
 * ——由登记 spec 的 setupStage seed 注入）。断言：菜单删除整组一次提交
 * （SQLite 端态＋文献原样）；Ctrl+Z 恢复原 id 节点/级联边/原 via 且原卡题实
 * 字；Ctrl+Y 再删对称。
 */
export async function runRemoveNodeJourney(win: Page, userData: string, titles: [string, string, string]): Promise<void> {
  const [titleA, titleB, titleC] = titles
  await gotoLineage(win)
  await switchLineageGraph(win, RM_FOLDER, 'W9 删除图')
  await expect(card(win, titleA!)).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('lineage-mode-edit').click()
  // 布防卫：初序=种子序（种子先自检——slice7 §8 教训）
  await expect.poll(async () => await frameTitles(win, titles), { timeout: 10_000 }).toEqual(titles)
  await expect.poll(async () => (await nodeRows(userData, titleA!)).length, { timeout: 10_000 }).toBe(1)
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_CASC)) !== null, { timeout: 10_000 }).toBe(true)
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_SURV))?.via ?? null, { timeout: 10_000 }).not.toBeNull()
  const idBefore = (await nodeRows(userData, titleA!))[0]!.id

  // 真实节点菜单删除甲（1024×768：右键前滚动锚定）
  await card(win, titleA!).scrollIntoViewIfNeeded()
  await card(win, titleA!).click({ button: 'right' })
  await win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
  // 整组端态：卡缺席＋节点行缺席＋级联边缺席＋存留边 via 清＋恰一条 remove-node 单元
  await expect.poll(async () => await frameTitles(win, titles), { timeout: 10_000 }).toEqual([titleB!, titleC!])
  await expect.poll(async () => (await nodeRows(userData, titleA!)).length, { timeout: 10_000 }).toBe(0)
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_CASC)), { timeout: 10_000 }).toBeNull()
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_SURV))?.via ?? null, { timeout: 10_000 }).toBeNull()
  const afterDelete = await topicSnapshot(win)
  expect(afterDelete.past.at(-1)).toMatchObject({ command: 'remove-node', domain: 'lineage', scopeId: [RM_FOLDER] })
  expect(afterDelete.future).toHaveLength(0)
  const paperCount = await scalarQuery(userData, 'SELECT COUNT(*) AS c FROM papers WHERE folder_id = ?', [RM_FOLDER])
  expect(paperCount).toBe(3) // 文献行全程原样（删点不触 papers）

  // Ctrl+Z：恢复的原节点（同 id＋原卡题实字可见）＋级联边＋原 via
  await win.keyboard.press('Control+z')
  await win.waitForTimeout(1200) // undo 尾链 settle 拍（⑦续派修复同款防御垫）
  await expect.poll(async () => await frameTitles(win, titles), { timeout: 10_000 }).toEqual(titles)
  await expect(card(win, titleA!)).toBeVisible({ timeout: 10_000 })
  await expect.poll(async () => (await nodeRows(userData, titleA!))[0]?.id, { timeout: 10_000 }).toBe(idBefore)
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_CASC)) !== null, { timeout: 10_000 }).toBe(true)
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_SURV))?.via ?? null, { timeout: 10_000 }).not.toBeNull()
  const afterUndo = await topicSnapshot(win)
  expect(afterUndo.past).toHaveLength(0) // undo 移项：past 空
  expect(afterUndo.future).toHaveLength(1) // 原单元入 future 首

  // Ctrl+Y 再删对称（终态=删除端态）
  await win.keyboard.press('Control+y')
  await win.waitForTimeout(1200)
  await expect.poll(async () => await frameTitles(win, titles), { timeout: 10_000 }).toEqual([titleB!, titleC!])
  await expect.poll(async () => (await nodeRows(userData, titleA!)).length, { timeout: 10_000 }).toBe(0)
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_CASC)), { timeout: 10_000 }).toBeNull()
  await expect.poll(async () => (await edgeRowByLabel(userData, EDGE_SURV))?.via ?? null, { timeout: 10_000 }).toBeNull()
  const snapEnd = await topicSnapshot(win)
  expect(snapEnd.past).toHaveLength(1)
  expect(snapEnd.future).toHaveLength(0)
  expect(await scalarQuery(userData, 'SELECT COUNT(*) AS c FROM papers WHERE folder_id = ?', [RM_FOLDER])).toBe(paperCount)
}
