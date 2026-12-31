/**
 * [Task 4 Q0] lineage-residue-journey —— 无预置旧文件的单笔残稿旅程步骤（tests-only）。
 * E07、E08 后半与 C1／C2 共用；lineage-residue-retry、lineage-residue-ghost 自扣住点接续。
 *
 * 旅程（每步自带标量断言，可单独组合；观察与闸见 lineage-residue-observe）：
 * 1. 界面建空笔记，空实体经课题链真实提交；
 * 2. 甲稿由产品 idle 提交，真实提交后扣住 committed 回执（hold-first-edit）；
 * 3. 原编辑框续写乙后离开图页：甲在库、乙未提交、回执未交付；
 * 4. 图外经 window.api.lineage.removeFloatingNote 删该隔离笔记，原行因此缺席；
 * 5. 发同形结构通知，核 renderer 已收到再放甲；图外等原图权威读、跨一个 idle 周期看旧链静息；
 * 6. 回原图：原行缺席，残稿以新 id 排进普通 Q。回图前装好委托前闸并清零点击计数；回图后尽早确认
 *    新 id、原夹、界面真实正文与本轮 pending，立即真实点主保存钮。委托前闸扣住回图后的第一笔普通
 *    upsert，不论它由谁触发；调用面以 judgeExplicitFirst 核「可信点击先于第一笔普通写」。
 * 显式臂不点保存以外的控件、不发提交句柄、不灌 renderer 状态；写入证据取完后才显式聚焦再移焦。
 * 多图世界（旅程落在非主夹）：visitMainGraphFirst 是先访主图的独立真路径——从未选夹的库页正常进主图，
 * 等真实图读成功并核标题实字、零卡与就绪界面，零编辑回文献库；之后才从库页选夹走原旅程。
 * 空主图用于核对改存或放弃后的笔记行。只浏览不产生修改，已有卡片也不阻止切夹（R14）。
 */
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { bootstrapMigrations, liveDbScript, seedLineageGraph, seedPaperRow } from '../e2e-env'
import { topicSnapshot } from './w8-history-fixture'
import { enterLineageEdit, JOURNEY_PAPER } from './lineage-note-journey'
import {
  CH, HINT, SAVE_BTN, type DomScalars, type NoteRow, type PageRef, type ResidueWorld, type TraceRow,
  ackedPending, after, businessWrites, committed, control, graphReadsOf, mark, notifyStructure, pick, readDom,
  rowBool, rowNum, rowStr, trace, writeScalars
} from './lineage-residue-observe'

export const TEXT_A = '首稿甲'
export const TEXT_B = '后稿乙'
export interface ResidueFolder { id: string; name: string }
export interface HistoryScalars { version: number; past: string; future: number; ids: string[] }

const truthOf = (j: ResidueWorld, id: string, content: string): NoteRow[] => [[id, j.folderId, content]]

// ── 只读取证：独立 SQLite 连接、权威历史快照、页面计数 ──
/** 独立连接回读 floating_notes（id、图、正文）；不写任何业务表。 */
export async function noteScalars(j: ResidueWorld, stage: string): Promise<NoteRow[]> {
  const xs = await liveDbScript(j.userData, 'all', 'SELECT id, folder_id, content FROM floating_notes ORDER BY id') as
    Array<{ id: string; folder_id: string; content: string }>
  const rows: NoteRow[] = xs.map((x) => [x.id, x.folder_id, x.content])
  j.evidence(stage, { count: rows.length, rows })
  return rows
}

// ── 只读取证：权威历史快照、页面计数 ──
export async function historyOf(j: ResidueWorld, stage: string): Promise<HistoryScalars> {
  const h = await topicSnapshot(j.win)
  const out: HistoryScalars = {
    version: h.version, past: h.past.map((u) => u.command).join(','), future: h.future.length, ids: h.past.map((u) => u.unitId)
  }
  j.evidence(stage, { version: out.version, past: out.past, future: out.future })
  return out
}

export async function receivedCount(j: ResidueWorld): Promise<number> {
  return j.win.evaluate(() => (window as unknown as PageRef).__q0Page?.received ?? 0)
}

/** 回图前清零主保存钮的点击计数，使判别只看本轮。 */
async function resetSaveClicks(j: ResidueWorld): Promise<void> {
  await j.win.evaluate(() => {
    const s = (window as unknown as PageRef).__q0Page
    if (s === undefined) throw new Error('页面侧未安装')
    s.saveTrusted = 0
    s.saveUntrusted = 0
  })
}

/** 给在场编辑框挂可信点击／失焦与输入计数（取完写入证据后的显式聚焦再移焦用）。 */
async function armEditorWatch(j: ResidueWorld, id: string): Promise<void> {
  await j.win.evaluate((arg) => {
    const s = (window as unknown as PageRef).__q0Page
    const el = document.querySelector<HTMLTextAreaElement>(`.tl-note[data-note-id="${arg}"] textarea`)
    if (s === undefined || el === null) throw new Error('页面侧未安装或编辑框不在场')
    s.editorClicks = 0
    s.editorBlurs = 0
    s.editorInputs = 0
    el.addEventListener('click', (e) => { if (e.isTrusted) s.editorClicks += 1 }, true)
    el.addEventListener('blur', (e) => { if (e.isTrusted) s.editorBlurs += 1 }, true)
    el.addEventListener('input', () => { s.editorInputs += 1 }, true)
  }, id)
}

// ── 旅程步骤 ──
/** 独立数据目录：建库迁移 → 种单卡锚文献与图节点（可落在非主夹；主图因此为空）。不预置任何旧文件。
 *  目录名前缀 synapse-q0- 是跨助手约定：lineage-residue-retry、lineage-residue-ghost 以它认定本例隔离库，
 *  才往库里装触发器或删夹。 */
export async function seedResidueWorld(prefix: string, folder?: ResidueFolder): Promise<string> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-q0-' + prefix + '-'))
  await bootstrapMigrations(userData)
  const sha = createHash('sha256').update('q0-' + JOURNEY_PAPER.id).digest('hex')
  await seedPaperRow(userData, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, JOURNEY_PAPER.title, JOURNEY_PAPER.id, { year: JOURNEY_PAPER.year })
  await seedLineageGraph(userData, {
    ...(folder === undefined ? {} : { folders: [{ id: folder.id, name: folder.name }] }),
    nodes: [{ paperId: JOURNEY_PAPER.id, title: JOURNEY_PAPER.title, year: JOURNEY_PAPER.year, ...(folder === undefined ? {} : { folderId: folder.id }) }],
    edges: []
  })
  return userData
}

/** 等主图夹的真实列表。非主夹的锚文献只在选中其所属夹后出现。 */
export async function libraryReady(j: ResidueWorld): Promise<void> {
  const { win } = j
  await expect(win.locator('.lib-page')).toBeVisible({ timeout: 20_000 })
  const selected = win.locator('.lib-fn-row[aria-current="true"]')
  await expect(selected).toHaveCount(1)
  await expect(selected).toHaveAttribute('data-folder-id', MAIN_GRAPH_ID)
  await expect(selected.locator('.lib-fn-nm')).toHaveText('主图')
  const paper = win.locator('.lib-row').filter({ hasText: JOURNEY_PAPER.title })
  if (j.folderId === MAIN_GRAPH_ID) {
    await expect(paper).toBeVisible()
  } else {
    await expect(win.getByText('暂无文献', { exact: true })).toBeVisible()
    await expect(paper).toHaveCount(0)
  }
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible()
}

/**
 * 先访主图（非主夹旅程的独立真路径）：从未选夹的库页正常点「脉络」进主图，等真实权威读成功，
 * 核标题实字、零卡与就绪界面，全程零业务写后点「文献库」返回。不用 API 预热、不灌状态、无手工确认。
 */
export async function visitMainGraphFirst(j: ResidueWorld): Promise<void> {
  const { win } = j
  await libraryReady(j)
  // 首入未手动选夹：由 libraryReady 核实只有主图夹选中，不以 API 预热或手灌状态达成。
  await expect(win.locator(`.lib-fn-row[data-folder-id="${j.folderId}"]`)).not.toHaveAttribute('aria-current', 'true')
  const cursor = await mark(j, 'visit-main-first')
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const reads = async (): Promise<TraceRow[]> => graphReadsOf(after(await trace(j), cursor), MAIN_GRAPH_ID)
  await expect.poll(async () => (await reads()).length, { timeout: 10_000 }).toBeGreaterThan(0)
  const done = await reads()
  // 主图真实读成功且为空：零悬浮笔记、零卡面。
  expect([done.every((r) => rowBool(r, 'ok') === true), rowNum(done.at(-1), 'noteCount'), rowStr(done.at(-1), 'card')])
    .toEqual([true, 0, undefined])
  // 界面就绪：标题实字、画布层在场、不在加载态、无读失败重试、零卡。
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
  await expect(win.locator('.tl-content')).toBeVisible()
  await expect(win.locator('[data-testid="lineage-timeline"][aria-busy="true"]')).toHaveCount(0)
  await expect(win.getByTestId('lineage-load-retry')).toHaveCount(0)
  await expect(win.locator('.tl-card[data-node-id]')).toHaveCount(0)
  await win.getByRole('button', { name: '文献库' }).click()
  await expect(win.locator('.tl-content')).toHaveCount(0)
  await libraryReady(j)
  const back = await trace(j)
  // 无编辑：没有任何业务写，也没有任何课题历史提交；图读只针对主图。
  const visited = pick(back, CH.GRAPH).map((r) => rowStr(r, 'folderId'))
  expect([businessWrites(back).length, pick(back, CH.SUB).length, visited.length > 0, visited.every((f) => f === MAIN_GRAPH_ID)])
    .toEqual([0, 0, true, true])
  j.evidence('main-visited-empty-no-edit', { reads: visited.length })
}

/** 从库页进图；非主夹先点文件夹导航行。核可见选中、图名，以及本图真实权威读成功且卡面为旅程锚文献。 */
export async function openResidueWorld(j: ResidueWorld, folder?: ResidueFolder): Promise<void> {
  const { win } = j
  await libraryReady(j)
  // 非主夹：先点文献库的文件夹导航行（库页 folderScope 置夹）再进脉络——挂载缺省图随 folderScope。
  if (folder !== undefined) {
    await win.locator(`.lib-fn-row[data-folder-id="${folder.id}"]`).click()
    const selected = win.locator('.lib-fn-row.sel')
    await expect(selected).toHaveCount(1)
    await expect(selected).toHaveAttribute('data-folder-id', folder.id)
    await expect(selected).toContainText(folder.name)
    await expect(win.locator('.lib-row').filter({ hasText: JOURNEY_PAPER.title })).toBeVisible()
  }
  const cursor = await mark(j, 'enter-graph', { folderId: j.folderId })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await enterLineageEdit(win)
  await expect(win.getByTestId('lineage-graph-title')).toHaveText(j.graphName)
  const reads = async (): Promise<TraceRow[]> => graphReadsOf(after(await trace(j), cursor), j.folderId)
  await expect.poll(async () => (await reads()).length, { timeout: 10_000 }).toBeGreaterThan(0)
  const done = await reads()
  expect([done.every((r) => rowBool(r, 'ok') === true), rowStr(done.at(-1), 'card')]).toEqual([true, JOURNEY_PAPER.title])
}

/** 界面建空笔记并核空实体经课题链真实提交；cursor＝建笔记标记的游标（其后的图读都属本旅程）。 */
export async function createEmptyNote(j: ResidueWorld): Promise<{ id: string; cursor: number }> {
  const { win } = j
  const cursor = await mark(j, 'create-via-ui')
  const canvas = win.locator('.tl-content')
  const box = await canvas.boundingBox()
  if (box === null) throw new Error('内容层不可见')
  await canvas.click({ button: 'right', position: { x: box.width - 60, y: box.height - 60 } })
  await win.getByTestId('note-anchor-menu').getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  const input = win.locator('.tl-note-input')
  await expect(input).toBeFocused({ timeout: 10_000 })
  await input.scrollIntoViewIfNeeded()
  await expect(input).toBeInViewport()
  const id = await win.locator('.tl-note').getAttribute('data-note-id')
  if (id === null) throw new Error('缺少界面原笔记身份')
  await expect(input).toHaveValue('')
  // 空实体经课题链真实提交一次。
  expect(await noteScalars(j, 'created-db')).toEqual(truthOf(j, id, ''))
  await expect.poll(async () => ackedPending(await trace(j))?.pending).toBe(false)
  const initial = await trace(j)
  expect(businessWrites(initial).map(writeScalars)).toEqual([[CH.SUB, 'floating-note-add', id, '', j.folderId]])
  expect(committed(initial).length).toBe(1)
  return { id, cursor }
}

export async function typeAHeld(j: ResidueWorld, id: string): Promise<{ a: TraceRow; history: HistoryScalars }> {
  const { win } = j
  await control(j, { do: 'arm', gate: { kind: 'hold-first-edit', noteId: id, content: TEXT_A } })
  const armed = await mark(j, 'arm-idle-A', { noteId: id })
  const input = win.locator('.tl-note-input')
  await input.fill(TEXT_A)
  await expect(input).toBeFocused()
  await expect(input).toHaveValue(TEXT_A)
  // 不点击、不发保存、不调提交句柄：等产品 idle 在原编辑框内提交；甲稿的 committed 回执在委托后被扣住。
  await expect.poll(async () => pick(await trace(j), CH.SUB, 'held-after').length, { timeout: 12_000 }).toBe(1)
  await expect.poll(async () => ackedPending(after(await trace(j), armed))?.pending).toBe(true)
  const held = after(await trace(j), armed)
  expect(businessWrites(held).map(writeScalars)).toEqual([[CH.SUB, 'floating-note-edit', id, TEXT_A, j.folderId]])
  const a = businessWrites(held)[0]!
  expect(rowStr(a, 'before')).toBe('')
  const done = committed(held)
  expect([done.length, done[0]?.id === a.id, typeof rowNum(done[0], 'version')]).toEqual([1, true, 'number'])
  const latched = pick(held, CH.SUB, 'held-after')[0]!
  expect([latched.id === a.id, rowNum(latched, 'requestId') === rowNum(a, 'requestId')]).toEqual([true, true])
  expect(pick(held, CH.SUB, 'return').length).toBe(0)
  await expect(input).toHaveValue(TEXT_A)
  await expect(input).toBeFocused()
  expect(await noteScalars(j, 'A-committed-held')).toEqual(truthOf(j, id, TEXT_A))
  const history = await historyOf(j, 'A-history')
  expect([history.past, history.future]).toEqual(['floating-note-add,floating-note-edit', 0])
  expect(history.version).toBe(rowNum(done[0], 'version'))
  return { a, history }
}

export async function typeBAndLeave(j: ResidueWorld, id: string, a: TraceRow): Promise<void> {
  const { win } = j
  await mark(j, 'type-B-before-A-reply')
  const input = win.locator(`.tl-note[data-note-id="${id}"] textarea`)
  await input.fill(TEXT_B)
  await expect(input).toHaveValue(TEXT_B)
  await expect(input).toBeInViewport()
  await expect(input).toBeFocused()
  const editing = await readDom(j, 'B-in-editor')
  expect([editing.id === id, editing.value, editing.focused]).toEqual([true, TEXT_B, true])
  await win.getByRole('button', { name: '文献库' }).click()
  await expect(win.locator('.tl-content')).toHaveCount(0)
  await expect(win.getByTestId(SAVE_BTN)).toHaveCount(0)
  await expect(win.getByRole('button', { name: '脉络', exact: true })).toBeVisible()
  const outside = await readDom(j, 'outside-with-B')
  expect([outside.graph, outside.received]).toEqual([false, 0])
  // 甲在库、乙未提交：库行仍是甲；甲之后没有业务写，甲的回执仍未交付。
  expect(await noteScalars(j, 'outside-before-remove')).toEqual(truthOf(j, id, TEXT_A))
  const pre = await trace(j)
  const p = ackedPending(pre)
  expect([rowBool(p, 'dirty'), rowBool(p, 'pending')]).toEqual([true, true])
  expect(businessWrites(after(pre, a.seq)).length).toBe(0)
  expect(pick(after(pre, a.seq), CH.SUB, 'return').length).toBe(0)
}

/** 图外删原行并发同形结构通知；cursor 把断言限定在本旅程建笔记之后（进图时的权威读不计）。 */
export async function treatAndSettleOutside(j: ResidueWorld, id: string, a: TraceRow, cursor: number): Promise<void> {
  const { win } = j
  const journey = async (): Promise<TraceRow[]> => after(await trace(j), cursor)
  await mark(j, 'delete-via-ordinary-ipc', { noteId: id })
  const ok = await win.evaluate(async (noteId) => {
    const result = await window.api.lineage.removeFloatingNote({ id: noteId })
    return result.ok && result.data.ok === true
  }, id)
  expect(ok).toBe(true)
  expect(await noteScalars(j, 'outside-after-treatment')).toEqual([])
  const before = await journey()
  expect(pick(before, CH.EVENT, 'emit').length).toBe(0)
  expect(pick(before, CH.DEL).map((r) => rowStr(r, 'noteId'))).toEqual([id])
  expect(pick(before, CH.DEL, 'result').map((r) => rowBool(r, 'ok'))).toEqual([true])
  expect(pick(before, CH.GRAPH).length).toBe(0)
  const sent = await mark(j, 'send-controlled-structure-event')
  await notifyStructure(j)
  await expect.poll(async () => receivedCount(j)).toBe(1)
  const seen = await mark(j, 'renderer-received-before-release')
  const seenRows = await trace(j)
  const notices = pick(seenRows, CH.EVENT, 'emit')
  expect([notices.length, (notices[0]?.seq ?? 0) > sent, (notices[0]?.seq ?? 0) < seen]).toEqual([1, true, true])
  expect(pick(await journey(), CH.GRAPH).length).toBe(0)
  expect(pick(after(seenRows, a.seq), CH.SUB, 'return').length).toBe(0)
  const sp = ackedPending(seenRows)
  expect([rowBool(sp, 'dirty'), rowBool(sp, 'pending')]).toEqual([true, true])
  expect(businessWrites(after(seenRows, a.seq)).map((r) => r.ch)).toEqual([CH.DEL])
  await control(j, { do: 'release' })
  // 图外等原图权威读：甲的回执先交付，随后恰一次本图 lineage/graph。
  await expect.poll(async () => graphReadsOf(await journey(), j.folderId).length, { timeout: 10_000 }).toBe(1)
  const read = graphReadsOf(await journey(), j.folderId)[0]
  if (read === undefined) throw new Error('缺权威读结果行')
  expect([rowBool(read, 'ok'), rowNum(read, 'noteCount'), rowStr(read, 'card')]).toEqual([true, 0, JOURNEY_PAPER.title])
  await expect.poll(async () => ackedPending(after(await trace(j), read.seq))?.pending).toBe(false)
  // 观察旧链静息：跨完整 idle 周期复核，而非拿一次短暂的 F=0 当作队尾结束。
  const calm = await mark(j, 'outside-after-read-before-idle')
  await win.waitForTimeout(IDLE_FLUSH_MS + 450)
  const settled = await trace(j)
  const gateReturn = pick(after(settled, seen), CH.SUB, 'return')
  const rel = pick(settled, 'lab', 'release')[0]
  const graph = graphReadsOf(after(settled, cursor), j.folderId)[0]
  expect([gateReturn.length, gateReturn[0]?.id === a.id]).toEqual([1, true])
  expect([rel !== undefined && rel.seq < (gateReturn[0]?.seq ?? 0), graph !== undefined && (gateReturn[0]?.seq ?? 0) < graph.seq]).toEqual([true, true])
  expect(graphReadsOf(after(settled, cursor), j.folderId).length).toBe(1)
  expect(businessWrites(after(settled, seen)).length).toBe(0)
  const pend = ackedPending(settled)
  expect([rowBool(pend, 'dirty'), rowBool(pend, 'pending')]).toEqual([true, false])
  expect(pick(after(settled, calm), CH.DIRTY, 'result').some((r) => rowBool(r, 'pending') === true)).toBe(false)
  expect(await noteScalars(j, 'outside-after-read_db')).toEqual([])
  expect((await readDom(j, 'outside-settled')).graph).toBe(false)
}

/** 建笔记 → 扣甲 → 续乙离图 → 图外删原行并等静息；返回原笔记 id 与甲提交后的历史。 */
export async function residueToOutside(j: ResidueWorld): Promise<{ id: string; history: HistoryScalars }> {
  const { id, cursor } = await createEmptyNote(j)
  const { a, history } = await typeAHeld(j, id)
  await typeBAndLeave(j, id, a)
  await treatAndSettleOutside(j, id, a, cursor)
  return { id, history }
}

/** 回原图：回图前装好委托前闸（只认本图的普通 upsert）并清零点击计数，可信点击标记已随观察器在场；返回游标。 */
export async function returnToGraph(j: ResidueWorld): Promise<number> {
  const { win } = j
  await resetSaveClicks(j)
  await control(j, { do: 'arm', gate: { kind: 'before-upsert', folderId: j.folderId } })
  const back = await mark(j, 'return-same-graph', { folderId: j.folderId })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByTestId('lineage-graph-title')).toHaveText(j.graphName)
  await expect(win.getByTestId('lineage-tool-select')).toHaveAttribute('aria-pressed', 'true')
  return back
}

/** 尽早确认新 id、原夹、界面真实正文与本轮 pending（原行缺席：新 id、Q 已入队）；随后把委托前闸收窄到新 id。 */
export async function confirmRemount(j: ResidueWorld, back: number, oldId: string): Promise<string> {
  const input = j.win.locator('.tl-note textarea')
  await expect(input).toHaveValue(TEXT_B, { timeout: 6_000 })
  const d = await readDom(j, 'B-remounted')
  expect([d.graph, d.count, d.value, d.title, d.id === oldId]).toEqual([true, 1, TEXT_B, j.graphName, false])
  if (d.id === '') throw new Error('重挂无笔记身份')
  const rows = await trace(j)
  // 同图重挂零取；原行缺席时残稿已排进普通 Q（pending 真）。
  await expect.poll(async () => {
    const p = ackedPending(await trace(j))
    return [rowBool(p, 'dirty'), rowBool(p, 'pending'), (p?.seq ?? 0) > back]
  }, { timeout: 2_000 }).toEqual([true, true, true])
  expect(pick(after(rows, back), CH.GRAPH).length).toBe(0)
  await control(j, { do: 'narrow', noteId: d.id })
  return d.id
}

/** 点主保存钮：Playwright 真实输入事件（isTrusted 为真）。 */
export async function clickMainSave(j: ResidueWorld): Promise<void> {
  const btn = j.win.getByTestId(SAVE_BTN)
  await expect(btn).toBeEnabled()
  await expect(btn).toHaveAttribute('title', '定稿当前文件夹')
  await btn.scrollIntoViewIfNeeded()
  await mark(j, 'click-main-save', { trusted: true })
  await btn.click()
}

/** 等委托前闸扣住回图后的第一笔普通 upsert，返回其到达行。 */
export async function awaitHeldBefore(j: ResidueWorld, back: number, timeout = 8_000): Promise<TraceRow> {
  await expect.poll(async () => pick(after(await trace(j), back), CH.UP, 'held-before').length, { timeout }).toBe(1)
  const first = pick(after(await trace(j), back), CH.UP, 'ask')[0]
  if (first === undefined) throw new Error('扣住的普通 upsert 缺到达行')
  return first
}

/** 扣住期间：提示可见、主钮 busy（定稿中、禁用、title 仍为定稿当前文件夹）、无结果行与告警、库无新行、Q 仍在。 */
export async function expectHeldBusy(j: ResidueWorld, newId: string): Promise<void> {
  const { win } = j
  await j.shot?.('held-before-delegate')
  const toast = win.getByRole('status').filter({ hasText: HINT })
  await expect(toast).toBeVisible()
  await expect(toast).toContainText(HINT)
  const editor = win.locator(`.tl-note[data-note-id="${newId}"] textarea`)
  if ((await editor.count()) === 1) await expect(editor).toBeInViewport()
  const btn = win.getByTestId(SAVE_BTN)
  await expect(btn).toBeDisabled()
  await expect(btn).toHaveAttribute('title', '定稿当前文件夹')
  await expect(btn.locator('[aria-label="定稿中"]')).toBeVisible()
  await expect(win.getByTestId('lineage-finalize-result')).toHaveCount(0)
  await expect(win.getByTestId('lineage-save-error')).toHaveCount(0)
  expect(await noteScalars(j, 'held-before-delegate-db')).toEqual([])
  const p = ackedPending(await trace(j))
  expect([rowBool(p, 'dirty'), rowBool(p, 'pending')]).toEqual([true, true])
}

export async function releaseAndAwaitReturn(j: ResidueWorld, back: number): Promise<TraceRow> {
  await control(j, { do: 'release' })
  await expect.poll(async () => pick(after(await trace(j), back), CH.UP, 'return').length, { timeout: 10_000 }).toBe(1)
  const done = pick(after(await trace(j), back), CH.UP, 'return')[0]
  if (done === undefined) throw new Error('缺普通 upsert 返回行')
  return done
}

/** 放行 → 写返回 → 显式保存给出终态（结果行与保存告警先到者）；只等收口结束并如实返回文字，不预设成败。 */
export async function releaseAndAwaitOutcome(j: ResidueWorld, back: number): Promise<{ outcome: string; error: string }> {
  const { win } = j
  const done = await releaseAndAwaitReturn(j, back)
  const line = win.getByTestId('lineage-finalize-result')
  const alert = win.getByTestId('lineage-save-error')
  await expect(line.or(alert).first()).toBeVisible({ timeout: 15_000 })
  await expect(win.getByTestId(SAVE_BTN)).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.getByTestId(SAVE_BTN).locator('.spinner')).toHaveCount(0)
  const outcome = (await line.count()) === 1 ? await line.innerText() : ''
  const error = (await alert.count()) === 1 ? await alert.innerText() : ''
  j.evidence('finalize-outcome', { outcome, error, writeReturnedSeq: done.seq })
  return { outcome, error }
}

/** 写入证据取完后才显式聚焦再移焦：零新输入、零额外写；最终以展示态实字为准。 */
export async function settleVisibleText(j: ResidueWorld, id: string, settled: DomScalars): Promise<void> {
  const { win } = j
  const shell = win.locator(`.tl-note[data-note-id="${id}"]`)
  const editor = shell.locator('textarea')
  const text = shell.locator('.tl-note-text')
  expect([settled.id === id, settled.count]).toEqual([true, 1])
  if (settled.value === null) {
    // 现场已是展示态：验证同一行的原文，不点笔记，不另开编辑会话。
    j.evidence('already-displayed-no-refocus', { id, text: settled.text })
    expect(settled.text).toBe(TEXT_B)
    await expect(editor).toHaveCount(0)
  } else {
    expect(settled.value).toBe(TEXT_B)
    await editor.scrollIntoViewIfNeeded({ timeout: 4_000 })
    await expect(editor).toBeVisible()
    await expect(editor).toBeInViewport()
    await expect(editor).toHaveValue(TEXT_B)
    await armEditorWatch(j, id)
    await mark(j, 'after-success-explicit-focus')
    await editor.click({ timeout: 4_000 })
    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue(TEXT_B)
    const focused = await readDom(j, 'B-after-real-editor-click')
    expect([focused.id === id, focused.focused, focused.value]).toEqual([true, true, TEXT_B])
    const canvas = win.locator('.tl-content')
    await canvas.scrollIntoViewIfNeeded({ timeout: 4_000 })
    await expect(editor).toBeFocused()
    await mark(j, 'after-success-blur')
    await canvas.click({ position: { x: 40, y: 40 }, timeout: 4_000 })
    const moves = await readDom(j, 'explicit-focus-and-blur-only')
    expect([moves.editorClicks, moves.editorBlurs, moves.editorInputs]).toEqual([1, 1, 0])
  }
  await text.scrollIntoViewIfNeeded({ timeout: 4_000 })
  await expect(text).toHaveText(TEXT_B)
  await expect(text).toBeVisible()
  await expect(text).toBeInViewport()
  await expect(win.locator('.tl-note-input')).toHaveCount(0)
}
