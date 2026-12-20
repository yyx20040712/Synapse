/**
 * [Task 4-C / V10] 退出与重启观测助手（tests-only；零产品面改动，不增 IPC/preload/renderer global）。
 * 旧脉络图恢复副本退役后，「连续输入、停笔、正常退出、失败后取消退出、异常退出重启」的取证面。
 * 受控 profile、受护树守卫、真实退出等待取自 lineage-disk-fixture（B 冻结接口）：本件不复制
 * 读写器、不清任何锁或文件；库回读、固定 SQL 触发器与库内写观测在 lineage-quit-restart-db；
 * 写观测门一律复用既有件（topic-submit-gate／lineage-pf1-reload／lineage-note-write-gate）。
 *
 * 记录面：主进程把下列事实逐行追加到当例输出目录的 taps 文件（一行一 JSON）——进程被硬终止
 * 后测试侧仍可读，时点即事件发生时点：
 * - 旧域四通道 recovery/peek|save|read|release：进入编辑器之前装观测。旧 handler 在场时逐一
 *   记录并原样委托（不改旧产品行为），缺席即未注册（新版期望）。不以旧 IPC 返回失败充当停写证据。
 * - topic-history/submit：到达、真实终态或抛错（请求号、笔记 id、正文取自真实载荷）。
 * - 退出握手：主窗口 close/closed、quit-flush 与 quit-flush-abort 发帧、脏态推送、回执。这三个
 *   目标入口（两帧与回执）明确核实证据：请求号须为非空字符串，回执的仍脏值须为布尔。缺证不
 *   伪造记录（不出 quit-* 行，另记 evidence-missing 行），也不拦发送、不改委托；依赖这些记录的
 *   断言随之失败，收尾再核全程无缺证行（expectNoMissingEvidence）。
 * 所有包装只记不改（请求与回执原样透传）。时点边界：观测经首窗后的 app.evaluate 安装，不称
 * 启动前监测；启动前后的受护树变化由先于启动订阅的目录监测承载，库内写由库回读与审计承载。
 *
 * 退出与终止纪律：正常退出一律经 closeNormally 取真实退出事实；取消腿只发 main 侧关窗、以
 * 同号中止帧与窗口计数为证；硬终止只针对本例会话缓存的子进程（发信号前核对其仍活且与登记进程号
 * 一致，先绑 exit 监听再发信号，等到真实 exit 且 Linux 上退出信号为 SIGKILL），不清 Singleton*、
 * 不按名批杀——锁阻复启由 reopenSameProfile 有界清理后原样停报。
 */
import type { ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { DIALOG_CONSUMED_FILE } from '../../../src/main/native-dialog-policy.js'
import { EVENT_CHANNELS } from '../../../src/shared/ipc/api-surface'
import { IDLE_FLUSH_MS, QUIT_FLUSH_TIMEOUT_MS } from '../../../src/shared/constants'
import { readViolations, scheduleQuitScript, stubDialogsViaEvaluate } from '../../utils/controlled-dialog'
import { launch } from '../e2e-env'
import { expectPf1NoLegacy } from './lineage-pf1-reload'
import { beginKillEvidence } from './lineage-kill-evidence'
import { topicGateTrace, type TopicGateEvent } from './topic-submit-gate'
import {
  BUSINESS_PAPER, BUSINESS_TAGS, PROBE_BUSINESS_CHANNELS, RETIRED_CHANNELS, delay, expectedCleanExit, openProfile,
  seedBusinessFixture, type ExitFact, type GuardedProfile, type ProfileSession
} from './lineage-disk-fixture'

const LINUX = process.platform === 'linux'

// ── 记录面 ──

export interface SubmitTap {
  at: number
  kind: 'submit'
  phase: 'receive' | 'result' | 'error'
  op: string
  requestId?: number
  noteId?: string
  content?: string
  status?: string
}
export type QuitTap =
  | SubmitTap
  | { at: number; kind: 'legacy'; phase: 'receive' | 'return'; ch: string }
  | { at: number; kind: 'quit-dirty'; dirty: boolean; pending: boolean }
  | { at: number; kind: 'quit-report'; requestId: string; stillDirty: boolean }
  | { at: number; kind: 'quit-frame'; requestId: string }
  | { at: number; kind: 'quit-abort'; requestId: string }
  | { at: number; kind: 'window-close' }
  | { at: number; kind: 'window-closed' }
  /** 退出握手目标入口缺证（请求号不是非空字符串，或回执的仍脏值不是布尔）：该次不出对应的 quit-* 行 */
  | { at: number; kind: 'evidence-missing'; entry: 'quit-frame' | 'quit-abort' | 'quit-report' }
  | { at: number; kind: 'mark'; stage: string; data?: unknown }

export interface TapLog {
  /** 第 n 次启动的记录文件（n=本例启动序号；落在当例输出目录） */
  file(n: number): string
  /** 测试侧阶段标记入档（主进程记录同文件同格式） */
  mark(n: number, stage: string, data?: unknown): void
  read(n: number): QuitTap[]
}

/** 当例记录面：每次启动一份文件，硬终止前后分档 */
export function tapLog(): TapLog {
  const file = (n: number): string => test.info().outputPath(`t4c-taps-${n}.jsonl`)
  const append = (n: number, row: Record<string, unknown>): void => {
    appendFileSync(file(n), `${JSON.stringify({ at: Date.now(), ...row })}\n`, 'utf8')
  }
  return {
    file,
    mark: (n, stage, data) => append(n, { kind: 'mark', stage, ...(data === undefined ? {} : { data }) }),
    read: (n) => {
      const path = file(n)
      return existsSync(path)
        ? readFileSync(path, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as QuitTap)
        : []
    }
  }
}

export function tapsOf<K extends QuitTap['kind']>(taps: readonly QuitTap[], kind: K): Array<Extract<QuitTap, { kind: K }>> {
  return taps.filter((t): t is Extract<QuitTap, { kind: K }> => t.kind === kind)
}
/** 旧域通道到达序列（旧版真实编辑后含 recovery/save；新版恒空） */
export const legacyCalls = (taps: readonly QuitTap[]): string[] =>
  tapsOf(taps, 'legacy').filter((t) => t.phase === 'receive').map((t) => t.ch)
/** 笔记写（add/edit/remove）的到达、终态或抛错记录，保持原对象以便与全量记录比先后 */
export const noteWrites = (taps: readonly QuitTap[], phase: SubmitTap['phase']): SubmitTap[] =>
  tapsOf(taps, 'submit').filter((t) => t.phase === phase && t.op.startsWith('floating-note-'))
/** 某阶段标记之后的记录；标记缺席即抛错（防恒真） */
export function afterMark(taps: readonly QuitTap[], stage: string): QuitTap[] {
  const at = taps.findIndex((t) => t.kind === 'mark' && t.stage === stage)
  if (at < 0) throw new Error(`记录中找不到阶段标记：${stage}`)
  return taps.slice(at + 1)
}
/** 记录内位次（文件行序=发生序；对象缺席=-1） */
export const rankOf = (taps: readonly QuitTap[], t: QuitTap | undefined): number => (t === undefined ? -1 : taps.indexOf(t))
/** 位次全部在场且严格递增 */
export const inOrder = (ranks: readonly number[]): boolean => ranks.every((v, i) => v >= 0 && (i === 0 || v > (ranks[i - 1] ?? -1)))
/** 收尾核证：各次启动的记录里没有缺证行。缺证处已不出 quit-* 行、依赖记录的断言已随之失败；此处兜住只做负断言的格 */
export function expectNoMissingEvidence(log: TapLog, launches: number): void {
  for (let n = 1; n <= launches; n += 1) expect(tapsOf(log.read(n), 'evidence-missing'), `第 ${n} 次启动的记录无缺证行`).toEqual([])
}

// ── 主进程观测器 ──

type MainHandler = (event: unknown, raw: unknown) => Promise<unknown>
type IpcMain = { _invokeHandlers: Map<string, MainHandler>; removeHandler(channel: string): void; handle(channel: string, handler: MainHandler): void }
type SubmitRequest = { requestId?: unknown; unit?: { command?: unknown; forward?: { noteId?: unknown; content?: unknown } } }
type IpcResult = { ok?: boolean; data?: Record<string, unknown>; error?: Record<string, unknown> }

/**
 * 装观测（进入编辑器之前；装在写观测门之外层——门先装、本件后装）。
 * 返回=安装时已有产品 handler 的旧域通道（旧版四项全在；新版期望空）。
 */
export async function installQuitObserver(app: ElectronApplication, tapFile: string): Promise<string[]> {
  return app.evaluate(({ ipcMain, BrowserWindow }, setup) => {
    const { appendFileSync } = process.getBuiltinModule('node:fs')
    const tap = (row: Record<string, unknown>): void => { appendFileSync(setup.tapFile, `${JSON.stringify({ at: Date.now(), ...row })}\n`, 'utf8') }
    const typed = ipcMain as unknown as IpcMain
    const win = BrowserWindow.getAllWindows()[0]
    if (win === undefined) throw new Error('T4C 观测器安装时主窗口不在场')
    const replace = (channel: string, wrap: (original: MainHandler) => MainHandler): void => {
      const original = typed._invokeHandlers.get(channel)
      if (original === undefined) throw new Error(`T4C 未找到 ${channel} handler`)
      typed.removeHandler(channel)
      typed.handle(channel, wrap(original))
    }
    // ① 窗口生命周期与退出发帧（webContents.send 透传计数）
    const wc = win.webContents as unknown as { send?: (channel: string, ...args: unknown[]) => void }
    const send = wc.send
    if (send === undefined) throw new Error('webContents.send 不在场')
    wc.send = function (this: unknown, channel: string, ...args: unknown[]): void {
      // 只在两帧入口核实请求号（非空字符串）：缺证不出 quit-* 行、另记缺证行；发送照旧
      if (channel === setup.quitFlush || channel === setup.quitAbort) {
        const entry = channel === setup.quitFlush ? 'quit-frame' : 'quit-abort'
        const requestId = (args[0] as { requestId?: unknown } | undefined)?.requestId
        if (typeof requestId === 'string' && requestId !== '') tap({ kind: entry, requestId })
        else tap({ kind: 'evidence-missing', entry })
      }
      send.call(this, channel, ...args)
    }
    win.prependListener('close', () => tap({ kind: 'window-close' }))
    win.on('closed', () => tap({ kind: 'window-closed' }))
    // ② 旧域四通道：handler 在场才包（记录并委托）；缺席不注册
    const registered: string[] = []
    for (const ch of setup.legacy) {
      if (typed._invokeHandlers.has(ch)) registered.push(ch)
      else continue
      replace(ch, (inner) => async (event, raw) => {
        tap({ kind: 'legacy', phase: 'receive', ch })
        const out = await inner(event, raw)
        tap({ kind: 'legacy', phase: 'return', ch })
        return out
      })
    }
    // ③ 透传包装：提交、脏态推送、退出回执
    const submitSee = (raw: unknown): Record<string, unknown> => {
      const envelope = (raw ?? {}) as { request?: SubmitRequest }
      const req = envelope.request ?? ((raw ?? {}) as SubmitRequest)
      const forward = req.unit?.forward
      return {
        kind: 'submit', phase: 'receive', op: String(req.unit?.command ?? ''),
        ...(typeof req.requestId === 'number' ? { requestId: req.requestId } : {}),
        ...(typeof forward?.noteId === 'string' ? { noteId: forward.noteId } : {}),
        ...(typeof forward?.content === 'string' ? { content: forward.content } : {})
      }
    }
    const passthrough = (channel: string, see: (raw: unknown) => Record<string, unknown>, told?: (out: unknown, raw: unknown) => Record<string, unknown>): void => {
      replace(channel, (inner) => async (event, raw) => {
        const seen = see(raw)
        tap(seen)
        const out = await inner(event, raw).catch((error: unknown) => {
          tap({ ...seen, phase: 'error', status: String(error) })
          throw error
        })
        if (told !== undefined) tap(told(out, raw))
        return out
      })
    }
    passthrough('topic-history/submit', submitSee, (out, raw) => {
      const result = out as IpcResult
      const detail = result.ok === true ? result.data : result.error
      return { ...submitSee(raw), phase: 'result', status: String(detail?.status ?? detail?.code ?? '') }
    })
    passthrough('system/set-quit-dirty', (raw) => {
      const body = (raw ?? {}) as { dirty?: unknown; lineagePending?: unknown }
      return { kind: 'quit-dirty', dirty: body.dirty === true, pending: body.lineagePending === true }
    })
    passthrough('system/report-quit-flush', (raw) => {
      const body = (raw ?? {}) as { requestId?: unknown; stillDirty?: unknown }
      // 回执入口核实：请求号为非空字符串、仍脏值为布尔；缺证不出回执行（不记成 clean），委托照旧
      if (typeof body.requestId !== 'string' || body.requestId === '' || typeof body.stillDirty !== 'boolean') {
        return { kind: 'evidence-missing', entry: 'quit-report' }
      }
      return { kind: 'quit-report', requestId: body.requestId, stillDirty: body.stillDirty }
    })
    return registered
  }, { tapFile, legacy: [...RETIRED_CHANNELS], quitFlush: EVENT_CHANNELS.quitFlush, quitAbort: EVENT_CHANNELS.quitFlushAbort })
}

// ── 写观测门读面 ──

/** 写观测门里 op 的全部真实终态 */
export async function submitResults(app: ElectronApplication, op: string): Promise<TopicGateEvent[]> {
  return (await topicGateTrace(app)).filter((e) => e.ch === 'submit' && e.where === 'result' && e.op === op)
}

/** 自 from 之后 op 的真实终态恰一笔且为 failed（触发器中止→failed/rolled-back） */
export async function awaitForwardFailed(app: ElectronApplication, from: number, op: string): Promise<TopicGateEvent> {
  const failed = async (): Promise<TopicGateEvent[]> => (await submitResults(app, op)).filter((e) => e.n > from && e.status === 'failed')
  await expect.poll(async () => (await failed()).length, { timeout: 12_000, message: `${op} 真实终态 failed 恰一笔` }).toBe(1)
  return (await failed())[0] as TopicGateEvent
}

// ── 界面步 ──

export const noteText = (win: Page, id: string): Locator => win.locator(`.tl-note[data-note-id="${id}"] .tl-note-text`)
export const noteEditor = (win: Page, id: string): Locator => win.locator(`.tl-note[data-note-id="${id}"] .tl-note-input`)
const card = (win: Page, text: string): Locator => win.locator('.tl-card[data-node-id]').filter({ hasText: text })
const contentBox = async (win: Page): Promise<{ width: number; height: number }> => {
  const box = await win.locator('.tl-content').boundingBox()
  if (box === null) throw new Error('内容层不可见')
  return box
}

/** 首窗就绪（应用壳已挂载） */
export async function ready(win: Page): Promise<void> {
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
}
/** 进脉络视图，切 edit 模式＋select 工具（笔记交互门） */
export async function openLineageEdit(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(card(win, BUSINESS_PAPER.title)).toBeVisible({ timeout: 10_000 })
  await win.getByTestId('lineage-mode-edit').click()
  await win.getByTestId('lineage-tool-select').click()
}
/** 锚卡与卡标签真文本在场 */
export async function expectAnchorVisible(win: Page): Promise<void> {
  for (const text of [BUSINESS_PAPER.title, ...BUSINESS_TAGS]) await expect(card(win, text)).toBeVisible()
}
/** 右键空白新建悬浮笔记（空行），返回笔记 id */
export async function createEmptyNote(win: Page): Promise<string> {
  const box = await contentBox(win)
  await win.locator('.tl-content').click({ button: 'right', position: { x: box.width - 60, y: box.height - 60 } })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  const note = win.locator('.tl-note')
  await expect(note, '新建恰一行').toHaveCount(1, { timeout: 10_000 })
  const id = await note.getAttribute('data-note-id')
  if (id === null || id === '') throw new Error('新建笔记行没有 data-note-id')
  return id
}
/** 在已打开的编辑器内连续键入（缺省逐键 40ms：每键重排 idle，整段只在停笔后提交一次） */
export async function typeInEditor(win: Page, id: string, text: string, perKeyMs = 40): Promise<void> {
  await noteEditor(win, id).click()
  await win.keyboard.type(text, { delay: perKeyMs })
  await expect(noteEditor(win, id), '编辑器值').toHaveValue(text)
}
/** 点空白：编辑器真实 blur 收口（不硬睡——后续一律等库与记录里的真实事实） */
export async function blurByBlankClick(win: Page): Promise<void> {
  await win.locator('.tl-content').click({ position: { x: 40, y: 40 } })
}
/** 真实重挂脉络页：切到文献库再切回并重开编辑门 */
export async function remountLineage(win: Page): Promise<void> {
  await win.getByRole('button', { name: '文献库' }).click()
  await openLineageEdit(win)
}
/** 笔记右键菜单「删除笔记」（正式删除，经课题链） */
export async function deleteNote(win: Page, id: string): Promise<void> {
  const note = win.locator(`.tl-note[data-note-id="${id}"]`)
  await note.scrollIntoViewIfNeeded()
  await expect(note).toBeVisible({ timeout: 5_000 })
  await note.click({ button: 'right' })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await menu.getByRole('menuitem', { name: '删除笔记' }).click()
}
/** 写失败后的留驻态：告警在场、重试钮为指定实字、失败稿只读可见（无编辑器） */
export async function expectFailedDraft(win: Page, id: string, text: string, retryLabel: string): Promise<void> {
  await expect(win.getByTestId('lineage-save-error'), '写失败告警在场').toContainText(retryLabel === '重试原操作' ? '保存结果待确认：' : '保存失败：')
  await expect(win.getByTestId('lineage-save-retry')).toHaveText(retryLabel)
  await expect(noteEditor(win, id), '失败稿只读：无编辑器').toHaveCount(0)
  await expect(noteText(win, id), '失败稿留驻可见').toHaveText(text)
}

// ── profile、退出与终止 ──

export type Launcher = (userData: string) => Promise<ElectronApplication>
/** 失败路径启动器：覆盖启动器缺省的 auto 档——脏态确认严格走受控 FIFO（Linux）／evaluate 窄桩（Windows） */
export const askingLaunch: Launcher = (userData) => launch(userData, { SYNAPSE_E2E_QUIT_AUTOCONFIRM: '0' })

/** B 配方：空 profile 首启并真实退出之后才写业务种子（直写根库）；此后的每次启动都是同库 */
export async function primeProfile(profile: string, launchProfile: Launcher = launch): Promise<void> {
  const first = await openProfile(profile, launchProfile)
  try {
    await ready(first.win)
    expect(await first.closeNormally(), '空库首启干净退出').toEqual(expectedCleanExit())
  } finally {
    await first.closeForCleanup()
  }
  await seedBusinessFixture(profile)
}

/** 经 count 次受控 quit 确认后的退出期望（Linux 的 message 计数=确认次数；原生委托恒 0） */
export function expectedExitAfterQuitConfirms(count: number): ExitFact {
  return {
    ...expectedCleanExit(),
    nativeCalls: LINUX ? { open: 0, save: 0, message: count, errorBox: 0, nativeDelegated: 0 } : null
  }
}

/** 旧域注册面（首窗后最早可观测）：安装时零 handler、main 注册表与 window.api 零暴露；业务通道在场证明读到真实注册表 */
export async function expectLegacyUnregistered(session: ProfileSession, registeredAtInstall: readonly string[]): Promise<void> {
  expect(registeredAtInstall, '进编辑器前旧域四通道均无产品 handler').toEqual([])
  const channels = await session.channels()
  expect(PROBE_BUSINESS_CHANNELS.filter((c) => !channels.includes(c)), '业务通道在注册表（读面存活正控）').toEqual([])
  expect(channels.filter((c) => RETIRED_CHANNELS.includes(c)), 'main 注册表不含旧域').toEqual([])
  expect(await session.win.evaluate(() => Object.prototype.hasOwnProperty.call(window.api, 'recovery')), 'window.api 零暴露旧域').toBe(false)
}

/** 受护根零事件、恢复根缺席、清单同基线；同一监测面见到应用自身文件活动（存活正控） */
export async function expectGuardUntouched(guard: GuardedProfile, stage: string): Promise<void> {
  const watch = await guard.readWatch()
  expect(watch.errors, `${stage}：目录监测器零错误`).toBe(0)
  expect(watch.protectedCount, `${stage}：受护根零创建/变更事件`).toBe(0)
  expect(watch.total - watch.protectedCount, `${stage}：同一监测面见到应用自身文件活动（存活正控）`).toBeGreaterThan(0)
  expect(guard.inspect(), `${stage}：恢复根缺席且清单同基线`).toEqual({ present: false, entryCount: guard.baseline.entryCount, diff: [], twin: null })
}

async function requestClose(app: ElectronApplication): Promise<void> {
  await app.evaluate((electronMod) => {
    const windows = (electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ close(): void }> } }).BrowserWindow.getAllWindows()
    windows[0]?.close()
  }).catch(() => undefined)
}
/** 存活窗口数（-1=主进程已退出） */
export async function aliveWindows(app: ElectronApplication): Promise<number> {
  return app
    .evaluate((electronMod) =>
      (electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ isDestroyed(): boolean }> } })
        .BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length
    )
    .catch(() => -1)
}
/** 脏态关窗的应答安排（两态握手原约定）：Linux=受控 attempt 的 FIFO；Windows=evaluate 窄桩 */
export async function arrangeQuit(session: ProfileSession, response: 0 | 1): Promise<void> {
  if (process.platform === 'win32') await stubDialogsViaEvaluate(session.app, { messageResponse: response })
  else if (session.identity !== null) scheduleQuitScript(session.identity.attemptDir, [response])
  else throw new Error('非 win32 平台没有受控 attempt——不能安排 quit 应答')
}
function readConsumed(session: ProfileSession): Array<{ kind: string; response: number; at: string }> {
  if (session.identity === null) return []
  const file = join(session.identity.attemptDir, DIALOG_CONSUMED_FILE)
  return existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as { kind: string; response: number; at: string })
    : []
}
/** Linux 受控对话框收账（进程退出后读终局证据）：无违规、消费序列=逐笔安排。其他平台无此证据面 */
export async function expectDialogAccounting(session: ProfileSession, expected: ReadonlyArray<readonly [string, number]>): Promise<void> {
  if (!LINUX || session.identity === null) return
  expect(readViolations(session.identity.attemptDir) ?? [], '无受控对话框违规').toEqual([])
  expect(readConsumed(session).map((c) => [c.kind, c.response] as const), '受控对话框逐笔消费').toEqual(expected)
}

/**
 * 脏态关窗→取消：当前帧 dirty 回执在确认之前，确认后发同号中止帧，窗口留存且仍可操作。
 * 返回该帧请求号；调用面据日志序号取该腿新增记录。
 */
export async function cancelDirtyClose(session: ProfileSession, log: TapLog, n: number): Promise<string> {
  const from = log.read(n).length
  await arrangeQuit(session, 1)
  await requestClose(session.app)
  const aborted = async (): Promise<number> => tapsOf(log.read(n).slice(from), 'quit-abort').length
  await expect.poll(aborted, { timeout: QUIT_FLUSH_TIMEOUT_MS + 5_000, message: '取消后同号中止帧到达' }).toBe(1)
  const leg = log.read(n).slice(from)
  const [close] = tapsOf(leg, 'window-close')
  const [frame] = tapsOf(leg, 'quit-frame')
  const [report] = tapsOf(leg, 'quit-report')
  const [abort] = tapsOf(leg, 'quit-abort')
  expect(inOrder([close, frame, report, abort].map((t) => rankOf(leg, t))), '时序：关窗→退出帧→dirty 回执→同号中止').toBe(true)
  expect([report?.requestId, report?.stillDirty, abort?.requestId], '当前帧 dirty 回执；取消发同号中止').toEqual([frame?.requestId, true, frame?.requestId])
  expect(tapsOf(leg, 'window-closed'), '取消后窗口留存').toEqual([])
  expect(await aliveWindows(session.app)).toBe(1)
  if (LINUX) {
    const consumed = readConsumed(session)
    expect(consumed.map((c) => [c.kind, c.response] as const), '受控对话框：取消').toEqual([['quit', 1]])
    expect(Date.parse(consumed[0]?.at ?? '') >= (report?.at ?? Infinity), '确认在 dirty 回执之后').toBe(true)
  }
  return frame?.requestId ?? ''
}

/** 进程号存活探测（signal 0）：ESRCH=已不存在；其余错误（如 EPERM）按仍存活处理 */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}
interface ExitEvent { code: number | null; signal: string | null }
/** 有界等一次真实 exit：exit 先到、到点或调用方取消，都清计时器并卸下监听——不留悬挂的计时器与监听 */
function watchExit(proc: ChildProcess, boundMs: number): { exited: Promise<ExitEvent | null>; cancel(): void } {
  let resolveWatch: (fact: ExitEvent | null) => void = () => undefined
  const exited = new Promise<ExitEvent | null>((resolve) => { resolveWatch = resolve })
  // settle 只会在下面两个常量初始化之后被调用（计时器回调、exit 回调、调用方 cancel）
  const settle = (fact: ExitEvent | null): void => {
    clearTimeout(timer)
    proc.removeListener('exit', onExit)
    resolveWatch(fact)
  }
  const timer = setTimeout(() => settle(null), boundMs)
  const onExit = (code: number | null, signal: NodeJS.Signals | null): void => settle({ code, signal })
  proc.once('exit', onExit)
  return { exited, cancel: () => settle(null) }
}
export interface KillFact { pid: number; code: number | null; signal: string | null }
/**
 * 硬终止本例专属受控进程。发信号前逐项核对：会话缓存的子进程对象取得到、尚未退出（exitCode 与
 * signalCode 均空）、其进程号与启动时登记的一致且仍存活。先绑一次性 exit 监听再发 SIGKILL，以
 * kill 返回成功为准（发不出去即收束等待并报错）；等到真实 exit 后，Linux 上退出信号必须是
 * SIGKILL——发信号前已自行退出的进程不算强退。随后核该进程号已不存在（库的唯一写者已亡）。
 * 不清任何锁文件、不按名批杀。
 */
export async function killOwnedProcess(session: ProfileSession, boundMs = 10_000): Promise<KillFact> {
  let proc: ChildProcess
  try {
    proc = session.app.process()
  } catch (error) {
    throw new Error(`取本例子进程句柄失败（进程可能已先行退出，不作强退）：${String(error)}`)
  }
  const pid = proc.pid
  if (pid === undefined || pid !== session.pid) throw new Error('受控登记进程号与真实子进程不一致——不对该进程发信号')
  expect([proc.exitCode, proc.signalCode], '发信号前本例进程尚未退出').toEqual([null, null])
  expect(isAlive(pid), '发信号前本例进程号仍存活').toBe(true)
  const record = LINUX ? beginKillEvidence(test.info(), session.identity, pid) : null
  const watch = watchExit(proc, boundMs)
  const sent = proc.kill('SIGKILL')
  record?.({ phase: 'sent', sent })
  if (!sent) watch.cancel()
  expect(sent, 'SIGKILL 已发往本例进程').toBe(true)
  const fact = await watch.exited
  record?.({ phase: 'exit', exit: fact })
  expect(fact, `SIGKILL 后 ${boundMs}ms 内未见真实子进程 exit 事件`).not.toBeNull()
  if (LINUX) expect(fact?.signal, 'Linux 实际退出信号=SIGKILL（不是提前的正常退出）').toBe('SIGKILL')
  expect(isAlive(pid), '退出后进程号已不存在（无幸存写者）').toBe(false)
  return { pid, code: fact?.code ?? null, signal: fact?.signal ?? null }
}

/**
 * 同一受控 userData 的新 attempt 启动（正常退出后的再开与硬终止后的重启同径）。
 * 启动受阻即原样停报（不清锁、不重试）；新进程已打开而身份核对不过时，先有界清理该子进程再抛错，
 * 不漏回收本例子进程。
 */
export async function reopenSameProfile(profile: string, previous: ProfileSession, launchProfile?: Launcher): Promise<ProfileSession> {
  let session: ProfileSession
  try {
    session = await openProfile(profile, launchProfile)
  } catch (error) {
    throw new Error(`同 profile 重开受阻（不清 Singleton*、不重试，停报主控）：${String(error)}`)
  }
  try {
    if (previous.identity !== null && session.identity !== null) {
      expect(session.identity.userDataDir, '再开=同一受控 userData').toBe(previous.identity.userDataDir)
      expect(session.identity.attemptId, '再开=新 attempt').not.toBe(previous.identity.attemptId)
    }
  } catch (error) {
    await session.closeForCleanup()
    throw error
  }
  return session
}

/** 首窗后一个完整 idle 周期＋真实重挂：零写请求、零旧域调用、零旧通道到达（重启不重放） */
export const IDLE_OBSERVE_MS = IDLE_FLUSH_MS + 500
export async function expectQuietRestart(log: TapLog, n: number, again: ProfileSession): Promise<void> {
  // 观察窗只承载「一个完整 idle 周期内无事」的负断言，不以睡眠抢任何时序
  await delay(IDLE_OBSERVE_MS)
  await remountLineage(again.win)
  expect(tapsOf(log.read(n), 'submit'), '重启后一个完整 idle 周期与重挂内零写请求').toEqual([])
  expect(legacyCalls(log.read(n)), '重启后旧域零调用').toEqual([])
  await expectPf1NoLegacy(again.app)
}
