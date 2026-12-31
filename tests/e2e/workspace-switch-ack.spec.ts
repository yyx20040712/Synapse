import { currentTopic, openTopicCreate, topicRow, workspaceName } from './helpers/workspace-directory'
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch } from './e2e-env'
import { seedPaperPdf } from './helpers/w8-history-fixture'
import {
  PAPER_A, TITLE_A, PDF_TEXT_A, closeScopeCase, closeTab, dirtyDot, noteBody,
  openFromLibrary, openNotesPanel, readNoteRow, tabOf
} from './helpers/reader-scope-fixture'
import { expectNoteSaved } from './helpers/save-feedback'
import { installTopicGate, topicGateTrace, waitForTopicGateEvent } from './helpers/topic-submit-gate'

// [F-FOLDERFLOW-01] 真关唯一一篇会移走历史，但不代表主进程已回收该次保存的请求号。
// 仅第一次 ACK 在传输层失去请求或回执。业务提交、关页、切换及 reload 均走正式入口。
const SAVED = '原篇保存后关闭'
const NEXT = '回到原课题后的新修改'
const BAD = '无法装配'
const CREATED = '新建课题'
const SWITCH = 'workspaces/switch'
const CREATE = 'workspaces/create'
const RETRY = '已核实保存结果，请再次选择目标课题'

type Loss = 'request' | 'reply'
type AckWorld = { attempts: number[] }

async function interceptFirstAck(app: ElectronApplication, loss: Loss): Promise<void> {
  await installTopicGate(app, { legacyChannels: [SWITCH, CREATE] })
  await app.evaluate(({ ipcMain }, mode) => {
    type Handler = (event: unknown, req: { requestId: number }) => Promise<unknown>
    const main = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
      removeHandler(channel: string): void
      handle(channel: string, handler: Handler): void
    }
    const channel = 'topic-history/acknowledge'
    const original = main._invokeHandlers.get(channel)
    if (!original) throw new Error('确认通道未装配')
    const state: AckWorld = { attempts: [] }
    ;(globalThis as unknown as { __workspaceAck: AckWorld }).__workspaceAck = state
    main.removeHandler(channel)
    main.handle(channel, async (event, req) => {
      state.attempts.push(req.requestId)
      if (state.attempts.length > 1) return original(event, req)
      if (mode === 'reply') await original(event, req)
      return { ok: false, error: { code: 'INTERNAL', message: '确认通信中断' } }
    })
  }, loss)
}

function acknowledgements(app: ElectronApplication): Promise<number[]> {
  return app.evaluate(() =>
    (globalThis as unknown as { __workspaceAck: AckWorld }).__workspaceAck.attempts.slice()
  )
}

async function countCalls(app: ElectronApplication, channel: string): Promise<number> {
  return (await topicGateTrace(app)).filter(e => e.ch === channel && e.where === 'receive').length
}

function readSession(win: Page) {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (!api) throw new Error('缺少课题历史桥')
    const r = await api.start()
    if (!r.ok) throw new Error(r.error.message)
    const s = r.data.snapshot
    if (s.status !== 'active') throw new Error('课题历史已失效')
    return {
      generation: s.generation, h: r.data.acknowledgedRequestId, version: s.version,
      past: s.past.length, future: s.future.length
    }
  })
}

async function seed(loss: Loss): Promise<string> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-workspace-ack-'))
  await bootstrapMigrations(userData)
  await seedPaperPdf(userData, PAPER_A, TITLE_A, PDF_TEXT_A)
  if (loss === 'request') {
    // 乙只有合法目录和元数据；旧库已关、选择指针已更新后才会暴露装配失败。
    const folder = join(userData, 'workspaces', 'ws-000abc01')
    await mkdir(folder, { recursive: true })
    const meta = { name: BAD, createdAt: new Date().toISOString() }
    await writeFile(join(folder, 'meta.json'), JSON.stringify(meta), { flag: 'wx' })
    await writeFile(join(folder, 'synapse.db'), 'invalid database in isolated test profile', { flag: 'wx' })
  }
  return userData
}

async function saveAndClose(app: ElectronApplication, win: Page, userData: string, loss: Loss) {
  await win.setViewportSize({ width: 1024, height: 768 })
  await expect(workspaceName(win)).toHaveText('默认课题', { timeout: 20_000 })
  await interceptFirstAck(app, loss)
  await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
  // [UX6-A/R21] 首读完成=IO 位 saved 且静默＋「笔记正文」可编辑、原文为空
  const panel = await openNotesPanel(win, '')
  await noteBody(win).fill(SAVED)
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
  await noteBody(win).press('Control+s')
  await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
  // [UX6-A/R21] 成功无文字：落定=IO 位 saved 且静默；真实写由下按篇读回
  await expectNoteSaved(panel, 10_000)
  const first = await waitForTopicGateEvent(app, 'return', 'paper-note-save')
  expect(first.id).toBe(1)
  expect(first.status).toBe('committed')
  expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(SAVED)
  await closeTab(win, TITLE_A)
  await expect(tabOf(win, TITLE_A)).toHaveCount(0)
  await expect.poll(async () => (await readSession(win)).past).toBe(0)
  const closed = await readSession(win)
  expect(closed.generation).toBe(first.gen)
  expect(closed.version).toBe(2)
  expect(closed.h).toBe(loss === 'request' ? 0 : 1)
  expect(closed.future).toBe(0)
  expect(await acknowledgements(app)).toEqual([1])
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(currentTopic(win).locator('.ws-tree-name')).toHaveText('默认课题')
  return closed.generation
}

async function expectStayed(app: ElectronApplication, win: Page, generation: string): Promise<void> {
  // 不靠短暂的“尚未切换”取绿：等补确认或 switch 先实际发生，再核提示、请求和库。
  await expect.poll(async () =>
    (await acknowledgements(app)).length === 2 || (await countCalls(app, SWITCH)) !== 0
  ).toBe(true)
  expect(await countCalls(app, SWITCH)).toBe(0)
  await expect(win.getByText(RETRY, { exact: true })).toBeVisible()
  await expect(currentTopic(win).locator('.ws-tree-name')).toHaveText('默认课题')
  expect(await acknowledgements(app)).toEqual([1, 1])
  expect(await readSession(win)).toEqual({ generation, h: 1, version: 2, past: 0, future: 0 })
  expect(await countCalls(app, 'submit')).toBe(1)
}

test('确认未送达：先留页补确认，切坏库失败后同代回选原课题不重占旧号', async () => {
  const userData = await seed('request')
  const app = await launch(userData)
  try {
    const win = await app.firstWindow()
    const generation = await saveAndClose(app, win, userData, 'request')
    const originalPage = await win.evaluate(() => performance.timeOrigin)
    const bad = topicRow(win, BAD)
    await bad.scrollIntoViewIfNeeded()
    await bad.click()
    await expectStayed(app, win, generation)
    await bad.click()
    await expect(win.getByText('发生未预期的内部错误', { exact: true })).toBeVisible()
    // 清单刷新前后都没有已核实的正文归属。只允许回选原库，旧历史不能改签给坏库。
    const source = topicRow(win, '默认课题')
    const record = win.locator('.workspace-boot .ws-tree-record')
    await expect(record).toHaveText('清单记录：默认课题（未核实）')
    await expect(source).toBeDisabled()
    await expect(win.locator('.lib-row, .lib-fn-row, .workspace-path')).toHaveCount(0)
    await expect(currentTopic(win)).toHaveCount(0)
    await win.getByRole('button', { name: '刷新课题清单' }).click()
    await expect(record).toHaveText(`清单记录：${BAD}（未核实）`)
    await expect(bad).toBeDisabled()
    await expect(source).toBeEnabled()
    await expect(win.locator('.lib-row, .lib-fn-row, .workspace-path')).toHaveCount(0)
    await expect(currentTopic(win)).toHaveCount(0)
    expect(await countCalls(app, SWITCH)).toBe(1)
    await source.scrollIntoViewIfNeeded()
    await source.click()
    await expect(win.locator('.lib-r-title', { hasText: TITLE_A })).toBeVisible({ timeout: 15_000 })
    await expect(workspaceName(win)).toHaveText('默认课题')
    expect(await win.evaluate(() => performance.timeOrigin)).toBeGreaterThan(originalPage)
    expect(await readSession(win)).toEqual({ generation, h: 1, version: 2, past: 0, future: 0 })
    expect(await countCalls(app, SWITCH)).toBe(2)
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
    const panel = await openNotesPanel(win)
    await expect(noteBody(win)).toHaveValue(SAVED)
    await noteBody(win).fill(NEXT)
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(1)
    await noteBody(win).press('Control+s')
    await expect(dirtyDot(win, TITLE_A)).toHaveCount(0)
    await expectNoteSaved(panel, 10_000)
    expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(NEXT)
    const writes = (await topicGateTrace(app)).filter(e => e.ch === 'submit' && e.where === 'result')
    expect(writes.map(e => [e.gen, e.id, e.status])).toEqual([[generation, 1, 'committed'], [generation, 2, 'committed']])
    expect(await acknowledgements(app)).toEqual([1, 1, 2])
    expect(await readSession(win)).toEqual({ generation, h: 2, version: 3, past: 1, future: 0 })
  } finally { await closeScopeCase(app) }
})

test('确认回执丢失：创建成功后补核不续切，已有课题只需手动重选一次', async () => {
  const userData = await seed('reply')
  const app = await launch(userData)
  try {
    const win = await app.firstWindow()
    const generation = await saveAndClose(app, win, userData, 'reply')
    await openTopicCreate(win)
    await win.getByLabel('新课题名称').fill(CREATED)
    const create = win.getByRole('button', { name: '创建并切换' })
    await create.scrollIntoViewIfNeeded()
    await create.click()
    await expectStayed(app, win, generation)
    await expect(win.getByLabel('新课题名称')).toHaveValue('')
    const created = topicRow(win, CREATED)
    await expect(created).toHaveCount(1)
    expect(await countCalls(app, CREATE)).toBe(1)
    expect((await readNoteRow(userData, PAPER_A))?.contentMd).toBe(SAVED)
    await created.scrollIntoViewIfNeeded()
    await created.click()
    await expect(workspaceName(win)).toHaveText(CREATED, { timeout: 15_000 })
    expect(await countCalls(app, CREATE)).toBe(1)
    expect(await countCalls(app, SWITCH)).toBe(1)
    expect(await acknowledgements(app)).toEqual([1, 1])
    const target = await readSession(win)
    expect(target.generation).not.toBe(generation)
    expect(target.h).toBe(0)
    expect(target.version).toBe(0)
  } finally { await closeScopeCase(app) }
})
