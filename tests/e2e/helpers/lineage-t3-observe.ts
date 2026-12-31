/**
 * [#29-r1] T3 主进程观测器与隔离库触发器（tests-only；零产品面改动，不增 IPC/preload/renderer global）。
 *
 * 观测面（全部原样透传——只记录，不改请求、回执与产品全局）：
 * - lineage/graph：记到达／委托／真实回执（节点槽位、边数）。武装读故障后，只对原图
 *   （folderId=T3_FOLDER）的读取在委托前返回 DB_ERROR；其他图与其他通道不受影响。
 *   这是 T3 旅程唯一的故障注入，调序提交不经任何桩。
 * - topic-history/submit：只记真实回执自身的请求号、代际与终态。本件装在写观测门
 *   （topic-submit-gate）之上；逆序还原时核对现 handler 仍是本件包装。
 * - notes/get：可信点击的只读标记（L2a 判据——标记先于产品 onClick 发出）。
 * - system/set-quit-dirty、system/report-quit-flush：真实脏态推送与退出握手回执。
 * - 主窗口 close/closed 事件与 quit-flush／quit-flush-abort 发帧（webContents.send 透传
 *   计数）。closed 时把写观测门的迹线快照入档：进程随退出消亡后仍可核账。
 * 记录逐行追加到当例 Playwright 输出目录，主进程退出后测试侧仍可读。
 *
 * 隔离库：固定 SQL 触发器中止真实调序事务。名称、条件与中止文案均为字面量，不拼接
 * 运行时输入；核行一律经 liveDbScript 子进程 db.prepare(固定 SQL)＋参数绑定。触发器
 * 只允许装进本例隔离库（mkdtemp 前缀校验）。
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { EVENT_CHANNELS } from '../../../src/shared/ipc/api-surface'
import { liveDbScript } from '../e2e-env'

/** 原图（主图文件夹 id——T3 种子所在图） */
export const T3_FOLDER = '__main__'
/** 原图读取故障文案（告警实字＝「保存失败：」＋本串） */
export const T3_READ_FAULT = 'T3 图重读故障（e2e 注入 DB_ERROR）'
/** T3 用例的 userData 目录前缀（lineage.spec T3 的 mkdtemp 前缀） */
const T3_USERDATA_PREFIX = 'synapse-lg05-t3-'
const T3_TAP_FILE = 't3-taps.jsonl'

/**
 * 本例触发器（固定 SQL）。调序执行体按 expectedSlots（种子序 甲0／根1／乙2）落笔：
 * 甲同值不写，根先 1→2，乙再 2→1。乙入槽 1 且根已在槽 2 即本次调序（甲乙根）的写序，
 * 此时中止；中止使整个调序事务回滚（含 epoch 触发器的同事务写）。
 */
export const T3_TRIGGER = 't3_e2e_abort_slot_reroute'
export const T3_TRIGGER_SQL = `CREATE TRIGGER t3_e2e_abort_slot_reroute
BEFORE UPDATE OF slot ON lineage_nodes
WHEN OLD.folder_id = '__main__' AND OLD.year = 2022 AND OLD.month = 5
  AND OLD.paper_id = 'e2e-lg-b' AND OLD.slot = 2 AND NEW.slot = 1
  AND EXISTS (SELECT 1 FROM lineage_nodes
    WHERE folder_id = '__main__' AND paper_id = 'e2e-lg-root' AND slot = 2)
BEGIN SELECT RAISE(ABORT, 'T3 e2e: 调序事务被测试触发器中止'); END`
const T3_TRIGGER_DROP_SQL = 'DROP TRIGGER t3_e2e_abort_slot_reroute'

export type T3Tap =
  | { at: number; kind: 'graph-ask'; id: number; folderId: unknown }
  | { at: number; kind: 'graph-fault'; id: number }
  | { at: number; kind: 'graph-delegate'; id: number }
  | { at: number; kind: 'graph-return'; id: number; ok: boolean; slots: Array<[string | null, number | null]> | undefined; edges: number | undefined }
  | { at: number; kind: 'notes-ask'; id: number; paperId: unknown }
  | { at: number; kind: 'notes-return'; id: number; ok: boolean }
  | { at: number; kind: 'submit-return'; ok: boolean; requestId: unknown; generation: unknown; status: unknown; reason: unknown }
  | { at: number; kind: 'quit-dirty-ask'; id: number; dirty: boolean; pending: boolean }
  | { at: number; kind: 'quit-dirty-return'; id: number; ok: boolean }
  | { at: number; kind: 'quit-report'; requestId: unknown; stillDirty: boolean }
  | { at: number; kind: 'quit-frame'; requestId: unknown; alive: number }
  | { at: number; kind: 'quit-abort'; requestId: unknown; alive: number }
  | { at: number; kind: 'window-close'; alive: number }
  | { at: number; kind: 'window-closed'; alive: number }
  | { at: number; kind: 'gate-trace'; events: unknown }
  | { at: number; kind: 'lab'; stage: string }

type MainHandler = (event: unknown, raw: unknown) => Promise<unknown>
interface MainState { faultOn: boolean; originals: Array<{ channel: string; original: MainHandler; wrapper: MainHandler }>; restores: Array<() => void> }
type MainGlobal = { __t3Observer?: MainState; __topicSubmitGate?: { events: unknown[] } }
type IpcMain = { _invokeHandlers: Map<string, MainHandler>; removeHandler(channel: string): void; handle(channel: string, handler: MainHandler): void }

/** 安装观测器（须在写观测门之后、主窗口在场时——还原按逆序） */
export async function installT3Observer(app: ElectronApplication): Promise<void> {
  const outputDir = test.info().outputDir
  mkdirSync(outputDir, { recursive: true })
  await app.evaluate(({ ipcMain, BrowserWindow }, setup: { tapFile: string; folderId: string; message: string; quitFlush: string; quitFlushAbort: string }) => {
    const { appendFileSync } = process.getBuiltinModule('node:fs')
    const typed = ipcMain as unknown as IpcMain
    const g = globalThis as unknown as MainGlobal
    if (g.__t3Observer !== undefined) throw new Error('T3 观测器重复安装')
    const tap = (row: Record<string, unknown>): void => {
      appendFileSync(setup.tapFile, `${JSON.stringify({ at: Date.now(), ...row })}\n`, 'utf8')
    }
    const state: MainState = { faultOn: false, originals: [], restores: [] }
    g.__t3Observer = state
    const win = BrowserWindow.getAllWindows()[0]
    if (win === undefined) throw new Error('T3 观测器安装时主窗口不在场')
    const alive = (): number => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length
    // ① 退出帧：webContents.send 透传计数（先装——逆序还原时最后卸）
    const wc = win.webContents as unknown as { send?: (channel: string, ...args: unknown[]) => void }
    const send = wc.send
    if (send === undefined) throw new Error('webContents.send 不在场')
    const ownSend = Object.prototype.hasOwnProperty.call(wc, 'send')
    wc.send = function (this: unknown, channel: string, ...args: unknown[]): void {
      const requestId = (args[0] as { requestId?: unknown } | undefined)?.requestId
      if (channel === setup.quitFlush) tap({ kind: 'quit-frame', requestId, alive: alive() })
      else if (channel === setup.quitFlushAbort) tap({ kind: 'quit-abort', requestId, alive: alive() })
      send.call(this, channel, ...args)
    }
    state.restores.push(() => { if (ownSend) wc.send = send; else delete wc.send })
    // ② 主窗口关闭与销毁（prependListener——先于产品的 close 拦截记录关窗时刻）
    const onClose = (): void => tap({ kind: 'window-close', alive: alive() })
    const onClosed = (): void => {
      tap({ kind: 'window-closed', alive: alive() })
      tap({ kind: 'gate-trace', events: g.__topicSubmitGate?.events ?? null })
    }
    win.prependListener('close', onClose)
    win.on('closed', onClosed)
    state.restores.push(() => { win.removeListener('close', onClose); win.removeListener('closed', onClosed) })
    // ③ IPC 透传包装（后装——逆序还原时先卸）
    let serial = 0
    for (const channel of ['lineage/graph', 'topic-history/submit', 'notes/get', 'system/set-quit-dirty', 'system/report-quit-flush']) {
      const original = typed._invokeHandlers.get(channel)
      if (original === undefined) throw new Error(`未找到 ${channel} handler`)
      const wrapper: MainHandler = async (event, raw) => {
        const body = (raw ?? {}) as Record<string, unknown>
        if (channel === 'lineage/graph') {
          const id = ++serial
          tap({ kind: 'graph-ask', id, folderId: body.folderId })
          if (state.faultOn && body.folderId === setup.folderId) {
            tap({ kind: 'graph-fault', id })
            return { ok: false, error: { code: 'DB_ERROR', message: setup.message } }
          }
          tap({ kind: 'graph-delegate', id })
          const out = await original(event, raw) as { ok: boolean; data?: { nodes?: Array<{ paperId: string | null; slot: number | null }>; edges?: unknown[] } }
          tap({ kind: 'graph-return', id, ok: out.ok, slots: out.data?.nodes?.map((n) => [n.paperId, n.slot]), edges: out.data?.edges?.length })
          return out
        }
        if (channel === 'notes/get') {
          const id = ++serial
          tap({ kind: 'notes-ask', id, paperId: body.paperId })
          const out = await original(event, raw)
          tap({ kind: 'notes-return', id, ok: (out as { ok?: unknown }).ok === true })
          return out
        }
        if (channel === 'system/set-quit-dirty') {
          const id = ++serial
          tap({ kind: 'quit-dirty-ask', id, dirty: body.dirty === true, pending: body.lineagePending === true })
          const out = await original(event, raw)
          tap({ kind: 'quit-dirty-return', id, ok: (out as { ok?: unknown }).ok === true })
          return out
        }
        if (channel === 'system/report-quit-flush') {
          tap({ kind: 'quit-report', requestId: body.requestId, stillDirty: body.stillDirty === true })
          return original(event, raw)
        }
        const out = await original(event, raw) as { ok?: boolean; data?: Record<string, unknown> }
        tap({ kind: 'submit-return', ok: out.ok === true, requestId: out.data?.requestId, generation: out.data?.currentGeneration, status: out.data?.status, reason: out.data?.reason })
        return out
      }
      typed.removeHandler(channel)
      typed.handle(channel, wrapper)
      state.originals.push({ channel, original, wrapper })
    }
  }, {
    tapFile: join(outputDir, T3_TAP_FILE),
    folderId: T3_FOLDER,
    message: T3_READ_FAULT,
    quitFlush: EVENT_CHANNELS.quitFlush,
    quitFlushAbort: EVENT_CHANNELS.quitFlushAbort
  })
}

/** 逆序还原：IPC 包装（后装）→窗口监听→发帧包装（先装）；现 handler 已被替换即拒（防乱序卸载） */
export async function uninstallT3Observer(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const typed = ipcMain as unknown as IpcMain
    const g = globalThis as unknown as MainGlobal
    const state = g.__t3Observer
    if (state === undefined) return
    for (const { channel, original, wrapper } of [...state.originals].reverse()) {
      if (typed._invokeHandlers.get(channel) !== wrapper) {
        throw new Error(`T3 观测器还原受阻：${channel} 的现 handler 已不是本件包装（须先卸后装的观测层）`)
      }
      typed.removeHandler(channel)
      typed.handle(channel, original)
    }
    for (const restore of state.restores.reverse()) restore()
    delete g.__t3Observer
  })
}

/** 原图读故障开关（只影响 lineage/graph 的 T3_FOLDER 读取；持续生效直至关闭或进程退出） */
export async function armT3ReadFault(app: ElectronApplication, on: boolean): Promise<void> {
  await app.evaluate((_, on: boolean) => {
    const g = globalThis as unknown as MainGlobal
    if (g.__t3Observer === undefined) throw new Error('T3 观测器未安装')
    g.__t3Observer.faultOn = on
  }, on)
}

const tapFile = (): string => test.info().outputPath(T3_TAP_FILE)

/** 全部记录（文件行序＝发生序；主进程退出后仍可读） */
export function readTaps(): T3Tap[] {
  const file = tapFile()
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as T3Tap)
}

/** 测试侧阶段标记入档（如失败清理——其后的关窗不作退出证据） */
export function markT3(stage: string): void {
  appendFileSync(tapFile(), `${JSON.stringify({ at: Date.now(), kind: 'lab', stage })}\n`, 'utf8')
}

export function tapsOf<K extends T3Tap['kind']>(taps: readonly T3Tap[], kind: K): Array<Extract<T3Tap, { kind: K }>> {
  return taps.filter((t): t is Extract<T3Tap, { kind: K }> => t.kind === kind)
}

interface NodeRow { id: string; paper_id: string; slot: number | null }
interface EpochRow { table_name: string; epoch: number }
export interface T3Graph { nodes: NodeRow[]; edges: unknown[]; epochs: EpochRow[]; sha: string }

/** 图库态：节点槽位＋边＋图两表的 change_epochs（调序 UPDATE 的 epoch 触发器与业务写同事务） */
export async function t3Graph(userData: string): Promise<T3Graph> {
  const nodes = await liveDbScript(userData, 'all', 'SELECT id, paper_id, slot FROM lineage_nodes WHERE folder_id = ? ORDER BY slot, id', [T3_FOLDER]) as NodeRow[]
  const edges = await liveDbScript(userData, 'all', 'SELECT * FROM lineage_edges ORDER BY id', []) as unknown[]
  const epochs = await liveDbScript(userData, 'all', 'SELECT table_name, epoch FROM change_epochs WHERE table_name IN (?, ?) ORDER BY table_name', ['lineage_nodes', 'lineage_edges']) as EpochRow[]
  return { nodes, edges, epochs, sha: createHash('sha256').update(JSON.stringify([nodes, edges, epochs])).digest('hex') }
}

function assertIsolated(userData: string): void {
  if (!basename(userData).startsWith(T3_USERDATA_PREFIX)) {
    throw new Error(`T3 触发器只允许装进本例隔离库（${T3_USERDATA_PREFIX}*）：${userData}`)
  }
}

/** 在本例隔离库装触发器，并核库内 sql 与固定 SQL 逐字相同 */
export async function t3ArmTrigger(userData: string): Promise<void> {
  assertIsolated(userData)
  const pre = await liveDbScript(userData, 'get', 'SELECT count(*) AS n FROM sqlite_master WHERE type = ? AND name = ?', ['trigger', T3_TRIGGER])
  expect(pre, '装前无同名触发器').toEqual({ n: 0 })
  await liveDbScript(userData, 'run', T3_TRIGGER_SQL, [])
  const armed = await liveDbScript(userData, 'get', 'SELECT sql FROM sqlite_master WHERE type = ? AND name = ?', ['trigger', T3_TRIGGER])
  expect(armed, '触发器以固定 SQL 在库').toEqual({ sql: T3_TRIGGER_SQL })
}

/** 移除本例触发器并核已移除 */
export async function t3DisarmTrigger(userData: string): Promise<void> {
  assertIsolated(userData)
  await liveDbScript(userData, 'run', T3_TRIGGER_DROP_SQL, [])
  const gone = await liveDbScript(userData, 'get', 'SELECT count(*) AS n FROM sqlite_master WHERE type = ? AND name = ?', ['trigger', T3_TRIGGER])
  expect(gone, '本例触发器已移除').toEqual({ n: 0 })
}
