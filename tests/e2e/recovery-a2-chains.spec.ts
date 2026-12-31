/**
 * [Task 4-C / D#163–170] 原恢复链 A2（B4 L2 设计稿 §6.3、§8.1/§8.4、§2.5 #39、§12.3）的
 * 运行期义务迁移件。旧件靠预置恢复槽、恢复条、替换确认和旧 IPC 桩驱动；R23/R24 退役磁盘
 * 恢复副本后，本件只保留同时满足两条件的格：与磁盘无关，且未由 lineage-quit-restart.spec.ts
 * （T4C-01…08）或 lineage-disk-free-startup.spec.ts 承接。
 * - A2C-2（原链 2 的可达面）：[UI01 / R14] 甲图笔记写入未决、已落库但仍有历史、写失败时，
 *   同夹回库可用，从目录进入乙图均被拒。重回甲图核实正文、错误与数据库，不能自动重试或代定稿。
 *   显式重试、定稿后手动进入乙图。存量卡片不阻止离夹。旧「owner 不覆槽」随磁盘副本退役；
 *   甲图失败与乙图独立编辑的隔离对照见 tests/unit/renderer/recovery-a2-owner.test.tsx。
 * - A2C-3（原链 3）：真实正文写在途（库已提交、回执未交付）时关窗，退出握手先等该写落定
 *   再回执，零确认退出；落定的修改重启后仍在库。旧「替换确认」「替换后清史」随恢复流程退役。
 * - A2C-4（原链 3 补）：在途写真实落不了库时关窗，退出握手等到失败结果才回执 dirty；取消后
 *   窗口留存、失败稿可见可重试、库不被误写、历史不清。旧件把 lineage/upsert-floating-note
 *   重注册为抛错（failFloatingNoteWrites）的做法不再使用：失败改为一次性隔离库内的固定触发器
 *   中止 UPDATE（真实回滚），在途改为写观测门扣住真实请求。
 * 原链 1 的节点删除、重启历史与重复写检查见 lineage-node-quit-restart.spec.ts。
 * 悬浮笔记删除的独立重启对照见 T4C-08。
 *
 * 退出握手的四项证据（A2C-3／A2C-4 共用）：在途到达＝记录面里该笔 floating-note-edit 的
 * receive 行与写观测门扣住的是同一请求号；真实关窗帧＝window-close 行之后才有带请求号的
 * quit-frame 行；未提前放行＝放行标记排在退出帧之后，放行前记录面零回执；同号＝回执（或
 * 取消后的中止帧）的请求号等于退出帧的请求号。
 * 取证面全部复用 B/C 助手：受控 profile 与受护根守卫=lineage-disk-fixture，记录面与退出取证=
 * lineage-quit-restart-observe，库回读、固定 SQL 触发器与库内写观测=lineage-quit-restart-db，
 * 写观测门=topic-submit-gate／lineage-pf1-reload。不预置、不读写任何恢复文件。
 * 选例：标题前缀 A2C-2／A2C-3／A2C-4 互不包含（-g 只选一例）。首要判别：三例都在进编辑器前
 * 核旧域四通道零注册（旧版在此红），旅程末核全程旧域零调用。
 * 时序纪律：不改 idle 周期和退出超时，不硬睡抢时序。在途期间的「零回执」由写观测门扣住该笔
 * 写保证（该写不返回，握手不结束）；放行前只读记录面与受控对话框账目。放行须落在退出期限内
 * （QUIT_FLUSH_TIMEOUT_MS）；超时则产品进确认，退出事实不再是零确认（或取消帧序不成立），
 * 断言照常变红。有界收束：全部等待有上界；finally 先有界放行仍被扣的闸，再走有界清理。
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { seedLineageGraph, seedPaperRow } from './e2e-env'
import { expectGraphSwitchBlocked, reopenSourceGraph, switchGraphViaDirectory } from './helpers/directory-graph'
import { expectEmptyGraph, renameGraphColor } from './helpers/lineage-finalize-s'
import { clickNoteTextOnce } from './helpers/lineage-note-journey'
import { expectedCleanExit, openProfile, type ProfileSession } from './helpers/lineage-disk-fixture'
import { PF1_LEGACY_CHANNELS, expectPf1Committed, finalizePf1S, pf1Mark } from './helpers/lineage-pf1-reload'
import { installTopicGate, releaseTopicGate, topicGateTrace, waitForTopicGateEvent, type TopicGatePlan } from './helpers/topic-submit-gate'
import { ROLLBACK_TEXT, armAbortTrigger, armNoteAudit, disarmAbortTrigger, readNoteAudit, readNoteRow } from './helpers/lineage-quit-restart-db'
import {
  askingLaunch, awaitForwardFailed, blurByBlankClick, cancelDirtyClose, createEmptyNote, expectAnchorVisible,
  expectDialogAccounting, expectFailedDraft, expectGuardUntouched, expectLegacyUnregistered, expectQuietRestart,
  expectedExitAfterQuitConfirms, inOrder, installQuitObserver, legacyCalls, noteEditor, noteText, noteWrites,
  openLineageEdit, primeProfile, rankOf, ready, submitResults, tapsOf, typeInEditor, type Launcher, type QuitTap,
  type TapLog
} from './helpers/lineage-quit-restart-observe'
import { reopenScene, runScene, type Scene } from './helpers/lineage-quit-scene'

/** 链 2 的世界（旧件 id 沿用）：主图为空；甲图、乙图各带锚文献卡，乙图另有一张卡 */
const OWN_A = { id: 'f-own-a', name: '甲图', paperId: 'e2e-own-a', title: '甲图锚文献', year: 2021 } as const
const OWN_B = { id: 'f-own-b', name: '乙图', paperId: 'e2e-own-b', title: '乙图锚文献', year: 2022 } as const
const OWN_B_EXTRA = { paperId: 'e2e-own-b-gone', title: '乙图第二锚文献', year: 2022 } as const
const NOTE_A = '甲图在途与已落库的笔记正文'
const INFLIGHT_TEXT = 'A2C 退出握手等待的在途正文'
const LEGACY = [...PF1_LEGACY_CHANNELS]

const card = (win: Page, title: string): Locator => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

/**
 * 链 2 的世界种子（旧 seedGhost 同型：幽灵文献行供脉络卡用，不开阅读器）。B 配方首启并真实
 * 退出之后才写根库。主图留空，甲、乙两图用不同题名区分，便于核对实际进入的图。
 */
async function primeTwoGraphs(profile: string, launchProfile: Launcher | undefined): Promise<void> {
  const first = await openProfile(profile, launchProfile)
  try {
    await ready(first.win)
    expect(await first.closeNormally(), '空库首启干净退出').toEqual(expectedCleanExit())
  } finally {
    await first.closeForCleanup()
  }
  for (const p of [OWN_A, OWN_B, OWN_B_EXTRA]) {
    const sha = createHash('sha256').update(`rec-l2-${p.paperId}`).digest('hex')
    await seedPaperRow(profile, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, p.title, p.paperId, { year: p.year })
  }
  await seedLineageGraph(profile, {
    folders: [
      { id: OWN_A.id, name: OWN_A.name },
      { id: OWN_B.id, name: OWN_B.name }
    ],
    nodes: [
      { paperId: OWN_A.paperId, title: OWN_A.title, year: OWN_A.year, folderId: OWN_A.id },
      { paperId: OWN_B.paperId, title: OWN_B.title, year: OWN_B.year, folderId: OWN_B.id },
      { paperId: OWN_B_EXTRA.paperId, title: OWN_B_EXTRA.title, year: OWN_B_EXTRA.year, folderId: OWN_B.id }
    ]
  })
}

/** 首次打开：先装写观测门、后装记录面（门在内层），进编辑器之前核旧域零注册 */
async function openGuarded(scene: Scene, plan: TopicGatePlan): Promise<{ s: ProfileSession; n: number }> {
  const s = await scene.launch()
  const n = scene.launches
  await installTopicGate(s.app, plan)
  await expectLegacyUnregistered(s, await installQuitObserver(s.app, scene.log.file(n)))
  return { s, n }
}

/** 等记录面自 from 之后出现指定种类的首行（只等不改——真实关窗后退出帧的到达证据） */
async function awaitTap(log: TapLog, n: number, from: number, kind: QuitTap['kind']): Promise<void> {
  const count = async (): Promise<number> => log.read(n).slice(from).filter((t) => t.kind === kind).length
  await expect.poll(count, { timeout: 12_000, message: `记录面出现 ${kind}` }).toBeGreaterThan(0)
}

/** 取消线型选择，重复点击保持选择工具 */
async function editTools(win: Page): Promise<void> {
  await win.getByTestId('lineage-tool-select').click()
}

/** 进脉络（主图为空：画布在场、零卡）并开 edit＋select */
async function openEmptyMainEdit(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-content')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('lineage-timeline')).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.locator('.tl-card')).toHaveCount(0)
  await editTools(win)
}

/**
 * [UI01] 甲图→乙图的被拦观察与回源（替代图内下拉）：已派发的笔记写不是定稿忙态，回库合法；
 * 回库后目录右键乙图进图被定稿门拦（通用定稿提示＋菜单收起＋原夹唯一选中＋未挂图——
 * directory-graph 先等上一次同文提示消失，不借旧提示）。再点侧栏脉络回甲图，核真实图名、
 * 两侧卡与原笔记恰一行；错误、正文与库由各腿自核。
 */
async function expectDirectoryPickGatedThenBack(win: Page): Promise<void> {
  await expectGraphSwitchBlocked(win, OWN_A.id, OWN_B.id)
  await reopenSourceGraph(win, OWN_A.name)
  await expect(card(win, OWN_A.title)).toBeVisible()
  for (const title of [OWN_B.title, OWN_B_EXTRA.title]) await expect(card(win, title)).toHaveCount(0)
  await expect(win.locator('.tl-note'), '回图不增删笔记行').toHaveCount(1)
}

/** 在已打开的编辑器内键入正文并失焦收口（这一笔 floating-note-edit 由失焦交接派发） */
async function typeThenBlur(s: ProfileSession, id: string, text: string): Promise<void> {
  await typeInEditor(s.win, id, text)
  await blurByBlankClick(s.win)
}

test.describe('A2C 原恢复链的运行期义务（V10；无磁盘副本）', () => {
  test('A2C-2（原 A2 链2）甲图笔记在途、已落库、写失败时经目录切乙图都被定稿门拦下：甲图错误与实字保留、库不变、乙图卡缺席；解除并定稿后放行', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const { s, n } = await openGuarded(scene, { holdReplyOps: ['floating-note-edit'], legacyChannels: LEGACY })
      await openEmptyMainEdit(s.win)
      await switchGraphViaDirectory(s.win, OWN_A.id, OWN_A.name) // 只浏览过主图，无需定稿
      await expect(card(s.win, OWN_A.title)).toBeVisible({ timeout: 10_000 })
      await editTools(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      expect((await readNoteRow(guard.profile, id)).folder_id, '笔记属甲图').toBe(OWN_A.id)
      // 腿一：在途（库已提交、committed 回执被扣）——经目录切乙图被拦；回甲图正文保留，库不变
      const edit = await pf1Mark(s.app)
      await typeThenBlur(s, id, NOTE_A)
      const held = await waitForTopicGateEvent(s.app, 'hold-reply', 'floating-note-edit')
      expect(held, '停点：真实提交已落库、committed 回执未交付').toMatchObject({ status: 'committed', fwd: { noteId: id, content: NOTE_A } })
      const landed = await readNoteRow(guard.profile, id)
      expect(landed.content, '在途写的正文已在库').toBe(NOTE_A)
      await expectDirectoryPickGatedThenBack(s.win)
      await expect(noteText(s.win, id), '在途回执未交付：回图后甲图正文保留').toHaveText(NOTE_A)
      expect(await readNoteRow(guard.profile, id), '被拦不改库').toEqual(landed)
      await releaseTopicGate(s.app, 'reply:floating-note-edit')
      await expectPf1Committed(s.app, edit, 'floating-note-edit', { noteId: id, content: NOTE_A })
      // 腿二：已落库实字——经目录切乙图被拦，甲图正文保留、库不变
      await blurByBlankClick(s.win)
      await expect(noteText(s.win, id)).toHaveText(NOTE_A)
      await expectDirectoryPickGatedThenBack(s.win)
      await expect(noteText(s.win, id), '被拦后甲图正文保留').toHaveText(NOTE_A)
      expect(await readNoteRow(guard.profile, id), '被拦不改库').toEqual(landed)
      // 腿三：真实写失败——甲图错误与失败正文在场时仍被拦，库不被误写
      await armAbortTrigger(guard)
      const fail = await pf1Mark(s.app)
      await clickNoteTextOnce(s.win, id)
      await noteEditor(s.win, id).fill(ROLLBACK_TEXT)
      await blurByBlankClick(s.win)
      expect((await awaitForwardFailed(s.app, fail, 'floating-note-edit')).reason, '触发器中止=真实回滚').toBe('rolled-back')
      await expectFailedDraft(s.win, id, ROLLBACK_TEXT, '重试保存')
      expect(await readNoteRow(guard.profile, id), '失败不误写').toEqual(landed)
      await expectDirectoryPickGatedThenBack(s.win)
      await expectFailedDraft(s.win, id, ROLLBACK_TEXT, '重试保存') // 被拦后甲图错误与失败正文保留
      expect(await readNoteRow(guard.profile, id), '被拦不改库').toEqual(landed)
      // 三次被拦与回图都不代用户重试或定稿：正文写仍只有「在途一笔＋失败一笔」，零 finalize-folder
      const received = (await topicGateTrace(s.app)).filter((e) => e.ch === 'submit' && e.where === 'receive')
      expect(received.filter((e) => e.op === 'floating-note-edit'), '被拦不自动重试').toHaveLength(2)
      expect(received.filter((e) => e.op === 'finalize-folder'), '被拦不代定稿').toEqual([])
      // 解除故障→显式重试落库→甲图定稿→经目录切乙图放行
      await disarmAbortTrigger(guard)
      const retry = await pf1Mark(s.app)
      await s.win.getByTestId('lineage-save-retry').click()
      await expectPf1Committed(s.app, retry, 'floating-note-edit', { noteId: id, content: ROLLBACK_TEXT })
      await expect(s.win.getByTestId('lineage-save-error')).toHaveCount(0)
      await expect(noteText(s.win, id)).toHaveText(ROLLBACK_TEXT)
      await finalizePf1S(s.app, s.win)
      await switchGraphViaDirectory(s.win, OWN_B.id, OWN_B.name)
      await expect(card(s.win, OWN_B.title)).toBeVisible({ timeout: 10_000 })
      await expect(card(s.win, OWN_B_EXTRA.title)).toBeVisible()
      await expect(card(s.win, OWN_A.title)).toHaveCount(0)
      await expect(s.win.locator('.tl-note'), '乙图不带甲图笔记').toHaveCount(0)
      expect(legacyCalls(log.read(n)), '全程旧域零调用').toEqual([])
      expect(await s.closeNormally(), '干净正常退出').toEqual(expectedCleanExit())
      await expectGuardUntouched(guard, '切换、失败、重试与退出后')
    }, primeTwoGraphs)
  })

  test('A2C-3（原 A2 链3）真实正文写在途时关窗：退出握手先等在途写落定再回执 clean；落定修改重启后仍在库，显式定稿照常', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const { s, n } = await openGuarded(scene, { holdReplyOps: ['floating-note-edit'], legacyChannels: LEGACY })
      await armNoteAudit(guard)
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      await expect(noteEditor(s.win, id), '结算后编辑器回挂（旧 R1 同位义务）').toHaveCount(1, { timeout: 10_000 })
      await typeThenBlur(s, id, INFLIGHT_TEXT)
      const held = await waitForTopicGateEvent(s.app, 'hold-reply', 'floating-note-edit')
      expect(held, '停点：真实提交已落库、committed 回执未交付').toMatchObject({ status: 'committed', cv: expect.any(Number), fwd: { noteId: id, content: INFLIGHT_TEXT } })
      const committed = await readNoteRow(guard.profile, id)
      expect([committed.content, committed.updated_at > created.updated_at], '库内已有在途正文（变更基准推进）').toEqual([INFLIGHT_TEXT, true])
      const audit = await readNoteAudit(guard.profile)
      expect(audit, '库写观测恰一笔').toEqual([[id, '', INFLIGHT_TEXT]])
      // 关窗：真实关窗→退出帧。在途写被扣期间握手不回执（零回执、窗口未销毁、零确认消费）
      const from = log.read(n).length
      const closing = s.closeNormally()
      void closing.catch(() => undefined) // 先行兜住拒绝：放行之后才 await，中途断言失败不留未处理拒绝
      await awaitTap(log, n, from, 'quit-frame')
      expect(tapsOf(log.read(n).slice(from), 'quit-report'), '在途期间零回执').toEqual([])
      expect(tapsOf(log.read(n).slice(from), 'window-closed'), '在途期间窗口未销毁').toEqual([])
      await expectDialogAccounting(s, [])
      log.mark(n, 'release')
      await releaseTopicGate(s.app, 'reply:floating-note-edit')
      expect(await closing, '在途写落定后干净退出（零确认）').toEqual(expectedCleanExit())
      const taps = log.read(n)
      const [arrive] = noteWrites(taps, 'receive').filter((t) => t.op === 'floating-note-edit')
      const [close] = tapsOf(taps, 'window-close')
      const [frame] = tapsOf(taps, 'quit-frame')
      const release = taps.find((t) => t.kind === 'mark' && t.stage === 'release')
      const [result] = noteWrites(taps, 'result').filter((t) => t.op === 'floating-note-edit')
      const [report] = tapsOf(taps, 'quit-report')
      const [closed] = tapsOf(taps, 'window-closed')
      expect([arrive?.requestId, result?.requestId], '在途到达与写回执＝写观测门扣住的同一真实请求').toEqual([held.id, held.id])
      expect(inOrder([arrive, close, frame, release, result, report, closed].map((t) => rankOf(taps, t))), '时序：在途到达→真实关窗→退出帧→放行→写回执→clean 回执→窗口销毁（放行不早于退出帧）').toBe(true)
      expect([frame?.requestId, report?.requestId, report?.stillDirty], '当前帧回执：与退出帧同号且 clean').toEqual([frame?.requestId, frame?.requestId, false])
      expect(noteWrites(taps, 'receive').filter((t) => t.op === 'floating-note-edit').map((t) => t.content), '在途正文写恰一笔').toEqual([INFLIGHT_TEXT])
      expect([result?.op, result?.status], '该笔真实终态 committed').toEqual(['floating-note-edit', 'committed'])
      expect(legacyCalls(taps), '全程（含退出握手）旧域零调用').toEqual([])
      expect((await readNoteRow(guard.profile, id)).content, '退出后库内是在途正文').toBe(INFLIGHT_TEXT)
      await expectGuardUntouched(guard, '关窗退出后')
      const { again, m } = await reopenScene(scene, s)
      await expectGuardUntouched(guard, '再开后')
      await expect(noteText(again.win, id), '落定修改重启仍在').toHaveText(INFLIGHT_TEXT)
      expect(await readNoteRow(guard.profile, id), '启动不重写、不重交（变更基准不变）').toEqual(committed)
      await expectQuietRestart(log, m, again)
      expect(await readNoteAudit(guard.profile), '静默一个完整 idle 周期与重挂：零库写').toEqual(audit)
      await expectEmptyGraph(again.win)
      expect(tapsOf(log.read(m), 'submit'), '静默重挂后图页快捷键不发空定稿').toEqual([])
      await renameGraphColor(again.win)
      await finalizePf1S(again.app, again.win) // 显式定稿：落定的修改随权威图保留
      await expect(noteText(again.win, id)).toHaveText(INFLIGHT_TEXT)
      await expectAnchorVisible(again.win)
      expect(await again.closeNormally()).toEqual(expectedCleanExit())
      expect(await readNoteRow(guard.profile, id), '定稿与退出不改该行').toEqual(committed)
      await expectGuardUntouched(guard, '再开、定稿与退出后')
    }, primeProfile)
  })

  test('A2C-4（原 A2 链3补）在途写真实落不了库时关窗：退出握手等到失败结果才回执 dirty；取消留窗可重试、库不误写、历史不清', async () => {
    test.slow()
    await runScene(askingLaunch, async (scene) => {
      const { guard, log } = scene
      const { s, n } = await openGuarded(scene, { holdBeforeOps: ['floating-note-edit'], legacyChannels: LEGACY })
      await armAbortTrigger(guard)
      await openLineageEdit(s.win)
      const add = await pf1Mark(s.app)
      const id = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId: id, content: '' })
      const created = await readNoteRow(guard.profile, id)
      const fail = await pf1Mark(s.app)
      await typeThenBlur(s, id, ROLLBACK_TEXT)
      const held = await waitForTopicGateEvent(s.app, 'hold-before', 'floating-note-edit')
      expect(held, '停点：真实请求号与载荷，委托前').toMatchObject({ id: expect.any(Number), fwd: { kind: 'floating-note-edit', noteId: id, content: ROLLBACK_TEXT } })
      expect(await submitResults(s.app, 'floating-note-edit'), '在途未委托：零终态').toEqual([])
      expect(await readNoteRow(guard.profile, id), '在途零库写').toEqual(created)
      await expect(s.win.getByTestId('lineage-undo'), '关窗前建行单元在史（「不清史」的正控锚）').toBeEnabled()
      await expect(s.win.getByTestId('lineage-redo')).toBeDisabled()
      // 脏态关窗：在途期间握手不回执；放行后该写真实失败→dirty 回执→确认→取消（同号中止、窗口留存）
      const from = log.read(n).length
      const cancelling = cancelDirtyClose(s, log, n)
      void cancelling.catch(() => undefined)
      await awaitTap(log, n, from, 'quit-frame')
      expect(tapsOf(log.read(n).slice(from), 'quit-report'), '在途期间零回执').toEqual([])
      await expectDialogAccounting(s, [])
      log.mark(n, 'release')
      await releaseTopicGate(s.app, 'before:floating-note-edit')
      const cancelFrame = await cancelling
      expect((await awaitForwardFailed(s.app, fail, 'floating-note-edit')).reason, '放行后触发器中止=真实回滚').toBe('rolled-back')
      const taps = log.read(n)
      const [arrive] = noteWrites(taps, 'receive').filter((t) => t.op === 'floating-note-edit')
      const [close] = tapsOf(taps, 'window-close')
      const [frame] = tapsOf(taps, 'quit-frame')
      const release = taps.find((t) => t.kind === 'mark' && t.stage === 'release')
      const [failed] = noteWrites(taps, 'result').filter((t) => t.op === 'floating-note-edit')
      const [report] = tapsOf(taps, 'quit-report')
      const [abort] = tapsOf(taps, 'quit-abort')
      expect([arrive?.requestId, failed?.requestId], '在途到达与失败结果＝写观测门扣住的同一真实请求').toEqual([held.id, held.id])
      expect(inOrder([arrive, close, frame, release, failed, report, abort].map((t) => rankOf(taps, t))), '时序：在途到达→真实关窗→退出帧→放行→真实失败结果→dirty 回执→同号中止（放行不早于退出帧）').toBe(true)
      expect([failed?.status, report?.stillDirty, report?.requestId, abort?.requestId, cancelFrame], '失败终态在先；当前帧 dirty 回执；取消发同号中止').toEqual(['failed', true, frame?.requestId, frame?.requestId, frame?.requestId])
      await expectFailedDraft(s.win, id, ROLLBACK_TEXT, '重试保存')
      expect(await readNoteRow(guard.profile, id), '失败不误写').toEqual(created)
      await expect(s.win.getByTestId('lineage-undo'), '取消不清史：建行单元仍可撤').toBeEnabled()
      await expect(s.win.getByTestId('lineage-redo')).toBeDisabled()
      // 解除故障→显式重试落库→新帧干净退出
      await disarmAbortTrigger(guard)
      const retry = await pf1Mark(s.app)
      await s.win.getByTestId('lineage-save-retry').click()
      await expectPf1Committed(s.app, retry, 'floating-note-edit', { noteId: id, content: ROLLBACK_TEXT })
      await expect(s.win.getByTestId('lineage-save-error')).toHaveCount(0)
      await expect(noteText(s.win, id)).toHaveText(ROLLBACK_TEXT)
      const saved = await readNoteRow(guard.profile, id)
      expect(await s.closeNormally(), '成功后新帧干净退出').toEqual(expectedExitAfterQuitConfirms(1))
      expect(tapsOf(log.read(n), 'quit-report').map((t) => [t.requestId, t.stillDirty]), '两帧：取消帧 dirty、成功后新帧 clean').toEqual([[cancelFrame, true], [expect.any(String), false]])
      await expectDialogAccounting(s, [['quit', 1]])
      expect(legacyCalls(log.read(n)), '全程旧域零调用').toEqual([])
      await expectGuardUntouched(guard, '失败、取消、重试与退出后')
      const { again } = await reopenScene(scene, s)
      await expect(noteText(again.win, id), '再开见已提交实字').toHaveText(ROLLBACK_TEXT)
      expect(await readNoteRow(guard.profile, id), '启动不重写该行').toEqual(saved)
      expect(await again.closeNormally()).toEqual(expectedCleanExit())
    }, primeProfile)
  })
})
