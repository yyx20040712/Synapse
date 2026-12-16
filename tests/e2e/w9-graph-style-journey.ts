/**
 * [W9⑤ e2e 长旅程 helper]（不注册 test、不 import .spec.ts——由登记 spec
 * tests/e2e/w3-lineage-isolation.spec.ts 发起；w3 组同文件锁④⑤，只追加不改④例）。
 * 真实菜单真字＋SQLite 行交叉：
 * 1) LineTypeMenu 行内改名（真实工具组色板输入+Enter）→ 菜单真字回显＋
 *    `lineTypeNames:__main__` meta 行＋W1 栈版本；
 * 2) 既有边线形/颜色（编辑模式右键边命中层→线形与颜色菜单真字→虚线色点）→
 *    SQLite 边行只改 dashed/color（label 原样）；
 * 3) 工具栏撤/重：边样式与色行名各自整组对翻，版本单调，卡片/行名实字在
 *    （[W12-E1① 批一] 撤重入口迁工具栏真实钮——原专口 seam 消费者迁离）。
 * win32 1024×768 窄视口：交互前滚动锚定。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow, seedLineageGraph, liveDbScript } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'
import { historyActiveRuntime } from '../utils/history-e2e-case'

const EDGE_LABEL = 'W9 样式边'
const NODE_A = 'W9 样式端甲卡'
const NODE_B = 'W9 样式端乙卡'
const PAPER_A = 'w9-style-paper-a'
const PAPER_B = 'w9-style-paper-b'
const META_KEY = 'lineTypeNames:__main__'
const NEW_NAME = '主色行名'
const STYLE_COLOR = '#c2447f'

async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // 隔离档口径同 w3 登记 spec（historyActiveRuntime 派生包目录——guard 在发起 spec）；
  // W12-E3 §6.1：缺省 launch 不注入 rollout。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    waitDomContentLoaded: true
  })
}

// [W12-E1① 批一] 撤/重入口=工具栏真实钮（编辑态工具栏在场已证——LineageToolbar
// 三模式常驻；可用性=课题级方向可执行态投影，点击走 runGlobalHistory 同一入场槽）。
const toolbarSeam = async (win: Page, direction: 'undo' | 'redo'): Promise<void> => {
  const btn = win.getByTitle(direction === 'undo' ? '撤销' : '重做')
  await expect(btn).toBeEnabled({ timeout: 5_000 })
  await btn.click()
}

async function stack(win: Page): Promise<{ version: number; past: number; future: number }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    return { version: snapshot.data.version, past: snapshot.data.past.length, future: snapshot.data.future.length }
  })
}

const metaRow = async (userData: string): Promise<string | null> => {
  const rows = await liveDbScript(userData, 'all', 'SELECT value FROM lineage_graph_meta WHERE key = ?', [META_KEY]) as Array<{ value: string }>
  return rows.length === 0 ? null : rows[0]!.value
}

const edgeRow = async (userData: string): Promise<{ label: string; dashed: number; color: string } | null> => {
  const rows = await liveDbScript(userData, 'all', 'SELECT label, dashed, color FROM lineage_edges WHERE label = ?', [EDGE_LABEL]) as Array<{ label: string; dashed: number; color: string }>
  return rows.length === 0 ? null : rows[0]!
}

export async function runW9GraphStyleJourney(): Promise<void> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w9-style-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()

  for (const [paperId, title] of [[PAPER_A, NODE_A], [PAPER_B, NODE_B]] as const) {
    const bytes = createTinyPdf(`${PDF_KNOWN_TEXT} ${paperId}`) // sha UNIQUE——按 id 区分内容
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, title, paperId)
  }
  await seedLineageGraph(userData, {
    nodes: [
      { paperId: PAPER_A, title: NODE_A, year: 2026 },
      { paperId: PAPER_B, title: NODE_B, year: 2026 }
    ],
    edges: [{ from: PAPER_A, to: PAPER_B, label: EDGE_LABEL }]
  })

  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_A }).scrollIntoViewIfNeeded()
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_A })).toBeVisible({ timeout: 10_000 })
    await win.getByTestId('lineage-mode-edit').click()
    // ── 1) 色行名：工具组展开实线色板→行内改名→Enter（真实输入路径）──
    await win.getByTestId('lineage-tool-solid-expand').click()
    const rowName = win.locator('.linetype-row').first().locator('[data-testid="lineage-linetype-name"]')
    await rowName.click()
    const input = win.getByTestId('lineage-linetype-name-input')
    await expect(input).toBeVisible()
    await input.fill(NEW_NAME)
    await input.press('Enter')
    await expect(win.locator('.linetype-row').first().locator('[data-testid="lineage-linetype-name"]')).toHaveText(NEW_NAME) // 菜单真字回显
    await expect.poll(async () => await metaRow(userData)).toBe(JSON.stringify(['主色行名', '待命名', '待命名', '待命名', '待命名', '待命名']))
    expect(await stack(win)).toEqual({ version: 1, past: 1, future: 0 })
    // ── 2) 既有边线形/颜色：右键边命中层→菜单真字→虚线色点──
    const hit = win.locator('[data-testid="tl-edge-hits"] path[data-edge-id]').first()
    await expect(hit).toBeAttached({ timeout: 10_000 })
    const box = await hit.boundingBox()
    if (box === null || box.width <= 0) throw new Error('边命中层无几何')
    await win.locator('.tl-card[data-node-id]').first().scrollIntoViewIfNeeded()
    await win.mouse.click(box.x + Math.min(20, box.width / 2), box.y + box.height / 2, { button: 'right' })
    await expect(win.getByTestId('edge-menu-title')).toContainText(`线「${EDGE_LABEL}」`) // 菜单真字=边名实字
    await win.locator(`[aria-label="虚线 ${STYLE_COLOR}"]`).click()
    await expect.poll(async () => await edgeRow(userData)).toMatchObject({ label: EDGE_LABEL, dashed: 1, color: STYLE_COLOR })
    expect(await stack(win)).toEqual({ version: 2, past: 2, future: 0 })
    // ── 3) 工具栏撤/重：各自整组对翻──
    await toolbarSeam(win, 'undo')
    // 种子边 DDL 缺省色 '#3a5bd9' 经读面色板钳制归一色板首色（014 遗留 DEFAULT，
    // F-UIRES-03 C1 值域读面恒真）——undo 精确恢复应用可见值 '#1e3a8a'
    await expect.poll(async () => await edgeRow(userData)).toMatchObject({ dashed: 0, color: '#1e3a8a' })
    expect(await stack(win)).toEqual({ version: 3, past: 1, future: 1 })
    await toolbarSeam(win, 'redo')
    await expect.poll(async () => await edgeRow(userData)).toMatchObject({ dashed: 1, color: STYLE_COLOR })
    await toolbarSeam(win, 'undo') // 再撤：先撤栈顶边样式（v5），再撤色行名（v6 整组回默认）
    await expect.poll(async () => await edgeRow(userData)).toMatchObject({ dashed: 0 })
    await toolbarSeam(win, 'undo')
    await expect.poll(async () => await metaRow(userData)).toBe(JSON.stringify(['待命名', '待命名', '待命名', '待命名', '待命名', '待命名']))
    expect(await stack(win)).toEqual({ version: 6, past: 0, future: 2 })
    await toolbarSeam(win, 'redo') // 重做=撤销逆序：先色行名（v7）再边样式（v8）
    await expect.poll(async () => await metaRow(userData)).toBe(JSON.stringify([NEW_NAME, '待命名', '待命名', '待命名', '待命名', '待命名']))
    await toolbarSeam(win, 'redo')
    await expect.poll(async () => await edgeRow(userData)).toMatchObject({ dashed: 1, color: STYLE_COLOR })
    expect(await stack(win)).toEqual({ version: 8, past: 2, future: 0 })
    // [W12-E1① 批一] 工具栏撤/重真实点击会收起行名菜单（原 seam evaluate 无焦点
    // 位移、菜单保持展开）——末段菜单真字断言前经真实展开钮重开菜单（同一入口，
    // 回显=按最新组态整组重渲染的行名实字，强度等价）
    await win.getByTestId('lineage-tool-solid-expand').click()
    await expect(win.locator('.linetype-row').first().locator('[data-testid="lineage-linetype-name"]')).toHaveText(NEW_NAME)
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_A })).toContainText(NODE_A) // 卡片实字在
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: NODE_B })).toContainText(NODE_B)
  } finally {
    await app.close()
  }
}
