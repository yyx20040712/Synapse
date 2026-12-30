/**
 * [W11-X] 排序旅程与 B8 首撤共用真实手势＋只读行助手（兄弟 helper——不注册 test、
 * 不 import .spec.ts；不移植旧测试驱动，不复制整条 G 旅程）。全部变更动作走真实
 * 控件手势（画线/双击 via/拖卡槽位/选区高亮/真实导入钮）；行读取=活库子进程只读
 * （liveDbScript），禁运行中 SQL 改 slot/via/批注/时戳。点击与等待回显分离：高亮
 * 助手只到真实点击为止，提交/回执等待归调用方（传输门事件或 UI 实字）。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { arrangeDialogs } from '../../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../../utils/controlled-attempt'
import { createTinyPdf } from '../../utils/pdf-factory'
import { liveDbScript } from '../e2e-env'

export const cardLoc = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

/** 真实卡题序（.month-frame 内 .tl-card 文本——locator.evaluateAll 注入 eval 在本
 *  runner×Electron 组合会触发主窗 close（w9⑦ 定位适配），必须用 win.evaluate）。 */
export async function frameTitles(win: Page, titles: readonly string[]): Promise<string[]> {
  return win.evaluate((ts) => [...document.querySelectorAll('.month-frame .tl-card')].map((e) => ts.find((t) => (e.textContent ?? '').includes(t)) ?? ''), [...titles])
}

/** 进图后等待画布就绪。 */
export async function openGraphEdit(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(cardLoc(win, '')).not.toHaveCount(0, { timeout: 10_000 })
  await expect(win.getByTestId('lineage-tool-solid')).toBeEnabled()
}

/** 真实指针链画线（w9-edge-draw-journey 同径：实线工具→源右中按下→目标左中松手；
 *  拖前滚动锚定＋拖拽时点实测 rect——CI 窄视口同款防御）。 */
export async function drawEdgeGesture(win: Page, srcTitle: string, dstTitle: string): Promise<void> {
  await win.getByTestId('lineage-tool-solid').click()
  await cardLoc(win, srcTitle).scrollIntoViewIfNeeded()
  await cardLoc(win, dstTitle).scrollIntoViewIfNeeded()
  const src = await cardLoc(win, srcTitle).boundingBox()
  const dst = await cardLoc(win, dstTitle).boundingBox()
  if (src === null || dst === null) throw new Error('卡不可见：画线手势前置失败')
  await win.mouse.move(src.x + src.width, src.y + src.height / 2)
  await win.mouse.down()
  await win.mouse.move(dst.x, dst.y + dst.height / 2, { steps: 8 })
  await expect(win.getByTestId('draw-preview')).toBeAttached({ timeout: 5_000 })
  await win.waitForTimeout(150) // 末帧解锚提交拍（换端旅程同款防御垫）
  await win.mouse.up()
}

/** 双击命中路径加 via（w9④ 同径：线段起端 36px 处真实双击）。时序=W9④/探针同款：
 *  双击→调用方注入的 via 落库轮询→Escape（双击首拍开的线型选择器在 via 落库前被
 *  Escape 关闭会回滚刚落的点——先证两例均「先 poll 后 Escape」）。 */
export async function addViaByDoubleClick(win: Page, waitForVia: () => Promise<boolean>, edgeId?: string): Promise<void> {
  const hit = edgeId === undefined
    ? win.locator('[data-testid="tl-edge-hits"] path[data-edge-id]').first()
    : win.locator(`[data-testid="tl-edge-hits"] path[data-edge-id="${edgeId}"]`)
  await expect(hit).toBeAttached({ timeout: 10_000 })
  const box = await hit.boundingBox()
  if (box === null || box.width <= 0) throw new Error('边命中层无几何')
  await win.mouse.dblclick(box.x + Math.min(36, box.width / 2), box.y + box.height / 2)
  await expect.poll(waitForVia, { timeout: 10_000 }).toBe(true) // 先落库后收弹层
  await win.keyboard.press('Escape') // 收编辑态/弹层
}

/** 图主保存定稿（隔离档=W1 课题定稿——调用方断言 lineage-finalize-result 实字）。 */
export async function finalizeGraph(win: Page): Promise<void> {
  await win.getByTestId('lineage-save-btn').click()
  await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
}

/** 真实高亮：选区→选区栏高亮点击（到此为止——不等待「标注 N 条」回显）。 */
export async function clickHighlight(win: Page, paperTitle: string, textLine: string): Promise<void> {
  await win.getByText(paperTitle).first().dblclick()
  const line = win.locator('.textLayer span').filter({ hasText: textLine }).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
}

/** 真实拖卡槽位重排（w9⑦ 同径：拖前滚动锚定、拖拽时点实测 rect、「置 入」实字后松手）。 */
export async function dragCardToSlot(win: Page, fromTitle: string, toTitle: string): Promise<void> {
  const boxOf = async (title: string) => {
    const c = cardLoc(win, title)
    await c.scrollIntoViewIfNeeded()
    const b = await c.boundingBox()
    if (b === null) throw new Error(`卡不可见：${title}`)
    return b
  }
  const a = await boxOf(fromTitle)
  const b = await boxOf(toTitle)
  await win.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await win.mouse.down()
  await win.mouse.move(b.x + b.width * 0.75, b.y + b.height / 2, { steps: 8 })
  await expect(win.locator('.drag-slot:not(.cand)')).toHaveText('置 入', { timeout: 5_000 })
  await win.mouse.up()
}

/** 真实导入钮导入（dialog 桩→导入 PDF→标题可见；不同标题内容不同=sha 唯一）。 */
export async function importPdfsViaButton(app: ElectronApplication, win: Page, userData: string, titles: readonly string[]): Promise<void> {
  const attemptDir = currentAttemptDirIfLinux()
  const files = titles.map((t) => {
    const f = join(userData, `${t}.pdf`)
    mkdirSync(dirname(f), { recursive: true })
    writeFileSync(f, Buffer.from(createTinyPdf(t)))
    return f
  })
  await arrangeDialogs(app, attemptDir, { open: files })
  await win.getByRole('button', { name: '导入 PDF', exact: true }).click()
  for (const t of titles) await expect(win.getByText(t, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
}

// ── 只读行助手（活库子进程；禁运行中写） ──

export interface SlotRow { title: string; slot: number | null; x: number | null; y: number | null }

export async function slotRows(userData: string): Promise<SlotRow[]> {
  return liveDbScript(userData, 'all', 'SELECT title, slot, x, y FROM lineage_nodes ORDER BY slot, title', []) as Promise<SlotRow[]>
}

export async function edgeViaRaw(userData: string): Promise<string | null> {
  const row = await liveDbScript(userData, 'get', 'SELECT id, via FROM lineage_edges', []) as { id: string; via: string | null } | null
  return row?.via ?? null
}

export async function edgeIdOf(userData: string): Promise<string | null> {
  const row = await liveDbScript(userData, 'get', 'SELECT id FROM lineage_edges', []) as { id: string } | null
  return row?.id ?? null
}

export interface AnnotationRow {
  id: string; paper_id: string; page: number; kind: string; color: string
  quote_text: string; prefix_text: string; suffix_text: string
  start_offset: number; end_offset: number; rects_json: string
}

export async function annotationRows(userData: string): Promise<AnnotationRow[]> {
  return liveDbScript(userData, 'all', 'SELECT id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text, start_offset, end_offset, rects_json FROM annotations ORDER BY id', []) as Promise<AnnotationRow[]>
}

/** 删除事件计数（guard 触发器落账——撤销删除实证来源=028 触发器）。 */
export async function deletionCount(userData: string, entity: string, id: string): Promise<number> {
  const row = await liveDbScript(userData, 'get', 'SELECT COUNT(*) AS c FROM deletion_events WHERE entity = ? AND id = ?', [entity, id]) as { c: number } | null
  return row?.c ?? 0
}
