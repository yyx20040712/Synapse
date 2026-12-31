/**
 * [Task 4 pNode / D#167] 原 A2 链 1 的原节点删除义务（V10；无磁盘恢复副本）。
 * 本例独立受护空根 profile 上真实种子两张卡：BUSINESS_PAPER 留作锚卡，第二卡是被删目标
 * （避免 expectQuietRestart 的真实重挂固定要求已删锚卡）。旅程：进图见目标卡（真实 id）→
 * 节点菜单删除→恰一次 remove-node committed（原载荷 nodeId、历史单元）→旧 id 库零行且
 * lineage_nodes 删事件恰一条→撤销可用→新建悬浮笔记并提交正文（无旧副本、未提交残稿不恢复）→
 * 硬终止本例进程→同库重开：锚卡与已提交正文实字、目标卡与旧 id 不复活、undo/redo 按钮与
 * 实际历史双空、显示正文行同 id 恰一次、一个完整 idle 周期与真实重挂无重发/重删→显式定稿
 * 成功后复核库并正常关窗。
 * 见证面复用现有冻结件：受护根与退出取证=lineage-disk-fixture，记录面与硬终止=
 * lineage-quit-restart-observe（只用 killOwnedProcess，不清锁、不扫目录、不自发信号），
 * 库回读=lineage-quit-restart-db，写观测门=topic-submit-gate/lineage-pf1-reload，
 * 节点行与标量计数=w8-history-fixture。场景装配与再开共同段见 helpers/lineage-quit-scene，不跳过用例。
 * 时序纪律：不硬睡抢时序；硬终止前未提交残稿只在内存编辑器，随后直接终止并在记录面/库
 * 核零到达、零落库。
 */
import { createHash } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { seedLineageGraph, seedPaperRow } from './e2e-env'
import { expectEmptyGraph, renameGraphColor } from './helpers/lineage-finalize-s'
import { clickNoteTextOnce } from './helpers/lineage-note-journey'
import { expectedCleanExit, type ProfileSession } from './helpers/lineage-disk-fixture'
import { expectPf1Committed, finalizePf1S, installPf1Gate, pf1Mark } from './helpers/lineage-pf1-reload'
import { readNoteRow, readNoteRows } from './helpers/lineage-quit-restart-db'
import {
  afterMark, blurByBlankClick, createEmptyNote, expectAnchorVisible, expectGuardUntouched, expectLegacyUnregistered,
  expectQuietRestart, installQuitObserver, killOwnedProcess, legacyCalls, noteEditor, noteText, noteWrites,
  openLineageEdit, primeProfile, tapsOf, typeInEditor, type Launcher
} from './helpers/lineage-quit-restart-observe'
import { reopenScene, runScene } from './helpers/lineage-quit-scene'
import { topicGateSnapshot, topicGateTrace, type TopicGateEvent } from './helpers/topic-submit-gate'
import { nodeRows, scalarQuery } from './helpers/w8-history-fixture'

const TARGET = { id: 'e2e-t4n-gone', title: 'T4N 原删节点目标文献', year: 2022, month: 5 } as const
const NOTE_TEXT = 'T4N 已提交悬浮笔记正文'
const PENDING_TEXT = '（未提交残稿不得恢复）'

const card = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })
const noteRow = (win: Page, id: string) => win.locator(`.tl-note[data-note-id="${id}"]`)

/** 第二张卡种子（幽灵文献行+节点行；B 配方首启退出后直写根库，下一次启动迁入） */
async function seedTargetCard(profile: string): Promise<void> {
  const sha = createHash('sha256').update(`t4n-${TARGET.id}`).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  await seedPaperRow(profile, fileRef, sha, TARGET.title, TARGET.id, { year: TARGET.year })
  await seedLineageGraph(profile, {
    nodes: [{ paperId: TARGET.id, title: TARGET.title, year: TARGET.year, month: TARGET.month, slot: 0 }]
  })
}

/** 本例种子顺序：B 配方首启退出后写业务种子，再补目标第二卡 */
async function primeTarget(profile: string, launchProfile: Launcher | undefined): Promise<void> {
  await primeProfile(profile, launchProfile)
  await seedTargetCard(profile)
}

/** 已删节点三面缺席：DOM 卡、旧 id 库行、删事件仍恰一条（无复活、无二次删除） */
async function expectNodeGone(profile: string, win: Page, goneId: string): Promise<void> {
  await expect(card(win, TARGET.title), '已删目标卡不复现').toHaveCount(0)
  expect(await nodeRows(profile, TARGET.title), '已删节点行缺席').toEqual([])
  expect(await scalarQuery(profile, 'SELECT COUNT(*) AS c FROM lineage_nodes WHERE id = ?', [goneId]), '旧节点 id 库零行').toBe(0)
  expect(
    await scalarQuery(profile, 'SELECT COUNT(*) AS c FROM deletion_events WHERE entity = ? AND id = ?', ['lineage_nodes', goneId]),
    'lineage_nodes 删事件恰一条'
  ).toBe(1)
}

/** 重启后历史双空：不能只看按钮——同时核权威快照 past/future 与 submit 方向命令 */
async function expectEmptyHistory(session: ProfileSession): Promise<void> {
  await expect(session.win.getByTestId('lineage-undo'), '撤销不可用').toBeDisabled()
  await expect(session.win.getByTestId('lineage-redo'), '重做不可用').toBeDisabled()
  const sides = await topicGateSnapshot(session.app)
  expect(sides.p, '实际历史 past 为空').toEqual([])
  expect(sides.f, '实际历史 future 为空').toEqual([])
  const directions = (await topicGateTrace(session.app)).filter(
    (e) => e.ch === 'submit' && (e.op === 'undo' || e.op === 'redo')
  )
  expect(directions, '重启后无 undo/redo 方向提交').toEqual([])
}

test.describe('T4N 原删节点义务（D#167；无磁盘恢复副本）', () => {
  test('T4N-01 原链1：删节点落库恰一次→笔记提交正文→硬终止同库重开→不复活无重放→显式定稿', async () => {
    test.slow()
    await runScene(undefined, async (scene) => {
      const { guard, log } = scene
      const s = await scene.launchForKill()
      const n = scene.launches
      await installPf1Gate(s.app)
      await expectLegacyUnregistered(s, await installQuitObserver(s.app, log.file(n)))
      await openLineageEdit(s.win)
      await expectAnchorVisible(s.win)
      const target = card(s.win, TARGET.title)
      await target.scrollIntoViewIfNeeded()
      await expect(target, '隔离库种入的目标卡真实可见').toBeVisible({ timeout: 10_000 })
      const goneId = await target.getAttribute('data-node-id')
      if (goneId === null || goneId === '') throw new Error('目标卡没有 data-node-id')
      expect((await nodeRows(guard.profile, TARGET.title)).map((r) => r.id), '目标节点在本例隔离库一行且 id 对齐').toEqual([goneId])

      // ① UI 删除节点 → 恰一次 remove-node committed 提交
      const mark = await pf1Mark(s.app)
      await target.click({ button: 'right' })
      await expect(s.win.getByTestId('lineage-node-menu')).toBeVisible({ timeout: 5_000 })
      await s.win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
      await expect(target, '删除后卡消失').toHaveCount(0, { timeout: 5_000 })
      const removeDelta = async (where: 'receive' | 'result'): Promise<TopicGateEvent[]> =>
        (await topicGateTrace(s.app)).filter((e) => e.n > mark && e.ch === 'submit' && e.op === 'remove-node' && e.where === where)
      await expect.poll(async () => (await removeDelta('result')).length, { timeout: 10_000, message: 'remove-node 结果恰一笔' }).toBe(1)
      const receives = await removeDelta('receive')
      const results = await removeDelta('result')
      expect(receives, 'remove-node 提交恰一次').toHaveLength(1)
      expect(results, 'remove-node 终态恰一次').toHaveLength(1)
      const allRemove = (await topicGateTrace(s.app)).filter((e) => e.ch === 'submit' && e.op === 'remove-node')
      expect(allRemove.filter((e) => e.where === 'receive'), '全窗 remove-node 到达恰一次').toHaveLength(1)
      expect(allRemove.filter((e) => e.where === 'result'), '全窗 remove-node 终态恰一次').toHaveLength(1)
      const receive = receives[0]!
      const removed = results[0]!
      expect(receive.fwd, 'remove-node 载荷指向被删节点原 id').toMatchObject({ nodeId: goneId })
      expect(removed.status, 'remove-node 真实终态 committed').toBe('committed')
      expect(removed.reason, 'committed 无拒绝原因').toBeUndefined()
      const unitId = receive.unit ?? ''
      expect(unitId, 'remove-node 历史单元 id 非空').not.toBe('')
      await expectNodeGone(guard.profile, s.win, goneId)
      await expect(s.win.getByTestId('lineage-undo'), '删节点后撤销可用').toBeEnabled()
      const afterDelete = await topicGateSnapshot(s.app)
      expect(afterDelete.p, '实际历史 past=本次删节点单元').toEqual([[unitId, 'remove-node']])
      expect(afterDelete.f, '实际历史 future 空').toEqual([])

      // ② 新建悬浮笔记并提交正文（无旧副本；未提交残稿不恢复）
      const add = await pf1Mark(s.app)
      const noteId = await createEmptyNote(s.win)
      await expectPf1Committed(s.app, add, 'floating-note-add', { noteId, content: '' })
      const edit = await pf1Mark(s.app)
      await typeInEditor(s.win, noteId, NOTE_TEXT)
      await blurByBlankClick(s.win)
      await expectPf1Committed(s.app, edit, 'floating-note-edit', { noteId, content: NOTE_TEXT })
      await expect(noteText(s.win, noteId), '失焦后只读行显示已提交正文').toHaveText(NOTE_TEXT)
      const saved = await readNoteRow(guard.profile, noteId)
      expect([saved.folder_id, saved.content], '已提交正文落库主图').toEqual(['__main__', NOTE_TEXT])
      await expect(s.win.locator('.tl-note'), '提交后显示一行正文').toHaveCount(1)
      await expectGuardUntouched(guard, '删节点与笔记提交后')
      expect(legacyCalls(log.read(n)), '删节点与笔记提交全程旧域零调用').toEqual([])
      // 未提交残稿只在编辑器（不 blur，不进 idle）；随后立即硬终止
      await clickNoteTextOnce(s.win, noteId)
      const editor = noteEditor(s.win, noteId)
      await expect(editor, '重开原行编辑器').toBeVisible({ timeout: 5_000 })
      log.mark(n, 'uncommitted')
      await editor.fill(NOTE_TEXT + PENDING_TEXT)
      await expect(editor, '未提交残稿只在内存编辑器').toHaveValue(NOTE_TEXT + PENDING_TEXT)

      // ③ 硬终止本例进程 → 首窗记录与库取证
      await killOwnedProcess(s)
      const firstTaps = log.read(n)
      expect(tapsOf(firstTaps, 'quit-frame'), '硬终止不经正常退出握手').toEqual([])
      expect(noteWrites(afterMark(firstTaps, 'uncommitted'), 'receive'), '未提交残稿零到达').toEqual([])
      expect(noteWrites(afterMark(firstTaps, 'uncommitted'), 'result'), '未提交残稿零终态').toEqual([])
      expect(noteWrites(firstTaps, 'result').map((t) => [t.op, t.status]), '首窗终态：新增行与正文各一笔 committed').toEqual([
        ['floating-note-add', 'committed'],
        ['floating-note-edit', 'committed']
      ])
      expect(legacyCalls(firstTaps), '硬终止前全程旧域零调用').toEqual([])
      expect(s.legacyConsoleMentions(), '首窗 console 零旧域指认').toBe(0)
      expect(await readNoteRow(guard.profile, noteId), '硬终止时库内仍是已提交正文（未提交残稿未落库）').toEqual(saved)

      // ④ 同库重开：真实文字、不复活、历史双空、同 id 恰一次
      const { again, m } = await reopenScene(scene, s)
      await expectGuardUntouched(guard, '硬终止与重启后')
      await expectAnchorVisible(again.win)
      await expect(noteRow(again.win, noteId), '显示正文行同 id 恰一次').toHaveCount(1)
      await expect(again.win.locator('.tl-note'), '重启只显示一行正文').toHaveCount(1)
      await expect(noteText(again.win, noteId), '重启呈现已提交正文实字').toHaveText(NOTE_TEXT)
      await expect(again.win.getByText(PENDING_TEXT), '未提交残稿不恢复、不出现').toHaveCount(0)
      await expect(again.win.getByTestId('recovery-bar'), '无旧副本恢复条').toHaveCount(0)
      expect(await readNoteRow(guard.profile, noteId), '启动不重写、不重交（行不变）').toEqual(saved)
      expect((await readNoteRows(guard.profile)).map((r) => [r.id, r.content]), '库内正文行同 id 恰一次').toEqual([[noteId, NOTE_TEXT]])
      await expectNodeGone(guard.profile, again.win, goneId)
      await expectEmptyHistory(again)

      // ⑤ 静默一个完整 idle 周期＋真实重挂：无重发/重删，库与历史不变
      await expectQuietRestart(log, m, again)
      const quietTaps = log.read(m)
      expect(tapsOf(quietTaps, 'submit'), '静默一个完整 idle 周期与重挂：零提交（无重发/重删）').toEqual([])
      expect(noteWrites(quietTaps, 'receive'), '重启静默期零笔记重发').toEqual([])
      expect(legacyCalls(quietTaps), '重启静默期旧域零调用').toEqual([])
      await expectNodeGone(guard.profile, again.win, goneId)
      expect((await readNoteRows(guard.profile)).map((r) => [r.id, r.content]), '静默后库行同 id 恰一次、正文不变').toEqual([
        [noteId, NOTE_TEXT]
      ])
      await expect(noteRow(again.win, noteId), '静默重挂后显示正文行同 id 仍恰一次').toHaveCount(1)
      await expect(noteText(again.win, noteId), '静默重挂后正文实字仍在').toHaveText(NOTE_TEXT)
      await expectEmptyHistory(again)

      // ⑥ 显式定稿成功后复核库并正常关窗
      await expectEmptyGraph(again.win)
      expect(tapsOf(log.read(m), 'submit'), '静默重挂后图页快捷键不发空定稿').toEqual([])
      await renameGraphColor(again.win)
      await finalizePf1S(again.app, again.win)
      await expectNodeGone(guard.profile, again.win, goneId)
      expect(await readNoteRow(guard.profile, noteId), '定稿不改已提交行').toEqual(saved)
      expect((await readNoteRows(guard.profile)).map((r) => [r.id, r.content]), '定稿后库行同 id 恰一次、正文不变').toEqual([
        [noteId, NOTE_TEXT]
      ])
      await expect(noteRow(again.win, noteId), '定稿后显示正文行同 id 恰一次').toHaveCount(1)
      await expect(noteText(again.win, noteId), '定稿后正文实字仍在').toHaveText(NOTE_TEXT)
      expect(await again.closeNormally(), '正常关窗').toEqual(expectedCleanExit())
      const lastTaps = log.read(m)
      expect(tapsOf(lastTaps, 'quit-report').map((t) => t.stillDirty), '退出帧回执 clean').toEqual([false])
      expect(tapsOf(lastTaps, 'window-close'), '恰一次真实关窗').toHaveLength(1)
      expect(tapsOf(lastTaps, 'window-closed'), '目标窗真实销毁').toHaveLength(1)
      expect(legacyCalls(lastTaps), '重启、定稿与关窗全程旧域零调用').toEqual([])
      expect(again.legacyConsoleMentions(), '再开 console 零旧域指认').toBe(0)
      await expectGuardUntouched(guard, '定稿与关窗后')
    }, primeTarget)
  })
})
