/**
 * W2 隔离验收：显式隔离构建 + 临时 SYNAPSE_USER_DATA。真实标题入口打开 PDF，
 * 真实划选工具条按钮新增批注；受控入口驱动逆向；W9③ 追加真实菜单删除确认、
 * 按键重建实字定位与 SQLite 新旧 ID 比对（win32 1024×768：点击前滚动锚定）。
 * 断言真实提示、SQLite 行、隔离代际栈和无重复本地业务 push。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { guardHistoryCase, historyActiveRuntime } from '../utils/history-e2e-case'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedPaperRow } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'

const PAPER_ID = 'w2-isolation-paper'

interface IsolationTestWindow {
  __synapseW2TopicHistory?: {
    undo(paperId: string): Promise<boolean>
    redo(paperId: string): Promise<boolean>
  }
}
async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 主控实证：cwd=私有包根 + "." 让 Electron 读该 package.json 的 main。
  // ③-B：包目录由选择协议固定布局派生（historyActiveRuntime——守卫通过后才
  // 到达；找不到本次包即报错，不回落 out/）。隔离档口径保留：rollout=reader、
  // 退出确认 seam 默认开、首窗显式 show 兜底（Xvfb 夹具专用：首窗系统隐藏态时
  // 真实 dblclick/PDF 文本不可交互）＋DOMContentLoaded 等待。组相标识=activeCell。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    rollout: 'reader',
    waitDomContentLoaded: true
  })
}

async function annotationRows(userData: string): Promise<Array<{ id: string; quote_text: string; comment: string }>> {
  const rows = await import('./e2e-env').then((mod) => mod.liveDbScript(
    userData,
    'all',
    'SELECT id, quote_text, comment FROM annotations WHERE paper_id = ? ORDER BY created_at',
    [PAPER_ID]
  )) as Array<{ id: string; quote_text: string; comment: string }>
  return rows
}

async function topicStack(win: Page): Promise<{ version: number; past: number; future: number }> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const generation = started.data.snapshot.generation
    const snapshot = await api.snapshot({ generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    return {
      version: snapshot.data.version,
      past: snapshot.data.past.length,
      future: snapshot.data.future.length
    }
  })
}

/** 共同前置：隔离根完成建库迁移＋种子 PDF 文献（两例同一夹具单源）。 */
async function launchWithSeededPaper(userData: string, title: string): Promise<ElectronApplication> {
  // 首跳也走隔离根：避免常规 out 启动，同时让真实应用完成建库迁移。
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  const bytes = createTinyPdf()
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, title, PAPER_ID)
  return launchIsolation(userData)
}

/** 真实划选＋工具条高亮（点击前滚动锚定——CI 窄视口）。 */
async function highlightKnownText(win: Page): Promise<void> {
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
}

/** 受控逆向入口（真实 W8 共享执行体；win=已打开隔离首窗）。 */
async function driveReverse(win: Page, direction: 'undo' | 'redo'): Promise<void> {
  await win.evaluate(async ({ paperId, direction }) => {
    const commands = (window as IsolationTestWindow).__synapseW2TopicHistory
    if (commands === undefined) throw new Error('W2 隔离逆向入口缺失')
    if (!await (direction === 'undo' ? commands.undo(paperId) : commands.redo(paperId))) {
      throw new Error(direction === 'undo' ? 'W2 隔离撤销失败' : 'W2 隔离重做失败')
    }
  }, { paperId: PAPER_ID, direction })
}

test('W2 隔离真实批注新增、撤销、重做和按新 ID 再撤销', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w2-isolation-'))
  const app = await launchWithSeededPaper(userData, 'W2 隔离真实批注文献')
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W2 隔离真实批注文献').first().dblclick()
    await highlightKnownText(win)

    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const rowsAfterCreate = await annotationRows(userData)
    expect(rowsAfterCreate).toHaveLength(1)
    expect(rowsAfterCreate[0]?.quote_text).toBe(PDF_KNOWN_TEXT)
    const firstId = rowsAfterCreate[0]?.id
    expect(firstId).not.toBeUndefined()
    // [W11 片 U] 隔离档 reader 撤销/重做钮与 W8 键面同头：钮态=课题级方向可执行
    // 态——正向落账后撤销有顶可点、重做无顶禁。旧负锚「B8 本地栈未入项/不启第
    // 二头」等价保有：隔离正向零 pushUndo（B8 栈深恒 0 锁在单元件
    // w11-u-toolbar-topic-history）；下方键面逆向仍走唯一课题头（版本恰进 1）。
    await expect(win.getByTitle('撤销')).toBeEnabled({ timeout: 5_000 })
    await expect(win.getByTitle('重做')).toBeDisabled()
    expect(await topicStack(win)).toEqual({ version: 1, past: 1, future: 0 })

    await driveReverse(win, 'undo')
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(0)
    expect(await topicStack(win)).toEqual({ version: 2, past: 0, future: 1 })

    await driveReverse(win, 'redo')
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const rebuilt = await annotationRows(userData)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]?.quote_text).toBe(PDF_KNOWN_TEXT)
    expect(rebuilt[0]?.id).not.toBe(firstId)
    expect(await topicStack(win)).toEqual({ version: 3, past: 1, future: 0 })

    await driveReverse(win, 'undo')
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(0)
    expect(await topicStack(win)).toEqual({ version: 4, past: 0, future: 1 })

    // [W11 片 U] 新正锚：重做钮有顶可点，点击走同一课题头恰好一逆写（真实文本
    // +SQLite；B8 本地栈零入项由版本恰进与单元件共同承载）。
    await expect(win.getByTitle('重做')).toBeEnabled({ timeout: 5_000 })
    await win.getByTitle('重做').click()
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const buttonRebuilt = await annotationRows(userData)
    expect(buttonRebuilt).toHaveLength(1)
    expect(buttonRebuilt[0]?.quote_text).toBe(PDF_KNOWN_TEXT)
    expect(buttonRebuilt[0]?.id).not.toBe(firstId)
    expect(await topicStack(win)).toEqual({ version: 5, past: 1, future: 0 })
  } finally {
    await app.close()
  }
})

test('W9③ 独立删除真实菜单确认、按键重建实字定位与 SQLite 新旧 ID 比对', async () => {
  guardHistoryCase()
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w9-del-'))
  const app = await launchWithSeededPaper(userData, 'W9 删除重建文献')
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('W9 删除重建文献').first().dblclick()
    await highlightKnownText(win)
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const firstId = (await annotationRows(userData))[0]?.id
    expect(firstId).not.toBeUndefined()

    // 真实菜单删除（window.confirm 页内确认替换——原生模态不占前台；菜单点击链真实）
    await win.evaluate(() => { (window as unknown as { confirm: (m?: string) => boolean }).confirm = () => true })
    const rect = win.getByTestId('annotation-rect').first()
    await expect(rect).toBeVisible({ timeout: 10_000 })
    await rect.click()
    const menu = win.getByTestId('annotation-menu')
    await expect(menu).toBeVisible({ timeout: 5_000 })
    await menu.getByRole('button', { name: '删除' }).click()
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(0)
    expect(await topicStack(win)).toEqual({ version: 2, past: 2, future: 0 })

    // 受控 undo=重建：真实新 UUID 行回显＋定位锚按新 id 在场（旧 id 不复活）
    await driveReverse(win, 'undo')
    await expect(win.getByText('标注 1 条')).toBeVisible({ timeout: 10_000 })
    const rebuilt = await annotationRows(userData)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]?.id).not.toBe(firstId)
    expect(rebuilt[0]?.quote_text).toBe(PDF_KNOWN_TEXT)
    await expect(win.locator(`[data-testid="annotation-rect"][data-annotation-id="${rebuilt[0]?.id}"]`)).toBeVisible({ timeout: 10_000 })
    expect(win.locator(`[data-testid="annotation-rect"][data-annotation-id="${firstId}"]`)).toHaveCount(0)
    expect(await topicStack(win)).toEqual({ version: 3, past: 1, future: 1 })

    // redo=删除重建 id：严格期望最新重建行
    await driveReverse(win, 'redo')
    await expect(win.getByText('标注 0 条')).toBeVisible({ timeout: 10_000 })
    expect(await annotationRows(userData)).toHaveLength(0)
    expect(await topicStack(win)).toEqual({ version: 4, past: 2, future: 0 })
  } finally {
    await app.close()
  }
})
