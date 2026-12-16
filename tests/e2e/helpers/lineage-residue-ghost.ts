/**
 * [Task 4 Q2] lineage-residue-ghost —— 真实删夹后的降级询问旅程与标量判别（tests-only）。
 *
 * 调用面前置（Q0 配方，均为真实入口）：非主夹、先访空主图；回图后残稿以新 id 排进普通 Q；
 * 主保存钮可信点击已把该笔普通 upsert 扣在委托前闸（expectHeldBusy 已过）。本件自此接续：
 * 1. killFolder：按域删除顺序删本例新库的目标夹——先按绑定参数移除夹内唯一的既定种子文献（实核 changes=1），
 *    再经现有 kill-folder.mjs 删夹行（foreign_keys=ON，级联删该夹的图节点与笔记）。严格限定临时数据目录、
 *    固定的非主图目标夹与「首笔 upsert 已被扣住」的时点；删后独立连接核 collections／lineage_nodes／
 *    floating_notes 三处计数为零、主图一行未删。
 * 2. 放行后真实服务拒绝：judgeGhostRejected 只吃标量迹线——本笔到达、委托前扣住、本笔放行、
 *    真实委托、结果行（未成功、code=CONFLICT、ghostReason=GHOST_FOLDER、拒因文字指本夹）、返回；
 *    委托与结果之间零条 floating_notes 写语句。对话框实字「原文件夹已删除」恰开启一次。
 * 3. 等待期间不封口：零条 finalize-topic 到达，主钮 busy，结果行与保存告警不在场。
 * 4. C1 改存：决定后恰一笔同 id 的 upsert 改指主图并落库，其后主图权威读成功（见该行）；原夹零重读。
 *    C2 放弃：决定后零笔笔记写到达，原夹恰一次权威读成功（零笔记、零卡）。
 * 5. 两格首轮都不定稿：零条 finalize-topic 到达、历史栈与版本不变、结果行为未定稿实字、主钮不再 busy；
 *    保存告警只落证据（CONFLICT 分支不写 lastWriteError）。二次显式 S 才 committed（版本加一、两侧清空）。
 * 判别函数为纯函数（变异格在 tests/e2e/lineage-conflict.spec 的纯函数用例）；页面侧只读监听只数对话框开启次数与首见实字。
 * 主图会话在点击后另有自己的收口读（与扣住并行），本件不约束它与本笔的先后，只落证据。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect } from '@playwright/test'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { liveDbScript, switchLineageGraph } from '../e2e-env'
import { JOURNEY_PAPER } from './lineage-note-journey'
import {
  CH, SAVE_BTN, type ResidueWorld, type TraceRow, type Verdict,
  ackedPending, after, graphReadsOf, mark, pick, rowBool, rowNum, rowStr, trace
} from './lineage-residue-observe'
import { TEXT_B, type HistoryScalars, clickMainSave, historyOf, noteScalars, releaseAndAwaitReturn } from './lineage-residue-journey'

/** 删夹步骤只认的固定目标夹 id（非主夹）：C1／C2 旅程所在夹；夹内只种既定锚文献一张卡，主图因此为空。 */
export const TARGET_FOLDER_ID = 'q2-non-main-folder'
const GHOST_TITLE = '原文件夹已删除'
const UNFINALIZED = '课题未定稿'
const SEALED = '课题已定稿'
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
/** 与 e2e-env.liveDbScript 同一解析规则：workspaces 物化前库在数据目录根。 */
function liveDbFile(userData: string): string {
  const materialized = join(userData, 'workspaces', 'default', 'synapse.db')
  return existsSync(materialized) ? materialized : join(userData, 'synapse.db')
}

/**
 * 只删本例新库的目标夹。这是既定隔离夹的测试造态前提修正（主控裁决），不是产品修改：顺序与
 * folders.service.ts 的域删除一致——先删夹内文献，再删夹行。迁移 026:51 的 papers.folder_id 非空且外键
 * ON DELETE SET NULL，夹内还有文献时直接删夹行会撞非空约束（主控实测 EXIT=1）。
 * 严格限定，任一不成立即拒绝、不动库：
 * 0. 数据目录是本例新建的临时目录（basename 以 synapse-q0- 开头）；目标夹等于调用面世界所在夹、等于固定的
 *    TARGET_FOLDER_ID（q2-non-main-folder）、不是主图；调用时点在首笔 upsert 已被扣住之后（迹线里有它在本夹的
 *    held-before、尚无 return）。
 * 1. 该夹含且仅含既定种子的那一篇文献（id、title 都对上，共一行）。
 * 2. 完整字面量按参数绑定删这一篇（DELETE FROM papers WHERE id = ? AND folder_id = ?），实核 changes=1。
 * 3. 原样调用现有 kill-folder.mjs（不改脚本、不关外键、不动其他夹），必须实际成功。
 * 4. 独立连接核计数并落证：原夹三处为零，主图一行未删。
 */
export async function killFolder(j: ResidueWorld, folderId: string): Promise<void> {
  const dir = basename(j.userData)
  if (!dir.startsWith('synapse-q0-')) throw new Error(`不是本例新建的临时数据目录，拒绝删夹：${dir}`)
  // 判主图放最前：先与固定 id 比较会把入参收窄成那个字面量，再比 __main__ 会被类型检查判为无交集。
  if (folderId === MAIN_GRAPH_ID || j.folderId !== folderId || folderId !== TARGET_FOLDER_ID) {
    throw new Error(`目标夹不符，拒绝删夹：世界 ${j.folderId}，传入 ${folderId}`)
  }
  const held = await trace(j)
  const heldId = held.filter((r) => r.ch === CH.UP && r.phase === 'held-before' && r.folderId === folderId).at(-1)?.id
  if (heldId === undefined || held.some((r) => r.ch === CH.UP && r.phase === 'return' && r.id === heldId)) {
    throw new Error('删夹时点不在首笔 upsert 被扣期间，拒绝删夹')
  }
  const papers = await liveDbScript(j.userData, 'all', 'SELECT id, title FROM papers WHERE folder_id = ?', [folderId]) as
    Array<{ id: string; title: string }> | null
  expect(papers).toEqual([{ id: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title }])
  const removed = await liveDbScript(j.userData, 'run', 'DELETE FROM papers WHERE id = ? AND folder_id = ?', [JOURNEY_PAPER.id, folderId]) as
    { changes?: unknown } | null
  if (removed === null || typeof removed.changes !== 'number') throw new Error('删文献未回传 changes 实值：不当成成功')
  j.evidence('kill-folder-paper-removed', { changes: removed.changes, paperId: JOURNEY_PAPER.id })
  if (removed.changes !== 1) throw new Error(`删文献 changes=${removed.changes}，应为 1`)
  const db = liveDbFile(j.userData)
  if (!existsSync(db)) throw new Error('目标库文件不在场：拒绝对不存在的路径删夹')
  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(process.execPath, [join(process.cwd(), 'tests', 'e2e', 'kill-folder.mjs')], {
      env: { ...process.env, SEED_DB: db, SEED_FOLDER_ID: folderId }, stdio: 'inherit' })
    child.on('exit', (exit) => resolve(exit)); child.on('error', reject)
  })
  j.evidence('kill-folder', { exitCode: code, folderId })
  if (code !== 0) throw new Error(`kill-folder 退出码 ${code ?? 'null'}`)
  expect(await folderCounts(j, folderId, 'kill-folder-after')).toEqual(GONE)
  const main = await scalar(j, 'SELECT COUNT(*) AS c FROM collections WHERE id = ?', MAIN_GRAPH_ID)
  j.evidence('kill-folder-main-kept', { count: main })
  expect(main).toBe(1)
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
  expect(after(rows, clickMark).filter((r) => r.ch === CH.SUB && r.op === 'finalize-topic')).toEqual([])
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
 * 首轮不定稿：零条 finalize-topic 到达、结果行为指定实字的未定稿且不含已定稿、主钮不再 busy、历史栈与版本不变。
 * 保存告警只落证据：CONFLICT 分支不写 lastWriteError（lineage-write-queue 的拒绝型分支只发瞬时 toast），
 * 真实拒因以迹线结果行的 message 为准（judgeGhostRejected）。
 */
export async function expectRoundNotSealed(j: ResidueWorld, clickMark: number, before: HistoryScalars, resultText: string): Promise<void> {
  const { win } = j
  const line = win.getByTestId('lineage-finalize-result')
  const alert = win.getByTestId('lineage-save-error')
  await expect(line).toBeVisible({ timeout: 15_000 })
  await expect(win.getByTestId(SAVE_BTN)).toBeEnabled()
  await expect(win.getByTestId(SAVE_BTN).locator('[aria-label="定稿中"]')).toHaveCount(0)
  const result = await line.innerText()
  const error = (await alert.count()) === 1 ? await alert.innerText() : ''
  await j.shot?.('first-round-not-sealed')
  j.evidence('first-round-outcome', { result, error })
  const seals = after(await trace(j), clickMark).filter((r) => r.ch === CH.SUB && r.op === 'finalize-topic')
  expect([seals.map((r) => r.phase), result.includes(resultText), result.includes(UNFINALIZED), result.includes(SEALED)]).toEqual([[], true, true, false])
  const now = await historyOf(j, 'first-round-history')
  expect([now.version, now.past, now.future, now.ids.join()]).toEqual([before.version, before.past, before.future, before.ids.join()])
}

/** C1 改存后的库与页面：同 id 回到唯一主图、无需切图即见、原夹三处计数为零、库主图同文一行。 */
export async function expectRemappedToMain(j: ResidueWorld, decide: number, newId: string, deadFolderId: string): Promise<void> {
  const { win } = j
  await expect(win.getByTestId('lineage-nav-graph')).toContainText('主图')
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

/** C1 收尾的旧断言：显式重选主图仍见同 id 实字；选择器不列死夹。 */
export async function expectReselectMainStillShown(j: ResidueWorld, newId: string, deadFolderId: string): Promise<void> {
  const { win } = j
  await switchLineageGraph(win, MAIN_GRAPH_ID, '主图')
  await expect(win.locator(`.tl-note[data-note-id="${newId}"] .tl-note-text`)).toHaveText(TEXT_B)
  await expect(win.locator('.tl-note')).toHaveCount(1)
  const opened = await mark(j, 'c1-open-picker')
  await win.getByTestId('lineage-nav-graph').click()
  const menu = win.getByTestId('lineage-nav-graph-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await expect.poll(async () => pick(after(await trace(j), opened), 'folders/list', 'result').length, { timeout: 10_000 }).toBeGreaterThan(0)
  await mark(j, 'c1-picker-refreshed')
  await expect(menu.locator(`[data-folder-id="${deadFolderId}"]`)).toHaveCount(0)
  await win.getByTestId('lineage-nav-graph').click()
  await expect(menu).toHaveCount(0)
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

/** C2 收尾的旧断言：显式切主图无幽灵行；真实选择器打开即重拉活夹清单（等 folders/list 落定），死夹不列。 */
export async function expectMainCleanAndPickerRefreshed(j: ResidueWorld, deadFolderId: string): Promise<void> {
  const { win } = j
  await switchLineageGraph(win, MAIN_GRAPH_ID, '主图')
  await expect(win.locator('.tl-note')).toHaveCount(0)
  const opened = await mark(j, 'c2-open-picker')
  await win.getByTestId('lineage-nav-graph').click()
  const menu = win.getByTestId('lineage-nav-graph-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await expect.poll(async () => pick(after(await trace(j), opened), 'folders/list', 'result').length, { timeout: 10_000 }).toBeGreaterThan(0)
  await mark(j, 'c2-picker-refreshed')
  await expect(menu.locator(`[data-folder-id="${deadFolderId}"]`)).toHaveCount(0)
  await expect(menu.locator(`[data-folder-id="${MAIN_GRAPH_ID}"]`)).toHaveCount(1)
  await win.getByTestId('lineage-nav-graph').click()
  await expect(menu).toHaveCount(0)
  expect(await noteScalars(j, 'c2-final-db')).toEqual([])
}

/**
 * 二次显式 S：可信点击后结果行为已定稿、封口请求四段齐全且 committed、版本较点击前加一、两侧清空、
 * 告警不在、Q/F 与草稿全清。定稿对各图的链尾读只落证据：C2 的活动图仍是已删夹，二次 S 合法重读它，
 * 所以本件不设「本图零重读」这条封口核对。
 */
export async function sealAgain(j: ResidueWorld, deadFolderId: string): Promise<void> {
  const { win } = j
  const pre = await historyOf(j, 'pre-seal-history')
  const since = await mark(j, 'seal-again-click')
  await clickMainSave(j)
  const line = win.getByTestId('lineage-finalize-result')
  await expect(line).toContainText(SEALED, { timeout: 15_000 })
  await expect(win.getByTestId(SAVE_BTN)).toBeEnabled()
  await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
  await expect.poll(async () => {
    const p = ackedPending(await trace(j))
    return [rowBool(p, 'dirty'), rowBool(p, 'pending')]
  }).toEqual([false, false])
  const post = after(await trace(j), since)
  const fin = post.filter((r) => r.ch === CH.SUB && r.op === 'finalize-topic')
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
