/**
 * [F-NOTECLICK-01] P2 提交① NOTECLICK 笔记旅程助手（lineage-note-reopen.spec
 * 消费；提交② NOTEFOCUS 复用扩展）。复用 e2e-env 的种子/启动/活库回读口径：
 * 独立 userData+种图/篇+真实 SQL 参数绑定+切图；不向 renderer 注入 Node、
 * 不替换生产 IPC。finally 关 app 由调用面承担（spec 内 app.close()）。
 */
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph, seedPaperRow } from '../e2e-env'
import { finalizeTopicS } from './lineage-finalize-s'

export const JOURNEY_PAPER = { id: 'e2e-nr-root', title: '重开锚文献', year: 2021 } as const

export interface NoteJourney {
  app: ElectronApplication
  win: Page
  userData: string
}

/** 种子：单节点锚（幽灵文献行+图节点直写——launch 前子进程落库） */
async function seedAll(userData: string): Promise<void> {
  const sha = createHash('sha256').update(`nr-ghost-${JOURNEY_PAPER.id}`).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  await seedPaperRow(userData, fileRef, sha, JOURNEY_PAPER.title, JOURNEY_PAPER.id, { year: JOURNEY_PAPER.year })
  await seedLineageGraph(userData, {
    nodes: [{ paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year }],
    edges: []
  })
}

/** 进脉络视图（锚卡可见）并进 edit 模式+select 工具（笔记交互门） */
export async function enterLineageEdit(win: Page): Promise<void> {
  await expect(
    win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })
  ).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('lineage-mode-edit').click()
  await win.getByTestId('lineage-tool-select').click()
}

/** 独立数据目录+建库迁移+种子+启动+进脉络 edit/select（每用例隔离） */
export async function startNoteJourney(): Promise<NoteJourney> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-nr01-'))
  await bootstrapMigrations(userData)
  await seedAll(userData)
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await enterLineageEdit(win)
  return { app, win, userData }
}

/** 右键空白创建+输入文本+点空白收口（创建/收口均走产品路径） */
export async function createNoteTyped(win: Page, text: string): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  await win.locator('.tl-note-input').fill(text)
  await clickBlank(win)
}

/**
 * 显式图定稿（[W12-E3 §3.1 S]——#21 迁移：旧「按钮 enabled→click→disabled」完成锚
 * 已随 W5 薄钮退役：主保存钮文案恒=定稿课题、定稿后可重复发起，完成锚=「课题已定稿」
 * 结果行）。委托共享 S 步（helpers/lineage-finalize-s——Rule of Three 抽件面）。
 */
export async function saveAndWait(win: Page): Promise<void> {
  await finalizeTopicS(win)
}

/** reload 后回脉络 edit/select；返回在场笔记 id（展示态原文由调用面断言） */
export async function reloadAndReenter(win: Page): Promise<string> {
  await win.reload()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await enterLineageEdit(win)
  const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
  if (id === null) throw new Error('reload 后笔记不在场')
  return id
}

/** 一次真实单击笔记正文（原生 down/up 完整串产生 pointer/mouse/click 序——不 fill 代夺焦） */
export async function clickNoteTextOnce(win: Page, id: string): Promise<void> {
  const text = win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)
  await text.scrollIntoViewIfNeeded() // CI 窄视口先滚动锚定再读几何
  const tb = await text.boundingBox()
  if (tb === null) throw new Error('笔记正文不可见')
  await win.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await win.mouse.down()
  await win.mouse.up()
}

/** 点空白左键（textarea blur 收口——默认移焦到 body 的产品 blur 路径）。
 *  收口后的 idle 稳定窗（2.2s——P2-0 探针同口径）：blur 收口的尾巴要跨过 idle 到期；
 *  紧随的显式保存+reload 若打断它，会把未收口会话带进重载。窗口的依据是提交观测——
 *  先等 blur 收口的提交落定，后续步骤读到的才是已提交正文（2026-12-07 探针
 *  commit1/specflow-probe-run2~run5 对照实证：窗在保存前=门开，窗缺失或在保存后=门关）。 */
export async function clickBlank(win: Page): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ position: { x: 40, y: 40 } })
  await win.waitForTimeout(2_200)
}

/** 活库按 id 回读笔记行（真实 SQL 参数绑定） */
export async function readNoteRow(userData: string, id: string): Promise<unknown> {
  return liveDbScript(userData, 'get', 'SELECT id, content FROM floating_notes WHERE id = ?', [id])
}
