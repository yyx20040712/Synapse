/**
 * [Task 4 Q2] lineage-residue-ghost —— 真实删夹后的降级询问旅程与标量判别（tests-only）。
 *
 * 调用面前置（Q0 配方）：非主夹、先访空主图，图外原行已删、残稿仍在、普通队列静息。
 * 1. 仅在本例临时库对含唯一种子文献的指定非主夹发真实删除。回图读完目录、待写再次上报前，
 *    主端正式删除并按依赖淘汰旧图历史。只延迟这次删除的结构双播；不更改 S1 或伪造读结果。
 *    按原配方重挂、可信点击并扣住普通 upsert，独立连接核文献、夹、节点、笔记已消失且主图仍在。
 * 2. 放行后真实服务拒绝：judgeGhostRejected 只吃标量迹线——本笔到达、委托前扣住、本笔放行、
 *    真实委托、结果行（未成功、code=CONFLICT、ghostReason=GHOST_FOLDER、拒因文字指本夹）、返回；
 *    委托与结果之间零条 floating_notes 写语句。对话框实字「原文件夹已删除」恰开启一次。
 * 3. 等待期间不封口：零条 finalize-folder 到达，主钮 busy，结果行与保存告警不在场。
 * 4. C1 改存：决定后恰一笔同 id 的 upsert 改指主图并落库，其后主图权威读成功（见该行）；原夹零重读。
 *    C2 放弃：决定后零笔笔记写到达，原夹恰一次权威读成功（零笔记、零卡）。
 * 5. 两格首轮都不定稿：零条 finalize-folder 到达、历史栈与版本不变、结果行为未定稿实字、主钮不再 busy；
 *    保存告警只落证据（CONFLICT 分支不写 lastWriteError）。改存或放弃后另有新工作时，二次显式 S 才 committed（版本加一、两侧清空）。
 * 判别函数为纯函数（变异格在 tests/e2e/lineage-conflict.spec 的纯函数用例）；页面侧只读监听只数对话框开启次数与首见实字。
 * 主图会话在点击后另有自己的收口读（与扣住并行），本件不约束它与本笔的先后，只落证据。
 */
import { basename } from 'node:path'
import { expect } from '@playwright/test'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { liveDbScript } from '../e2e-env'
import { expectEmptyGraph, renameGraphColor } from './lineage-finalize-s'
import { openDirectoryGraph } from './directory-graph'
import { JOURNEY_PAPER } from './lineage-note-journey'
import {
  CH, SAVE_BTN, type ResidueWorld, type TraceRow, type Verdict,
  ackedPending, after, control, graphReadsOf, mark, pick, rowBool, rowNum, rowStr, trace
} from './lineage-residue-observe'
import { TEXT_B, type HistoryScalars, clickMainSave, historyOf, noteScalars, releaseAndAwaitReturn, returnToGraph } from './lineage-residue-journey'
import { armBroadcastRecorder, readBroadcastOrder } from '../w7-lifecycle-env'

/** 删夹步骤只认的固定目标夹 id（非主夹）：C1／C2 旅程所在夹；夹内只种既定锚文献一张卡，主图因此为空。 */
export const TARGET_FOLDER_ID = 'q2-non-main-folder'
const GHOST_TITLE = '原文件夹已删除'
const UNFINALIZED = '当前文件夹未定稿'
const SEALED = '当前文件夹已定稿'
/** 首轮结果行的两种实字：C1＝改存换代后重枚举判有新修改；C2＝参与者收口报冲突。 */
export const CHANGED_RESULT = '保存期间有新修改'
export const CONFLICT_RESULT = '保存冲突'
export const ghostMessage = (folderId: string): string => `目标文件夹不存在：${folderId}`

interface FolderCounts { collection: number; nodes: number; notes: number }
interface DialogScalars { opens: number; visible: boolean; text: string }
interface DialogState { opens: number; visible: boolean; text: string; observer: MutationObserver }
type DialogRef = { __q2Dialog?: DialogState }
const DIALOG = '[data-testid="conflict-dialog"]'

// ── 删夹与库回读 ──
/** 受控交错仅用于构造冲突。直接删库行会漏掉提交后的历史淘汰；待写已上报时正式删除会被 S1 拒绝。 */
export async function deleteOnReturn(j: ResidueWorld): Promise<number> {
  const folderId = j.folderId
  const dir = basename(j.userData)
  if (!dir.startsWith('synapse-q0-')) throw new Error(`不是本例新建的临时数据目录，拒绝删夹：${dir}`)
  // 判主图放最前：先与固定 id 比较会把入参收窄成那个字面量，再比 __main__ 会被类型检查判为无交集。
  if (folderId === MAIN_GRAPH_ID || folderId !== TARGET_FOLDER_ID) {
    throw new Error(`目标夹不符，拒绝删夹：${folderId}`)
  }
  expect(ackedPending(await trace(j))?.pending).toBe(false)
  const papers = await liveDbScript(j.userData, 'all', 'SELECT id, title FROM papers WHERE folder_id = ?', [folderId]) as
    Array<{ id: string; title: string }> | null
  expect(papers).toEqual([{ id: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title }])
  await control(j, { do: 'hold-delete', folderId })
  const [result, back] = await Promise.all([
    j.win.evaluate((id) => window.api.folders.delete({ id }), folderId),
    (async () => {
      await expect.poll(async () => pick(await trace(j), 'folders/delete', 'held-delete').length).toBe(1)
      return returnToGraph(j)
    })()
  ])
  expect(result).toEqual({ ok: true, data: { ok: true } })
  return back
}

/** 首笔 upsert 仍在委托前。删夹只推进一次版本，首轮冲突本身不得再动历史。 */
export async function afterFolderDelete(j: ResidueWorld, back: number, before: HistoryScalars): Promise<HistoryScalars> {
  const rows = after(await trace(j), back)
  const delegated = pick(rows, 'folders/delete', 'delegate')[0]!.seq
  expect(pick(rows, 'folders/list', 'return')[0]!.seq).toBeLessThan(delegated)
  expect(delegated).toBeLessThan(pick(rows, CH.DIRTY).find((r) => r.pending === true)!.seq)
  expect(rows.filter((r) => r.phase === 'held-event').map((r) => r.ch)).toEqual(['folders/changed/event', CH.EVENT])
  expect(await scalar(j, 'SELECT COUNT(*) AS c FROM papers WHERE id = ?', JOURNEY_PAPER.id)).toBe(0)
  expect(await scalar(j, 'SELECT COUNT(*) AS c FROM collections WHERE id = ?', MAIN_GRAPH_ID)).toBe(1)
  const history = await historyOf(j, 'deleted-history')
  expect([history.version, history.past, history.future]).toEqual([before.version + 1, '', 0])
  return history
}

/** 首轮结果已核实。交付本次删除发出的原通知；确认实际页面收到双播再重试。 */
async function deliverDeleteEvents(j: ResidueWorld): Promise<void> {
  const disarm = await armBroadcastRecorder(j.win)
  try {
    await control(j, { do: 'deliver-delete' })
    await expect.poll(() => readBroadcastOrder(j.win)).toEqual(['folders', 'lineage'])
  } finally {
    await disarm()
  }
}

/** 单值计数。计数行缺失或不是数字即抛，不当成零。 */
async function scalar(j: ResidueWorld, sql: string, param: string): Promise<number> {
  const row = await liveDbScript(j.userData, 'get', sql, [param]) as { c?: unknown } | null | undefined
  if (row === null || row === undefined || typeof row.c !== 'number') throw new Error('计数行缺失或非数字：不当成零')
  return row.c
}

/** 独立连接核目标夹确实消失：目录行、该夹图节点、该夹笔记三处计数。 */
export async function folderCounts(j: ResidueWorld, folderId: string, stage: string): Promise<FolderCounts> {
  const out: FolderCounts = {
    collection: await scalar(j, 'SELECT COUNT(*) AS c FROM collections WHERE id = ?', folderId),
    nodes: await scalar(j, 'SELECT COUNT(*) AS c FROM lineage_nodes WHERE folder_id = ?', folderId),
    notes: await scalar(j, 'SELECT COUNT(*) AS c FROM floating_notes WHERE folder_id = ?', folderId)
  }
  j.evidence(stage, { ...out })
  return out
}

export const GONE: FolderCounts = { collection: 0, nodes: 0, notes: 0 }

// ── 页面侧只读监听：对话框开启次数 ──
export async function watchDialog(j: ResidueWorld): Promise<void> {
  await j.win.evaluate((selector) => {
    const g = window as unknown as DialogRef
    if (g.__q2Dialog !== undefined) throw new Error('重复观测：对话框观察器已安装')
    const el = (): HTMLElement | null => document.querySelector<HTMLElement>(selector)
    const shown = (): boolean => el() !== null
    const s: DialogState = { opens: 0, visible: shown(), text: '', observer: new MutationObserver(() => undefined) }
    s.observer = new MutationObserver(() => {
      const now = shown()
      if (now && !s.visible) { s.opens += 1; s.text = el()?.innerText ?? '' }
      s.visible = now
    })
    s.observer.observe(document.body, { subtree: true, childList: true, attributes: true })
    g.__q2Dialog = s
  }, DIALOG)
}

export async function dialogScalars(j: ResidueWorld, stage: string): Promise<DialogScalars> {
  const d = await j.win.evaluate((selector) => {
    const s = (window as unknown as DialogRef).__q2Dialog
    return { opens: s?.opens ?? 0, visible: document.querySelector(selector) !== null, text: s?.text ?? '', installed: s !== undefined }
  }, DIALOG)
  if (!d.installed) throw new Error('对话框观察器未安装')
  const out = { opens: d.opens, visible: d.visible, text: d.text }
  j.evidence(stage, { ...out })
  return out
}

export async function unwatchDialog(j: ResidueWorld): Promise<void> {
  await j.win.evaluate(() => {
    const g = window as unknown as DialogRef
    g.__q2Dialog?.observer.disconnect()
    delete g.__q2Dialog
  })
}

// ── 旅程步骤 ──
/** 放行 → 本笔返回 → 真实拒绝与询问在场（恰开启一次）；等待期间不封口、库无行。 */
export async function awaitGhostDialog(j: ResidueWorld, back: number, clickMark: number, newId: string): Promise<void> {
  const { win } = j
  await releaseAndAwaitReturn(j, back)
  const dialog = win.getByTestId('conflict-dialog')
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  await expect(dialog).toContainText(GHOST_TITLE)
  await expect(win.getByTestId('conflict-overlay')).toBeVisible()
  const d = await dialogScalars(j, 'ghost-dialog')
  expect([d.opens, d.visible, d.text.includes(GHOST_TITLE)]).toEqual([1, true, true])
  const btn = win.getByTestId(SAVE_BTN)
  await expect(btn).toBeDisabled()
  await expect(btn.locator('[aria-label="定稿中"]')).toBeVisible()
  await expect(win.getByTestId('lineage-finalize-result')).toHaveCount(0)
  await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
  await j.shot?.('ghost-dialog-waiting')
  const rows = await trace(j)
  expect(after(rows, clickMark).filter((r) => r.ch === CH.SUB && String(r.op).startsWith('finalize-'))).toEqual([])
  const v = judgeGhostRejected({ rows, since: clickMark, noteId: newId, folderId: j.folderId })
  j.evidence('ghost-verdict', { ...v })
  expect([v.ok, v.reason, typeof v.requestId]).toEqual([true, undefined, 'number'])
  expect(await noteScalars(j, 'ghost-wait-db')).toEqual([])
}

export async function chooseRemap(j: ResidueWorld): Promise<number> {
  const decide = await mark(j, 'choose-remap')
  await j.win.getByTestId('conflict-remap').click()
  await expect(j.win.getByTestId('conflict-dialog')).toHaveCount(0, { timeout: 5_000 })
  return decide
}

export async function chooseDiscard(j: ResidueWorld): Promise<number> {
  const decide = await mark(j, 'choose-discard')
  await j.win.getByTestId('conflict-discard').click()
  await expect(j.win.getByTestId('conflict-dialog')).toHaveCount(0, { timeout: 5_000 })
  return decide
}

/**
 * 首轮不定稿：零条 finalize-folder 到达、结果行为指定实字的未定稿且不含已定稿、主钮不再 busy、历史栈与版本不变。
 * 保存告警只落证据：CONFLICT 分支不写 lastWriteError（lineage-write-queue 的拒绝型分支只发瞬时 toast），
 * 真实拒因以迹线结果行的 message 为准（judgeGhostRejected）。
 */
export async function expectRoundNotSealed(j: ResidueWorld, clickMark: number, before: HistoryScalars, resultText: string): Promise<void> {
  const { win } = j
  const line = win.getByTestId('lineage-finalize-result')
  const alert = win.getByTestId('lineage-save-error')
  await expect(line).toBeVisible({ timeout: 15_000 })
  await expect(win.getByTestId(SAVE_BTN)).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.getByTestId(SAVE_BTN).locator('[aria-label="定稿中"]')).toHaveCount(0)
  const result = await line.innerText()
  const error = (await alert.count()) === 1 ? await alert.innerText() : ''
  await j.shot?.('first-round-not-sealed')
  j.evidence('first-round-outcome', { result, error })
  const seals = after(await trace(j), clickMark).filter((r) => r.ch === CH.SUB && String(r.op).startsWith('finalize-'))
  expect([seals.map((r) => r.phase), result.includes(resultText), result.includes(UNFINALIZED), result.includes(SEALED)]).toEqual([[], true, true, false])
  const now = await historyOf(j, 'first-round-history')
  expect([now.version, now.past, now.future, now.ids.join()]).toEqual([before.version, before.past, before.future, before.ids.join()])
}

/** C1 改存后的库与页面：同 id 回到唯一主图、无需切图即见、原夹三处计数为零、库主图同文一行。 */
export async function expectRemappedToMain(j: ResidueWorld, decide: number, newId: string, deadFolderId: string): Promise<void> {
  const { win } = j
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
  const text = win.locator(`.tl-note[data-note-id="${newId}"] .tl-note-text`)
  await text.scrollIntoViewIfNeeded({ timeout: 4_000 })
  await expect(text).toHaveText(TEXT_B)
  await expect(text).toBeVisible()
  await expect(win.locator('.tl-note')).toHaveCount(1)
  expect(await noteScalars(j, 'c1-remapped-db')).toEqual([[newId, MAIN_GRAPH_ID, TEXT_B]])
  expect(await folderCounts(j, deadFolderId, 'c1-dead-folder')).toEqual(GONE)
  await expect.poll(async () => graphReadsOf(await trace(j), MAIN_GRAPH_ID).filter((r) => r.seq > decide).length, { timeout: 10_000 }).toBeGreaterThan(0)
  const v = judgeRemapped(await trace(j), decide, newId, deadFolderId)
  j.evidence('c1-remap-verdict', { ...v })
  expect([v.ok, v.reason]).toEqual([true, undefined])
  await j.shot?.('c1-remapped-to-main')
}

/** [UI01 / C1、C2] 回库后等待这次打开目录的清单，不能用回图时的旧清单证明原夹已移除。 */
async function reenterMain(j: ResidueWorld, deadFolderId: string): Promise<void> {
  const { win } = j
  const opened = await mark(j, 'return-to-directory')
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect.poll(async () => pick(after(await trace(j), opened), 'folders/list', 'result')
    .some((r) => r.ok === true), { timeout: 10_000 }).toBe(true)
  await mark(j, 'directory-refreshed')
  const selected = win.locator('.lib-fn-row[aria-current="true"]')
  await expect(selected).toHaveAttribute('data-folder-id', MAIN_GRAPH_ID)
  await expect(selected).toContainText('主图')
  await expect(win.locator(`.lib-fn-row[data-folder-id="${deadFolderId}"]`)).toHaveCount(0)
  await expect(win.locator(`.lib-fn-row[data-folder-id="${MAIN_GRAPH_ID}"]`)).toHaveCount(1)
  await openDirectoryGraph(win, MAIN_GRAPH_ID)
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
  await expect(win.locator('.tl-content')).toBeVisible()
}

/** C1：从目录重新进入主图仍见同 id 实字。 */
export async function expectReselectMainStillShown(j: ResidueWorld, newId: string, deadFolderId: string): Promise<void> {
  const { win } = j
  await reenterMain(j, deadFolderId)
  await expect(win.locator(`.tl-note[data-note-id="${newId}"] .tl-note-text`)).toHaveText(TEXT_B)
  await expect(win.locator('.tl-note')).toHaveCount(1)
  expect(await noteScalars(j, 'c1-final-db')).toEqual([[newId, MAIN_GRAPH_ID, TEXT_B]])
}

/** C2 放弃后的库与页面：该 id 两处零行（库零行、界面零行），原夹三处计数为零。 */
export async function expectDiscardedEverywhere(j: ResidueWorld, decide: number, deadFolderId: string): Promise<void> {
  const { win } = j
  await expect(win.locator('.tl-note')).toHaveCount(0)
  j.evidence('c2-active-graph-title', { title: await win.getByTestId('lineage-graph-title').innerText() })
  expect(await noteScalars(j, 'c2-discarded-db')).toEqual([])
  expect(await folderCounts(j, deadFolderId, 'c2-dead-folder')).toEqual(GONE)
  // 放弃的链尾读先于首轮收口返回；读结果若尚未落迹线，等它一拍。等不到也交判别给出具名原因，不以超时下结论。
  try {
    await expect.poll(async () => graphReadsOf(await trace(j), deadFolderId).filter((r) => r.seq > decide).length, { timeout: 10_000 }).toBeGreaterThan(0)
  } catch {
    // 无读结果：由 judgeDiscarded 以 dead-folder-not-reread 拒绝
  }
  const v = judgeDiscarded(await trace(j), decide, deadFolderId)
  j.evidence('c2-discard-verdict', { ...v })
  expect([v.ok, v.reason]).toEqual([true, undefined])
  await j.shot?.('c2-discarded')
}

/** C2：从目录重新进入主图，放弃的笔记没有复现。 */
export async function expectMainCleanAfterReentry(j: ResidueWorld, deadFolderId: string): Promise<void> {
  await reenterMain(j, deadFolderId)
  await expect(j.win.locator('.tl-note')).toHaveCount(0)
  expect(await noteScalars(j, 'c2-final-db')).toEqual([])
}

/**
 * 二次显式 S：可信点击后结果行为已定稿、封口请求四段齐全且 committed、版本较点击前加一、两侧清空、
 * 告警不在、Q/F 与草稿全清。结构双播允许触发重读，不得改变已经按依赖淘汰后的历史。
 */
export async function sealAgain(j: ResidueWorld, deadFolderId: string, deleted: HistoryScalars, choice: 'remap' | 'discard'): Promise<void> {
  const { win } = j
  await deliverDeleteEvents(j)
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
  expect(await historyOf(j, 'after-delete-events')).toEqual(deleted)
  if (choice === 'discard') {
    // 受控删夹里的放弃没有改写主图。空夹不承接旧失败；新工作仍可再次定稿。
    const empty = await mark(j, 'empty-main-after-discard')
    await expectEmptyGraph(win)
    expect(pick(after(await trace(j), empty), CH.SUB, 'ask')).toEqual([])
    await renameGraphColor(win)
  }
  const pre = await historyOf(j, 'pre-seal-history')
  await expect(win.getByTestId(SAVE_BTN)).toBeEnabled()
  const since = await mark(j, 'seal-again-click')
  await clickMainSave(j)
  const line = win.getByTestId('lineage-finalize-result')
  await expect(line).toContainText(SEALED, { timeout: 15_000 })
  await expect(win.getByTestId(SAVE_BTN)).toBeDisabled()
  await expect(win.getByTestId(SAVE_BTN)).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.getByTestId(SAVE_BTN).locator('.spinner')).toHaveCount(0)
  await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
  await expect.poll(async () => {
    const p = ackedPending(await trace(j))
    return [rowBool(p, 'dirty'), rowBool(p, 'pending')]
  }).toEqual([false, false])
  const post = after(await trace(j), since)
  const fin = post.filter((r) => r.ch === CH.SUB && r.op === 'finalize-folder')
  expect(fin.map((r) => r.phase)).toEqual(['ask', 'delegate', 'result', 'return'])
  expect([rowBool(fin[2], 'ok'), rowStr(fin[2], 'status')]).toEqual([true, 'committed'])
  const h = await historyOf(j, 'sealed-history')
  expect([h.version, h.past, h.future]).toEqual([pre.version + 1, '', 0])
  j.evidence('sealed-again', {
    text: await line.innerText(), mainReads: graphReadsOf(post, MAIN_GRAPH_ID).length, deadFolderReads: graphReadsOf(post, deadFolderId).length
  })
  await j.shot?.('sealed-on-second-save')
}

// ── 判别函数（纯函数；只吃标量迹线） ──
export interface GhostInput { rows: TraceRow[]; since: number; noteId: string; folderId: string }
export interface GhostVerdict extends Verdict { requestId?: number; resultSeq?: number }

/**
 * 点击之后、决定之前：被拒的恰是本笔记在本夹的普通 upsert——到达、委托前扣住、本笔放行、真实委托、
 * 未成功且 code=CONFLICT、ghostReason=GHOST_FOLDER、拒因文字指本夹、返回；被拒的写不触表。
 * 返回第一处不成立的具名原因。
 */
export function judgeGhostRejected(x: GhostInput): GhostVerdict {
  const no = (reason: string, ids: Pick<GhostVerdict, 'requestId' | 'resultSeq'> = {}): GhostVerdict => ({ ok: false, reason, ...ids })
  const win = after(x.rows, x.since)
  const asks = win.filter((r) => r.phase === 'ask' && r.ch === CH.UP)
  const mine = asks.find((r) => r.noteId === x.noteId)
  if (mine === undefined) {
    if (win.some((r) => r.phase === 'ask' && r.ch === CH.DEL && r.noteId === x.noteId)) return no('remove-not-upsert')
    return no(asks.length > 0 ? 'other-note-upsert' : 'no-upsert-ask')
  }
  const requestId = rowNum(mine, 'id') ?? -1
  if (asks.some((r) => r !== mine)) return no('second-upsert-before-decision', { requestId })
  if (mine.folderId !== x.folderId) return no('folder-mismatch', { requestId })
  const own = x.rows.filter((r) => r.ch === CH.UP && r.id === requestId)
  const phases = own.map((r) => r.phase)
  if (phases.join() !== ['ask', 'held-before', 'delegate', 'result', 'return'].join()) return no('phase-sequence:' + phases.join('>'), { requestId })
  const at = (phase: string): TraceRow => { const r = own.find((p) => p.phase === phase); if (r === undefined) throw new Error('缺行 ' + phase); return r }
  const heldAt = at('held-before').seq
  const delegateAt = at('delegate').seq
  const result = at('result')
  const out = { requestId, resultSeq: result.seq }
  const releases = x.rows.filter((r) => r.ch === 'lab' && r.phase === 'release' && heldAt < r.seq && r.seq < delegateAt)
  if (releases.length === 0) return no('delegate-not-after-release', out)
  if (releases.length > 1) return no('release-not-once', out)
  if (rowBool(result, 'ok') !== false) return no('result-not-rejected', out)
  if (rowStr(result, 'code') !== 'CONFLICT') return no('code-mismatch', out)
  if (rowStr(result, 'ghostReason') !== 'GHOST_FOLDER') return no('reason-mismatch', out)
  if (!rowStr(result, 'message')?.includes(x.folderId)) return no('rejection-folder-mismatch', out)
  if (x.rows.some((r) => r.phase === 'sql' && r.ch === 'floating_notes' && delegateAt < r.seq && r.seq < result.seq)) return no('rejected-write-touched-db', out)
  return { ok: true, requestId, resultSeq: result.seq }
}

/** 决定之后：恰一笔同 id 的 upsert 改指主图（真实委托、写一行、成功返回），其后主图权威读成功且见该行；原夹零重读。 */
export function judgeRemapped(rows: TraceRow[], since: number, noteId: string, deadFolderId: string): Verdict {
  const no = (reason: string): Verdict => ({ ok: false, reason })
  const win = after(rows, since)
  const asks = win.filter((r) => r.phase === 'ask' && r.ch === CH.UP)
  if (asks.length !== 1) return no(asks.length === 0 ? 'no-upsert-after-remap' : 'extra-upsert-after-remap')
  const ask = asks[0]!
  if (ask.noteId !== noteId) return no('note-mismatch')
  if (ask.folderId !== MAIN_GRAPH_ID) return no('not-remapped-to-main')
  const own = win.filter((r) => r.ch === CH.UP && r.id === ask.id)
  if (own.map((r) => r.phase).join() !== ['ask', 'delegate', 'result', 'return'].join()) return no('phase-sequence:' + own.map((r) => r.phase).join('>'))
  const delegateAt = own.find((r) => r.phase === 'delegate')?.seq ?? 0
  const result = own.find((r) => r.phase === 'result')
  if (result === undefined || rowBool(result, 'ok') !== true) return no('remapped-result-not-ok')
  if ([rowStr(result, 'noteId'), rowStr(result, 'folderId'), rowStr(result, 'content')].join() !== [noteId, MAIN_GRAPH_ID, TEXT_B].join()) return no('remapped-echo-mismatch')
  const sql = rows.filter((r) => r.phase === 'sql' && r.ch === 'floating_notes' && delegateAt < r.seq && r.seq < result.seq)
  if (sql.length !== 1 || sql[0]!.op !== 'INSERT INTO' || sql[0]!.changes !== 1) return no('remapped-sql-not-once')
  const reads = graphReadsOf(rows, MAIN_GRAPH_ID).filter((r) => r.seq > result.seq)
  if (reads.length === 0) return no('main-not-reread-after-remap')
  const last = reads.at(-1)!
  if (rowBool(last, 'ok') !== true || rowNum(last, 'noteCount') !== 1 || rowStr(last, 'noteId') !== noteId) return no('main-reread-not-ok')
  if (win.some((r) => r.ch === CH.GRAPH && r.phase === 'ask' && r.folderId === deadFolderId)) return no('dead-folder-reread')
  return { ok: true }
}

/** 决定之后：零笔笔记 upsert／删除到达、笔记表零写语句；原夹恰一次权威读成功（零笔记、零卡）。 */
export function judgeDiscarded(rows: TraceRow[], since: number, deadFolderId: string): Verdict {
  const no = (reason: string): Verdict => ({ ok: false, reason })
  const win = after(rows, since)
  if (win.some((r) => r.phase === 'ask' && (r.ch === CH.UP || r.ch === CH.DEL))) return no('note-write-after-discard')
  if (win.some((r) => r.phase === 'sql' && r.ch === 'floating_notes')) return no('note-table-touched')
  const reads = graphReadsOf(win, deadFolderId)
  if (reads.length !== 1) return no(reads.length === 0 ? 'dead-folder-not-reread' : 'dead-folder-reread-twice')
  const read = reads[0]!
  if (rowBool(read, 'ok') !== true || rowNum(read, 'noteCount') !== 0 || rowStr(read, 'card') !== undefined) return no('dead-folder-read-not-empty')
  return { ok: true }
}
