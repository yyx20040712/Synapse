/** D3① 真窗配方：课题链拒绝不移栈；测试层分叉修复后原顶→旧项依次成功。 */
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  bootstrapMigrations, launch, liveDbScript, seedLineageGraph, seedPaperRow
} from '../e2e-env'
import { dismissToasts } from './lineage-conflict-toasts'
import { installD3WriteProbe, readD3WriteProbe } from './lineage-d3-write-probe'
import {
  DEFAULT_LEGACY_CHANNELS, installTopicGate, topicGateSnapshot, topicGateTrace,
  type TopicGateEvent, type TopicGateSides
} from './topic-submit-gate'

export const NARROW = { width: 1024, height: 768 }
export const WIDE = { width: 1280, height: 800 }
export const STALE_JIA = { id: 'e2e-cfl-stale-jia', title: '过期历史甲文献', year: 2021 } as const
export const STALE_YI = { id: 'e2e-cfl-stale-yi', title: '过期历史乙文献', year: 2022 } as const
const ROOT = { id: 'e2e-cfl-root', title: '降级询问锚文献', year: 2020 } as const

type Row = Record<string, unknown>
type Direction = 'undo' | 'redo'
interface TrackBox { top: number; height: number }
interface DbWitness { nodes: Row[]; events: Row[] }

export interface StaleJourney {
  app: ElectronApplication
  win: Page
  userData: string
  direction: Direction
  jiaId: string
  yiId: string
  cardJia: Locator
  cardYi: Locator
  trackBefore: TrackBox
  originalJia: Row
  originalYi: Row
  base: TopicGateSides
  generation: string
  unitJia: string
  unitYi: string
  lastRequestId: number
  commands: Array<{ op: string; id: number }>
}

export async function freshDir(): Promise<string> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-d3-stale-'))
  await bootstrapMigrations(userData)
  const sha = createHash('sha256').update(`cfl-ghost-${ROOT.id}`).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  await seedPaperRow(userData, fileRef, sha, ROOT.title, ROOT.id, { year: ROOT.year })
  await seedLineageGraph(userData, { nodes: [{ paperId: ROOT.id, title: ROOT.title, year: ROOT.year }], edges: [] })
  return userData
}

async function seedStaleNodes(userData: string): Promise<void> {
  for (const p of [STALE_JIA, STALE_YI]) {
    const sha = createHash('sha256').update(`cfl-stale-${p.id}`).digest('hex')
    const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
    await seedPaperRow(userData, fileRef, sha, p.title, p.id, { year: p.year })
  }
  await seedLineageGraph(userData, {
    nodes: [STALE_JIA, STALE_YI].map((p) => ({ paperId: p.id, title: p.title, year: p.year }))
  })
}

async function trackBox(win: Page): Promise<TrackBox> {
  const b = await win.locator('.lg-toolbar').boundingBox()
  if (b === null) throw new Error('工具栏轨道不可见')
  return { top: b.y, height: b.height }
}

async function dbWitness(userData: string, ids: [string, string]): Promise<DbWitness> {
  return {
    nodes: await liveDbScript(userData, 'all', 'SELECT * FROM lineage_nodes WHERE id IN (?, ?) ORDER BY id', ids) as Row[],
    events: await liveDbScript(userData, 'all',
      "SELECT * FROM deletion_events WHERE entity = 'lineage_nodes' AND id IN (?, ?) ORDER BY seq", ids) as Row[]
  }
}

function expectRestoredRow(row: Row | undefined, original: Row, title = original.title): void {
  expect(row).toMatchObject({
    id: original.id, paper_id: original.paper_id, folder_id: original.folder_id,
    created_at: original.created_at, title
  })
}

async function openLineageEdit(win: Page): Promise<void> {
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: ROOT.title })).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('lineage-mode-edit').click()
  await win.getByTestId('lineage-tool-select').click()
}

async function deleteNode(win: Page, card: Locator): Promise<void> {
  await card.click({ button: 'right' })
  await expect(win.getByTestId('lineage-node-menu')).toBeVisible()
  await win.getByTestId('lineage-node-menu').getByRole('menuitem', { name: '删除节点' }).click()
  await expect(card).toHaveCount(0)
}

async function commandResult(j: StaleJourney, marker: number, op: string): Promise<TopicGateEvent> {
  const results = async () => (await topicGateTrace(j.app)).filter((e) =>
    e.n > marker && e.ch === 'submit' && e.op === op && e.where === 'result')
  await expect.poll(async () => (await results()).length, { timeout: 12_000 }).toBeGreaterThan(0)
  const slice = (await topicGateTrace(j.app)).filter((e) => e.n > marker && e.ch === 'submit' && e.op === op)
  const receives = slice.filter((e) => e.where === 'receive')
  const rs = slice.filter((e) => e.where === 'result')
  expect(receives, `${op} 当次 receive 恰一`).toHaveLength(1)
  expect(rs, `${op} 当次 result 恰一`).toHaveLength(1)
  const receive = receives[0]!
  expect(receive.id, '请求号存在').toEqual(expect.any(Number))
  expect(receive.id!, '请求号递增且不重用').toBeGreaterThan(j.lastRequestId)
  if (j.generation !== '') expect(receive.gen).toBe(j.generation)
  else j.generation = receive.gen!
  j.lastRequestId = receive.id!
  j.commands.push({ op, id: receive.id! })
  return rs[0]!
}

async function commitForward(j: StaleJourney, card: Locator, nodeId: string): Promise<string> {
  const marker = (await topicGateTrace(j.app)).length
  await deleteNode(j.win, card)
  const result = await commandResult(j, marker, 'remove-node')
  const receive = (await topicGateTrace(j.app)).find((e) =>
    e.ch === 'submit' && e.op === 'remove-node' && e.id === j.lastRequestId && e.where === 'receive')!
  expect(receive.fwd).toMatchObject({ nodeId })
  expect(receive.unit, 'forward.nodeId 对应动态 unitId').toEqual(expect.any(String))
  expect(result.status).toBe('committed')
  return receive.unit!
}

async function commitReverse(j: StaleJourney, direction: Direction, unitId: string, sides: TopicGateSides): Promise<void> {
  const marker = (await topicGateTrace(j.app)).length
  const button = j.win.getByTestId(direction === 'undo' ? 'lineage-undo' : 'lineage-redo')
  await button.scrollIntoViewIfNeeded()
  await button.click()
  const result = await commandResult(j, marker, direction)
  expect(result).toMatchObject({
    gen: j.generation, expectedUnit: unitId, expected: sides.v - 1, status: 'committed', cv: sides.v
  })
  await expect.poll(() => topicGateSnapshot(j.app)).toEqual(sides)
  await expect(j.win.getByTestId('lineage-save-error')).toHaveCount(0)
}

export async function createStaleJourney(direction: Direction, viewport: { width: number; height: number }): Promise<StaleJourney> {
  const userData = await freshDir()
  await seedStaleNodes(userData)
  const app = await launch(userData)
  const win = await app.firstWindow()
  await win.setViewportSize(viewport)
  await installD3WriteProbe(app)
  const base = await installTopicGate(app, { legacyChannels: [...DEFAULT_LEGACY_CHANNELS, 'lineage/remove-node'] })
  await openLineageEdit(win)
  const trackBefore = await trackBox(win)
  const cardJia = win.locator('.tl-card[data-node-id]').filter({ hasText: STALE_JIA.title })
  const cardYi = win.locator('.tl-card[data-node-id]').filter({ hasText: STALE_YI.title })
  await expect(cardJia).toBeVisible({ timeout: 10_000 })
  await expect(cardYi).toBeVisible({ timeout: 10_000 })
  const jiaId = await cardJia.getAttribute('data-node-id')
  const yiId = await cardYi.getAttribute('data-node-id')
  expect(jiaId && yiId).toBeTruthy()
  const originalJia = await liveDbScript(userData, 'get', 'SELECT * FROM lineage_nodes WHERE id = ?', [jiaId]) as Row
  const originalYi = await liveDbScript(userData, 'get', 'SELECT * FROM lineage_nodes WHERE id = ?', [yiId]) as Row
  const j = { app, win, userData, direction, jiaId: jiaId!, yiId: yiId!, cardJia, cardYi, trackBefore,
    originalJia, originalYi, base, generation: '', unitJia: '', unitYi: '', lastRequestId: 0, commands: [] } as StaleJourney
  j.unitJia = await commitForward(j, cardJia, j.jiaId)
  j.unitYi = await commitForward(j, cardYi, j.yiId)
  expect(j.unitJia).not.toBe(j.unitYi)
  const forwardSides = { v: base.v + 2, p: [[j.unitJia, 'remove-node'], [j.unitYi, 'remove-node']], f: [] }
  await expect.poll(() => topicGateSnapshot(app)).toEqual(forwardSides)
  await expect.poll(() => dbWitness(userData, [j.jiaId, j.yiId])).toMatchObject({ nodes: [] })
  expect((await dbWitness(userData, [j.jiaId, j.yiId])).events.map((e) => e.id)).toEqual([j.jiaId, j.yiId])

  if (direction === 'undo') {
    // 分叉：撤乙要求实体缺席，测试层外部恢复原乙整行。
    await restoreNode(userData, originalYi)
    const w = await dbWitness(userData, [j.jiaId, j.yiId])
    expect(w.nodes).toHaveLength(1)
    expectRestoredRow(w.nodes[0], originalYi)
  } else {
    await commitReverse(j, 'undo', j.unitYi, { v: base.v + 3, p: [[j.unitJia, 'remove-node']], f: [[j.unitYi, 'remove-node']] })
    await expect(cardYi).toBeVisible()
    await commitReverse(j, 'undo', j.unitJia, { v: base.v + 4, p: [], f: [[j.unitJia, 'remove-node'], [j.unitYi, 'remove-node']] })
    await expect(cardJia).toBeVisible()
    await expect(cardJia).toContainText(STALE_JIA.title)
    await liveDbScript(userData, 'run', 'UPDATE lineage_nodes SET title = ? WHERE id = ?', [`${STALE_JIA.title}（页面外改动）`, j.jiaId])
    const w = await dbWitness(userData, [j.jiaId, j.yiId])
    expect(w.nodes).toHaveLength(2)
    expectRestoredRow(w.nodes.find((r) => r.id === j.jiaId), originalJia, `${STALE_JIA.title}（页面外改动）`)
    expectRestoredRow(w.nodes.find((r) => r.id === j.yiId), originalYi)
  }
  return j
}

async function restoreNode(userData: string, row: Row): Promise<void> {
  await liveDbScript(userData, 'run',
    'INSERT INTO lineage_nodes (id, paper_id, title, core_idea, year, x, y, created_at, updated_at, tags, month, slot, folder_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [row.id, row.paper_id, row.title, row.core_idea, row.year, row.x, row.y, row.created_at,
      new Date().toISOString(), row.tags, row.month, row.slot, row.folder_id])
}

async function rejectOnce(j: StaleJourney): Promise<void> {
  const direction = j.direction
  const unitId = direction === 'undo' ? j.unitYi : j.unitJia
  const expected = direction === 'undo' ? j.base.v + 2 : j.base.v + 4
  const beforeSides = await topicGateSnapshot(j.app)
  const beforeDb = await dbWitness(j.userData, [j.jiaId, j.yiId])
  const beforeWrite = await readD3WriteProbe(j.app)
  expect(beforeWrite.totals.length, '已取得真实 main SQLite 连接').toBeGreaterThan(0)
  const marker = (await topicGateTrace(j.app)).length
  const button = j.win.getByTestId(direction === 'undo' ? 'lineage-undo' : 'lineage-redo')
  await button.scrollIntoViewIfNeeded()
  await button.click()
  const result = await commandResult(j, marker, direction)
  expect(result).toMatchObject({
    gen: j.generation, expectedUnit: unitId, expected, status: 'rejected', reason: 'conditional-write-conflict'
  })
  expect(result.cv, '拒绝无 committedVersion').toBeUndefined()
  expect(await topicGateSnapshot(j.app), '版本与双侧完整身份顺序不变').toEqual(beforeSides)
  expect(await dbWitness(j.userData, [j.jiaId, j.yiId]), '完整节点行与删除事件时序不变').toEqual(beforeDb)
  const afterWrite = await readD3WriteProbe(j.app)
  expect(afterWrite.totals, '同一 main 连接 total_changes 不动').toEqual(beforeWrite.totals)
  expect(afterWrite.writes.slice(beforeWrite.writes.length), '拒绝段主连接业务写语句为零').toEqual([])
  const label = direction === 'undo' ? '撤销' : '重做'
  await expect(j.win.locator('.lg-save-error-text')).toHaveText(`${label}失败：conditional-write-conflict。历史栈未变化，重按${label}即可重试。`)
  await expect(j.win.getByTestId('lineage-save-retry')).toHaveCount(0)
  await expect(j.win.getByTestId('lineage-stale-drop')).toHaveCount(0)
  await expect(j.win.getByRole('dialog')).toHaveCount(0)
  await expect(button).toBeEnabled()
}

export async function rejectCurrentTopTwice(j: StaleJourney): Promise<void> {
  await rejectOnce(j)
  await rejectOnce(j)
  if (j.direction === 'undo') {
    await expect(j.cardJia).toHaveCount(0)
    await expect(j.cardYi).toHaveCount(0)
    await expect(j.win.getByTestId('lineage-redo')).toBeDisabled()
  } else {
    await expect(j.cardJia).toBeVisible()
    await expect(j.cardJia).toContainText(STALE_JIA.title)
    await expect(j.cardYi).toBeVisible()
    await expect(j.cardYi).toContainText(STALE_YI.title)
    await expect(j.win.getByTestId('lineage-undo')).toBeDisabled()
  }
  await dismissToasts(j.win)
}

export async function repairAndComplete(j: StaleJourney): Promise<void> {
  const ids: [string, string] = [j.jiaId, j.yiId]
  if (j.direction === 'undo') {
    // 夹具修复段：再删乙追加一条乙删除事件，随后两次成功撤销均不得再增事件。
    expect(await liveDbScript(j.userData, 'run', 'DELETE FROM lineage_nodes WHERE id = ?', [j.yiId])).toMatchObject({ changes: 1 })
    const repaired = await dbWitness(j.userData, ids)
    expect(repaired.events.map((e) => e.id)).toEqual([j.jiaId, j.yiId, j.yiId])
    await commitReverse(j, 'undo', j.unitYi, { v: j.base.v + 3, p: [[j.unitJia, 'remove-node']], f: [[j.unitYi, 'remove-node']] })
    await expect(j.cardYi).toBeVisible()
    await expect(j.cardYi).toContainText(STALE_YI.title)
    await commitReverse(j, 'undo', j.unitJia, { v: j.base.v + 4, p: [], f: [[j.unitJia, 'remove-node'], [j.unitYi, 'remove-node']] })
    await expect(j.cardJia).toBeVisible()
    await expect(j.cardJia).toContainText(STALE_JIA.title)
    expect(await j.cardJia.getAttribute('data-node-id')).toBe(j.jiaId)
    expect(await j.cardYi.getAttribute('data-node-id')).toBe(j.yiId)
    const after = await dbWitness(j.userData, ids)
    expect(after.events).toEqual(repaired.events)
    expectRestoredRow(after.nodes.find((r) => r.id === j.jiaId), j.originalJia)
    expectRestoredRow(after.nodes.find((r) => r.id === j.yiId), j.originalYi)
  } else {
    expect(await liveDbScript(j.userData, 'run', 'UPDATE lineage_nodes SET title = ? WHERE id = ?', [STALE_JIA.title, j.jiaId])).toMatchObject({ changes: 1 })
    await commitReverse(j, 'redo', j.unitJia, { v: j.base.v + 5, p: [[j.unitJia, 'remove-node']], f: [[j.unitYi, 'remove-node']] })
    await expect(j.cardJia).toHaveCount(0)
    await expect(j.cardYi).toBeVisible()
    let after = await dbWitness(j.userData, ids)
    expect(after.nodes.map((r) => r.id)).toEqual([j.yiId])
    expect(after.events.filter((e) => e.id === j.jiaId)).toHaveLength(2)
    expect(after.events.filter((e) => e.id === j.yiId)).toHaveLength(1)
    await commitReverse(j, 'redo', j.unitYi, { v: j.base.v + 6, p: [[j.unitJia, 'remove-node'], [j.unitYi, 'remove-node']], f: [] })
    await expect(j.cardYi).toHaveCount(0)
    after = await dbWitness(j.userData, ids)
    expect(after.nodes).toEqual([])
    expect(after.events.filter((e) => e.id === j.jiaId)).toHaveLength(2)
    expect(after.events.filter((e) => e.id === j.yiId)).toHaveLength(2)
  }
  await expectAccountedTrace(j)
}

export async function expectAccountedTrace(j: StaleJourney): Promise<void> {
  const trace = await topicGateTrace(j.app)
  const receives = trace.filter((e) => e.ch === 'submit' && e.where === 'receive')
  expect(receives.map((e) => ({ op: e.op, id: e.id })), '所有真实提交逐笔列账，无自动重试').toEqual(j.commands)
  expect(trace.filter((e) => e.ch.startsWith('lineage/')), '旧 IPC 零到达').toEqual([])
}

function hitSelf(loc: Locator): Promise<boolean> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return at !== null && (at === el || el.contains(at))
  })
}

export async function expectHistoryAlertPresented(j: StaleJourney): Promise<void> {
  const label = j.direction === 'undo' ? '撤销' : '重做'
  const alert = j.win.getByTestId('lineage-save-error')
  const text = j.win.locator('.lg-save-error-text')
  await expect(alert).toBeVisible()
  await expect(alert).toBeInViewport()
  await expect(text).toBeInViewport()
  await expect(text).toHaveText(`${label}失败：conditional-write-conflict。历史栈未变化，重按${label}即可重试。`)
  await expect(text).not.toContainText('保存失败')
  await expect(j.win.getByTestId('lineage-save-retry')).toHaveCount(0)
  await expect(j.win.getByTestId('lineage-stale-drop')).toHaveCount(0)
  await expect(j.win.getByRole('dialog')).toHaveCount(0)
  const button = j.win.getByTestId(j.direction === 'undo' ? 'lineage-undo' : 'lineage-redo')
  await expect(button).toBeVisible()
  await expect(button).toBeEnabled()
  await expect(button).toBeInViewport()
  expect(await hitSelf(button), '可重按方向按钮中心命中自身').toBe(true)
  const geo = await j.win.evaluate(() => {
    const a = document.querySelector('.lg-save-error')
    const tx = document.querySelector('.lg-save-error-text')
    const shell = document.querySelector('.lg-toolbar-shell')
    const scroll = document.querySelector('.lg-toolbar-scroll')
    const track = document.querySelector('.lg-toolbar')
    if (a === null || tx === null || shell === null || scroll === null || track === null) return null
    const ar = a.getBoundingClientRect(); const tr = tx.getBoundingClientRect(); const sr = shell.getBoundingClientRect(); const tb = track.getBoundingClientRect()
    return { inScroll: scroll.contains(a), inShell: shell.contains(a), alertRight: ar.right, shellRight: sr.right,
      textInside: tr.left >= ar.left - 0.5 && tr.right <= ar.right + 0.5 && tr.top >= ar.top - 0.5 && tr.bottom <= ar.bottom + 0.5,
      trackTop: tb.y, trackHeight: tb.height }
  })
  expect(geo).not.toBeNull()
  expect(geo!.inScroll).toBe(false)
  expect(geo!.inShell).toBe(true)
  expect(geo!.textInside, '真实错误文字未被告警区裁切').toBe(true)
  expect(geo!.alertRight).toBeLessThanOrEqual(geo!.shellRight + 0.5)
  expect(Math.abs(geo!.trackTop - j.trackBefore.top)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(geo!.trackHeight - j.trackBefore.height)).toBeLessThanOrEqual(0.5)
}

export async function switchMode(win: Page, button: 'lineage-mode-browse' | 'lineage-mode-focus'): Promise<void> {
  await win.getByTestId(button).click()
  await expect(win.getByTestId(button)).toHaveAttribute('aria-pressed', 'true')
}
