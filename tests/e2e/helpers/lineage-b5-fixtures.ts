/**
 * [B5 设计稿 §12] 工具栏稳定外壳/聚焦生命周期/告警分流夹具
 * （W12-E3 02a 中性拆件——自 lineage.spec B5 段逐字迁驻，行为注释随代码迁移；
 * 宿主行数锁内承接 #29-41 主干迁移增量）。
 * [UI02 脉络图直接操作] 三模式入口退役：聚焦标记只经工具栏专用钮 lineage-focus-toggle
 * 添加或取消（focusViaToggle／unfocusViaToggle），1024 档横滚用例改用长名真实图名
 * （B5_LONG_GRAPH——图名=文件夹名单源）。
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { bootstrapMigrations, seedLineageGraph, seedPaperRow } from '../e2e-env'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../../utils/pdf-factory'

export const B5_NARROW = { width: 1024, height: 768 }
export const B5_WIDE = { width: 1280, height: 800 }

const PAPERS = [
  { id: 'e2e-lg-root', title: '脉络根文献', year: 2020, real: false },
  { id: 'e2e-lg-a', title: '脉络甲文献', year: 2022, real: true },
  { id: 'e2e-lg-b', title: '脉络乙文献', year: 2023, real: false }
] as const

function chainSeed(): { nodes: Array<{ paperId: string; title: string; year: number }>; edges: Array<{ from: string; to: string; label: string }> } {
  return {
    nodes: PAPERS.map((p) => ({
      paperId: p.id,
      title: p.title,
      year: p.year
    })),
    edges: [
      { from: 'e2e-lg-root', to: 'e2e-lg-a', label: '继承甲' },
      { from: 'e2e-lg-root', to: 'e2e-lg-b', label: '' }
    ]
  }
}

/** [B5 E01/E12] main 测试世界 ipcMain 桩形（计数/开关/阶段机——各格内消费） */
export interface IpcMainStub {
  _invokeHandlers: Map<string, (...args: unknown[]) => Promise<unknown>>
  removeHandler(channel: string): void
  handle(channel: string, handler: (...args: unknown[]) => Promise<unknown>): void
  /** E01：lineage/graph 调用计数 */
  b5GraphCalls?: number
  /** E12：首载 graph 阶段机放行（'fail'=以「db locked」拒绝挂起请求；'real'=委托原 handler） */
  b5GraphStage?: 'fail' | 'real'
  /** E09：工具栏告警分流阶段机（'fail'=拒绝挂起请求；'real'=委托原 handler） */
  b5Stage?(stage: 'fail' | 'real'): void
}

/** 时间线节点小卡（DOM .tl-card）——按内含标题文本过滤 */
export function nodeG(win: Page, title: string) {
  return win.locator('.tl-card[data-node-id]').filter({ hasText: title })
}

export async function firstHop(userData: string): Promise<void> {
  await bootstrapMigrations(userData)
}

/** 种子三篇（甲真实 PDF+year 元数据——T1 UI 添加节点取元数据；根/乙幽灵行） */
async function seedLineagePapers(userData: string): Promise<void> {
  for (const p of PAPERS) {
    if (!p.real) {
      const ghostSha = createHash('sha256').update(`lg-ghost-${p.id}`).digest('hex')
      const ghostRef = `${ghostSha.slice(0, 2)}/${ghostSha.slice(2, 4)}/${ghostSha}.pdf`
      await seedPaperRow(userData, ghostRef, ghostSha, p.title, p.id, { year: p.year })
      continue
    }
    const bytes = createTinyPdf(`${p.title} ${PDF_KNOWN_TEXT}`)
    const sha = createHash('sha256').update(bytes).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    const abs = join(userData, 'files', ...fileRef.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, bytes)
    await seedPaperRow(userData, fileRef, sha, p.title, p.id, { year: p.year })
  }
}

export async function b5Seed(userData: string): Promise<void> {
  await firstHop(userData)
  await seedLineagePapers(userData)
  await seedLineageGraph(userData, chainSeed())
}

/**
 * [UI02] 1024 档工具栏横滚用例的真实长图名（图名=文件夹名单源，29 字＜FOLDER_NAME_MAX）。
 * 三模式钮撤下后「主图」两字在 1024×768 不再使工具轨道溢出；B5-E09 与
 * lineage-lineui01 LU-02 把同一份种子图放进本夹，轨道溢出仍是产品真实前提，
 * scrollWidth>clientWidth 与可滚范围门槛不变。
 */
export const B5_LONG_GRAPH = { id: 'e2e-lg-long-name', name: '城市供水管网漏损控制与压力精细化管理研究的长名横滚验收专题' } as const

/** 与 b5Seed 同一张链图，改放长名文件夹（三篇随节点归夹） */
export async function b5SeedLongGraph(userData: string): Promise<void> {
  await firstHop(userData)
  await seedLineagePapers(userData)
  const chain = chainSeed()
  await seedLineageGraph(userData, {
    folders: [B5_LONG_GRAPH],
    nodes: chain.nodes.map((n) => ({ ...n, folderId: B5_LONG_GRAPH.id })),
    edges: chain.edges
  })
}

/** 先在文献库目录选中目标夹再进脉络（图名=该夹名），等 readyTitle 在场并核对真实图名 */
export async function b5OpenFolder(
  win: Page,
  vp: { width: number; height: number },
  folder: { id: string; name: string },
  readyTitle: string
): Promise<void> {
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await win.setViewportSize(vp)
  const row = win.locator(`.lib-fn-row[data-folder-id="${folder.id}"]`)
  await row.click()
  await expect(row).toHaveAttribute('aria-current', 'true')
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(nodeG(win, readyTitle)).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('lineage-graph-title')).toHaveText(folder.name)
}

/**
 * [UI02] 添加聚焦标记：卡身单击只选中（不改标记），再按工具栏专用钮「聚焦此卡」。
 * 原「聚焦模式点卡即切换」入口随三模式退役；计数非空即显示。
 */
export async function focusViaToggle(win: Page, card: Locator): Promise<void> {
  await card.click()
  await expect(card).toHaveClass(/\bsel\b/)
  await expect(card).not.toHaveClass(/\bfocused\b/)
  const toggle = win.getByTestId('lineage-focus-toggle')
  await toggle.click()
  await expect(card).toHaveClass(/\bfocused\b/)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
}

/** [UI02] 取消聚焦标记同样只经专用钮；再点卡身仍是选中，不切换聚焦 */
export async function unfocusViaToggle(win: Page, card: Locator): Promise<void> {
  await card.click()
  await expect(card).toHaveClass(/\bsel\b/)
  await expect(card).toHaveClass(/\bfocused\b/)
  await win.getByTestId('lineage-focus-toggle').click()
  await expect(card).not.toHaveClass(/\bfocused\b/)
}

/** 进脉络页（先钉视口）并等主图 ready（readyTitle=该图一张真实卡标题在场——非 loading 占位）。
 *  轨钮名一律 exact（侧板「去文献库」钮使非精确名歧义） */
export async function b5Open(win: Page, vp: { width: number; height: number }, readyTitle: string): Promise<void> {
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await win.setViewportSize(vp)
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(nodeG(win, readyTitle)).toBeVisible({ timeout: 10_000 })
}

/** 卡片基态读数：真实标题＋computed opacity＋dim/focused 类计数 */
export const cardState = (win: Page): Promise<{ titles: string[]; ops: string[]; dimNodes: number; focused: number }> =>
  win.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.tl-card'))
    return {
      titles: cards.map((c) => c.querySelector('.c-title')?.textContent ?? ''),
      ops: cards.map((c) => getComputedStyle(c).opacity),
      dimNodes: document.querySelectorAll('.tl-card.dim, .tl-edge.dim, .dimmed-focus').length,
      focused: document.querySelectorAll('.tl-card.focused').length
    }
  })

/** 渲染落定屏障（两帧＋宏任务：负向断言前让挂载 effect 已发出的 IPC 出门——非固定 sleep） */
export const settleFrames = (win: Page): Promise<void> =>
  win.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(), 0)))
      })
  )

/** 关掉在场的通知卡（toast 卡自身 role=alert 且遮画布——lineage-conflict.spec 同型） */
export async function b5DismissToasts(win: Page): Promise<void> {
  const closeBtn = win.getByRole('button', { name: '关闭通知' })
  for (let i = 0; i < 4 && (await closeBtn.count()) > 0; i++) await closeBtn.first().click()
  await expect(closeBtn).toHaveCount(0)
}

/** 右键空白新建悬浮笔记并 blur 收口（入队 upsert；lineage-conflict.spec createNote 同型） */
export async function b5CreateNote(win: Page, text: string): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
  await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  await win.locator('.tl-note-input').fill(text)
  await content.click({ position: { x: 40, y: 40 } }) // blur 收口
  await expect(win.locator('.tl-note-text').filter({ hasText: text })).toBeVisible({ timeout: 5_000 })
}
