/**
 * [F-NOTEFOCUS-01] P2 提交② 创建回执越过用户边界真窗验收（计划 §4：N3/N4/N5）。
 * 独立 app；回执门闩=main 侧包装真实 topic-history/submit floating-note-add handler
 * （先委托落库再扣交付——不伪造成功）；退出冻结走产品 quit 握手（真实
 * BrowserWindow.close+受控对话框取消——不跑第二次确认关窗、不改产品退出握手、窗口
 * 仍在不当单独冻结证据——同号帧联证）；切图走真实回库后目录右键进图（[UI01]
 * helpers/directory-graph——图内下拉不再作为切图入口）。断言面=真实渲染文本+活库
 * 回读+DOM 焦点迹；测试时钟只控等待，不改产品 idle/quit。
 *
 * [W12-E3 02c] N3 空白是非可聚焦容器且让位窗无 blur 源，不取消创建许可；
 * 首次正式 add 成功且同链 F 撤除后，同 id 编辑器重挂并复焦一次。N4 在途回库后经目录
 * 切乙图仍先受定稿门拦；图页卸载撤销复焦许可，回执在文献库交付不跳转不抢焦，S 后经
 * 目录 B→A 往返不复活旧图焦点。N5 以 hold-ms=6000 走 quit 超时、取消、
 * abort 同号帧的既证路径，冻结上升沿取消许可，迟到回执不重挂夺焦；Windows 既有
 * 平台 skip 不扩大，Linux 必跑。
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastAttemptRecord } from '../utils/controlled-attempt'
import { cleanupQuitHandshake, observeQuitHandshake } from '../utils/quit-intercept'
import { restoreAutoQuitForCleanup, scheduleQuitScript, stubDialogsViaEvaluate } from '../utils/controlled-dialog'
import {
  bootstrapMigrations,
  launch,
  liveDbScript,
  seedLineageGraph,
  seedPaperRow
} from './e2e-env'
import { libraryTools } from './helpers/workspace-directory'
import { expectGraphSwitchBlocked, reopenSourceGraph, switchGraphViaDirectory } from './helpers/directory-graph'
import { enterLineageEdit, JOURNEY_PAPER } from './helpers/lineage-note-journey'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { installNoteWriteGate, readHeldNoteRequests, releaseNoteWrite, uninstallNoteWriteGate } from './helpers/lineage-note-write-gate'
import { installTopicGate, topicGateTrace } from './helpers/topic-submit-gate'
import { countEditorFocusins, installNoteDomTrace, readNoteDomTrace } from './helpers/lineage-note-dom-trace'
import { topicSnapshot } from './helpers/w8-history-fixture'

interface SeededJourney {
  app: ElectronApplication
  win: Page
  userData: string
}

const B_PAPER = { id: 'e2e-nf-b', title: '乙图锚文献', year: 2020 } as const
const FOLDER_B = { id: 'f-b', name: '乙图' } as const

/** 文献行种子参数（journey seedAll 同型：sha/fileRef 派生） */
function paperShaOf(key: string): string {
  return createHash('sha256').update(`nf01-${key}`).digest('hex')
}

/** 自定义种子启动（folders/nodes 直种——N4 双图；N3/N5 单图锚） */
async function startSeeded(
  seed: Parameters<typeof seedLineageGraph>[1], papers: Array<{ key: string; title: string; id: string; year: number }>,
  quit: 'auto' | 'cancel' = 'auto'
): Promise<SeededJourney> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-nf01-'))
  await bootstrapMigrations(userData)
  for (const p of papers) {
    const sha = paperShaOf(p.key)
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    await seedPaperRow(userData, fileRef, sha, p.title, p.id, { year: p.year })
  }
  await seedLineageGraph(userData, seed)
  // [quit 路径前提] 应用退出取消和 N5 走原 FIFO；N3/N4 不测选择，Linux 沿用默认自动确认。
  const app = quit === 'auto' && process.platform === 'linux'
    ? await launch(userData)
    : await launch(userData, { SYNAPSE_E2E_QUIT_AUTOCONFIRM: '0' })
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
  // 真窗层锁实际空白命中、让位窗零 remove、同 id 空行与幸存卡；释放后核
  // 可观察重挂、activeElement 与一次 focusin。受控 C3/C4 迟到取消仍由 unit 承载。
  test('N3 让位窗点非可聚焦空白不撤许可——创建结算后同 id 重挂并自动复焦一次', async () => {
    const { app, win, userData } = await startSeeded(
      {
        folders: [],
        nodes: [{ paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year }]
      },
      [{ key: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, id: JOURNEY_PAPER.id, year: JOURNEY_PAPER.year }]
    )
    let completed = false
    try {
      await installNoteWriteGate(app, { mode: 'hold-each' })
      await installTopicGate(app) // J 在 N 外层；本格成功回执有完整 receive/result
      await installNoteDomTrace(win)
      await createBlankNote(win) // 创建入暂存——drain 即刻派发（时序事实①）
      const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
      expect(id).not.toBeNull()
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBe(1) // 创建写已派发且被扣（先于点空白——drain 即刻事实）
      const held = (await readHeldNoteRequests(app))[0]
      expect(held?.id).toBe(id)
      // 时序事实②：让位窗在场（创建写非 keepOpen——R4 卸载）＝点空白无 blur 源
      await expect(win.locator('[data-testid="lineage-save-btn"] .spinner')).toBeVisible({ timeout: 10_000 })
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)).toHaveCount(0)
      const content = win.locator('.tl-content')
      const blank = await content.evaluate((el) => {
        const r = el.getBoundingClientRect()
        // 缩放或窄屏滚动会改变固定偏移的命中对象，只点当前视口内真正空白的位置。
        for (let y = Math.ceil(Math.max(r.top, 0)) + 12; y < Math.min(r.bottom, innerHeight); y += 20) {
          for (let x = Math.ceil(Math.max(r.left, 0)) + 12; x < Math.min(r.right, innerWidth); x += 20) {
            if (document.elementFromPoint(x, y) === el) return { x, y, tabIndex: (el as HTMLElement).tabIndex }
          }
        }
        return null
      })
      if (blank === null) throw new Error('可见范围内没有命中 .tl-content 的空白点')
      expect(blank.tabIndex).toBe(-1)
      await win.mouse.click(blank.x, blank.y)
      const activeAfterBlank = await win.evaluate(() => document.activeElement?.tagName)
      expect(activeAfterBlank, '空白未把焦点交给外控件').toMatch(/^(BODY|HTML)$/)
      expect(
        (await topicGateTrace(app)).filter((e) => e.op === 'floating-note-remove' && e.where === 'receive'),
        '让位窗内点空白零回收写（无 blur 源）'
      ).toHaveLength(0)
      const mountsBefore = (await readNoteDomTrace(win)).mounts
      await releaseNoteWrite(app)
      await expect
        .poll(async () => ((await readRow(userData, id as string)) as { id: string } | undefined)?.id ?? 'gone', { timeout: 10_000 })
        .toBe(id)
      const textarea = win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)
      await expect(textarea).toHaveCount(1)
      await expect(textarea).toBeFocused()
      const midTrace = await readNoteDomTrace(win)
      expect(midTrace.mounts.length).toBe(mountsBefore.length + 1)
      expect(id !== null && countEditorFocusins(midTrace, id)).toBe(1) // 空白不取消，成功同链复焦恰一次
      expect((await topicGateTrace(app)).filter((e) => e.op === 'floating-note-remove'), '交付后仍零回收').toEqual([])
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })).toBeVisible() // 幸存卡实字可见
      completed = true
    } finally {
      // 如断言在放门前失败，关窗握手仍会等该笔提交。不能让 teardown 超时遮住原断言。
      if (!completed) await releaseNoteWrite(app).catch(() => undefined)
      await app.close().catch(() => undefined)
    }
  })

  test('应用级退出取消后仍可重试未决正文，数据库只在最终退出后关闭', async () => {
    const { app, win, userData } = await startSeeded(
      { folders: [], nodes: [{ paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year }] },
      [{ key: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, id: JOURNEY_PAPER.id, year: JOURNEY_PAPER.year }],
      'cancel'
    )
    const arrange = async (choice: 0 | 1): Promise<void> => {
      if (process.platform === 'win32') {
        await stubDialogsViaEvaluate(app, { messageResponse: choice })
        return
      }
      const attempt = lastAttemptRecord()
      if (!attempt) throw new Error('未找到受控退出请求的运行目录')
      scheduleQuitScript(attempt.attemptDir, [choice])
    }
    let finished = false
    try {
      await createBlankNote(win)
      const row = win.locator('.tl-note').first()
      const editor = row.locator('textarea')
      await expect(editor).toBeFocused()
      const id = await row.getAttribute('data-note-id')
      if (!id) throw new Error('未找到新建笔记身份')
      await installNoteWriteGate(app, { op: 'floating-note-edit', mode: 'fail-first', message: '退出前编辑未送达' })
      await editor.fill('保留退出前正文')
      await editor.blur()
      await expect(win.getByTestId('lineage-save-error')).toContainText('退出前编辑未送达')
      await uninstallNoteWriteGate(app)
      // F-QUITHAND-03：拿到句柄才表示两项订阅就绪。取消时立即固定首帧，迟到的请求不能补齐。
      const observer = await win.evaluateHandle(() => {
        let sent = ''
        let complete!: (pair: [string, string]) => void
        const frames = new Promise<[string, string]>((resolve) => { complete = resolve })
        const offRequest = window.apiEvents.onQuitFlush((e) => { sent = e.requestId; offRequest() })
        try {
          const offAbort = window.apiEvents.onQuitFlushAbort((e) => { offAbort(); complete([sent, e.requestId]) })
          return { frames, cleanup: () => { offRequest(); offAbort() } }
        } catch (error) {
          offRequest()
          throw error
        }
      })
      try {
        await arrange(1)
        // app.quit 先发 before-quit；只触发 BrowserWindow.close 无法覆盖这个顺序。
        await app.evaluate(({ app: electron }) => electron.quit())
        const [sent, aborted] = await observer.evaluate((o) => o.frames)
        expect(sent).toBeTruthy()
        expect(aborted).toBe(sent)
      } finally {
        await observer.evaluate((o) => o.cleanup()).catch(error => console.warn('退订退出观察失败', error))
        await observer.dispose().catch(error => console.warn('释放退出观察句柄失败', error))
      }
      await expect(row.locator('.tl-note-text')).toHaveText('保留退出前正文')
      await win.getByTestId('lineage-save-retry').click()
      await expect.poll(() => readRow(userData, id)).toEqual({ id, content: '保留退出前正文' })
      await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
      await row.click()
      await editor.fill('取消退出后继续写')
      await editor.blur()
      await expect(row.locator('.tl-note-text')).toHaveText('取消退出后继续写')
      await expect.poll(() => readRow(userData, id)).toEqual({ id, content: '取消退出后继续写' })
      finished = true
    } finally {
      if (!finished) await restoreAutoQuitForCleanup(app, lastAttemptRecord()?.attemptId).catch(error => console.warn('恢复退出策略失败', error))
      await app.close()
    }
  })

  test('定稿空笔记后点回文献库，经目录进乙图再回主图：保留原行，不制造删除或历史', async () => {
    const { app, win, userData } = await startSeeded(
      {
        folders: [FOLDER_B],
        nodes: [
          { paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year },
          { paperId: B_PAPER.id, title: B_PAPER.title, year: B_PAPER.year, folderId: FOLDER_B.id }
        ]
      },
      [JOURNEY_PAPER, B_PAPER].map(({ id, title, year }) => ({ key: id, id, title, year }))
    )
    try {
      await installTopicGate(app)
      await createBlankNote(win)
      const editor = win.locator('.tl-note-input')
      await expect(editor).toBeFocused()
      const id = await win.locator('.tl-note').getAttribute('data-note-id')
      if (!id) throw new Error('新建笔记没有行标识')
      await finalizeTopicS(win, app)
      const sealed = await topicSnapshot(win)
      expect(await readRow(userData, id)).toEqual({ id, content: '' })
      // 定稿期间输入框可能让出焦点。点击原空文再离页，真实触发失焦。
      await editor.click()
      await expect(editor).toBeFocused()
      for (const target of [FOLDER_B, { id: '__main__', name: '主图' }]) {
        await win.getByRole('button', { name: '文献库', exact: true }).click()
        const row = win.locator(`.lib-fn-row[data-folder-id="${target.id}"]`)
        await expect(row).toContainText(target.name)
        await expect(editor).toHaveCount(0)
        expect(await readRow(userData, id)).toEqual({ id, content: '' })
        await row.scrollIntoViewIfNeeded()
        await row.click({ button: 'right' })
        await win.getByTestId('folder-menu').getByRole('menuitem', { name: '在脉络图中打开' }).click()
        await expect(win.getByTestId('lineage-graph-title')).toHaveText(target.name)
        const title = target.id === FOLDER_B.id ? B_PAPER.title : JOURNEY_PAPER.title
        await expect(win.locator('.tl-card', { hasText: title })).toBeVisible()
        await expect(editor).toHaveCount(0)
        expect(await topicSnapshot(win)).toEqual(sealed)
      }
      await expect(win.locator(`.tl-note[data-note-id="${id}"]`)).toBeVisible()
      expect(await readRow(userData, id)).toEqual({ id, content: '' })
      expect((await topicGateTrace(app)).filter((e) => e.op === 'floating-note-remove')).toEqual([])
    } finally {
      await app.close()
    }
  })

  test('N4 在途创建时回库，目录拒绝切夹；回执不跳转、不抢焦，定稿后往返保留原笔记', async () => {
    const { app, win, userData } = await startSeeded(
      {
        folders: [{ id: FOLDER_B.id, name: FOLDER_B.name }],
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
      await createBlankNote(win) // A（主图）内创建
      const noteId = await win.locator('.tl-note').first().getAttribute('data-note-id')
      if (!noteId) throw new Error('新建笔记没有行标识')
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBe(1) // A 的创建回执挂起
      const cardA = win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })
      const cardB = win.locator('.tl-card[data-node-id]').filter({ hasText: B_PAPER.title })
      const noteRow = win.locator(`.tl-note[data-note-id="${noteId}"]`)
      const settledRow = { id: noteId, content: '' }
      // 离图即撤销复焦许可。回执到达和后来重进图页都不能恢复它。
      const focusinsBeforeLeave = countEditorFocusins(await readNoteDomTrace(win), noteId)
      const expectNoteUnchanged = async () => {
        expect(countEditorFocusins(await readNoteDomTrace(win), noteId)).toBe(focusinsBeforeLeave)
        expect(await readRow(userData, noteId)).toEqual(settledRow)
      }
      // 已派发的创建不阻止回库，只拒绝从目录跨夹。
      await expectGraphSwitchBlocked(win, '__main__', FOLDER_B.id)
      expect((await readHeldNoteRequests(app)).length).toBe(1)
      // 释放结算：回执在文献库交付（公共条由保存中回已保存）——不自动跳转回图或乙图，不抢焦
      const bar = libraryTools(win)
      await expect(bar).toContainText('保存中')
      await releaseNoteWrite(app)
      await expect(bar.locator('.workspace-progress')).toHaveAttribute('data-save-state', 'saved', { timeout: 10_000 })
      await expect(bar.locator('.workspace-progress')).toHaveText('未定稿')
      await expect(win.getByTestId('lineage-graph-title')).toHaveCount(0)
      await expect(win.locator('.lib-fn-row[aria-current="true"]')).toHaveAttribute('data-folder-id', '__main__')
      await expectNoteUnchanged()
      // N2 验证同页开框但不抢焦。这里已离页，只核对原笔记、创建历史与焦点。
      await reopenSourceGraph(win, '主图')
      await expect(cardA).toBeVisible()
      await expect(cardB).toHaveCount(0)
      await expect(noteRow).toHaveCount(1)
      await expect(noteRow.locator('.tl-note-text')).toHaveText('')
      expect((await topicSnapshot(win)).past.map((unit) => unit.command)).toEqual(['floating-note-add'])
      await expectNoteUnchanged()
      // [R14] 显式定稿后没有再输入，切图不能把已定稿的空行当成待删除的草稿。
      await finalizeTopicS(win)
      const finalized = await topicSnapshot(win)
      expect(finalized.past).toHaveLength(0)
      expect(finalized.future).toHaveLength(0)
      expect(await readRow(userData, noteId)).toEqual(settledRow)
      // 切 B 放行：B 实字在、A 内容缺席
      await switchGraphViaDirectory(win, FOLDER_B.id, FOLDER_B.name)
      await expect(cardB).toBeVisible({ timeout: 10_000 })
      await expect(cardA).toHaveCount(0)
      await expectNoteUnchanged()
      const stillFocused = await win.evaluate(() => document.activeElement?.classList.contains('tl-note-input') ?? false)
      expect(stillFocused).toBe(false) // B 侧编辑器不持焦
      expect(await topicSnapshot(win)).toEqual(finalized)
      // [T6.2] 只浏览 B 可以直接回 A，旧的复焦许可不能随原图一起恢复。
      await switchGraphViaDirectory(win, '__main__', '主图')
      await expect(cardA).toBeVisible()
      await expect(cardB).toHaveCount(0)
      await expect(noteRow).toBeVisible()
      await expect(win.locator('.tl-note-input')).toHaveCount(0)
      await expectNoteUnchanged()
      expect(await topicSnapshot(win)).toEqual(finalized)
    } finally {
      // [teardown 硬化] 扣住的回执会让 quit flush 等待。先放门，需要确认时才由默认档响应；
      // 不能据失败推断有几个确认框，多排行仍是 T3_CASE_AUDIT script-remaining-unused。
      await releaseNoteWrite(app).catch(() => undefined)
      await app.close().catch(() => undefined)
    }
  })

  let n5BodyOk = false
  test('N5 真实退出冻结并取消关窗后迟到创建回执不复焦', async () => {
    n5BodyOk = false
    // [P2 平台挂账] Windows CI 四轮实败（47841604379/47855789335/47869725542/
    // 47880079650——gate 挂起 IPC handler×quit 握手组合在 win32 挂起：测试 90s
    // 死等×2+worker teardown 90s×4，flush 正常完成路径仍挂——挂点在后段
    // win.evaluate/app.close 级）＝测试基建平台域问题（F-E2EHANG 启动挂起同族），
    // 非产品语义缺陷：本地 Linux 真窗稳定＋单测 B3 组锁同语义（setQuitClosing 上升沿/
    // runQuitInternal/解冻不恢复）。恢复条件=根因票修平台挂起后移除此 skip。
    // [02a 时序偏离申报] hold-ms=6000（原 4500）：4500<flush 期限的路径在新课题链下
    // 回执 stillDirty=false→quit 干净完成→窗口销毁（取消分支不可达——见件头）；6000
    // 使释放晚于 close+5s 期限→timer-fired→确认框→取消→abort 同号帧——全部原义务
    // 走既证路径。Windows skip 维持单列不扩。
    test.skip(
      process.env.CI === 'true' && process.platform === 'win32',
      'Windows CI：gate×quit 组合平台挂起（根因立票挂账——本地真窗+单测双锁同语义）'
    )
    const { app, win } = await startSeeded(
      {
        folders: [],
        nodes: [{ paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year }]
      },
      [{ key: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, id: JOURNEY_PAPER.id, year: JOURNEY_PAPER.year }],
      'cancel'
    )
    try {
      await installNoteWriteGate(app, { mode: 'hold-ms', ms: 6_000 })
      await installNoteDomTrace(win)
      await createBlankNote(win)
      const id = await win.locator('.tl-note').first().getAttribute('data-note-id')
      expect(id).not.toBeNull()
      await expect
        .poll(async () => (await readHeldNoteRequests(app)).length, { timeout: 10_000 })
        .toBe(1) // 创建回执保持挂起（hold-ms 定时自放——与等待逻辑同源）
      // 发出 evaluate 不表示已订阅。拿到双帧观察句柄后才安排取消并关窗。
      const observer = await observeQuitHandshake(win)
      try {
        const attemptDir = (lastAttemptRecord() as { attemptDir: string } | null)?.attemptDir
        if (attemptDir === undefined) throw new Error('受控 attempt 不在位——不能安排 quit 取消')
        scheduleQuitScript(attemptDir, [1]) // 只安排取消（受控对话框口径——不跑第二次确认关窗）
        // 真实 close 发起（app.evaluate 通道——quit-intercept 同型；释放=held+6s 晚于
        // close+5s 期限→timer-fired→确认框取消→窗口保持，全流程为既证超时路径）
        await Promise.race([
          app.evaluate((electronMod) => {
            ;(
              electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ close(): void }> } }
            ).BrowserWindow.getAllWindows()[0]?.close()
          }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('N5: close 发起 15s 未回（挂点诊断）')), 15_000)),
        ]).catch(() => undefined) // 竞速吞拒（quit 后 evaluate 拒绝路径）
        await expect.poll(() => aliveWindows(app), { timeout: 10_000 }).toBe(1) // 取消=窗口保持（对话框消费 [取消]）
        const flushId = await Promise.race([
          observer.evaluate((o) => o.flushId),
          new Promise<string>((_, rej) => setTimeout(() => rej(new Error('N5: quit-flush 帧 20s 未到 renderer（挂点诊断——quit 握手未广播）')), 20_000))
        ])
        expect(flushId).toBeTruthy() // flush 帧到达=quit 握手真实进行
        const abortId = await Promise.race([
          observer.evaluate((o) => o.abortId),
          new Promise<string>((_, rej) => setTimeout(() => rej(new Error('N5: abort 帧 20s 未到（取消路径未走——期限判定面诊断）')), 20_000))
        ])
        expect(abortId).toBe(flushId) // 同号 quit/abort 帧（C→I 解冻——握手两帧联证）
      } catch (error) {
        await cleanupQuitHandshake(observer).catch(err => console.warn('清理退出观察失败', err))
        throw error
      }
      await cleanupQuitHandshake(observer)
      await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: JOURNEY_PAPER.title })).toBeVisible({ timeout: 15_000 }) // 窗口存活见图标题
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)).toHaveCount(0) // 冻结+扣住=让位窗在场（6s 自放前无编辑器）
      const focusinsAtFreeze = countEditorFocusins(await readNoteDomTrace(win), id ?? '')
      // 回执由 hold-ms 定时自放（quit-cancel 态 main evaluate 往返挂起——不引入显式放行
      // 依赖 evaluate）；6s 自放→冻结取消后的迟到交付（许可已随冻结上升沿/结算序清）；
      // 等过自放窗后断言三件套：①同 id textarea 已回挂（回执真实交付）②saving 相位复位
      // ③该 id 零新增 focusin（冻结沿取消+解冻不恢复——迟到交付不复焦）
      await win.waitForTimeout(2_500)
      await expect(win.locator(`.tl-note[data-note-id="${id as string}"] textarea`)).toHaveCount(1, { timeout: 10_000 }) // ① 回挂=交付证明
      // ② saving 相位复位=spinner 撤（idle-flush 落库后保存钮回 dirty 角点未定稿态——
      // B4 既有合约「idle-flush≠定稿」，disabled 不是本格判据）
      await expect(win.locator('[data-testid="lineage-save-btn"] .spinner')).toHaveCount(0, { timeout: 10_000 })
      const trace = await readNoteDomTrace(win)
      expect(countEditorFocusins(trace, id ?? '')).toBe(focusinsAtFreeze) // ③ 迟到交付零新增 focusin
      const focused = await win.evaluate(() => document.activeElement?.classList.contains('tl-note-input') ?? false)
      expect(focused).toBe(false)
      n5BodyOk = true
    } finally {
      // 二次关闭：通过路径须干净关窗零对话，失败清理也不能预排未必需要的应答。
      if (!n5BodyOk && process.platform === 'linux') {
        await restoreAutoQuitForCleanup(app, lastAttemptRecord()?.attemptId).catch(error => console.warn('恢复退出策略失败', error))
      }
      await app.close().catch(() => undefined)
    }
  })
})
