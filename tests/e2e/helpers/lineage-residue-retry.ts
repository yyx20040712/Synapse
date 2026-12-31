/**
 * [Task 4 Q1] lineage-residue-retry —— 残稿首笔真实失败、原重试恰一次与结构写互斥的取证步骤与判别（tests-only）。
 *
 * 旅程组合（开图与收口见 lineage-residue-world 的 runResidueWorld）：
 * - residueToHeldFirst：残稿旅程→回原图→主钮可信点击→新 id 的首笔普通 upsert 在委托前被扣住；
 * - expectRetriedSettled：重试成功后的收尾（零补发、恰两笔同形普通写、库单行、历史不变）。
 *
 * 故障只进本例隔离库（独立子进程 liveDbScript；固定 SQL 字面量，不拼接运行时输入）：
 * - 主图首笔普通 upsert 被 Q0 委托前闸扣住期间，装 BEFORE INSERT ON floating_notes 触发器
 *   （WHEN 限主图与后稿乙），以 RAISE(ABORT) 中止真实 INSERT；装后核 sqlite_master 的 sql 逐字等于固定 SQL。
 * - 撤除＝DROP 同名触发器并核已不在库。库内其他对象不碰；收尾先撤触发器再交 Q0 收口解闸。
 * 页面侧只挂只读监听（独立于 Q0 观察器：不包 handler、不改参数与回执）：
 * - onFoldersChanged 订阅在产品监听之后，只计数，回调不触发业务 API；卸载即退订。
 * - 保存重试钮的可信 click 在 document 捕获期先发一次只读 notes/get 标记（与 Q0 主钮标记同法）。
 * 判别函数只吃标量（迹线行、库行、页面标量、回执标量），列出全部不成立的具名原因，无原因才 ok：
 * - judgeFailedRound：首轮普通写真实失败后零落库、Q 仍 pending、F 已终结、告警实字与回执同文、重试在场；
 * - judgeRetryOnce：撤故障后零补发；重试点击后同一笔记、同一正文、同一图委托落库恰一次，告警消失、Q 清；
 * - judgeStructureWriteRejected／judgeStructureWriteAdmitted：pending 真时单发建夹被拒且无目录行无广播；
 *   pending 假后同名建夹再发成功且唯一。
 * 失败轮回执取迹线里该笔结果行的 code／message，须为 INTERNAL 与通用文案（SQLite 中止经 toAppError 的折叠结果，
 * 见 src/shared/app-error.ts）；告警实字须等于「保存失败：」＋该 message。
 */
import { basename } from 'node:path'
import { expect } from '@playwright/test'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { liveDbScript } from '../e2e-env'
import {
  awaitHeldBefore, clickMainSave, confirmRemount, expectHeldBusy, historyOf, type HistoryScalars, noteScalars,
  releaseAndAwaitOutcome, residueToOutside, returnToGraph, settleVisibleText, TEXT_B
} from './lineage-residue-journey'
import {
  CH, SAVE_BTN, type NoteRow, type PageRef, type ResidueWorld, type TraceRow,
  ackedPending, after, businessWrites, finishResidue, judgeExplicitFirst, mark, pick, readDom, rowBool, rowNum, rowStr, trace,
  writeScalars
} from './lineage-residue-observe'

export const RETRY_BTN = 'lineage-save-retry'
/** 重试钮可信点击的只读标记：notes/get 只做 findByPaper，该 id 不存在，回 null。 */
const RETRY_MARK = 'q1-trusted-retry-click-marker'
/** 告警实字＝该前缀＋回执 message（lineage-write-failure 的 save 分流投影）。 */
export const SAVE_FAILED_PREFIX = '保存失败：'
export const FINALIZE_TITLE = '定稿当前文件夹'
/** folders.service 的 S1 队列闸拒绝文案（结构写互斥）。 */
export const PENDING_MESSAGE = '脉络图编辑保存中'
/** 普通写被 SQLite 中止时的 IPC 回执：SqliteError 的 code 不在封闭枚举，toAppError 折成 INTERNAL 与通用文案（src/shared/app-error.ts）。 */
export const FAILED_CODE = 'INTERNAL'
export const FAILED_MESSAGE = '发生未预期的内部错误'
const CREATE = 'folders/create'
/** 本例隔离库的 userData 目录前缀（seedResidueWorld 的 mkdtemp 前缀）：触发器只允许装进这类库。 */
const ISOLATED_PREFIX = 'synapse-q0-'
const TRIGGER = 't4_q1_e2e_abort_residue_insert'
/** 固定 SQL：名称、条件与中止文案均为字面量，不拼接运行时输入；中止使本条 INSERT 整体回滚。 */
const TRIGGER_SQL = `CREATE TRIGGER t4_q1_e2e_abort_residue_insert
BEFORE INSERT ON floating_notes
WHEN NEW.folder_id = '__main__' AND NEW.content = '后稿乙'
BEGIN SELECT RAISE(ABORT, 'T4 Q1 e2e: 残稿首笔被测试触发器中止'); END`
/** 撤除语句同为固定 SQL 字面量。 */
const TRIGGER_DROP_SQL = 'DROP TRIGGER IF EXISTS t4_q1_e2e_abort_residue_insert'

export interface RetryVerdict { ok: boolean; reasons: string[] }
const ruling = (reasons: string[]): RetryVerdict => ({ ok: reasons.length === 0, reasons })
/** 回到图后被扣住的首笔普通 upsert：游标、到达行、新笔记身份与甲提交后的历史。 */
export interface HeldFirst { newId: string; history: HistoryScalars; back: number; first: TraceRow }
export interface RetryUi {
  id: string; noteCount: number; value: string | null; text: string; focused: boolean
  alertCount: number; alertText: string; retryCount: number; retryTitle: string; dropCount: number
  saveTitle: string; saveDisabled: boolean; busy: boolean; outcome: string; toasts: string[]
  saveTrusted: number; saveUntrusted: number; retryTrusted: number; retryUntrusted: number; folders: number
}
export interface CreateOutcome { ok: boolean; id: string | null; code: string; message: string }
export interface FailedRound {
  rows: TraceRow[]; since: number; requestId: number; folderId: string; newId: string; text: string
  /** 放行那一刻库内本例触发器的 sql（不在库＝null） */
  triggerSql: string | null
  dbRows: NoteRow[]; ui: RetryUi; history: HistoryScalars; historyBefore: HistoryScalars
}
export interface RetryRound {
  rows: TraceRow[]; faultGone: number; clickAt: number | null; folderId: string; newId: string; text: string
  triggerGone: boolean; dbRows: NoteRow[]; ui: RetryUi; history: HistoryScalars; historyBefore: HistoryScalars
}
export interface StructureProbe {
  rows: TraceRow[]; since: number; name: string; create: CreateOutcome; folderRows: Array<[string, string]>
  listNames: string[]; broadcasts: number; failedAlert: string; ui: RetryUi
}

// ── 迹线读面（纯函数） ──
const oneRow = (rows: TraceRow[], phase: string): TraceRow | undefined => rows.find((r) => r.phase === phase)
/** 已到达而尚无返回／抛错行的业务写（F≠0 的迹线面）。 */
const unsettled = (rows: TraceRow[]): TraceRow[] =>
  businessWrites(rows).filter((a) => !rows.some((x) => x.id === a.id && (x.phase === 'return' || x.phase === 'threw')))
const sqlBetween = (rows: TraceRow[], lo: number, hi: number): TraceRow[] =>
  rows.filter((r) => r.phase === 'sql' && r.ch === 'floating_notes' && lo < r.seq && r.seq < hi)
const sameHistory = (a: HistoryScalars, b: HistoryScalars): boolean =>
  a.version === b.version && a.past === b.past && a.future === b.future && a.ids.join(',') === b.ids.join(',')
/** 广播数＝末态−基线；任一侧缺监听（−1）即 −1，不把两次缺失相减成 0。 */
export const broadcastDelta = (base: number, total: number): number => (base < 0 || total < 0 ? -1 : total - base)

// ── 触发器：只进本例隔离库 ──
function assertIsolated(userData: string): void {
  if (!basename(userData).startsWith(ISOLATED_PREFIX)) throw new Error(`触发器只允许装进本例隔离库（${ISOLATED_PREFIX}*）：${userData}`)
}
const triggerSqlOf = async (userData: string): Promise<string | null> => {
  assertIsolated(userData)
  const row = await liveDbScript(userData, 'get', 'SELECT sql FROM sqlite_master WHERE type = ? AND name = ?', ['trigger', TRIGGER]) as { sql: string } | null
  return row === null ? null : row.sql
}
const triggerCount = async (userData: string): Promise<number> =>
  (await liveDbScript(userData, 'get', 'SELECT count(*) AS n FROM sqlite_master WHERE type = ? AND name = ?', ['trigger', TRIGGER]) as { n: number }).n
/** 装触发器：装前无同名，装后 sql 逐字等于固定 SQL。 */
async function armTrigger(j: ResidueWorld): Promise<void> {
  expect(await triggerSqlOf(j.userData), '装前无同名触发器').toBeNull()
  await liveDbScript(j.userData, 'run', TRIGGER_SQL, [])
  const sql = await triggerSqlOf(j.userData)
  j.evidence('trigger-armed', { name: TRIGGER, verbatim: sql === TRIGGER_SQL, sql })
  expect(sql, '触发器以固定 SQL 在库（逐字）').toBe(TRIGGER_SQL)
}
/** 撤触发器（幂等）：DROP 同名并核已不在库。 */
async function disarmTrigger(j: ResidueWorld, stage = 'trigger-removed'): Promise<void> {
  const wasPresent = (await triggerSqlOf(j.userData)) !== null
  await liveDbScript(j.userData, 'run', TRIGGER_DROP_SQL, [])
  const remaining = await triggerCount(j.userData)
  j.evidence(stage, { wasPresent, remaining })
  expect(remaining, '本例触发器已移除').toBe(0)
}

// ── 页面侧：只读监听与 DOM 标量 ──
interface Q1Page { folders: number; retryTrusted: number; retryUntrusted: number; off: Array<() => void> }
type Q1Ref = { __q1?: Q1Page }
export type PageCounts = { folders: number; retryTrusted: number; retryUntrusted: number }

export async function armRetryWatch(j: ResidueWorld): Promise<void> {
  await j.win.evaluate((arg) => {
    const g = window as unknown as Q1Ref
    if (g.__q1 !== undefined) throw new Error('重复观测：Q1 页面侧已安装')
    if (document.body === null) throw new Error('页面侧文档未就绪：body 不在场')
    const s: Q1Page = { folders: 0, retryTrusted: 0, retryUntrusted: 0, off: [] }
    g.__q1 = s
    // 注册在产品监听之后；只作接收计数，回调不触发业务 API。
    s.off.push(window.apiEvents.onFoldersChanged(() => { s.folders += 1 }))
    const onRetryClick = (ev: Event): void => {
      const target = ev.target
      if (!(target instanceof Element) || target.closest(`[data-testid="${arg.retryBtn}"]`) === null) return
      if (!ev.isTrusted) { s.retryUntrusted += 1; return }
      s.retryTrusted += 1
      void window.api.notes.get({ paperId: arg.mark })
    }
    document.addEventListener('click', onRetryClick, true)
    s.off.push(() => document.removeEventListener('click', onRetryClick, true))
  }, { retryBtn: RETRY_BTN, mark: RETRY_MARK })
}
/** 未安装＝全 −1（判别据 broadcast-counter-missing／retry-click-count 拒绝，不默认成 0）。 */
export async function pageCounts(j: ResidueWorld): Promise<PageCounts> {
  return j.win.evaluate(() => {
    const s = (window as unknown as Q1Ref).__q1
    return { folders: s?.folders ?? -1, retryTrusted: s?.retryTrusted ?? -1, retryUntrusted: s?.retryUntrusted ?? -1 }
  })
}
export async function releaseRetryWatch(j: ResidueWorld): Promise<void> {
  await j.win.evaluate(() => {
    const g = window as unknown as Q1Ref
    const s = g.__q1
    if (s === undefined) return
    for (const off of s.off.splice(0)) off()
    delete g.__q1
  })
}
const outcomeText = (j: ResidueWorld): Promise<string> =>
  j.win.evaluate(() => document.querySelector<HTMLElement>('[data-testid="lineage-finalize-result"]')?.innerText.trim() ?? '')

/** 页面标量快照（只读）：告警、重试钮、过期出口、主钮、定稿结果行、通知卡文字与页面侧计数。 */
export async function readRetryUi(j: ResidueWorld, stage: string): Promise<RetryUi> {
  const ui = await j.win.evaluate((ids) => {
    const note = document.querySelector<HTMLElement>('.tl-note')
    const input = note?.querySelector<HTMLTextAreaElement>('textarea') ?? null
    const one = <T extends HTMLElement>(sel: string): T | null => document.querySelector<T>(sel)
    const testid = (id: string): string => `[data-testid="${id}"]`
    const size = (sel: string): number => document.querySelectorAll(sel).length
    const save = one<HTMLButtonElement>(testid(ids.saveBtn))
    const retry = one(testid(ids.retryBtn))
    const q0 = (window as unknown as PageRef).__q0Page
    const q1 = (window as unknown as Q1Ref).__q1
    return {
      id: note?.dataset.noteId ?? '', noteCount: size('.tl-note'), value: input?.value ?? null,
      text: note?.querySelector<HTMLElement>('.tl-note-text')?.innerText ?? '', focused: input !== null && input === document.activeElement,
      alertCount: size(testid('lineage-save-error')), alertText: one('.lg-save-error-text')?.innerText.trim() ?? '',
      retryCount: size(testid(ids.retryBtn)), retryTitle: retry?.getAttribute('title') ?? '',
      dropCount: size(testid('lineage-stale-drop')), saveTitle: save?.getAttribute('title') ?? '',
      saveDisabled: save?.disabled ?? false, busy: save?.querySelector('[aria-label="定稿中"]') !== null,
      outcome: one(testid('lineage-finalize-result'))?.innerText.trim() ?? '',
      toasts: Array.from(document.querySelectorAll<HTMLElement>('[role="alert"], [role="status"]'))
        .filter((e) => e.querySelector('[aria-label="关闭通知"]') !== null).map((e) => e.innerText.trim()),
      saveTrusted: q0?.saveTrusted ?? -1, saveUntrusted: q0?.saveUntrusted ?? -1,
      retryTrusted: q1?.retryTrusted ?? -1, retryUntrusted: q1?.retryUntrusted ?? -1, folders: q1?.folders ?? -1
    }
  }, { saveBtn: SAVE_BTN, retryBtn: RETRY_BTN })
  j.evidence(stage, { ...ui })
  return ui
}

// ── 旅程步骤 ──
const receiptOf = (rows: TraceRow[], requestId: number): TraceRow | undefined =>
  rows.find((r) => r.ch === CH.UP && r.id === requestId && r.phase === 'result')

/**
 * 残稿旅程→回原图→主钮可信点击→新 id 的首笔普通 upsert 在委托前被扣住（回图前已装好只命中本图普通 upsert 的闸）。
 * 尽早确认新 id、原夹、界面正文与本轮 pending 后立即点主钮；Q0 显式首笔判别必须成立
 * （可信点击先于第一笔普通写、同图不重读、恰一笔），否则该格不成立。
 * 扣住之前不截图：截图耗时会把可信点击挤到 idle 自动写之后；扣住后的截图由 expectHeldBusy 承担。
 */
export async function residueToHeldFirst(j: ResidueWorld): Promise<HeldFirst> {
  const { id, history } = await residueToOutside(j)
  const back = await returnToGraph(j)
  const newId = await confirmRemount(j, back, id)
  await clickMainSave(j)
  const first = await awaitHeldBefore(j, back)
  const d = await readDom(j, 'click-state')
  const v = judgeExplicitFirst({
    rows: await trace(j), since: back, folderId: j.folderId, newId, oldId: id, text: TEXT_B,
    clicks: { trusted: d.saveTrusted, untrusted: d.saveUntrusted }
  })
  j.evidence('explicit-verdict', { ok: v.ok, reason: v.reason, markerSeq: v.markerSeq, writeSeq: v.writeSeq, sincePendingMs: v.sincePendingMs })
  expect([v.ok, v.reason]).toEqual([true, undefined])
  await expectHeldBusy(j, newId)
  return { newId, history, back, first }
}

/**
 * 真实失败轮：扣住期间装固定触发器，记下放行那一刻的触发器文本，放行并等显式保存给出终态，再取失败轮标量。
 */
export async function releaseToFailedRound(j: ResidueWorld, w: HeldFirst): Promise<{
  f: FailedRound; receipt: { code: string | undefined; message: string | undefined }; outcome: string; error: string
}> {
  await armTrigger(j)
  const triggerSql = await triggerSqlOf(j.userData)
  j.evidence('trigger-at-release', { present: triggerSql !== null, verbatim: triggerSql === TRIGGER_SQL })
  const { outcome, error } = await releaseAndAwaitOutcome(j, w.back)
  await expect.poll(() => outcomeText(j), { timeout: 10_000 }).not.toBe('')
  const requestId = rowNum(w.first, 'id') ?? -1
  const ui = await readRetryUi(j, 'failed-round-ui')
  const dbRows = await noteScalars(j, 'failed-round-db')
  const history = await historyOf(j, 'failed-round-history')
  const rows = await trace(j)
  const receipt = { code: rowStr(receiptOf(rows, requestId), 'code'), message: rowStr(receiptOf(rows, requestId), 'message') }
  const sameText = receipt.message !== undefined && ui.alertText === SAVE_FAILED_PREFIX + receipt.message
  j.evidence('failed-receipt', { ...receipt, sameText, alertText: ui.alertText })
  const f: FailedRound = { rows, since: w.back, requestId, folderId: j.folderId, newId: w.newId, text: TEXT_B, triggerSql, dbRows, ui, history, historyBefore: w.history }
  await j.shot?.('failed-round')
  return { f, receipt, outcome, error }
}
/** 撤故障：DROP 并核已不在库；随后跨一个 idle 周期核零补发（写失败不重排 idle，重试只由用户触发）。 */
export async function removeFault(j: ResidueWorld): Promise<number> {
  await disarmTrigger(j)
  const since = await mark(j, 'fault-removed')
  const started = Date.now()
  await j.win.waitForTimeout(IDLE_FLUSH_MS + 450)
  const rows = await trace(j)
  const p = ackedPending(rows)
  const writes = businessWrites(after(rows, since)).length
  j.evidence('after-fault-removed', { waitedMs: Date.now() - started, writes, pending: rowBool(p, 'pending'), dirty: rowBool(p, 'dirty') })
  expect(writes, '撤故障后跨一个 idle 周期没有补发').toBe(0)
  return since
}
async function clearedPending(j: ResidueWorld): Promise<void> {
  await expect.poll(async () => {
    const p = ackedPending(await trace(j))
    return [rowBool(p, 'pending'), rowBool(p, 'dirty')]
  }, { timeout: 10_000 }).toEqual([false, false])
}
/** 撤故障后点原重试恰一次：告警消失 → 展示实字 → Q/F 与草稿全清 → 取重试轮标量并判别。 */
export async function retryAfterFaultRemoved(j: ResidueWorld, w: HeldFirst, faultGone: number): Promise<{ r: RetryRound; v: RetryVerdict }> {
  const btn = j.win.getByTestId(RETRY_BTN)
  await expect(btn).toBeVisible()
  await expect(btn).toBeEnabled()
  await btn.scrollIntoViewIfNeeded()
  const clickAt = await mark(j, 'click-save-retry')
  await btn.click()
  await expect(j.win.getByTestId('lineage-save-error')).toHaveCount(0, { timeout: 10_000 })
  await settleVisibleText(j, w.newId, await readDom(j, 'retry-after-write'))
  await clearedPending(j)
  const r = await collectRetryRound(j, faultGone, clickAt, w)
  const v = judgeRetryOnce(r)
  j.evidence('retry-round-verdict', { ok: v.ok, reasons: v.reasons })
  return { r, v }
}
/** 重试轮标量（只读；clickAt＝null 表示该世界没有点重试）。触发器是否已撤在取证这一刻再读 sqlite_master，不取常量。 */
async function collectRetryRound(j: ResidueWorld, faultGone: number, clickAt: number | null, w: HeldFirst): Promise<RetryRound> {
  const triggerGone = (await triggerSqlOf(j.userData)) === null
  j.evidence('retry-round-trigger', { present: !triggerGone })
  const ui = await readRetryUi(j, 'retry-round-ui')
  const dbRows = await noteScalars(j, 'retry-round-db')
  const history = await historyOf(j, 'retry-round-history')
  return { rows: await trace(j), faultGone, clickAt, folderId: j.folderId, newId: w.newId, text: TEXT_B, triggerGone, dbRows, ui, history, historyBefore: w.history }
}
/** 建夹单发（有副作用：只调一次，不放 expect.poll），回执只取标量。 */
export async function createFolderOnce(j: ResidueWorld, stage: string, name: string): Promise<CreateOutcome> {
  const r = await j.win.evaluate(async (n) => {
    const r = await window.api.folders.create({ name: n })
    return r.ok ? { ok: true, id: r.data.id, code: '', message: '' } : { ok: false, id: null, code: r.error.code, message: r.error.message }
  }, name)
  j.evidence(stage, { name, ...r })
  return r
}
export async function folderRows(j: ResidueWorld, stage: string, name: string): Promise<Array<[string, string]>> {
  const xs = await liveDbScript(j.userData, 'all', 'SELECT id, name FROM collections WHERE name = ? ORDER BY id', [name]) as Array<{ id: string; name: string }>
  const rows = xs.map((x) => [x.id, x.name] as [string, string])
  j.evidence(stage, { name, count: rows.length, rows })
  return rows
}
export async function folderNames(j: ResidueWorld, stage: string): Promise<string[]> {
  const names = await j.win.evaluate(async () => {
    const r = await window.api.folders.list({})
    return r.ok ? r.data.map((f) => f.name) : null
  })
  if (names === null) throw new Error('folders.list 失败')
  j.evidence(stage, { names })
  return names
}
export async function awaitBroadcasts(j: ResidueWorld, expected: number): Promise<void> {
  await expect.poll(async () => (await pageCounts(j)).folders, { timeout: 5_000 }).toBe(expected)
}
/** 结构写探针的标量：广播数按建夹前的基线求差（同名两次建夹各自计一次）。 */
export async function collectStructure(j: ResidueWorld, tag: string, since: number, name: string, create: CreateOutcome, failedAlert: string, base: number): Promise<StructureProbe> {
  const total = (await pageCounts(j)).folders
  const broadcasts = broadcastDelta(base, total)
  j.evidence(`${tag}-broadcasts`, { name, base, total, broadcasts, listenerMissing: broadcasts < 0 })
  // 真实路径校验：监听缺席时广播数不可判，立即失败，不留给判别。
  expect(broadcasts, '文件夹变更监听未安装：广播数不可判').toBeGreaterThanOrEqual(0)
  const db = await folderRows(j, `${tag}-db-rows`, name)
  const names = await folderNames(j, `${tag}-list-names`)
  const ui = await readRetryUi(j, `${tag}-ui`)
  return { rows: await trace(j), since, name, create, folderRows: db, listNames: names, broadcasts, failedAlert, ui }
}
/** 重试成功后的收尾：跨一个 idle 周期无补发；回图以来恰两笔同形普通写（失败一笔、重试一笔），库单行同号同图同文，历史与甲提交后相同。 */
export async function expectRetriedSettled(j: ResidueWorld, w: HeldFirst): Promise<void> {
  await j.win.waitForTimeout(IDLE_FLUSH_MS + 450)
  const once = [CH.UP, '', w.newId, TEXT_B, j.folderId]
  expect(businessWrites(after(await trace(j), w.back)).map(writeScalars)).toEqual([once, once])
  expect(await noteScalars(j, 'final-db')).toEqual([[w.newId, j.folderId, TEXT_B]])
  expect(await historyOf(j, 'final-history')).toEqual(w.history)
}
/** 收口顺序：撤触发器 → 摘本件页面监听 → Q0 收口（解闸、落迹线、反序恢复、关应用）。本件步骤出错只留证据，原失败之后一并重抛。 */
export async function finishRetryWorld(j: ResidueWorld, failure?: unknown): Promise<void> {
  const errors: unknown[] = []
  const step = async (name: string, f: () => Promise<void>): Promise<void> => {
    try { await f() } catch (e) {
      errors.push(e)
      j.evidence('cleanup-error', { step: name, message: e instanceof Error ? e.message : String(e) })
    }
  }
  await step('drop-trigger', () => disarmTrigger(j, 'cleanup-trigger-removed'))
  await step('unwatch-q1-page', () => releaseRetryWatch(j))
  await finishResidue(j, failure === undefined && errors.length > 0 ? errors[0] : failure)
  if (failure === undefined && errors.length > 0) throw errors[0]
}

// ── 判别函数（纯函数；只吃标量） ──
/** 首轮普通写真实失败：固定触发器在库、该笔扣住后恰一次放行、真实委托无成功写语句、回执为 INTERNAL 与通用文案、零落库、Q 仍 pending、F 已终结、告警与回执同文、重试在场、未定稿且无新历史。 */
export function judgeFailedRound(x: FailedRound): RetryVerdict {
  const rs: string[] = []
  const win = after(x.rows, x.since)
  if (x.triggerSql !== TRIGGER_SQL) rs.push('trigger-not-verbatim')
  const own = win.filter((r) => r.ch === CH.UP && r.id === x.requestId)
  const phases = own.map((r) => r.phase)
  if (phases.join() !== 'ask,held-before,delegate,result,return') rs.push('phase-sequence:' + phases.join('>'))
  const at = (phase: string): number => oneRow(own, phase)?.seq ?? -1
  const releases = win.filter((r) => r.phase === 'release' && r.ch === 'lab' && at('held-before') < r.seq && r.seq < at('delegate')).length
  if (releases !== 1) rs.push(releases === 0 ? 'delegate-not-after-release' : 'release-not-once')
  const result = oneRow(own, 'result')
  if (sqlBetween(x.rows, at('delegate'), result?.seq ?? Infinity).length !== 0) rs.push('sql-write-observed')
  if (rowBool(result, 'ok') !== false) rs.push('result-not-failed')
  const message = rowStr(result, 'message') ?? ''
  if (rowStr(result, 'code') !== FAILED_CODE) rs.push('result-code-mismatch')
  if (message !== FAILED_MESSAGE) rs.push('result-message-mismatch')
  if (businessWrites(win).length !== 1) rs.push('more-than-one-write')
  if (unsettled(win).length !== 0) rs.push('write-inflight')
  if (pick(win, CH.SUB).length !== 0) rs.push('submit-after-return')
  const p = ackedPending(x.rows)
  if (rowBool(p, 'pending') !== true || rowBool(p, 'dirty') !== true) rs.push('pending-not-true')
  const returned = at('return')
  if (x.rows.some((r) => r.phase === 'result' && r.ch === CH.DIRTY && returned < r.seq && r.pending === false)) rs.push('pending-cleared-after-failure')
  if (x.ui.alertCount !== 1) rs.push('alert-count')
  if (x.ui.alertText !== SAVE_FAILED_PREFIX + message) rs.push('alert-text-mismatch')
  if (x.ui.retryCount !== 1) rs.push('retry-not-present')
  if (x.ui.dropCount !== 0) rs.push('stale-drop-present')
  if (x.ui.saveTitle !== FINALIZE_TITLE) rs.push('save-title-changed')
  if (x.ui.busy) rs.push('still-busy')
  if (!x.ui.outcome.includes('当前文件夹未定稿')) rs.push('outcome-not-unfinalized')
  if (x.dbRows.length !== 0) rs.push('db-row-present')
  if (!sameHistory(x.history, x.historyBefore)) rs.push('history-changed')
  return ruling(rs)
}
/** 原重试恰一次：撤故障后零补发；重试钮可信点击标记先于写；同一笔记、正文、图委托落库恰一次并成功；告警消失、Q 清、库单行、实字一致、无定稿无新历史。 */
export function judgeRetryOnce(x: RetryRound): RetryVerdict {
  const rs: string[] = []
  const clickAt = x.clickAt
  if (!x.triggerGone) rs.push('fault-still-armed')
  const win = after(x.rows, x.faultGone)
  const upto = clickAt ?? Number.MAX_SAFE_INTEGER
  if (businessWrites(win.filter((r) => r.seq <= upto)).length !== 0) rs.push('auto-resent-before-retry')
  const retried = clickAt === null ? [] : businessWrites(win).filter((r) => r.seq > clickAt)
  const first = retried[0]
  if (first === undefined) rs.push('retry-not-delegated')
  else {
    const own = win.filter((r) => r.ch === first.ch && r.id === first.id)
    const phases = own.map((r) => r.phase)
    if (phases.join() !== 'ask,delegate,result,return') rs.push('retry-phase-sequence:' + phases.join('>'))
    const markers = win.filter((r) => r.phase === 'ask' && r.ch === CH.MARK && r.paperId === RETRY_MARK)
    if (markers.length !== 1 || (markers[0]?.seq ?? 0) > first.seq) rs.push('retry-marker-missing')
    if (x.ui.retryTrusted !== 1 || x.ui.retryUntrusted !== 0) rs.push('retry-click-count')
    if (first.ch !== CH.UP || rowStr(first, 'noteId') !== x.newId) rs.push('retry-id-mismatch')
    if (rowStr(first, 'folderId') !== x.folderId) rs.push('retry-folder-mismatch')
    if (rowStr(first, 'content') !== x.text) rs.push('retry-content-mismatch')
    const delegated = oneRow(own, 'delegate')?.seq ?? -1
    const done = oneRow(own, 'result')
    const sql = sqlBetween(win, delegated, done?.seq ?? Infinity)
    if (sql.length !== 1 || sql[0]?.op !== 'INSERT INTO' || sql[0]?.changes !== 1) rs.push('retry-sql-not-once')
    if (rowBool(done, 'ok') !== true) rs.push('retry-result-not-ok')
    if (retried.length !== 1) rs.push('more-than-one-write')
    if (unsettled(win).length !== 0) rs.push('write-inflight')
  }
  if (pick(win, CH.SUB).length !== 0) rs.push('submit-after-retry')
  if (!sameHistory(x.history, x.historyBefore)) rs.push('history-changed')
  const [row0] = x.dbRows
  if (x.dbRows.length !== 1 || row0?.[0] !== x.newId || row0?.[1] !== x.folderId || row0?.[2] !== x.text) rs.push('db-not-single-row')
  if (x.ui.alertCount !== 0 || x.ui.alertText !== '') rs.push('alert-still-shown')
  if (x.ui.text !== x.text || x.ui.noteCount !== 1 || x.ui.id !== x.newId) rs.push('display-text-mismatch')
  const p = ackedPending(x.rows)
  if (rowBool(p, 'pending') !== false || rowBool(p, 'dirty') !== false) rs.push('pending-not-cleared')
  if (x.ui.busy) rs.push('still-busy')
  return ruling(rs)
}
/** 建夹请求在迹线里的到达次数、是否已返回、主回执，以及建夹到达那一刻最近一次被确认的 pending。 */
function structureFacts(x: StructureProbe): { asks: TraceRow[]; settled: boolean; pending: boolean | undefined; receipt: TraceRow | undefined } {
  const asks = after(x.rows, x.since).filter((r) => r.phase === 'ask' && r.ch === CREATE)
  const ask = asks[0]
  const until = ask === undefined ? x.rows : x.rows.filter((r) => r.seq <= ask.seq)
  return {
    asks, settled: ask !== undefined && x.rows.some((r) => r.id === ask.id && r.phase === 'return'),
    pending: rowBool(ackedPending(until), 'pending'),
    receipt: ask === undefined ? undefined : x.rows.find((r) => r.ch === ask.ch && r.id === ask.id && r.phase === 'result')
  }
}
/** 结构写在 pending 真时被拒：无在途业务写、恰一次建夹请求已返回、CONFLICT 且文案为队列闸、库无目录行、清单无此名、零广播、错误仍见。 */
export function judgeStructureWriteRejected(x: StructureProbe): RetryVerdict {
  const rs: string[] = []
  const f = structureFacts(x)
  if (x.broadcasts < 0) rs.push('broadcast-counter-missing')
  if (f.asks.length !== 1 || !f.settled) rs.push('create-request-count')
  if (f.pending !== true) rs.push('pending-not-true')
  if (unsettled(x.rows).length !== 0) rs.push('write-inflight')
  if (x.create.ok !== false) rs.push('create-not-rejected')
  if (x.create.code !== 'CONFLICT') rs.push('reject-code-mismatch')
  if (!x.create.message.includes(PENDING_MESSAGE)) rs.push('reject-message-mismatch')
  if (rowBool(f.receipt, 'ok') !== false) rs.push('create-receipt-mismatch')
  if (x.folderRows.length !== 0) rs.push('folder-row-present')
  if (x.listNames.filter((n) => n === x.name).length !== 0) rs.push('folder-list-name-present')
  if (x.broadcasts !== 0) rs.push('broadcast-observed')
  if (x.ui.alertCount !== 1 || x.ui.alertText !== x.failedAlert) rs.push('alert-changed')
  if (x.ui.busy) rs.push('still-busy')
  return ruling(rs)
}
/** 结构写在 pending 假后放行：无在途业务写、恰一次建夹请求已返回并成功、主回执一致、库恰一行同号同名、清单恰一名、广播恰一次、告警不在。 */
export function judgeStructureWriteAdmitted(x: StructureProbe): RetryVerdict {
  const rs: string[] = []
  const f = structureFacts(x)
  const [row0] = x.folderRows
  if (x.broadcasts < 0) rs.push('broadcast-counter-missing')
  if (f.asks.length !== 1 || !f.settled) rs.push('create-request-count')
  if (f.pending !== false) rs.push('pending-still-true')
  if (unsettled(x.rows).length !== 0) rs.push('write-inflight')
  if (x.create.ok !== true) rs.push('create-not-ok')
  if (rowBool(f.receipt, 'ok') !== true) rs.push('create-receipt-mismatch')
  if (x.folderRows.length !== 1 || row0?.[0] !== x.create.id || row0?.[1] !== x.name) rs.push('folder-row-count')
  if (x.listNames.filter((n) => n === x.name).length !== 1) rs.push('folder-list-name-count')
  if (x.broadcasts !== 1) rs.push('broadcast-count')
  if (x.ui.alertCount !== 0) rs.push('alert-still-shown')
  return ruling(rs)
}
