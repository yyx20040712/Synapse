/**
 * [F-NOTEFOCUS-01] P2 提交② 创建写结算与焦点真窗验收（计划 §4：N1/N2/N6）。
 * 独立 app+独立 userData（journey 助手复用）；回执门闩=main 侧包装真实
 * lineage/upsert-floating-note handler（先委托落库再扣交付——不伪造成功）；DOM 迹=
 * 页内探针（focusin 捕获+编辑器挂载序）。断言面=真实渲染文本+activeElement+节点身份
 * +活库回读；CI 窄视口先滚动锚定再点击。
 */
import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow } from './e2e-env'
import { clickBlank, enterLineageEdit, JOURNEY_PAPER, readNoteRow, type NoteJourney } from './helpers/lineage-note-journey'
import {
  installNoteWriteGate,
  readHeldNoteRequests,
  readNoteGateFailCount,
  releaseNoteWrite
} from './helpers/lineage-note-write-gate'
import { countEditorFocusins, installNoteDomTrace, readNoteDomTrace } from './helpers/lineage-note-dom-trace'

/** 右键空白创建空稿（不输入不收口——创建即编辑态聚焦的产品路径） */
async function createBlankNote(win: NoteJourney['win']): Promise<void> {
  // 视口锚定右键（timeline 右下空白——toOwnPt 缩放感知；内容 bbox 随种子高度可越视口）
  const tl = win.getByTestId('lineage-timeline')
  const tb = await tl.boundingBox()
  if (tb === null) throw new Error('时间线不可见')
  await tl.click({ button: 'right', position: { x: tb.width - 80, y: tb.height - 80 } })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
}

/** 等 idle flush 起步：保存钮 spinner 在场（saving 判据与组件同源）且编辑器让位 */
async function expectSavingUnload(win: NoteJourney['win'], id: string): Promise<void> {
  await expect(win.locator('[data-testid="lineage-save-btn"] .spinner')).toBeVisible({ timeout: 10_000 })
  await expect(win.locator(`.tl-note[data-note-id="${id}"] textarea`)).toHaveCount(0)
}

/** 高图启动（月行种子列——滚动格几何前提；独立 userData 同旅程口径） */
async function startTallJourney(): Promise<NoteJourney & { app: ElectronApplication }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-nf01-'))
  await bootstrapMigrations(userData)
  const sha = 'aa'.repeat(32)
  await seedPaperRow(
    userData,
    `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`,
    sha,
    JOURNEY_PAPER.title,
    JOURNEY_PAPER.id,
    { year: JOURNEY_PAPER.year }
  )
  const nodes: { paperId: string; title: string; year: number | null; month?: number | null }[] = [
    { paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year }
  ]
  for (let m = 1; m <= 10; m += 1) {
    const pid = `e2e-nf1-m${m}`
    const s = `bb${String(m).padStart(2, '0')}`.repeat(8).slice(0, 64)
    await seedPaperRow(userData, `${s.slice(0, 2)}/${s.slice(2, 4)}/${s}.pdf`, s, `月列文献${m}`, pid, { year: 2021 })
    nodes.push({ paperId: pid, title: `月列文献${m}`, year: 2021, month: m })
  }
  await seedLineageGraph(userData, { folders: [], nodes })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await enterLineageEdit(win)
  return { app, win, userData }
}

test.describe('创建写结算与焦点', () => {
  test('N1 创建写让位并重挂，滚动不妨碍直接续写（无滚动/真实滚动两格）', async () => {
    for (const scrolled of [false, true] as const) {
      const { app, win, userData } = await startTallJourney()
      try {
        await installNoteWriteGate(app, { mode: 'hold-each' })
        await installNoteDomTrace(win)
        if (scrolled) {
          // 真实滚动：产品缩放钮放大（内容撑滚动域）→非 Ctrl 滚轮滚动→实测 scrollTop 变化
          const zoomIn = win.getByTestId('lineage-zoom-in')
          for (let i = 0; i < 6; i += 1) await zoomIn.click()
          await win.getByTestId('lineage-timeline').hover()
          const before = await win.getByTestId('lineage-timeline').evaluate((el) => el.scrollTop)
          await win.mouse.wheel(0, 600)
          await win.waitForTimeout(200)
          const after = await win.getByTestId('lineage-timeline').evaluate((el) => el.scrollTop)
          expect(after).toBeGreaterThan(before) // 实测滚动位置确变（非 Ctrl 滚轮原生滚动）
        }
        await createBlankNote(win)
        const focused = await win.evaluate(() => document.activeElement?.classList.contains('tl-note-input') ?? false)
        expect(focused).toBe(true) // 创建即编辑态聚焦（资格正证）
        await expect
          .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
          .toBeGreaterThan(0) // idle flush 已派发且被扣（真实请求在案）
        await expectSavingUnload(win, await heldNoteId(app)) // saving 让位窗
        const mountsBefore = (await readNoteDomTrace(win)).mounts
        await releaseNoteWrite(app) // 放创建回执：同链结算同步段复焦重挂节点
        const id = await heldNoteId(app)
        await expect(win.locator(`.tl-note[data-note-id="${id}"] textarea`)).toHaveCount(1)
        const nowFocused = await win.evaluate(() => document.activeElement?.classList.contains('tl-note-input') ?? false)
        expect(nowFocused).toBe(true) // 重挂后同 tick 复焦（N1 锚——无补点/无补焦等待）
        const trace = await readNoteDomTrace(win)
        expect(trace.mounts.length).toBe(mountsBefore.length + 1) // 重挂=新节点身份
        expect(countEditorFocusins(trace, id)).toBe(2) // 创建聚焦 1+结算复焦 1（恰一次）
        await win.keyboard.type('直接续写正文') // 直接键入（不 fill 代夺焦）
        const typed = await win.evaluate(() => (document.activeElement as HTMLTextAreaElement | null)?.value ?? '')
        expect(typed).toBe('直接续写正文') // 键入落在复焦编辑器
        await clickBlank(win) // 真实 blur 收口（idle 尾窗一并向）
        await releaseNoteWrite(app) // 放行收口改稿回执（hold-each 每次各扣）
        await expect(win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)).toHaveText('直接续写正文')
        const row = (await readNoteRow(userData, id)) as { content: string } | undefined
        expect(row?.content).toBe('直接续写正文') // 活库按 id 回读
      } finally {
        await app.close().catch(() => undefined)
      }
    }
  })

  test('N2 创建写卸载窗主动点其他控件，成功后焦点仍在原控件', async () => {
    const { app, win, userData } = await startTallJourney()
    try {
      await installNoteWriteGate(app, { mode: 'hold-each' })
      await installNoteDomTrace(win)
      await createBlankNote(win)
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBeGreaterThan(0) // idle flush 已派发且被扣
      const id = await heldNoteId(app)
      await expectSavingUnload(win, id) // 卸载窗（textarea 让位）
      // 主动移焦：点真实「编辑」模式钮（已选 edit——不切模式），确证焦点改变
      const editBtn = win.getByTestId('lineage-mode-edit')
      await editBtn.scrollIntoViewIfNeeded()
      await editBtn.click()
      const btnFocused = await win.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'lineage-mode-edit')
      expect(btnFocused).toBe(true) // 主动移焦已发生（非脚本伪造）
      await releaseNoteWrite(app) // 放回执：笔记重挂（会话仍在——textarea 形态）但不持焦
      await expect(win.locator(`.tl-note[data-note-id="${id}"] textarea`)).toHaveCount(1)
      const stillBtn = await win.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'lineage-mode-edit')
      expect(stillBtn).toBe(true) // 焦点仍在原控件（无中途偷焦）
      const trace = await readNoteDomTrace(win)
      expect(countEditorFocusins(trace, id)).toBe(1) // 仅创建聚焦（结算不复焦）
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })).toBeVisible()
      const row = (await readNoteRow(userData, id)) as { content: string } | undefined
      expect(row).toBeDefined() // 创建真实落库（同图/卡环境真实）
    } finally {
      await app.close().catch(() => undefined)
    }
  })

  test('N6 创建写失败仍显示编辑器和保存失败原因', async () => {
    const { app, win } = await startTallJourney()
    try {
      const message = '注入的可辨别系统失败-n6'
      await installNoteWriteGate(app, { mode: 'fail-first', message })
      await installNoteDomTrace(win)
      await createBlankNote(win)
      await expect(win.getByTestId('lineage-save-error')).toContainText('保存失败', { timeout: 10_000 })
      await expect(win.getByTestId('lineage-save-error')).toContainText(message) // 真实告警文字可见
      expect(await readNoteGateFailCount(app)).toBe(1) // 写前恰拒一次
      const ta = win.locator('.tl-note textarea')
      await expect(ta).toHaveCount(1) // 原 id 编辑器在场（失败不丢会话）
      await ta.scrollIntoViewIfNeeded()
      await ta.click() // 手动重新输入（真实点击聚焦）
      await win.keyboard.type('失败后手动续写')
      await expect(ta).toHaveValue('失败后手动续写')
      const trace = await readNoteDomTrace(win)
      const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
      expect(id).not.toBeNull()
      expect(countEditorFocusins(trace, id ?? '')).toBe(2) // 创建聚焦+手动点击聚焦（无自动补焦）
    } finally {
      await app.close().catch(() => undefined)
    }
  })
})

/** 被扣创建请求 id（门闩记录的真实请求载荷） */
async function heldNoteId(app: NoteJourney['app']): Promise<string> {
  const held = await readHeldNoteRequests(app)
  const first = held[0]
  if (first === undefined || first.id === '') throw new Error('门闩未扣到创建请求')
  return first.id
}
