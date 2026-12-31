// b3: P7-H
/**
 * [F-VISFB-65 单元二] GHOST_FOLDER 降级询问 e2e（设计书 §7）。断言一律真实文本（宪法 e2e 红线）。
 *
 * [Task 4 Q2] 来源已迁。旧造态「预置恢复槽→恢复→删夹→点保存重放」随磁盘恢复副本退役：本件不预置、
 * 不读取任何恢复文件，也不在死夹上手填队列。用户建、改、删笔记走课题链提交，不排进普通队列；无预置
 * 副本的路径里，普通队列中笔记 upsert 的生产入口是「原行缺席的非空内存残稿重挂」。现行来源＝非主夹上
 * 的单笔残稿：库页真实选中非主夹后进图（可见选择、图名、笔记行与请求同夹），界面建空笔记，甲稿由产品
 * idle 提交并扣住回执，原框续写乙后离图，图外经真实 IPC 删原行，回图时原行缺席、残稿以新 id 排进该夹
 * 普通队列。C1/C2 让正式删夹在回图读完目录后、待写再次上报前提交，按依赖淘汰旧图历史；
 * 结构双播延迟到首轮冲突处置后交付。这是受控交错，不代表界面允许在定稿中删夹。
 * 主保存钮可信点击把首笔 upsert 扣在委托前；独立连接核原夹消失后放行，真实服务以 CONFLICT/GHOST_FOLDER 拒绝并弹询问。
 * 世界装配＝helpers/lineage-residue-world；旅程、观察器与闸＝helpers/lineage-residue-journey 与
 * lineage-residue-observe；删夹、询问旅程与判别＝helpers/lineage-residue-ghost。
 *
 * 用例组：
 * - C1 主图分支：改存→同 id 回到唯一主图，不切图即见，显式重选仍见，原夹无新增，库主图同文一行；
 * - C2 放弃分支：该 id 在库与界面两处零行，主图无幽灵行，目录不列死夹；
 * - 判别变异（纯函数，不起应用）：错 reason、错 code、remove、异夹等迹线逐项被三个判别拒绝。
 *
 * C3（同死夹两笔记只一询）的真窗旧断言已撤：无预置副本的路径中没有可验证的同夹双笔同时待写来源
 * （Task 4 实施计划 §5.3），该义务由 tests/unit/renderer/lineage-ghost-pair.test.tsx 承担——
 * 「C3 无无槽双笔真窗证据，仅组件＋普通队列＋SQLite 联验」。
 *
 * [02a 实测合同·r13/r14、RW4] 询问解决后不自动续走。首轮不封口（零 finalize-folder、历史栈与版本
 * 不变、结果行显示未定稿），改存有工作时可再显式定稿。放弃后空主图不承接旧夹失败，先验证空命令
 * 被拒，再人为编辑独立色行名；两种情形都要二次显式 S 才封口（当前文件夹已定稿）。
 * S=点击图页的定稿按钮。二次定稿后回到文献库，从目录重进主图，核对改存或放弃的结果。
 */
import { expect, test } from '@playwright/test'
import { IDLE_FLUSH_MS } from '../../src/shared/constants'
import { MAIN_GRAPH_ID } from '../../src/shared/models/lineage'
import {
  CH, type ExplicitVerdict, type ResidueWorld, type TraceRow,
  ackedPending, after, businessWrites, graphReadsOf, judgeExplicitFirst, mark, pick, readDom, rowBool, rowStr, trace,
  writeScalars
} from './helpers/lineage-residue-observe'
import {
  TEXT_B, type HistoryScalars, type ResidueFolder, awaitHeldBefore, clickMainSave, confirmRemount, expectHeldBusy,
  historyOf, noteScalars, releaseAndAwaitOutcome, residueToOutside, returnToGraph, settleVisibleText
} from './helpers/lineage-residue-journey'
import { runResidueWorld } from './helpers/lineage-residue-world'
import {
  CHANGED_RESULT, CONFLICT_RESULT, GONE, TARGET_FOLDER_ID, awaitGhostDialog, chooseDiscard, chooseRemap,
  dialogScalars, expectDiscardedEverywhere, expectMainCleanAfterReentry, expectRemappedToMain,
  expectReselectMainStillShown, expectRoundNotSealed, folderCounts, ghostMessage, judgeDiscarded, judgeGhostRejected,
  judgeRemapped, afterFolderDelete, deleteOnReturn, sealAgain, unwatchDialog, watchDialog
} from './helpers/lineage-residue-ghost'
import {
  WIDE,
  createStaleJourney,
  expectHistoryAlertPresented,
  rejectCurrentTopTwice,
  repairAndComplete
} from './helpers/lineage-stale-exit-fixture'

/** 旅程所在的非主夹。id 固定：helpers/lineage-residue-ghost 的删夹步骤只认它；夹内一张卡，主图因此为空。 */
const FOLDER: ResidueFolder = { id: TARGET_FOLDER_ID, name: 'Q2非主夹' }

interface Remounted { back: number; newId: string; oldId: string; history: HistoryScalars }

/**
 * 建空笔记→扣甲→续乙离图→删原行→通知→放行→图外静息→回图重挂（Q0 单笔来源）：原行缺席，残稿以新 id
 * 排进本夹普通队列；回图前已装好委托前闸并缩到新 id。回图之后、点击之前不截图——截图会挤占产品 idle 的
 * 时间窗；扣住之后的截图沿 Q0 expectHeldBusy 保留。
 */
async function remounted(j: ResidueWorld, enter = returnToGraph): Promise<Remounted> {
  const { id, history } = await residueToOutside(j)
  const back = await enter(j)
  const newId = await confirmRemount(j, back, id)
  return { back, newId, oldId: id, history }
}

async function verdict(j: ResidueWorld, back: number, newId: string, oldId: string): Promise<ExplicitVerdict> {
  const d = await readDom(j, 'click-state')
  const v = judgeExplicitFirst({
    rows: await trace(j), since: back, folderId: j.folderId, newId, oldId, text: TEXT_B,
    clicks: { trusted: d.saveTrusted, untrusted: d.saveUntrusted }
  })
  j.evidence('explicit-verdict', { ok: v.ok, reason: v.reason, markerSeq: v.markerSeq, writeSeq: v.writeSeq, leadMs: v.leadMs })
  return v
}

/** 显式首笔（Q0 同配方）：可信点击先于首笔普通 upsert，该笔扣在委托前，主钮 busy、库无新行。返回点击标记。 */
async function explicitHeld(j: ResidueWorld, r: Remounted): Promise<number> {
  const clickMark = await mark(j, 'explicit-first-save')
  await clickMainSave(j)
  const first = await awaitHeldBefore(j, r.back)
  const v = await verdict(j, r.back, r.newId, r.oldId)
  expect([v.ok, v.reason, first.noteId === r.newId, first.folderId === j.folderId]).toEqual([true, undefined, true, true])
  await expectHeldBusy(j, r.newId)
  return clickMark
}

test.describe('GHOST_FOLDER 降级询问 e2e（F-VISFB-65 单元二）', () => {
  test('C1 主图分支：非主夹显式保存撞真实删夹，只问一次→改存同 id 回唯一主图、不切图即见；首轮不定稿，二次显式保存定稿', async ({}, info) => {
    await runResidueWorld('c1-remap', info, async (j) => {
      await watchDialog(j)
      const r = await remounted(j, deleteOnReturn)
      const clickMark = await explicitHeld(j, r)
      // 首笔仍扣在委托前：先核淘汰和原夹三处计数，再放行真实处理器。
      const deleted = await afterFolderDelete(j, r.back, r.history)
      expect(await folderCounts(j, FOLDER.id, 'c1-folder-killed')).toEqual(GONE)
      await j.shot?.('c1-folder-killed-while-held')
      await awaitGhostDialog(j, r.back, clickMark, r.newId)
      const decide = await chooseRemap(j)
      await expectRoundNotSealed(j, clickMark, deleted, CHANGED_RESULT)
      await expectRemappedToMain(j, decide, r.newId, FOLDER.id)
      await sealAgain(j, FOLDER.id, deleted, 'remap')
      await expectReselectMainStillShown(j, r.newId, FOLDER.id)
      expect((await dialogScalars(j, 'c1-dialog-end')).opens).toBe(1)
      await unwatchDialog(j)
      j.evidence('verified-c1-remap', { noteId: r.newId })
    }, FOLDER)
  })

  test('C2 放弃分支：非主夹显式保存撞真实删夹，只问一次→放弃后两处零行、主图无幽灵行；首轮不定稿，新修改后二次显式定稿', async ({}, info) => {
    await runResidueWorld('c2-discard', info, async (j) => {
      await watchDialog(j)
      const r = await remounted(j, deleteOnReturn)
      const clickMark = await explicitHeld(j, r)
      const deleted = await afterFolderDelete(j, r.back, r.history)
      expect(await folderCounts(j, FOLDER.id, 'c2-folder-killed')).toEqual(GONE)
      await awaitGhostDialog(j, r.back, clickMark, r.newId)
      const decide = await chooseDiscard(j)
      await expectRoundNotSealed(j, clickMark, deleted, CONFLICT_RESULT)
      await expectDiscardedEverywhere(j, decide, FOLDER.id)
      await sealAgain(j, FOLDER.id, deleted, 'discard')
      await expectMainCleanAfterReentry(j, FOLDER.id)
      expect((await dialogScalars(j, 'c2-dialog-end')).opens).toBe(1)
      await unwatchDialog(j)
      j.evidence('verified-c2-discard', { noteId: r.newId })
    }, FOLDER)
  })

  test('C 正控（不删夹）：显式首笔放行后落原夹恰一次、无询问、首轮提交成功定稿', async ({}, info) => {
    await runResidueWorld('c-alive', info, async (j) => {
      await watchDialog(j)
      const r = await remounted(j)
      const clickMark = await explicitHeld(j, r)
      // 不删夹：放行真实处理器后本笔正常落原夹，首轮显式保存即提交成功（不弹降级询问）。
      const { outcome, error } = await releaseAndAwaitOutcome(j, r.back)
      expect([outcome.includes('当前文件夹已定稿'), error]).toEqual([true, ''])
      await expect(j.win.getByTestId('lineage-save-btn')).toBeDisabled()
      const dlg = await dialogScalars(j, 'c-alive-dialog-end')
      expect([dlg.opens, dlg.visible, dlg.text, await j.win.getByTestId('conflict-dialog').count()]).toEqual([0, false, '', 0])
      expect(await j.win.getByTestId('lineage-save-error').count()).toBe(0)
      // 封口请求四段齐全且 committed，晚于普通写返回；原夹零重读；首轮点击之后无其他业务写。
      await expect.poll(async () => {
        const p = ackedPending(after(await trace(j), r.back))
        return [rowBool(p, 'dirty'), rowBool(p, 'pending')]
      }).toEqual([false, false])
      const all = await trace(j)
      const post = after(all, r.back)
      const fin = post.filter((x) => x.ch === CH.SUB && x.op === 'finalize-folder')
      const done = pick(post, CH.UP, 'return')[0]
      expect(fin.map((x) => x.phase)).toEqual(['ask', 'delegate', 'result', 'return'])
      expect([rowBool(fin[2], 'ok'), rowStr(fin[2], 'status'), (done?.seq ?? 0) < (fin[0]?.seq ?? 0)]).toEqual([true, 'committed', true])
      expect(graphReadsOf(post, j.folderId).length).toBe(0)
      expect([fin.length, (fin[0]?.seq ?? 0) > clickMark]).toEqual([4, true])
      // 普通 upsert 恰一笔且落原夹：到达／扣住／委托／结果／返回齐全，回执同 id 同夹同文，SQL 写一次。
      const up = post.filter((x) => x.ch === CH.UP)
      const res = pick(post, CH.UP, 'result')[0]
      expect(up.map((x) => x.phase)).toEqual(['ask', 'held-before', 'delegate', 'result', 'return'])
      expect([rowBool(res, 'ok'), rowStr(res, 'noteId'), rowStr(res, 'folderId'), rowStr(res, 'content')])
        .toEqual([true, r.newId, j.folderId, TEXT_B])
      expect(businessWrites(post).map(writeScalars)).toEqual([[CH.UP, '', r.newId, TEXT_B, j.folderId]])
      expect(post.filter((x) => x.phase === 'sql' && x.ch === 'floating_notes').map((x) => [x.op, x.changes]))
        .toEqual([['INSERT INTO', 1]])
      expect(await folderCounts(j, FOLDER.id, 'c-alive-folder-kept')).toEqual({ collection: 1, nodes: 1, notes: 1 })
      // 实际正文、SQLite 同文一行、历史封口清栈且版本加一、可信点击恰一次。
      await settleVisibleText(j, r.newId, await readDom(j, 'c-alive-after-write'))
      expect(await noteScalars(j, 'c-alive-final-db')).toEqual([[r.newId, j.folderId, TEXT_B]])
      const h = await historyOf(j, 'c-alive-final-history')
      expect([h.past, h.future, h.version]).toEqual(['', 0, r.history.version + 1])
      const d = await readDom(j, 'c-alive-final-ui')
      expect([d.saveTrusted, d.saveUntrusted, d.text === TEXT_B, d.count, d.title === j.graphName]).toEqual([1, 0, true, 1, true])
      // 跨一个 idle 周期无补发。
      await j.win.waitForTimeout(IDLE_FLUSH_MS + 450)
      expect(businessWrites(after(await trace(j), r.back)).length).toBe(1)
      await unwatchDialog(j)
      j.evidence('verified-c-alive', { noteId: r.newId, folderId: j.folderId, outcome })
    }, FOLDER)
  })
})

// ── 判别变异（纯函数格，不起应用）：先证基准迹线被接受，再逐项变异并要求判别给出指定原因 ──
const row = (seq: number, phase: string, ch: string, fields: Record<string, unknown> = {}): TraceRow =>
  ({ seq, ms: 1_000 + seq, phase, ch, ...fields })
const patch = (rows: TraceRow[], seq: number, fields: Record<string, unknown>): TraceRow[] =>
  rows.map((r) => (r.seq === seq ? { ...r, ...fields } : r))
const without = (rows: TraceRow[], pred: (r: TraceRow) => boolean): TraceRow[] => rows.filter((r) => !pred(r))
const insert = (rows: TraceRow[], at: number, ...extra: TraceRow[]): TraceRow[] =>
  [...rows.filter((r) => r.seq < at), ...extra, ...rows.filter((r) => r.seq >= at)]
const NEW = 'note-new'
const OTHER = 'note-other'

test('判别变异（纯函数，不起应用）：死夹拒绝、改存与放弃序列的迹线变异逐项被拒', async () => {
  const ghost = (): TraceRow[] => [
    row(1, 'ask', CH.UP, { id: 7, noteId: NEW, folderId: FOLDER.id, content: TEXT_B }),
    row(2, 'held-before', CH.UP, { id: 7 }),
    row(3, 'release', 'lab'),
    row(4, 'delegate', CH.UP, { id: 7 }),
    row(5, 'result', CH.UP, { id: 7, ok: false, code: 'CONFLICT', message: ghostMessage(FOLDER.id), ghostReason: 'GHOST_FOLDER' }),
    row(6, 'return', CH.UP, { id: 7 })
  ]
  const g0 = ghost()
  const good = judgeGhostRejected({ rows: g0, since: 0, noteId: NEW, folderId: FOLDER.id })
  expect([good.ok, good.reason, good.requestId, good.resultSeq]).toEqual([true, undefined, 7, 5])
  const ghostCases: Array<[string, TraceRow[], string]> = [
    ['错 reason', patch(g0, 5, { ghostReason: 'RENAME_FOLDER' }), 'reason-mismatch'],
    ['缺 reason', patch(g0, 5, { ghostReason: undefined }), 'reason-mismatch'],
    ['错 code', patch(g0, 5, { code: 'INTERNAL' }), 'code-mismatch'],
    ['未被拒', patch(g0, 5, { ok: true, code: undefined, ghostReason: undefined }), 'result-not-rejected'],
    ['删除被拒不算', g0.map((r) => (r.ch === CH.UP ? { ...r, ch: CH.DEL } : r)), 'remove-not-upsert'],
    ['异夹', patch(g0, 1, { folderId: 'elsewhere' }), 'folder-mismatch'],
    ['未扣住', without(g0, (r) => r.phase === 'held-before'), 'phase-sequence:ask>delegate>result>return'],
    ['未放行即委托', without(g0, (r) => r.phase === 'release'), 'delegate-not-after-release'],
    ['决定前第二笔', insert(g0, 4, row(4, 'ask', CH.UP, { id: 8, noteId: OTHER, folderId: FOLDER.id, content: '另一稿' })), 'second-upsert-before-decision'],
    ['拒绝对应写入', insert(g0, 5, row(4.5, 'sql', 'floating_notes', { op: 'INSERT INTO', changes: 1 })), 'rejected-write-touched-db'],
    ['无 upsert 到达', [], 'no-upsert-ask'],
    ['别的笔记', g0.map((r) => (r.noteId === NEW ? { ...r, noteId: OTHER } : r)), 'other-note-upsert']
  ]
  const remap = (): TraceRow[] => [
    row(1, 'ask', CH.UP, { id: 8, noteId: NEW, folderId: MAIN_GRAPH_ID, content: TEXT_B }),
    row(2, 'delegate', CH.UP, { id: 8 }),
    row(3, 'sql', 'floating_notes', { op: 'INSERT INTO', changes: 1 }),
    row(4, 'result', CH.UP, { id: 8, ok: true, noteId: NEW, folderId: MAIN_GRAPH_ID, content: TEXT_B }),
    row(5, 'return', CH.UP, { id: 8 }),
    row(6, 'ask', CH.GRAPH, { id: 9, folderId: MAIN_GRAPH_ID }),
    row(7, 'result', CH.GRAPH, { id: 9, ok: true, noteCount: 1, noteId: NEW }),
    row(8, 'return', CH.GRAPH, { id: 9 })
  ]
  const r0 = remap()
  expect(judgeRemapped(r0, 0, NEW, FOLDER.id)).toEqual({ ok: true })
  const remapCases: Array<[string, TraceRow[], string]> = [
    ['零笔', [], 'no-upsert-after-remap'],
    ['两笔', [...r0, row(9, 'ask', CH.UP, { id: 10, noteId: OTHER, folderId: MAIN_GRAPH_ID })], 'extra-upsert-after-remap'],
    ['未改指主图', patch(r0, 1, { folderId: FOLDER.id }), 'not-remapped-to-main'],
    ['换 id', patch(r0, 1, { noteId: OTHER }), 'note-mismatch'],
    ['回显不符', patch(r0, 4, { content: '别的正文' }), 'remapped-echo-mismatch'],
    ['落库两次', insert(r0, 4, row(3.5, 'sql', 'floating_notes', { op: 'INSERT INTO', changes: 1 })), 'remapped-sql-not-once'],
    ['主图未重读', without(r0, (r) => r.ch === CH.GRAPH), 'main-not-reread-after-remap'],
    ['主图重读未见该行', patch(r0, 7, { noteCount: 0 }), 'main-reread-not-ok'],
    ['主图重读见别行', patch(r0, 7, { noteId: OTHER }), 'main-reread-not-ok'],
    ['死夹被重读', [...r0, row(9, 'ask', CH.GRAPH, { id: 11, folderId: FOLDER.id })], 'dead-folder-reread']
  ]
  const discard = (): TraceRow[] => [
    row(1, 'ask', CH.GRAPH, { id: 9, folderId: FOLDER.id }),
    row(2, 'result', CH.GRAPH, { id: 9, ok: true, noteCount: 0 }),
    row(3, 'return', CH.GRAPH, { id: 9 })
  ]
  const d0 = discard()
  expect(judgeDiscarded(d0, 0, FOLDER.id)).toEqual({ ok: true })
  const discardCases: Array<[string, TraceRow[], string]> = [
    ['放弃后仍有 upsert', [row(0.5, 'ask', CH.UP, { id: 8, noteId: NEW, folderId: FOLDER.id }), ...d0], 'note-write-after-discard'],
    ['放弃后仍有删除', [...d0, row(4, 'ask', CH.DEL, { id: 10, noteId: NEW })], 'note-write-after-discard'],
    ['触表', insert(d0, 3, row(2.5, 'sql', 'floating_notes', { op: 'DELETE FROM', changes: 1 })), 'note-table-touched'],
    ['原夹未重读', [], 'dead-folder-not-reread'],
    ['重读两次', [...d0, row(4, 'ask', CH.GRAPH, { id: 10, folderId: FOLDER.id }), row(5, 'result', CH.GRAPH, { id: 10, ok: true, noteCount: 0 })], 'dead-folder-reread-twice'],
    ['重读带行', patch(d0, 2, { noteCount: 1 }), 'dead-folder-read-not-empty'],
    ['重读带卡', patch(d0, 2, { card: '重开锚文献' }), 'dead-folder-read-not-empty'],
    ['重读失败', patch(d0, 2, { ok: false }), 'dead-folder-read-not-empty']
  ]
  for (const [name, rows, reason] of ghostCases) {
    const v = judgeGhostRejected({ rows, since: 0, noteId: NEW, folderId: FOLDER.id })
    expect([name, v.ok, v.reason]).toEqual([name, false, reason])
  }
  for (const [name, rows, reason] of remapCases) {
    const v = judgeRemapped(rows, 0, NEW, FOLDER.id)
    expect([name, v.ok, v.reason]).toEqual([name, false, reason])
  }
  for (const [name, rows, reason] of discardCases) {
    const v = judgeDiscarded(rows, 0, FOLDER.id)
    expect([name, v.ok, v.reason]).toEqual([name, false, reason])
  }
})

// D3① R-D1 宽屏独立格：拒绝无单顶出口，完整联证与修复成功由共用配方承载。
test('R-D1（1280×800）撤销重复拒绝零写零移栈：实字、可重按按钮、轨道与告警截图', async ({}, testInfo) => {
  const j = await createStaleJourney('undo', WIDE)
  try {
    await rejectCurrentTopTwice(j)
    await expectHistoryAlertPresented(j)
    await expect(j.cardJia).toHaveCount(0)
    await expect(j.cardYi).toHaveCount(0)
    await j.win.screenshot({ path: testInfo.outputPath('d3-r-d1-undo-rejected-1280x800.png') })
    await repairAndComplete(j)
  } finally {
    await j.app.close()
  }
})
