/**
 * [F-NOTEFOCUS-01] P2 提交② 创建写结算与焦点真窗验收（计划 §4：N1/N2/N6）。
 * 独立 app+独立 userData（journey 助手复用）；回执门闩=main 侧包装真实
 * topic-history/submit floating-note-add handler（先委托落库再扣交付——不伪造成功）；
 * DOM 迹=页内探针（focusin 捕获+编辑器挂载序）。断言面=真实渲染文本+activeElement+
 * 节点身份+活库回读；CI 窄视口先滚动锚定再点击。
 *
 * [W12-E3 02c] 创建成功仍先建立空笔记；首次正式 add 成功且同链 F 撤除后，
 * 原 id 编辑器自动复焦恰一次。等待与传输失败均无可写框、不自动复焦；C1 外移、
 * 回收与退出冻结取消许可。N6 解除门闩后必须由「重试原操作」按原号原空 add 核账，
 * 核账成功不抢焦，用户手动开框后才输入并落库。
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
  releaseNoteWrite,
  uninstallNoteWriteGate
} from './helpers/lineage-note-write-gate'
import { installTopicGate, topicGateTrace, uninstallTopicGate } from './helpers/topic-submit-gate'
import { countEditorFocusins, installNoteDomTrace, readNoteDomTrace } from './helpers/lineage-note-dom-trace'

/** 右键空白创建空稿（不输入不收口——创建开编辑会话；聚焦随结算许可，不在此断言） */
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

/** 等 idle flush 起步：保存钮 spinner 在场（saving 判据与组件同源）且编辑器让位
 *  （创建写=会话队列 drain 非 keepOpen 窗——R4 让位卸载，N1/N2 让位前提实测在） */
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
  test('N1 创建写让位并重挂，同链结算后自动复焦一次并直接续写（无滚动/真实滚动两格）', async () => {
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
          await expect.poll(() => win.getByTestId('lineage-timeline').evaluate((el) => el.scrollTop)).toBeGreaterThan(before)
        }
        await createBlankNote(win)
        const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
        expect(id).not.toBeNull()
        // [漂移处置·首挂分支取证] 创建时点不夺焦且创建写即刻入链（实测：接纳后队列
        // drain 先于任何断言时点——编辑器在扣住窗内已让位，textarea 在场与否随竞态，
        // 不作中间态锚）；许可状态机锚=创建期零 focusin（INV-201 聚焦=结算同步段）
        await expect
          .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
          .toBeGreaterThan(0) // 创建写已派发且被扣（真实请求在案）
        await expectSavingUnload(win, id as string) // saving 让位窗（创建写非 keepOpen——R4 卸载）
        expect(countEditorFocusins(await readNoteDomTrace(win), id ?? '')).toBe(0) // 创建期零夺焦
        const mountsBefore = (await readNoteDomTrace(win)).mounts
        const scrollBeforeRelease = await win.getByTestId('lineage-timeline').evaluate((el) => el.scrollTop)
        await releaseNoteWrite(app) // 放创建回执：同链 F 撤除后重挂并复焦一次
        const textarea = win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)
        await expect(textarea).toHaveCount(1)
        await expect(textarea).toBeFocused()
        const trace = await readNoteDomTrace(win)
        expect(trace.mounts.length).toBe(mountsBefore.length + 1) // 重挂=新节点身份
        expect(countEditorFocusins(trace, id ?? '')).toBe(1) // 首次正式提交成功交付恰一次复焦
        expect(await win.getByTestId('lineage-timeline').evaluate((el) => el.scrollTop)).toBe(scrollBeforeRelease)
        await win.keyboard.type('直接续写正文') // 不点击、不 fill 代夺焦
        const typed = await win.evaluate(() => (document.activeElement as HTMLTextAreaElement | null)?.value ?? '')
        expect(typed).toBe('直接续写正文')
        await clickBlank(win) // 真实 blur 收口；N 只扣 add，edit 原样透传
        await expect(win.locator(`.tl-note[data-note-id="${id as string}"] .tl-note-text`)).toHaveText('直接续写正文')
        await expect.poll(async () => ((await readNoteRow(userData, id as string)) as { content: string } | undefined)?.content).toBe('直接续写正文')
        expect(countEditorFocusins(await readNoteDomTrace(win), id ?? '')).toBe(1) // 续写与 blur 不追加复焦
      } finally {
        await app.close().catch(() => undefined)
      }
    }
  })

  test('N2 创建写卸载窗主动点其他控件，成功后焦点仍在原控件且笔记零复焦', async () => {
    const { app, win, userData } = await startTallJourney()
    try {
      await installNoteWriteGate(app, { mode: 'hold-each' })
      await installNoteDomTrace(win)
      await createBlankNote(win)
      const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
      expect(id).not.toBeNull()
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBeGreaterThan(0) // idle flush 已派发且被扣
      await expectSavingUnload(win, id as string) // 卸载窗（textarea 让位）
      // 主动移焦：点真实「编辑」模式钮（已选 edit——不切模式），确证焦点改变
      const editBtn = win.getByTestId('lineage-mode-edit')
      await editBtn.scrollIntoViewIfNeeded()
      await editBtn.click()
      const btnFocused = await win.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'lineage-mode-edit')
      expect(btnFocused).toBe(true) // 主动移焦已发生（非脚本伪造——C1 外移证明）
      await releaseNoteWrite(app) // 放回执：C1 已撤许可——笔记重挂但不持焦
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)).toHaveCount(1)
      const stillBtn = await win.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'lineage-mode-edit')
      expect(stillBtn).toBe(true) // 焦点仍在原控件（结算不夺焦——C1 判别在 blur 前置）
      const trace = await readNoteDomTrace(win)
      expect(countEditorFocusins(trace, id ?? '')).toBe(0) // 笔记零新 focusin（许可随外移取消）
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })).toBeVisible()
      const row = (await readNoteRow(userData, id as string)) as { content: string } | undefined
      expect(row).toBeDefined() // 创建真实落库（委托段已提交——回执交付不改变落库事实）
    } finally {
      await app.close().catch(() => undefined)
    }
  })

  test('N6 创建写失败无可写框且原位保错；显式重试原空 add 后手动开框输入落库', async () => {
    const { app, win, userData } = await startTallJourney()
    const message = '注入的可辨别系统失败-n6'
    try {
      await installNoteWriteGate(app, { mode: 'fail-first', message }) // N 内层先拦
      await installTopicGate(app) // J 外层记录 receive/delegate；N 抛错时无 result
      await installNoteDomTrace(win)
      await createBlankNote(win)
      const note = win.locator('.tl-note').first()
      const id = await note.getAttribute('data-note-id')
      expect(id).not.toBeNull()
      const position = await note.evaluate((el) => ({ left: el.style.left, top: el.style.top }))
      await expect(win.getByTestId('lineage-save-error')).toContainText(message, { timeout: 10_000 })
      expect(await readNoteGateFailCount(app)).toBe(1)
      const originalTrace = await topicGateTrace(app)
      const originalAdds = originalTrace.filter((e) => e.ch === 'submit' && e.op === 'floating-note-add' && e.where === 'receive')
      expect(originalAdds).toHaveLength(1)
      const originalAdd = originalAdds[0]!
      expect(originalAdd.fwd).toMatchObject({ kind: 'floating-note-add', noteId: id, content: '' })
      expect(originalTrace.filter((e) => e.op === 'floating-note-add' && e.where === 'result')).toEqual([])
      const errorRow = win.getByTestId('lineage-save-error')
      await expect(errorRow).toContainText('保存结果待确认：')
      await expect(win.getByTestId('lineage-save-retry')).toBeVisible()
      await expect(note.locator('textarea')).toHaveCount(0)
      expect(await note.evaluate((el) => ({ left: el.style.left, top: el.style.top }))).toEqual(position)
      expect(countEditorFocusins(await readNoteDomTrace(win), id ?? '')).toBe(0)

      // 失败稿不可点击进入，也不能由随后的空白手势回收空 add。
      await note.click({ force: true })
      await expect(note.locator('textarea')).toHaveCount(0)
      await win.locator('.tl-content').click({ position: { x: 40, y: 40 } })
      expect((await topicGateTrace(app)).filter((e) => e.op === 'floating-note-remove')).toEqual([])
      expect(await readNoteGateFailCount(app)).toBe(1)

      // 反序卸 J/N，再于原 handler 上重装 J；重试必须复用原号、原单元、原载荷。
      await uninstallTopicGate(app)
      await uninstallNoteWriteGate(app)
      await installTopicGate(app)
      await win.getByTestId('lineage-save-retry').click()
      await expect.poll(async () => (await topicGateTrace(app)).filter(
        (e) => e.ch === 'submit' && e.op === 'floating-note-add' && e.where === 'result'
      ).length).toBe(1)
      const retryTrace = await topicGateTrace(app)
      const retryAdd = retryTrace.find((e) => e.op === 'floating-note-add' && e.where === 'result')!
      expect(retryAdd.status).toBe('committed')
      expect(retryAdd.fwd).toEqual(originalAdd.fwd)
      for (const key of ['gen', 'id', 'unit', 'origin', 'expected', 'expectedUnit'] as const) {
        expect(retryAdd[key], `重试原 add 的 ${key} 不变`).toBe(originalAdd[key])
      }
      await expect(note.locator('textarea')).toHaveCount(0) // 核账成功不抢焦、不自动开框
      expect(countEditorFocusins(await readNoteDomTrace(win), id ?? '')).toBe(0)
      await expect.poll(async () => ((await readNoteRow(userData, id as string)) as { content: string } | undefined)?.content).toBe('')

      await note.click() // 只有显式重试成功后的真实手动开框才开放输入
      const textarea = note.locator('textarea')
      await expect(textarea).toHaveCount(1)
      await expect(textarea).toBeFocused()
      await win.keyboard.type('失败后手动续写')
      await expect(textarea).toHaveValue('失败后手动续写')
      await win.locator('.tl-content').click({ position: { x: 40, y: 40 } })
      await expect.poll(async () => (await topicGateTrace(app)).filter(
        (e) => e.ch === 'submit' && e.op === 'floating-note-edit' && e.where === 'result' && e.status === 'committed'
      ).length).toBe(1)
      await expect.poll(async () => ((await readNoteRow(userData, id as string)) as { content: string } | undefined)?.content).toBe('失败后手动续写')
      expect((await topicGateTrace(app)).filter((e) => e.op === 'floating-note-add' && e.where === 'receive')).toHaveLength(1)
      expect(countEditorFocusins(await readNoteDomTrace(win), id ?? '')).toBe(1) // 仅手动开框一次
    } finally {
      await uninstallTopicGate(app).catch(() => undefined)
      await uninstallNoteWriteGate(app).catch(() => undefined)
      await app.close().catch(() => undefined)
    }
  })
})
