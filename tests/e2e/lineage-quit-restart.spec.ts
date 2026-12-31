/**
 * [Task 4-C / V10] 新建悬浮笔记：连续输入、正常退出、失败后取消退出、异常退出重启（真窗）。
 * R10/R23/R25：运行期不留磁盘草稿；正常退出先保存并复核，全部写入即退出，不因未定稿要求定稿；
 * 失败或结果未知时允许取消退出，用户确认才带未决状态关闭；重启只呈现已提交结果，不恢复会话
 * 历史、不自动重交。受控 profile 与受护树守卫=lineage-disk-fixture（B 冻结接口），观测与退出
 * 取证=lineage-quit-restart-observe，库回读、固定 SQL 触发器与库内写观测=lineage-quit-restart-db
 * （导入单源）。图切换和已派发正文与退出握手的交错，见 recovery-a2-chains.spec.ts。
 *
 * 选例：标题前缀 T4C-01…T4C-08 逐一唯一（-g "T4C-01" 只选一例）。首要判别=T4C-01：旧版在空
 * 隔离 profile 上经真实编辑观测到旧调用，「真实编辑后旧域零调用」断言为红点，其前无其他前置。
 * 时序纪律：不改 idle 周期、不硬睡抢时序——每步等库、写观测门或 taps 记录里的真实事实。
 */
import { expect, test } from '@playwright/test'
import { clickNoteTextOnce } from './helpers/lineage-note-journey'
import { installNoteWriteGate, readNoteGateFailCount } from './helpers/lineage-note-write-gate'
import { expectedCleanExit, type ProfileSession } from './helpers/lineage-disk-fixture'
import { PF1_LEGACY_CHANNELS, expectPf1Committed, installPf1Gate, pf1Mark } from './helpers/lineage-pf1-reload'
import { installTopicGate, waitForTopicGateEvent } from './helpers/topic-submit-gate'
import {
  ROLLBACK_TEXT, armAbortTrigger, armNoteAudit, deletionCount, disarmAbortTrigger, readNoteAudit, readNoteRow, readNoteRows,
  type NoteAudit
} from './helpers/lineage-quit-restart-db'
import {
  afterMark, askingLaunch, arrangeQuit, awaitForwardFailed, blurByBlankClick, cancelDirtyClose, createEmptyNote, deleteNote,
  expectAnchorVisible, expectDialogAccounting, expectFailedDraft, expectGuardUntouched, expectLegacyUnregistered,
  expectQuietRestart, expectedExitAfterQuitConfirms, inOrder, installQuitObserver, killOwnedProcess, legacyCalls,
  noteEditor, noteText, noteWrites, openLineageEdit, rankOf, submitResults, tapsOf, typeInEditor
} from './helpers/lineage-quit-restart-observe'
import { reopenScene, runScene, type Scene } from './helpers/lineage-quit-scene'

const TEXT_A = 'T4C 停笔正文'
const TEXT_B = '续写'
const LOST_TEXT = 'T4C 未交付正文'
const HELD_BEFORE_TEXT = 'T4C 委托前扣住正文'
const HELD_REPLY_TEXT = 'T4C 回执扣住正文'
const UNKNOWN_TEXT = 'T4C 结果未知正文'
const REFUSAL = 'T4C 注入：委托前拒绝（未触库）'
const AFTER_RESTART_TEXT = 'T4C 重启后续写'
const DELETE_TEXT = 'T4C 删除前正文'
const noteRow = (session: ProfileSession, id: string) => session.win.locator(`.tl-note[data-note-id="${id}"]`)
/** 只读行正文直读（空行=空串，不依赖匹配器对空串的处理） */
const shownText = async (session: ProfileSession, id: string): Promise<string> => (await noteText(session.win, id).textContent()) ?? ''

/** 再开后可再编辑：真实单击开框、替换正文、blur 收口→恰一笔 committed 且行文与库一致 */
async function editAfterRestart(again: ProfileSession, id: string, profile: string): Promise<void> {
  const from = await pf1Mark(again.app)
  await clickNoteTextOnce(again.win, id)
  await noteEditor(again.win, id).fill(AFTER_RESTART_TEXT)
  await blurByBlankClick(again.win)
  await expectPf1Committed(again.app, from, 'floating-note-edit', { noteId: id, content: AFTER_RESTART_TEXT })
  await expect(noteText(again.win, id)).toHaveText(AFTER_RESTART_TEXT)
  expect((await readNoteRow(profile, id)).content).toBe(AFTER_RESTART_TEXT)
}

/**
 * 再开后的共同尾段：库写观测与硬终止前一致（含首窗前的写）→静默一个完整 idle 周期并重挂仍零写→
 * 可再编辑（恰增一笔=审计触发器存活正控）→干净退出→受护根未动。
 */
async function restartTail(scene: Scene, again: ProfileSession, id: string, audit: NoteAudit): Promise<void> {
  expect(await readNoteAudit(scene.guard.profile), '启动前后库写观测一致（含首窗前的写）').toEqual(audit)
  await expectQuietRestart(scene.log, scene.launches, again)
  expect(await readNoteAudit(scene.guard.profile), '静默一个完整 idle 周期与重挂：零库写').toEqual(audit)
  await editAfterRestart(again, id, scene.guard.profile)
  expect(await readNoteAudit(scene.guard.profile), '再编辑恰增一笔').toEqual([...audit, [id, audit.at(-1)?.[2] ?? '', AFTER_RESTART_TEXT]])
  expect(await again.closeNormally()).toEqual(expectedCleanExit())
  await expectGuardUntouched(scene.guard, '重启后观察、再编辑与退出后')
}

test.describe('T4C 笔记连续输入与退出重启（V10；旧域无副本）', () => {
  test('T4C-01 无副本判别与正常路径：真实编辑零旧域调用、零恢复文件；停笔一次落库、失焦不重交、同库再开见实字', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launch()
      const n = scene.launches
      await installPf1Gate(s.app)
      const registered = await installQuitObserver(s.app, log.file(n))
      await openLineageEdit(s.win)
      await expectAnchorVisible(s.win)
      log.mark(n, 'edit-begin')
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      expect(created, '记 id、归属与初始值：主图空行').toMatchObject({ id, folder_id: '__main__', content: '' })
      const edit = await pf1Mark(s.app)
      await typeInEditor(s.win, id, TEXT_A)
      await expectPf1Committed(s.app, edit, 'floating-note-edit', { noteId: id, content: TEXT_A })
      // ── 无副本判别：旧版在下一行红（观测到 recovery/save）──
      expect(legacyCalls(afterMark(log.read(n), 'edit-begin')), '真实编辑后旧域零调用').toEqual([])
      await expectGuardUntouched(guard, '编辑后')
      await expectLegacyUnregistered(s, registered)
      const saved = await readNoteRow(guard.profile, id)
      expect([saved.content, saved.updated_at > created.updated_at], '停笔后旧值→新值恰一笔落库').toEqual([TEXT_A, true])
      await blurByBlankClick(s.win)
      await expect(noteText(s.win, id), '失焦后只读行显示实字').toHaveText(TEXT_A)
      expect(await submitResults(s.app, 'floating-note-edit'), '失焦不重交').toHaveLength(1)
      expect(await readNoteRow(guard.profile, id), '失焦后库未再写').toEqual(saved)
      expect((await s.win.locator('.app-content-row').boundingBox())?.height ?? 0, '内容区行有实际高度').toBeGreaterThan(100)
      await expect(s.win.getByTestId('lineage-undo'), '未定稿单元仍在历史中（不因未定稿卡退出）').toBeEnabled()
      expect(await s.closeNormally(), '正常退出').toEqual(expectedCleanExit())
      expect(tapsOf(log.read(n), 'quit-report').map((t) => t.stillDirty), '退出帧回执 clean').toEqual([false])
      expect(legacyCalls(log.read(n)), '全程（含退出握手）旧域零调用').toEqual([])
      expect(s.legacyConsoleMentions(), 'console 零旧域指认').toBe(0)
      await expectGuardUntouched(guard, '退出后')
      const { again, m } = await reopenScene(scene, s)
      await expect(noteText(again.win, id), '同库再开同 id 见实字').toHaveText(TEXT_A)
      await expectAnchorVisible(again.win)
      expect(await readNoteRow(guard.profile, id), '启动不重写该行').toEqual(saved)
      await expect(again.win.getByTestId('lineage-undo'), '重启不恢复会话历史').toBeDisabled()
      await expect(again.win.getByTestId('lineage-redo')).toBeDisabled()
      expect(await submitResults(again.app, 'floating-note-edit'), '再开后零正文写请求').toEqual([])
      expect(await again.closeNormally()).toEqual(expectedCleanExit())
      await expectGuardUntouched(guard, '同库再开并退出后')
      expect(scene.log.read(m).length, '再开记录面在场（防零记录恒真）').toBeGreaterThan(0)
    })
  })

  test('T4C-02 末次输入未停笔即正常关窗：该写由退出帧触发、当前帧 stillDirty=false、落库先于回执与关窗', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launch()
      const n = scene.launches
      await installPf1Gate(s.app)
      await installQuitObserver(s.app, log.file(n))
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const first = await pf1Mark(s.app)
      await typeInEditor(s.win, id, TEXT_A)
      await expectPf1Committed(s.app, first, 'floating-note-edit', { noteId: id, content: TEXT_A })
      // 末次输入未停笔（编辑器仍开、idle 未到）即关窗：输入后不等任何周期
      await s.win.keyboard.type(TEXT_B)
      expect(await noteEditor(s.win, id).inputValue(), '末次输入已在编辑器').toBe(TEXT_A + TEXT_B)
      expect(await s.closeNormally(), '正常关窗=干净退出、零确认').toEqual(expectedCleanExit())
      const taps = log.read(n)
      const editTaps = tapsOf(taps, 'submit').filter((t) => t.op === 'floating-note-edit')
      const [idleWrite, quitWrite] = editTaps.filter((t) => t.phase === 'receive')
      const [idleOk, quitOk] = editTaps.filter((t) => t.phase === 'result')
      const [close] = tapsOf(taps, 'window-close')
      const [frame] = tapsOf(taps, 'quit-frame')
      const [report] = tapsOf(taps, 'quit-report')
      const [closed] = tapsOf(taps, 'window-closed')
      expect([idleWrite?.content, quitWrite?.content, idleOk?.status, quitOk?.status], '正文写恰两笔：停笔一笔＋关窗一笔，均 committed').toEqual([TEXT_A, TEXT_A + TEXT_B, 'committed', 'committed'])
      expect(inOrder([idleWrite, idleOk, close, frame, quitWrite, quitOk, report, closed].map((t) => rankOf(taps, t))), '时序：停笔写落库→关窗→退出帧→关窗写落库→回执→窗口销毁（库在窗口销毁后才关）').toBe(true)
      expect([report?.requestId, report?.stillDirty], '当前帧回执：与退出帧同号且 clean').toEqual([frame?.requestId, false])
      expect((await readNoteRow(guard.profile, id)).content, '库内已是末次全文').toBe(TEXT_A + TEXT_B)
      await expectGuardUntouched(guard, '关窗后')
      const { again } = await reopenScene(scene, s)
      await expect(noteText(again.win, id), '同库再开见末次实字').toHaveText(TEXT_A + TEXT_B)
      expect(await again.closeNormally()).toEqual(expectedCleanExit())
      await expectGuardUntouched(guard, '同库再开并退出后')
    })
  })

  test('T4C-03 失败·真实回滚：脏态退出取消=同号中止、原窗可重试、失败稿留驻；显式重试再败保稿、解除后成功；新帧干净退出再开', async () => {
    test.slow()
    await runScene(askingLaunch, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launch()
      const n = scene.launches
      await armAbortTrigger(guard)
      await installPf1Gate(s.app)
      await installQuitObserver(s.app, log.file(n))
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      const first = await pf1Mark(s.app)
      await typeInEditor(s.win, id, ROLLBACK_TEXT)
      await blurByBlankClick(s.win)
      expect((await awaitForwardFailed(s.app, first, 'floating-note-edit')).reason, '触发器中止=真实回滚').toBe('rolled-back')
      await expectFailedDraft(s.win, id, ROLLBACK_TEXT, '重试保存')
      expect(await readNoteRow(guard.profile, id), '失败不落库').toEqual(created)
      await s.win.getByTestId('lineage-review-write').click() // 失败稿可见、可复制
      const review = s.win.getByRole('dialog')
      await expect(review.getByLabel('未保存正文')).toHaveValue(ROLLBACK_TEXT)
      await review.getByRole('button', { name: '取消', exact: true }).click()
      await expect(review).toHaveCount(0)
      const cancelFrame = await cancelDirtyClose(s, log, n)
      await expectFailedDraft(s.win, id, ROLLBACK_TEXT, '重试保存') // 取消后失败稿留驻
      const retryFail = async (): Promise<void> => {
        const from = await pf1Mark(s.app)
        await s.win.getByTestId('lineage-save-retry').click()
        await awaitForwardFailed(s.app, from, 'floating-note-edit')
        await expectFailedDraft(s.win, id, ROLLBACK_TEXT, '重试保存')
        expect(await readNoteRow(guard.profile, id), '再次失败仍是本人留驻、不落库').toEqual(created)
      }
      await retryFail()
      await disarmAbortTrigger(guard)
      const last = await pf1Mark(s.app)
      await s.win.getByTestId('lineage-save-retry').click()
      await expectPf1Committed(s.app, last, 'floating-note-edit', { noteId: id, content: ROLLBACK_TEXT })
      await expect(s.win.getByTestId('lineage-save-error')).toHaveCount(0)
      await expect(noteText(s.win, id)).toHaveText(ROLLBACK_TEXT)
      const saved = await readNoteRow(guard.profile, id)
      expect(await s.closeNormally(), '成功后新帧干净退出').toEqual(expectedExitAfterQuitConfirms(1))
      const taps = log.read(n)
      expect(tapsOf(taps, 'quit-report').map((t) => [t.requestId, t.stillDirty]), '两帧：取消帧 dirty、成功后新帧 clean').toEqual([[cancelFrame, true], [expect.any(String), false]])
      expect(tapsOf(taps, 'quit-abort'), '仅取消发过一次中止').toHaveLength(1)
      await expectDialogAccounting(s, [['quit', 1]])
      expect(legacyCalls(taps), '全程旧域零调用').toEqual([])
      await expectGuardUntouched(guard, '失败、取消与退出后')
      const { again } = await reopenScene(scene, s)
      await expect(noteText(again.win, id), '再开见已提交实字').toHaveText(ROLLBACK_TEXT)
      await expect(again.win.getByTestId('lineage-save-error')).toHaveCount(0)
      expect(await readNoteRow(guard.profile, id), '启动不重写该行').toEqual(saved)
      await expect(again.win.getByTestId('lineage-undo'), '重启不恢复会话历史').toBeDisabled()
      await editAfterRestart(again, id, guard.profile)
      expect(await again.closeNormally()).toEqual(expectedCleanExit())
      await expectGuardUntouched(guard, '再开、再编辑与退出后')
    })
  })

  test('T4C-04 失败·委托前拒绝（结果未知）：取消留窗、原窗可重试；仍脏确认退出不补写；再开只呈现已提交结果', async () => {
    test.slow()
    await runScene(askingLaunch, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launch()
      const n = scene.launches
      await installNoteWriteGate(s.app, { mode: 'fail-each', op: 'floating-note-edit', message: REFUSAL })
      await installPf1Gate(s.app)
      await installQuitObserver(s.app, log.file(n))
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      await typeInEditor(s.win, id, UNKNOWN_TEXT)
      await blurByBlankClick(s.win)
      await expect.poll(() => readNoteGateFailCount(s.app), { message: '提交在委托前被拒' }).toBe(1)
      expect(await submitResults(s.app, 'floating-note-edit'), '未委托：零终态').toEqual([])
      await expectFailedDraft(s.win, id, UNKNOWN_TEXT, '重试原操作')
      const cancelFrame = await cancelDirtyClose(s, log, n)
      await expectFailedDraft(s.win, id, UNKNOWN_TEXT, '重试原操作') // 取消后失败稿留驻
      await s.win.getByTestId('lineage-save-retry').click() // 原窗原连接可重试
      await expect.poll(() => readNoteGateFailCount(s.app), { message: '再次被拒' }).toBe(2)
      await expectFailedDraft(s.win, id, UNKNOWN_TEXT, '重试原操作')
      const beforeConfirm = log.read(n).length
      await arrangeQuit(s, 0)
      expect(await s.closeNormally(), '仍脏确认后退出').toEqual(expectedExitAfterQuitConfirms(2))
      const taps = log.read(n)
      expect(await readNoteRow(guard.profile, id), '确认退出不补写').toEqual(created)
      expect(legacyCalls(taps.slice(beforeConfirm)), '确认退出段旧域零调用（旧版在此副本补写 recovery/save）').toEqual([])
      // 观测器先于建行安装，记录里必有建行的 committed 终态：目标正文写按 op 核零终态；终态全量
      // 另核且不筛除任何 op（审核 vgate-1 第 1 项）＝首个建行恰一笔 committed，此外无额外终态
      expect(noteWrites(taps, 'result').filter((t) => t.op === 'floating-note-edit'), '目标正文写未委托：零终态').toEqual([])
      expect(noteWrites(taps, 'result').map((t) => [t.op, t.noteId, t.status]), '全程终态恰一笔=首个建行 committed，无其他额外终态').toEqual([['floating-note-add', id, 'committed']])
      expect(noteWrites(taps, 'error').map((t) => t.status?.includes(REFUSAL) ?? false), '两次到达均在委托前被拒').toEqual([true, true])
      expect(tapsOf(taps, 'quit-report').map((t) => [t.requestId, t.stillDirty]), '两帧均 dirty 回执').toEqual([[cancelFrame, true], [expect.any(String), true]])
      await expectDialogAccounting(s, [['quit', 1], ['quit', 0]])
      await expectGuardUntouched(guard, '失败、取消与确认退出后')
      const { again, m } = await reopenScene(scene, s)
      expect(await shownText(again, id), '再开只呈现已提交结果（空行）').toBe('')
      await expect(again.win.getByTestId('lineage-save-error')).toHaveCount(0)
      expect(await readNoteRow(guard.profile, id), '启动不重写该行').toEqual(created)
      await expectQuietRestart(log, m, again)
      await editAfterRestart(again, id, guard.profile)
      expect(await again.closeNormally()).toEqual(expectedCleanExit())
      await expectGuardUntouched(guard, '再开、观察、再编辑与退出后')
    })
  })

  test('T4C-05 异常·未交付正文：空行已提交且无正式删除→硬终止→重启同 id 空文仍在、未交付串不出现', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launchForKill()
      const n = scene.launches
      await installPf1Gate(s.app)
      await expectLegacyUnregistered(s, await installQuitObserver(s.app, log.file(n)))
      await armNoteAudit(guard)
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      expect(await deletionCount(guard.profile, id), '硬终止前无正式删除').toBe(0)
      const audit = await readNoteAudit(guard.profile)
      await noteEditor(s.win, id).click()
      log.mark(n, 'undelivered')
      await s.win.keyboard.type(LOST_TEXT) // 不收口；输入后立即终止，不等 idle
      expect(await noteEditor(s.win, id).inputValue(), '未交付正文只在内存编辑器').toBe(LOST_TEXT)
      await killOwnedProcess(s)
      expect(noteWrites(afterMark(log.read(n), 'undelivered'), 'receive'), '硬终止前正文零到达').toEqual([])
      expect(tapsOf(log.read(n), 'quit-frame'), '硬终止不经退出握手').toEqual([])
      expect(await readNoteRow(guard.profile, id), '未交付正文不落库').toEqual(created)
      const { again } = await reopenScene(scene, s)
      await expectGuardUntouched(guard, '硬终止与重启后')
      await expect(noteRow(again, id), '重启同 id 在场').toBeVisible()
      expect(await shownText(again, id), '空文仍在').toBe('')
      await expect(again.win.getByText(LOST_TEXT), '旧未交付串不出现').toHaveCount(0)
      expect(await readNoteRows(guard.profile), '行集与变更事实不变').toEqual([created])
      expect(await deletionCount(guard.profile, id)).toBe(0)
      await expectAnchorVisible(again.win)
      await restartTail(scene, again, id, audit)
    })
  })

  test('T4C-06 异常·委托前未送达：提交在委托前被扣（零库写）→硬终止→库不变、重启无重放', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launchForKill()
      const n = scene.launches
      await installTopicGate(s.app, { holdBeforeOps: ['floating-note-edit'], legacyChannels: [...PF1_LEGACY_CHANNELS] })
      await expectLegacyUnregistered(s, await installQuitObserver(s.app, log.file(n)))
      await armNoteAudit(guard)
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      const audit = await readNoteAudit(guard.profile)
      await typeInEditor(s.win, id, HELD_BEFORE_TEXT)
      await blurByBlankClick(s.win)
      const held = await waitForTopicGateEvent(s.app, 'hold-before', 'floating-note-edit')
      expect(held, '停点：真实请求号与载荷，委托前').toMatchObject({ id: expect.any(Number), fwd: { kind: 'floating-note-edit', noteId: id, content: HELD_BEFORE_TEXT } })
      expect(await submitResults(s.app, 'floating-note-edit'), '未委托：零结果').toEqual([])
      expect(await readNoteRow(guard.profile, id), '零库写').toEqual(created)
      expect(await readNoteAudit(guard.profile), '审计零写行').toEqual([])
      log.mark(n, 'held-before', { requestId: held.id, unit: held.unit, gen: held.gen })
      await killOwnedProcess(s)
      expect(noteWrites(afterMark(log.read(n), 'held-before'), 'receive'), '停点后无新到达').toEqual([])
      expect(noteWrites(log.read(n), 'receive').map((t) => [t.op, t.content]), '到达：建行一笔、正文一笔被扣').toEqual([['floating-note-add', ''], ['floating-note-edit', HELD_BEFORE_TEXT]])
      expect(noteWrites(log.read(n), 'result').map((t) => [t.op, t.status]), '终态：只有建行 committed').toEqual([['floating-note-add', 'committed']])
      const { again } = await reopenScene(scene, s)
      await expectGuardUntouched(guard, '硬终止与重启后')
      expect(await shownText(again, id), '重启只呈现已提交值').toBe('')
      await expect(again.win.getByText(HELD_BEFORE_TEXT)).toHaveCount(0)
      expect(await readNoteRows(guard.profile), '行集不变').toEqual([created])
      await restartTail(scene, again, id, audit)
    })
  })

  test('T4C-07 异常·事务成功后回执丢失：库已提交→硬终止→重启已提交值不丢、不重交、无重复历史', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launchForKill()
      const n = scene.launches
      await installTopicGate(s.app, { holdReplyOps: ['floating-note-edit'], legacyChannels: [...PF1_LEGACY_CHANNELS] })
      await expectLegacyUnregistered(s, await installQuitObserver(s.app, log.file(n)))
      await armNoteAudit(guard)
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      await typeInEditor(s.win, id, HELD_REPLY_TEXT)
      await blurByBlankClick(s.win)
      const held = await waitForTopicGateEvent(s.app, 'hold-reply', 'floating-note-edit')
      expect(held, '停点：事务已提交、committed 回执未交付').toMatchObject({ status: 'committed', cv: expect.any(Number), fwd: { noteId: id, content: HELD_REPLY_TEXT } })
      const committed = await readNoteRow(guard.profile, id)
      expect([committed.content, committed.updated_at > created.updated_at], '库内已有新值（变更基准推进）').toEqual([HELD_REPLY_TEXT, true])
      const audit = await readNoteAudit(guard.profile)
      expect(audit, '库写观测恰一笔（审计触发器存活正控）').toEqual([[id, '', HELD_REPLY_TEXT]])
      log.mark(n, 'held-reply', { requestId: held.id, unit: held.unit, gen: held.gen })
      await killOwnedProcess(s)
      expect(noteWrites(log.read(n), 'result').map((t) => [t.op, t.status]), '终态行随回执扣留——终止前只有建行落行').toEqual([['floating-note-add', 'committed']])
      const { again } = await reopenScene(scene, s)
      await expectGuardUntouched(guard, '硬终止与重启后')
      await expect(noteText(again.win, id), '已提交新值不丢').toHaveText(HELD_REPLY_TEXT)
      expect(await readNoteRow(guard.profile, id), '启动不重写、不重交（变更基准不变）').toEqual(committed)
      await expect(again.win.getByTestId('lineage-undo'), '重启不恢复会话历史').toBeDisabled()
      await expect(again.win.getByTestId('lineage-redo')).toBeDisabled()
      await restartTail(scene, again, id, audit)
    })
  })

  test('T4C-08 异常·已提交删除：正式删除落库后硬终止→重启不反转、删事件恰一条、无重放；静默后新建一行、再编辑落库、已删身份不复活', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launchForKill()
      const n = scene.launches
      await installPf1Gate(s.app)
      await expectLegacyUnregistered(s, await installQuitObserver(s.app, log.file(n)))
      await armNoteAudit(guard)
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      // 正式删除必须走用户菜单：编辑态 textarea 上右键放行原生菜单（LineageFloatingNotes.tsx:158），
      // 空稿 blur 又会自动回收。故先在原新建笔记键入非空正文并真实失焦，等写回执、库与只读实字
      //（textarea 退场）后再右键；不以自动回收代替菜单删除。
      const editBeforeDelete = await pf1Mark(s.app)
      await typeInEditor(s.win, id, DELETE_TEXT)
      await blurByBlankClick(s.win)
      await expectPf1Committed(s.app, editBeforeDelete, 'floating-note-edit', { noteId: id, content: DELETE_TEXT })
      await expect(noteText(s.win, id), '删除前只读行显示实字').toHaveText(DELETE_TEXT)
      await expect(noteEditor(s.win, id), '删除前编辑态已收口（无 textarea）').toHaveCount(0)
      expect((await readNoteRow(guard.profile, id)).content, '删除前正文已落库').toBe(DELETE_TEXT)
      // 审计触发器只记 UPDATE：建行=INSERT、删除=DELETE 均不入审计；删除不清理审计表，故旧 id 的
      // 历史首个 UPDATE 在删除与重启后仍保留，用作无第二写/无重放的库内写观测。
      const audit: NoteAudit = [[id, '', DELETE_TEXT]]
      expect(await readNoteAudit(guard.profile), '历史首个 UPDATE 恰一笔（新增为 INSERT、删除为 DELETE 不入审计）').toEqual(audit)
      const remove = await pf1Mark(s.app)
      await deleteNote(s.win, id)
      await expectPf1Committed(s.app, remove, 'floating-note-remove', { noteId: id, expectedContent: DELETE_TEXT })
      await expect(noteRow(s, id)).toHaveCount(0)
      expect(await readNoteRows(guard.profile), '删除已落库').toEqual([])
      expect(await deletionCount(guard.profile, id), '删事件恰一条').toBe(1)
      await killOwnedProcess(s)
      expect(noteWrites(log.read(n), 'result').map((t) => [t.op, t.noteId, t.status]), '终态：建行、编辑、删除各一笔 committed').toEqual([
        ['floating-note-add', id, 'committed'],
        ['floating-note-edit', id, 'committed'],
        ['floating-note-remove', id, 'committed']
      ])
      const { again, m } = await reopenScene(scene, s)
      await expectGuardUntouched(guard, '硬终止与重启后')
      await expect(noteRow(again, id), '已提交删除不反转').toHaveCount(0)
      expect(await readNoteRows(guard.profile), '重启后行集仍为空').toEqual([])
      expect(await deletionCount(guard.profile, id), '重启未再删除').toBe(1)
      await expectAnchorVisible(again.win)
      expect(await readNoteAudit(guard.profile), '重启后审计仍是历史首个 UPDATE：无第二写').toEqual(audit)
      await expectQuietRestart(log, m, again)
      expect(await readNoteAudit(guard.profile), '静默期与重挂零新增 UPDATE（库内写观测，含首窗前的写）').toEqual(audit)
      expect(await readNoteRows(guard.profile), '静默期与重挂后无行复活').toEqual([])
      expect(await deletionCount(guard.profile, id), '静默期与重挂后无第二删').toBe(1)
      await expect(again.win.getByTestId('lineage-undo'), '重启不恢复会话历史：首次新编辑前撤销栈空').toBeDisabled()
      await expect(again.win.getByTestId('lineage-redo'), '首次新编辑前重做栈空').toBeDisabled()
      // 真实新建一行作为重启后的可再编辑证明：写观测门与退出观测器已由 reopenScene 装在本进程，不重复装；
      // 已删 id 无行可点，不走 editAfterRestart。新行创建写成功后进入编辑态且 textarea 聚焦，直接在其中
      // 键入再 blur 收口；空稿失焦即被回收，故不在键入前 blur。
      const fresh = await pf1Mark(again.app)
      const freshId = await createEmptyNote(again.win)
      expect(freshId, '新行 id 与已删 id 不同（不复用已删身份）').not.toBe(id)
      await expectPf1Committed(again.app, fresh, 'floating-note-add', { noteId: freshId, content: '' })
      const freshEdit = await pf1Mark(again.app)
      await typeInEditor(again.win, freshId, AFTER_RESTART_TEXT)
      await blurByBlankClick(again.win)
      await expectPf1Committed(again.app, freshEdit, 'floating-note-edit', { noteId: freshId, content: AFTER_RESTART_TEXT })
      await expect(noteText(again.win, freshId), '重启后可再编辑：只读行显示实字').toHaveText(AFTER_RESTART_TEXT)
      expect((await readNoteRow(guard.profile, freshId)).content, '再编辑落库').toBe(AFTER_RESTART_TEXT)
      expect(await readNoteAudit(guard.profile), '再编辑恰增一笔审计（审计触发器存活正控）').toEqual([
        [id, '', DELETE_TEXT],
        [freshId, '', AFTER_RESTART_TEXT]
      ])
      await expect(noteRow(again, id), '已删旧 id 不因新行与再编辑复活').toHaveCount(0)
      expect((await readNoteRows(guard.profile)).map((r) => r.id), '行集只有新行：已删身份不复活').toEqual([freshId])
      expect(await deletionCount(guard.profile, id), '已删身份无第二次删除').toBe(1)
      expect(noteWrites(log.read(m), 'receive').map((t) => [t.op, t.noteId]), '重启后到达恰两笔=新行建行与新行正文写；已删身份零到达').toEqual([
        ['floating-note-add', freshId],
        ['floating-note-edit', freshId]
      ])
      expect(noteWrites(log.read(m), 'result').map((t) => [t.op, t.noteId, t.status]), '重启后终态恰两笔=新行建行与新行正文写，均 committed；已删身份零写、零重放').toEqual([['floating-note-add', freshId, 'committed'], ['floating-note-edit', freshId, 'committed']])
      expect(await again.closeNormally()).toEqual(expectedCleanExit())
      await expectGuardUntouched(guard, '重启后观察、新建、再编辑与退出后')
    })
  })
})
