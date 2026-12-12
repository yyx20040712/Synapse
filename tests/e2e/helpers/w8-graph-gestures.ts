/**
 * W8 图手势助手（批三拆件申报：w8-history-fixture 行数预算 ≤190 不扩——沿
 * w8-topic-bridge-audit 先例拆件；消费面=w8-graph-scope-isolation /
 * w8-global-history-isolation / w8-wrong-graph-isolation 三 spec）：
 * - ensureEditMode：拖卡=edit 模式专属（card-drag-session 模式闸 pointerdown
 *   即拒）——按 aria-pressed 幂等进入，不翻转已处编辑态的会话。
 * - dragCardOntoCard：真实指针拖卡（CI 1024×768 口径：拖前滚动锚定＋拖拽时点
 *   实测 rect——禁拖前快照；W9⑦ mouse 链同型）。fraction=落点在目标卡宽度比
 *   例（0.75=右半插其后 / 0.25=左半插其前——card-drag-grid 中心线判读）；
 *   拖中须见 .drag-slot 置入占位实字（真实候选层证据，非仅几何）。
 * - renameEdgeViaMenu：编辑态命中层右键→菜单真字→「命名」→fill→Enter（W9④
 *   w3-lineage-isolation 同型）；提交后菜单收口断言。
 * 三者均经既有 renderer 编辑命令→隔离链真实提交（slot-reroute / edge-label
 * 保留成员），不经任何专口；本件零断言以外副作用。
 */
import { expect, type Page } from '@playwright/test'

/** 幂等进入编辑模式（拖卡/命中层手势前置——模式闸 card-drag-session U5）。 */
export async function ensureEditMode(win: Page): Promise<void> {
  const edit = win.getByTestId('lineage-mode-edit')
  if ((await edit.getAttribute('aria-pressed')) !== 'true') await edit.click()
}

/** 回浏览模式（拖卡/命中层手势收口——非手势按键步保持原例的浏览态前置）。 */
export async function exitToBrowse(win: Page): Promise<void> {
  const browse = win.getByTestId('lineage-mode-browse')
  if ((await browse.getAttribute('aria-pressed')) !== 'true') await browse.click()
}

/** 真实拖卡落另一卡（from→to；fraction=目标卡横向落点比例）。拖拽时点实测
 *  两卡 rect，落点插入位=card-drag-grid insertIndexFromGrid（中心线判读）。 */
export async function dragCardOntoCard(win: Page, fromTitle: string, toTitle: string, fraction: number): Promise<void> {
  const boxOf = async (title: string) => {
    const card = win.locator('.tl-card[data-node-id]').filter({ hasText: title })
    await card.scrollIntoViewIfNeeded()
    const b = await card.boundingBox()
    if (b === null) throw new Error(`卡不可见：${title}`)
    return b
  }
  const a = await boxOf(fromTitle)
  const b = await boxOf(toTitle)
  await win.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await win.mouse.down()
  await win.mouse.move(b.x + b.width * fraction, b.y + b.height / 2, { steps: 8 })
  await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
  await win.mouse.up()
}

/** 真实边改名（编辑态命中层右键→菜单真字→命名→fill→Enter→菜单收口）。 */
export async function renameEdgeViaMenu(win: Page, edgeId: string, fromLabel: string, newLabel: string): Promise<void> {
  const hit = win.locator(`[data-testid="tl-edge-hits"] path[data-edge-id="${edgeId}"]`)
  await expect(hit).toBeAttached({ timeout: 10_000 })
  const box = await hit.boundingBox()
  if (box === null || box.width <= 0) throw new Error('边命中层无几何')
  await win.locator('.tl-card[data-node-id]').first().scrollIntoViewIfNeeded()
  await win.mouse.click(box.x + Math.min(20, box.width / 2), box.y + box.height / 2, { button: 'right' })
  await expect(win.getByTestId('edge-menu-title')).toContainText(`线「${fromLabel}」`)
  await win.getByRole('menuitem', { name: '命名' }).click()
  const input = win.getByTestId('edge-rename-input')
  await expect(input).toBeVisible()
  await input.fill(newLabel)
  await input.press('Enter')
  await expect(win.getByTestId('edge-menu')).toBeHidden()
}
