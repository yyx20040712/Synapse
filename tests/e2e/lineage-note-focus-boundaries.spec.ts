/**
 * [F-NOTEFOCUS-01] P2 提交② 创建回执越过用户边界真窗验收（计划 §4：N3/N4/N5）。
 * 独立 app；回执门闩=main 侧包装真实 handler（先委托落库再扣交付）；退出冻结走
 * 产品 quit 握手（真实 BrowserWindow.close+受控对话框取消——不跑第二次确认关窗、
 * 不改产品退出握手、窗口仍在不当单独冻结证据——同号帧联证）；切图走真实图下拉。
 * 断言面=真实渲染文本+活库回读+DOM 焦点迹；测试时钟只控等待，不改产品 idle/quit。
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastAttemptRecord } from '../utils/controlled-attempt'
import { scheduleQuitScript } from '../utils/controlled-dialog'
import {
  bootstrapMigrations,
  launch,
  liveDbScript,
  seedLineageGraph,
  seedPaperRow,
  switchLineageGraph
} from './e2e-env'
import { clickBlank, enterLineageEdit, JOURNEY_PAPER } from './helpers/lineage-note-journey'
import { installNoteWriteGate, readHeldNoteRequests, releaseNoteWrite } from './helpers/lineage-note-write-gate'
import { countEditorFocusins, installNoteDomTrace, readNoteDomTrace } from './helpers/lineage-note-dom-trace'

interface SeededJourney {
  app: ElectronApplication
  win: Page
  userData: string
}

const B_PAPER = { id: 'e2e-nf-b', title: '乙图锚文献', year: 2020 } as const

/** 文献行种子参数（journey seedAll 同型：sha/fileRef 派生） */
function paperShaOf(key: string): string {
  return createHash('sha256').update(`nf01-${key}`).digest('hex')
}

/** 自定义种子启动（folders/nodes 直种——N4 双图；N3/N5 单图锚） */
async function startSeeded(seed: Parameters<typeof seedLineageGraph>[1], papers: Array<{ key: string; title: string; id: string; year: number }>): Promise<SeededJourney> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-nf01-'))
  await bootstrapMigrations(userData)
  for (const p of papers) {
    const sha = paperShaOf(p.key)
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    await seedPaperRow(userData, fileRef, sha, p.title, p.id, { year: p.year })
  }
  await seedLineageGraph(userData, seed)
  // [quit 路径前提] 关默认 quit 自动确认（lineage T3 先例）——N5 的受控取消走 dialog-script FIFO
  const app = await launch(userData, { SYNAPSE_E2E_QUIT_AUTOCONFIRM: '0' })
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await enterLineageEdit(win)
  return { app, win, userData }
}

/** 右键空白创建空稿（不输入不收口） */
async function createBlankNote(win: Page): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
}

/** 活库按 id 回读笔记行（真实 SQL 参数绑定——journey readNoteRow 同口径） */
async function readRow(userData: string, id: string): Promise<unknown> {
  return liveDbScript(userData, 'get', 'SELECT id, content FROM floating_notes WHERE id = ?', [id])
}

/** 活窗口计数（quit-intercept 同型） */
async function aliveWindows(app: ElectronApplication): Promise<number> {
  return app.evaluate(
    (electronMod) =>
      (
        electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ isDestroyed(): boolean }> } }
      ).BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length
  )
}

test.describe('创建回执越过用户边界', () => {
  test('N3 用户回收空笔记后迟到创建回执不重开', async () => {
    const { app, win, userData } = await startSeeded(
      {
        folders: [],
        nodes: [{ paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year }]
      },
      [{ key: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, id: JOURNEY_PAPER.id, year: JOURNEY_PAPER.year }]
    )
    try {
      await installNoteWriteGate(app, { mode: 'hold-each' })
      await installNoteDomTrace(win)
      await createBlankNote(win) // 创建入暂存（链空闲——未入 saving）
      const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
      expect(id).not.toBeNull()
      await clickBlank(win) // 真实点不可聚焦画布空白收口（产品 removeFloatingNote——空稿回收）
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBe(1) // idle flush 派发 upsert 且被扣（remove 同链其后）
      const held = (await readHeldNoteRequests(app))[0]
      expect(held?.id).toBe(id) // 扣住的是该 id 的原创建请求
      await releaseNoteWrite(app) // 放 upsert：回显后 remove 紧随派发（upsert→remove 两次原请求分别扣/放）
      await expect
        .poll(async () => ((await readRow(userData, id as string)) as { id: string } | undefined)?.id ?? 'gone', { timeout: 10_000 })
        .toBe('gone') // 最终 DB 无行（remove 已落库——upsert 曾委托落库、remove 真删）
      await win.waitForTimeout(300)
      const midTrace = await readNoteDomTrace(win)
      expect(id !== null && countEditorFocusins(midTrace, id)).toBe(1) // 补回行窗内也无该 id 编辑器 focusin（仅创建聚焦）
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)).toHaveCount(0)
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })).toBeVisible() // 幸存卡实字可见
    } finally {
      await app.close().catch(() => undefined)
    }
  })

  test('N4 A 创建回执挂起时切 B，返回 A 也不还旧焦点', async () => {
    const { app, win } = await startSeeded(
      {
        folders: [{ id: 'f-b', name: '乙图' }],
        nodes: [
          { paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year },
          { paperId: B_PAPER.id, title: B_PAPER.title, year: B_PAPER.year, folderId: 'f-b' }
        ]
      },
      [
        { key: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, id: JOURNEY_PAPER.id, year: JOURNEY_PAPER.year },
        { key: B_PAPER.id, title: B_PAPER.title, id: B_PAPER.id, year: B_PAPER.year }
      ]
    )
    try {
      await installNoteWriteGate(app, { mode: 'hold-each' })
      await installNoteDomTrace(win)
      await createBlankNote(win) // A 内创建
      const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
      expect(id).not.toBeNull()
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBe(1) // A 的创建回执挂起
      await switchLineageGraph(win, 'f-b', '乙图') // 真实图下拉切 B
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: B_PAPER.title })).toBeVisible()
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })).toHaveCount(0)
      const bTrace = await readNoteDomTrace(win)
      expect(id !== null && countEditorFocusins(bTrace, id)).toBeLessThanOrEqual(1) // B 侧未触该 id 编辑器
      await switchLineageGraph(win, '__main__', '主图') // 切回 A
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] .tl-note-text`)).toHaveCount(1)
      await releaseNoteWrite(app) // 原创建回执真实交付
      await win.waitForTimeout(300)
      const trace = await readNoteDomTrace(win)
      expect(id !== null && countEditorFocusins(trace, id)).toBe(1) // 切回不复活（仅创建聚焦）
      const stillFocused = await win.evaluate(() => document.activeElement?.classList.contains('tl-note-input') ?? false)
      expect(stillFocused).toBe(false)
    } finally {
      await app.close().catch(() => undefined)
    }
  })

  test('N5 真实退出冻结并取消关窗后迟到创建回执不复焦', async () => {
    const { app, win } = await startSeeded(
      {
        folders: [],
        nodes: [{ paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year }]
      },
      [{ key: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, id: JOURNEY_PAPER.id, year: JOURNEY_PAPER.year }]
    )
    try {
      await installNoteWriteGate(app, { mode: 'hold-ms', ms: 6_500 })
      await installNoteDomTrace(win)
      await createBlankNote(win)
      const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
      expect(id).not.toBeNull()
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBe(1) // 创建回执保持挂起（hold-ms 定时自放——与等待逻辑同源）
      // 预装 quit 帧/abort 帧监听（先于 close——帧毫秒级；quit-intercept 同型观察面）
      const flushIdP = win.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const off = window.apiEvents.onQuitFlush((e) => {
              off()
              resolve(e.requestId)
            })
          })
      )
      const abortIdP = win.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const off = window.apiEvents.onQuitFlushAbort((e) => {
              off()
              resolve(e.requestId)
            })
          })
      )
      const attemptDir = (lastAttemptRecord() as { attemptDir: string } | null)?.attemptDir
      if (attemptDir === undefined) throw new Error('受控 attempt 不在位——不能安排 quit 取消')
      scheduleQuitScript(attemptDir, [1]) // 只安排取消（受控对话框口径——不跑第二次确认关窗）
      await app
        .evaluate((electronMod) => {
          ;(
            electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ close(): void }> } }
          ).BrowserWindow.getAllWindows()[0]?.close()
        })
        .catch(() => undefined) // 真实 close（往返竞速吞拒——aliveWindows 轮询承载）
      await expect.poll(() => aliveWindows(app), { timeout: 10_000 }).toBe(1) // 取消=窗口保持
      const flushId = await flushIdP
      const abortId = await Promise.race([
        abortIdP,
        new Promise<string>((_, rej) => setTimeout(() => rej(new Error('abort 帧 15s 未到')), 15_000))
      ])
      expect(abortId).toBe(flushId) // 同号 abort=产品回 I 因果见证
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })).toBeVisible({ timeout: 15_000 }) // 仍见图标题
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)).toHaveCount(0) // 回执扣住=让位窗在场（交付前无编辑器）
      // 回执由 hold-ms 定时自放（quit-cancel 态 main evaluate 往返挂起——不引入显式放行
      // 依赖 evaluate）；等过自放窗后断言三件套：①同 id textarea 已回挂（回执真实交付）
      // ②saving 相位复位 ③该 id 无新增 focusin（迟到交付不复焦）
      await win.waitForTimeout(6_500)
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)).toHaveCount(1, { timeout: 10_000 }) // ① 回挂=交付证明
      // ② saving 相位复位=spinner 撤（idle-flush 落库后保存钮回 dirty 角点未定稿态——
      // B4 既有合约「idle-flush≠定稿」，disabled 不是本格判据）
      await expect(win.locator('[data-testid="lineage-save-btn"] .spinner')).toHaveCount(0, { timeout: 10_000 })
      const trace = await readNoteDomTrace(win)
      expect(id !== null && countEditorFocusins(trace, id)).toBe(1) // ③ 仅创建聚焦（迟到交付零新增 focusin）
      const focused = await win.evaluate(() => document.activeElement?.classList.contains('tl-note-input') ?? false)
      expect(focused).toBe(false)
    } finally {
      // 二次关闭在取消态 I 同样走确认对话（quit-intercept 确认腿同型）——先安排 confirm
      const teardownDir = (lastAttemptRecord() as { attemptDir: string } | null)?.attemptDir
      if (teardownDir !== undefined) scheduleQuitScript(teardownDir, [0])
      await app.close().catch(() => undefined)
    }
  })
})
