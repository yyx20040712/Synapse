/** [W12-E3 02c #70/#71] 仅限 workspaces 旅程的 PF2 助手。N 在内层拦原 edit，
 * J 在外层记录 receive/delegate；传输失败无 result。解除时先卸 J、再卸 N，随后在
 * 原 handler 上重装 J。未知结果只允许显式单飞重试同号、同单元、同载荷原件。 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { liveDbScript } from '../e2e-env'
import { finalizeTopicS } from './lineage-finalize-s'
import { installNoteWriteGate, readNoteGateFailCount, uninstallNoteWriteGate } from './lineage-note-write-gate'
import {
  DEFAULT_LEGACY_CHANNELS,
  installTopicGate,
  topicGateSnapshot,
  topicGateTrace,
  uninstallTopicGate,
  type TopicGateEvent,
  type TopicGateSides
} from './topic-submit-gate'
const LEGACY = [...DEFAULT_LEGACY_CHANNELS, 'lineage/remove-floating-note']
type Where = TopicGateEvent['where']

export interface WorkspaceFailedNote {
  app: ElectronApplication
  win: Page
  userData: string
  id: string
  folderId: string
  text: string
  message: string
  add: TopicGateEvent
  edit: TopicGateEvent
  position: { left: string; top: string }
  failures: number
  beforeRelease?: TopicGateEvent[]
  retry?: TopicGateEvent
  beforeS?: TopicGateSides
}

function submits(trace: TopicGateEvent[], op: string, where: Where): TopicGateEvent[] {
  return trace.filter((e) => e.ch === 'submit' && e.op === op && e.where === where)
}

function only(trace: TopicGateEvent[], op: string, where: Where): TopicGateEvent {
  const hits = submits(trace, op, where)
  expect(hits, `${op} ${where} 恰一笔`).toHaveLength(1)
  return hits[0]!
}

function expectSameIntent(actual: TopicGateEvent, original: TopicGateEvent): void {
  for (const key of ['gen', 'id', 'unit', 'origin', 'expected', 'expectedUnit'] as const) {
    expect(actual[key], `原请求 ${key} 不变`).toBe(original[key])
  }
  expect(actual.fwd, '原 forward 完整载荷不变').toEqual(original.fwd)
}

function expectNoLegacy(trace: TopicGateEvent[]): void {
  expect(trace.filter((e) => e.where === 'receive' && LEGACY.includes(e.ch)), '旧 upsert/remove/history 通道零到达').toEqual([])
}

export async function installWorkspaceNoteRetryGate(app: ElectronApplication, message: string): Promise<void> {
  await installNoteWriteGate(app, { mode: 'fail-each', op: 'floating-note-edit', message })
  await installTopicGate(app, { legacyChannels: LEGACY })
}

/** add 已真实成功后才输入；第一次 edit 在委托前失败，DB 仍是已确认空行。 */
export async function createFailedWorkspaceNote(
  app: ElectronApplication,
  win: Page,
  userData: string,
  folderId: string,
  text: string,
  message: string
): Promise<WorkspaceFailedNote> {
  const content = win.locator('.tl-content')
  const box = await content.boundingBox()
  if (box === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: box.width - 60, y: box.height - 60 } })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  const note = win.locator('.tl-note').first()
  const id = await note.getAttribute('data-note-id')
  expect(id, '创建 DOM 的非空原 id').toBeTruthy()
  await expect.poll(async () => submits(await topicGateTrace(app), 'floating-note-add', 'result').length).toBe(1)
  const add = only(await topicGateTrace(app), 'floating-note-add', 'result')
  expect(add.status).toBe('committed')
  expect(add.fwd).toMatchObject({ kind: 'floating-note-add', noteId: id, folderId, content: '' })
  const textarea = note.locator('textarea')
  await expect(textarea).toHaveCount(1)
  await expect(textarea).toBeFocused()
  const position = await note.evaluate((el) => ({ left: el.style.left, top: el.style.top }))
  await textarea.fill(text)
  await content.click({ position: { x: 40, y: 40 } })
  await expect.poll(() => readNoteGateFailCount(app)).toBe(1)
  const trace = await topicGateTrace(app)
  const edit = only(trace, 'floating-note-edit', 'receive')
  expect(edit.fwd).toMatchObject({ kind: 'floating-note-edit', noteId: id, folderId, content: text, expected: { id, folderId, content: '' } })
  expect(submits(trace, 'floating-note-edit', 'delegate')).toHaveLength(1)
  expect(submits(trace, 'floating-note-edit', 'result'), 'N 抛错时 J 无 result').toEqual([])
  expect(await liveDbScript(userData, 'get', 'SELECT id, folder_id, content FROM floating_notes WHERE id = ?', [id])).toEqual({ id, folder_id: folderId, content: '' })
  const ctx = { app, win, userData, id: id as string, folderId, text, message, add, edit, position, failures: 1 }
  await expectWorkspaceNoteFailure(ctx)
  return ctx
}

export async function expectWorkspaceNoteFailure(ctx: WorkspaceFailedNote): Promise<void> {
  const note = ctx.win.locator(`.tl-note[data-note-id="${ctx.id}"]`)
  await expect(note, '失败稿恰一同 id 行').toHaveCount(1)
  await expect(note.locator('.tl-note-text'), '失败稿回页显示原正文').toBeVisible()
  await expect(note.locator('.tl-note-text')).toHaveText(ctx.text)
  await expect(note.locator('textarea'), '未知失败不开放可写框').toHaveCount(0)
  expect(await note.evaluate((el) => ({ left: el.style.left, top: el.style.top })), '失败稿保持原位置').toEqual(ctx.position)
  const error = ctx.win.getByTestId('lineage-save-error')
  await expect(error).toContainText('保存结果待确认：')
  await expect(error).toContainText(ctx.message)
  await expect(ctx.win.getByTestId('lineage-save-retry')).toBeVisible()
}

export async function expectWorkspaceNoteNoAutomaticRetry(ctx: WorkspaceFailedNote): Promise<void> {
  expect(await readNoteGateFailCount(ctx.app), '门拦/导航不自动重试').toBe(ctx.failures)
  expect(submits(await topicGateTrace(ctx.app), 'floating-note-edit', 'receive')).toHaveLength(ctx.failures)
}

/** 门未解除的另一次显式点击只增加一次原 edit 到达，不改号、不清错或 U。 */
export async function retryWorkspaceNoteWhileBlocked(ctx: WorkspaceFailedNote): Promise<void> {
  await ctx.win.getByTestId('lineage-save-retry').click()
  ctx.failures += 1
  await expect.poll(() => readNoteGateFailCount(ctx.app)).toBe(ctx.failures)
  const trace = await topicGateTrace(ctx.app)
  const receives = submits(trace, 'floating-note-edit', 'receive')
  expect(receives).toHaveLength(ctx.failures)
  expectSameIntent(receives.at(-1)!, ctx.edit)
  expect(submits(trace, 'floating-note-edit', 'delegate')).toHaveLength(ctx.failures)
  expect(submits(trace, 'floating-note-edit', 'result')).toEqual([])
  await expectWorkspaceNoteFailure(ctx)
  expect(await liveDbScript(ctx.userData, 'get', 'SELECT content FROM floating_notes WHERE id = ?', [ctx.id])).toEqual({ content: '' })
}

/** 反序解除测试门后，显式重试同号原 edit；不以 S 或新建动作代写。 */
export async function releaseAndRetryWorkspaceNote(ctx: WorkspaceFailedNote): Promise<void> {
  ctx.beforeRelease = await topicGateTrace(ctx.app)
  expectNoLegacy(ctx.beforeRelease)
  await uninstallTopicGate(ctx.app)
  await uninstallNoteWriteGate(ctx.app)
  await installTopicGate(ctx.app, { legacyChannels: LEGACY })
  await ctx.win.getByTestId('lineage-save-retry').click()
  await expect.poll(async () => submits(await topicGateTrace(ctx.app), 'floating-note-edit', 'result').length).toBe(1)
  const trace = await topicGateTrace(ctx.app)
  ctx.retry = only(trace, 'floating-note-edit', 'result')
  expect(ctx.retry.status).toBe('committed')
  expectSameIntent(ctx.retry, ctx.edit)
  expect(submits(trace, 'floating-note-edit', 'receive')).toHaveLength(1)
  expect(submits(trace, 'floating-note-add', 'receive'), '重试不重建').toEqual([])
  await expect(ctx.win.getByTestId('lineage-save-error')).toHaveCount(0)
  await expect(ctx.win.locator(`.tl-note[data-note-id="${ctx.id}"] .tl-note-text`)).toHaveText(ctx.text)
  await expect(ctx.win.locator(`.tl-note[data-note-id="${ctx.id}"] textarea`)).toHaveCount(0)
  await expect.poll(async () => liveDbScript(ctx.userData, 'all', 'SELECT id, folder_id, content FROM floating_notes', [])).toEqual([{ id: ctx.id, folder_id: ctx.folderId, content: ctx.text }])
  ctx.beforeS = await topicGateSnapshot(ctx.app)
  expect(ctx.beforeS.p, 'S 前权威顶按原 add→edit 排列').toEqual([[ctx.add.unit, 'floating-note-add'], [ctx.retry.unit, 'floating-note-edit']])
  expect(ctx.beforeS.f).toEqual([])
  expect(ctx.beforeS.v).toBe(ctx.retry.cv)
}

export async function finalizeRetriedWorkspaceNote(ctx: WorkspaceFailedNote): Promise<void> {
  if (ctx.retry === undefined || ctx.beforeS === undefined) throw new Error('重试尚未成功')
  await finalizeTopicS(ctx.win, ctx.app)
  const trace = await topicGateTrace(ctx.app)
  const done = only(trace, 'finalize-folder', 'result')
  expect(done.status).toBe('committed')
  expect(done.id, 'S 紧随原 edit 核账成功').toBe(ctx.retry.id! + 1)
  expect(done.gen).toBe(ctx.retry.gen)
  expect(done.cv).toBe(ctx.beforeS.v + 1)
  expect(submits(trace, 'floating-note-edit', 'result')).toHaveLength(1)
  expect(submits(trace, 'finalize-folder', 'result')).toHaveLength(1)
  expectNoLegacy(trace)
  expect((await topicGateSnapshot(ctx.app)).p, 'S 后清史').toEqual([])
}

export async function closeWorkspaceNoteRetryGate(app: ElectronApplication): Promise<void> {
  await uninstallTopicGate(app).catch(() => undefined)
  await uninstallNoteWriteGate(app).catch(() => undefined)
}
