/**
 * [Task 4 Q0] lineage-residue-observe —— 单笔残稿旅程的只读观察器与两道闸（tests-only）。
 *
 * 观察面（main 世界，测试独占进程；只记标量）：
 * - 对已注册的每个 invoke 处理器只包一层，记到达／扣住／委托／结果／返回／抛错与序号；
 *   指定通道另留图、行、请求 id、前后正文、终态与版本，其余通道只记通道名；
 *   同一请求的各行都带请求 id 与意图；普通 upsert 的结果行另记原错误的结构化 reason（键 ghostReason）。
 * - system/set-quit-dirty 的到达行取 dirty 与 lineagePending；结果行只回 ack，所以成功的结果行
 *   另附同一请求到达时的 dirty／pending。读面只认被确认的结果行，不回查到达行，也不默认赋值。
 * - better-sqlite3 Statement.run 只记 floating_notes 写语句的类型与 changes（最小 SQL 字段）。
 * - webContents.send 记录 lineage/changed/event。仅 C1/C2 让已发出的删夹请求等回图列表读完再委托，
 *   原样暂存该次删除的结构双播，首轮冲突处置后交付。历史通知和待写上报不拦截。
 * 不改参数、回执或产品全局；不经任何恢复通道或恢复文件取证，也不以旧 recovery/* 是否注册为前提。
 * 两道闸（同一时刻至多一道，各只命中一次，放行后委托原处理器）：
 * - hold-first-edit（扣甲）：原处理器真实提交后、committed 回执交付前扣住；
 * - before-upsert（委托前闸）：普通 upsert 到达后、委托原处理器之前扣住，可按图与笔记 id 限定。
 * 扣住行只记该请求的实际字段，不拿闸的限定值代填。
 * 页面侧只挂只读监听：主保存钮的可信 click 在 document 捕获期先发一次只读 notes/get 标记，
 * 之后才轮到产品 onClick，所以 main 迹线里标记行先于由该点击触发的第一笔写；
 * 合成 click（isTrusted 为假）只计数、不发标记。
 * 判别函数只吃标量迹线：judgeExplicitFirst 核「可信点击先于第一笔普通写」，返回第一处不成立的具名原因。
 */
import type { ElectronApplication, Page } from '@playwright/test'

export const CH = {
  SUB: 'topic-history/submit', UP: 'lineage/upsert-floating-note', DEL: 'lineage/remove-floating-note',
  GRAPH: 'lineage/graph', UNIT: 'lineage/history-unit', DIRTY: 'system/set-quit-dirty',
  EVENT: 'lineage/changed/event', MARK: 'notes/get'
} as const
export const SAVE_BTN = 'lineage-save-btn'
export const HINT = '原笔记已不存在，将作为新笔记'
/** 只读标记的 paperId。notes/get 的处理器只做 notes.findByPaper；该 id 不存在，回 null。 */
export const MARK_PAPER = 'q0-trusted-save-click-marker'
/** 业务写通道；topic-history/submit 另按意图排除定稿、撤销与重做。 */
const BUSINESS = new Set<string>([CH.UP, CH.DEL, CH.UNIT, 'lineage/upsert-edge', 'lineage/remove-edge',
  'lineage/patch-node', 'lineage/remove-node', 'lineage/upsert-line-types'])
const NON_WRITE_OPS = new Set(['finalize-folder', 'undo', 'redo'])

export type TraceRow = { seq: number; ms: number; phase: string; ch: string; [field: string]: unknown }
export type EvidenceSink = (stage: string, details?: Record<string, unknown>) => void
export type NoteRow = [id: string, folderId: string, content: string]
export type Gate =
  | { kind: 'hold-first-edit'; noteId: string; content: string }
  | { kind: 'before-upsert'; folderId: string; noteId?: string }
export type Control = { do: 'arm'; gate: Gate } | { do: 'narrow'; noteId: string } | { do: 'release' } | { do: 'free' }
  | { do: 'hold-delete'; folderId: string } | { do: 'deliver-delete' }
export interface Verdict { ok: boolean; reason?: string; markerSeq?: number; writeSeq?: number }
export interface ResidueWorld {
  app: ElectronApplication
  win: Page
  userData: string
  /** 旅程所在图（文件夹 id）及其界面图名 */
  folderId: string
  graphName: string
  evidence: EvidenceSink
  /** 可选截图口（调用面给 testInfo.outputPath） */
  shot?: (name: string) => Promise<void>
}
/** 页面标量快照（readDom 的返回）：图与笔记的在场、身份、正文、焦点，以及页面侧只读计数。 */
export interface DomScalars {
  graph: boolean; count: number; id: string; value: string | null; focused: boolean; text: string; title: string
  received: number; saveTrusted: number; saveUntrusted: number
  editorClicks: number; editorBlurs: number; editorInputs: number
}

type Bag = Record<string, unknown>
type MainHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>
interface MainIpc { _invokeHandlers: Map<string, MainHandler>; removeHandler(channel: string): void; handle(channel: string, handler: MainHandler): void }
interface SqlStatement { source: string; run(...args: unknown[]): { changes: number | bigint } }
type SqlRun = (this: SqlStatement, ...args: unknown[]) => { changes: number | bigint }
interface MainCtl {
  deletion?: { folderId: string; resume?: () => void; active: boolean; events: Array<() => void> }
  rows: TraceRow[]; gate: Gate | null; used: boolean; release: (() => void) | null
  add(phase: string, ch: string, fields?: Record<string, unknown>): void; restore(): void
}
/** 页面侧只读状态（__q0Page）：接收与可信输入计数；off、offSave＝卸载口。 */
export interface PageState {
  received: number; saveTrusted: number; saveUntrusted: number
  editorClicks: number; editorBlurs: number; editorInputs: number
  off: (() => void) | null; offSave: (() => void) | null
}
export type PageRef = { __q0Page?: PageState }
type MainRef = { __q0Residue?: MainCtl }

const PLAN = {
  ch: CH, required: [CH.SUB, CH.UP, CH.DEL, CH.GRAPH, CH.UNIT, CH.DIRTY, CH.MARK],
  others: ['__noteWriteGate', '__topicSubmitGate', '__d3WriteProbe']
}

// ── 迹线读面（测试进程侧；只取标量） ──
export const rowStr = (r: TraceRow | undefined, key: string): string | undefined => { const v = r?.[key]; return typeof v === 'string' ? v : undefined }
export const rowNum = (r: TraceRow | undefined, key: string): number | undefined => { const v = r?.[key]; return typeof v === 'number' ? v : undefined }
export const rowBool = (r: TraceRow | undefined, key: string): boolean | undefined => { const v = r?.[key]; return typeof v === 'boolean' ? v : undefined }
export const pick = (rows: TraceRow[], ch: string, phase = 'ask'): TraceRow[] => rows.filter((r) => r.ch === ch && r.phase === phase)
export const after = (rows: TraceRow[], seq: number): TraceRow[] => rows.filter((r) => r.seq > seq)
/** 最近一次被确认的 dirty 上报（结果行 ok 且 ack；dirty／pending 由登记时自同一请求的到达行附上）。 */
export const ackedPending = (rows: TraceRow[]): TraceRow | undefined =>
  pick(rows, CH.DIRTY, 'result').filter((r) => r.ok === true && r.ack === true).at(-1)
const isBusinessWrite = (r: TraceRow): boolean =>
  r.phase === 'ask' && (BUSINESS.has(r.ch) || (r.ch === CH.SUB && !NON_WRITE_OPS.has(String(r.op))))
export const businessWrites = (rows: TraceRow[]): TraceRow[] => rows.filter(isBusinessWrite)
export const committed = (rows: TraceRow[]): TraceRow[] =>
  pick(rows, CH.SUB, 'result').filter((r) => r.ok === true && r.status === 'committed')
/** 写行的标量摘要：通道、意图、笔记、正文、图。 */
export const writeScalars = (r: TraceRow): string[] => [r.ch, r.op, r.noteId, r.content, r.folderId].map((v) => String(v ?? ''))
/** 某图的权威读结果行：结果行不带图身份，按请求 id 对回该图的到达行。 */
export const graphReadsOf = (rows: TraceRow[], folderId: string): TraceRow[] => {
  const ids = new Set(rows.filter((r) => r.ch === CH.GRAPH && r.phase === 'ask' && r.folderId === folderId).map((r) => r.id))
  return rows.filter((r) => r.ch === CH.GRAPH && r.phase === 'result' && ids.has(r.id))
}

// ── main 世界：安装 ──
export async function observeResidue(j: ResidueWorld): Promise<void> {
  await j.app.evaluate(({ ipcMain, app, BrowserWindow }, plan) => {
    const g = globalThis as unknown as Record<string, unknown>
    if (g.__q0Residue !== undefined) throw new Error('重复观测：观察器已安装')
    for (const name of plan.others) {
      if (g[name] !== undefined) throw new Error('单处理器只包一层：已有同类门 ' + name)
    }
    const rows: TraceRow[] = []
    const add = (phase: string, ch: string, fields: Record<string, unknown> = {}): void => {
      const clean: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(fields)) if (value !== undefined) clean[key] = value
      rows.push({ seq: rows.length + 1, ms: Date.now(), phase, ch, ...clean })
    }
    const bag = (v: unknown): Bag => (typeof v === 'object' && v !== null ? (v as Bag) : {})
    const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
    const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)
    const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined)
    const clip = (v: string | undefined): string | undefined => (v === undefined ? undefined : v.slice(0, 160))
    const c = plan.ch
    const askFields = (ch: string, raw: Bag, body: Bag, forward: Bag): Record<string, unknown> => {
      if (ch === c.SUB) return { requestId: num(body.requestId), noteId: str(forward.noteId), before: str(bag(forward.expected).content), content: str(forward.content), folderId: str(forward.folderId) }
      if (ch === c.UP) return { noteId: str(raw.id), folderId: str(raw.folderId), content: str(raw.content) }
      if (ch === c.DEL) return { noteId: str(raw.id) }
      if (ch === c.GRAPH) return { folderId: str(raw.folderId) }
      if (ch === c.DIRTY) return { dirty: bool(raw.dirty), pending: bool(raw.lineagePending) }
      return ch === c.MARK ? { paperId: str(raw.paperId) } : {}
    }
    const resultFields = (ch: string, data: Bag): Record<string, unknown> => {
      if (ch === c.SUB) return { status: str(data.status), reason: str(data.reason), version: num(data.committedVersion) }
      if (ch === c.UP) return { noteId: str(data.id), folderId: str(data.folderId), content: str(data.content) }
      if (ch === c.DIRTY) return { ack: bool(data.ok) }
      if (ch === c.GRAPH) {
        const notes = Array.isArray(data.floatingNotes) ? data.floatingNotes.map(bag) : []
        return { noteCount: notes.length, noteId: str(notes[0]?.id), card: str(bag(Array.isArray(data.nodes) ? data.nodes[0] : undefined).title) }
      }
      return {}
    }
    // 最小 SQL 字段：只记 floating_notes 写语句的类型与 changes。
    const req = process.getBuiltinModule('module').createRequire(
      process.getBuiltinModule('path').join(app.getAppPath(), 'package.json'))
    const scratch = new (req('better-sqlite3') as new (file: string) => { prepare(sql: string): SqlStatement; close(): void })(':memory:')
    const proto = Object.getPrototypeOf(scratch.prepare('SELECT 1')) as { run: SqlRun }
    const originalRun = proto.run
    const runWasOwn = Object.hasOwn(proto, 'run')
    scratch.close()
    const noteDml = /^\s*(INSERT(?: OR \w+)? INTO|UPDATE|DELETE FROM)\s+[`"]?floating_notes\b/i
    const runWrapped: SqlRun = function (this: SqlStatement, ...args: unknown[]) {
      const hit = noteDml.exec(this.source)
      const out = originalRun.call(this, ...args)
      if (hit !== null) add('sql', 'floating_notes', { op: hit[1], changes: Number(out.changes) })
      return out
    }
    proto.run = runWrapped
    type Sender = { send(channel: string, ...args: unknown[]): void }
    const sends: Array<{ wc: Sender; original: Sender['send']; wrapped: Sender['send'] }> = []
    for (const w of BrowserWindow.getAllWindows()) {
      const wc = w.webContents as unknown as Sender
      const original = wc.send
      const wrapped: Sender['send'] = (channel, ...args) => {
        if (ctl.deletion?.active && (channel === 'folders/changed/event' || channel === c.EVENT)) {
          add('held-event', channel)
          ctl.deletion.events.push(() => { add('emit', channel); original.call(wc, channel, ...args) })
          return
        }
        if (channel === c.EVENT) add('emit', channel)
        return original.call(wc, channel, ...args)
      }
      wc.send = wrapped
      sends.push({ wc, original, wrapped })
    }
    const im = ipcMain as unknown as MainIpc
    for (const name of plan.required) {
      if (!im._invokeHandlers.has(name)) throw new Error('缺处理器 ' + name)
    }
    const ctl: MainCtl = { rows, add, gate: null, used: false, release: null, restore: () => undefined }
    let serial = 0
    const wraps: Array<{ ch: string; original: MainHandler; wrapped: MainHandler }> = []
    for (const [ch, original] of [...im._invokeHandlers]) {
      if (!ch.includes('/') || ch.startsWith('ELECTRON_')) continue
      const wrapped: MainHandler = async (event, ...args) => {
        const raw = bag(args[0])
        const body = raw.request ?? args[0]
        const bodyBag = bag(body)
        const unit = bag(bodyBag.unit)
        const forward = bag(unit.forward)
        const op = str(unit.command) ?? (bodyBag.finalize !== undefined ? str(bag(bodyBag.finalize).kind) ?? 'finalize-invalid' : str(bodyBag.direction))
        const id = ++serial
        const asked = askFields(ch, raw, bodyBag, forward)
        add('ask', ch, { id, op, ...asked, gen: str(raw.generation), source: bodyBag.source })
        const gate = ctl.gate
        if (!ctl.used && gate !== null && gate.kind === 'before-upsert' && ch === c.UP) {
          const folderId = str(raw.folderId)
          const noteId = str(raw.id)
          if (folderId === gate.folderId && noteId !== undefined && (gate.noteId === undefined || gate.noteId === noteId)) {
            ctl.used = true
            add('held-before', ch, { id, noteId, folderId, content: str(raw.content) })
            await new Promise<void>((resolve) => { ctl.release = resolve })
          }
        }
        const deletion = ctl.deletion
        if (deletion && ch === 'folders/delete' && raw.id === deletion.folderId) {
          add('held-delete', ch, { id, folderId: raw.id })
          await new Promise<void>((resolve) => { deletion.resume = resolve })
          deletion.active = true
        }
        add('delegate', ch, { id, op })
        try {
          const out = await original(event, ...args)
          const envelope = bag(out)
          const data = bag(envelope.data)
          const error = bag(envelope.error)
          const ok = bool(envelope.ok)
          const result = resultFields(ch, data)
          // dirty 上报的结果行只回 ack：成功时把同一请求（同 id）到达时的 dirty／pending 附在结果行上。
          const acked = ch === c.DIRTY && ok === true && result.ack === true
          // 普通 upsert 的结果行另记原错误的结构化 reason（键 ghostReason），成功或无 reason 时不出现。
          add('result', ch, { id, op, ok, code: str(error.code), message: clip(str(error.message)), ...result,
            ...(acked ? { dirty: asked.dirty, pending: asked.pending } : {}), ghostReason: ch === c.UP ? str(error.reason) : undefined })
          const held = ctl.gate
          if (!ctl.used && held !== null && held.kind === 'hold-first-edit' && ch === c.SUB && op === 'floating-note-edit' &&
              str(forward.noteId) === held.noteId && str(forward.content) === held.content &&
              ok === true && str(data.status) === 'committed') {
            ctl.used = true
            add('held-after', ch, { id, noteId: str(forward.noteId), content: str(forward.content), requestId: num(bodyBag.requestId) })
            await new Promise<void>((resolve) => { ctl.release = resolve })
          }
          add('return', ch, { id, op })
          if (ch === 'folders/list' && ok && deletion?.resume) {
            deletion.resume()
            delete deletion.resume
          }
          return out
        } catch (err) {
          add('threw', ch, { id, op })
          throw err
        } finally {
          if (ch === 'folders/delete' && deletion) deletion.active = false
        }
      }
      im.removeHandler(ch)
      im.handle(ch, wrapped)
      wraps.push({ ch, original, wrapped })
    }
    ctl.restore = (): void => {
      ctl.release?.()
      ctl.release = null
      ctl.gate = null
      let handlers = 0
      for (const { ch, original, wrapped } of [...wraps].reverse()) {
        // 已被产品换掉的处理器不回挂旧函数。
        if (im._invokeHandlers.get(ch) !== wrapped) continue
        im.removeHandler(ch)
        im.handle(ch, original)
        handlers += 1
      }
      for (const { wc, original, wrapped } of [...sends].reverse()) {
        if (wc.send === wrapped) wc.send = original
      }
      if (proto.run === runWrapped) {
        if (runWasOwn) proto.run = originalRun
        else delete (proto as { run?: SqlRun }).run
      }
      add('restored', 'lab', { handlers })
    }
    g.__q0Residue = ctl
    add('installed', 'lab', { handlers: wraps.length })
  }, PLAN)
  await watchPage(j)
}

// ── main 世界：闸、标记、迹线、恢复 ──
/**
 * 闸的四态控制；错用（非全新、未扣住、闸不在场）一律拒绝，free 除外。
 * arm 只置闸位，闸位保留到命中；narrow 只收窄，不动闸位。
 * release 与 free 消费闸位：闸位、命中标记与放行口一并清空，之后可以再装下一道。
 */
export async function control(j: ResidueWorld, action: Control): Promise<void> {
  await j.app.evaluate((_, a) => {
    const ctl = (globalThis as unknown as MainRef).__q0Residue
    if (ctl === undefined) throw new Error('观察器未安装')
    // 删夹和回图后的首笔 upsert 有一段重叠，不能复用笔记闸的放行口。
    if (a.do === 'hold-delete') {
      ctl.deletion = { folderId: a.folderId, active: false, events: [] }
      return
    }
    if (a.do === 'deliver-delete') {
      if (!ctl.deletion || ctl.deletion.active) throw new Error('删夹尚未完成')
      for (const send of ctl.deletion.events) send()
      delete ctl.deletion
      return
    }
    const release = ctl.release
    if (a.do === 'arm') {
      if (ctl.gate !== null || ctl.used || release !== null) throw new Error('闸非全新：先放行或撤闸')
      ctl.gate = a.gate
      ctl.add('arm', 'lab', { ...a.gate })
    } else if (a.do === 'narrow') {
      const gate = ctl.gate
      if (gate === null || gate.kind !== 'before-upsert' || ctl.used) throw new Error('委托前闸不在场或已命中')
      if (gate.noteId !== undefined && gate.noteId !== a.noteId) throw new Error('闸已限定其他笔记')
      gate.noteId = a.noteId
      ctl.add('narrow', 'lab', { noteId: a.noteId })
    } else if (a.do === 'release') {
      if (!ctl.used || release === null) throw new Error('未扣住目标')
      ctl.add('release', 'lab')
      release()
    } else {
      ctl.add('free', 'lab', { held: release !== null })
      release?.()
    }
    if (a.do === 'release' || a.do === 'free') { ctl.release = null; ctl.gate = null; ctl.used = false }
  }, action)
}

export async function mark(j: ResidueWorld, name: string, fields: Record<string, unknown> = {}): Promise<number> {
  return j.app.evaluate((_, arg) => {
    const ctl = (globalThis as unknown as MainRef).__q0Residue
    if (ctl === undefined) throw new Error('观察器未安装')
    ctl.add(arg.name, 'probe', arg.fields)
    return ctl.rows.length
  }, { name, fields })
}

export async function trace(j: ResidueWorld, from = 0): Promise<TraceRow[]> {
  return j.app.evaluate((_, n) => {
    const ctl = (globalThis as unknown as MainRef).__q0Residue
    return ctl === undefined ? [] : ctl.rows.slice(n)
  }, from)
}

/** 反序恢复：处理器 → send → Statement.run；每步只在仍是本观察器的包装时才还原。 */
export async function restoreResidue(j: ResidueWorld): Promise<void> {
  await j.app.evaluate(() => {
    const g = globalThis as unknown as MainRef
    if (g.__q0Residue === undefined) return
    g.__q0Residue.restore()
    delete g.__q0Residue
  })
}

/** 同形结构通知：经主进程窗口句柄发空载荷事件（与产品 main 发出同通道同形状）。 */
export async function notifyStructure(j: ResidueWorld): Promise<void> {
  const handle = await j.app.browserWindow(j.win)
  try {
    await handle.evaluate((w, channel) => w.webContents.send(channel, {}), CH.EVENT)
  } finally { await handle.dispose() }
}

// ── 页面侧：只读监听与 DOM 标量 ──
async function watchPage(j: ResidueWorld): Promise<void> {
  await j.win.evaluate(async (arg) => {
    const g = window as unknown as PageRef
    if (g.__q0Page !== undefined) throw new Error('重复观测：页面侧已安装')
    // 文档未就绪不装：等真实文档的 body。调用面先等库页锚点，这里是末道守卫。
    if (document.body === null) await new Promise<void>((resolve) => { document.addEventListener('DOMContentLoaded', () => { resolve() }, { once: true }) })
    if (document.body === null) throw new Error('页面侧文档未就绪：body 不在场')
    const state: PageState = {
      received: 0, saveTrusted: 0, saveUntrusted: 0, editorClicks: 0, editorBlurs: 0, editorInputs: 0, off: null, offSave: null
    }
    g.__q0Page = state
    // 注册在产品监听之后；只作接收计数，回调不触发业务 API。
    state.off = window.apiEvents.onLineageChanged(() => { state.received += 1 })
    // 可信点击标记：document 捕获期先于产品 onClick。只发一次只读 notes/get，不拦截、不改事件。
    const onSaveClick = (ev: Event): void => {
      const target = ev.target
      if (!(target instanceof Element) || target.closest(`[data-testid="${arg.saveBtn}"]`) === null) return
      if (!ev.isTrusted) { state.saveUntrusted += 1; return }
      state.saveTrusted += 1
      void window.api.notes.get({ paperId: arg.markPaper })
    }
    document.addEventListener('click', onSaveClick, true)
    state.offSave = () => document.removeEventListener('click', onSaveClick, true)
  }, { saveBtn: SAVE_BTN, markPaper: MARK_PAPER })
}

async function unwatchPage(j: ResidueWorld): Promise<void> {
  await j.win.evaluate(() => {
    const g = window as unknown as PageRef
    const s = g.__q0Page
    if (s === undefined) return
    s.off?.()
    s.offSave?.()
    delete g.__q0Page
  })
}

export async function readDom(j: ResidueWorld, stage: string): Promise<DomScalars> {
  const d = await j.win.evaluate(() => {
    const s = (window as unknown as PageRef).__q0Page
    const note = document.querySelector<HTMLElement>('.tl-note')
    const input = note?.querySelector<HTMLTextAreaElement>('textarea') ?? null
    return {
      graph: document.querySelector('.tl-content') !== null,
      count: document.querySelectorAll('.tl-note').length,
      id: note?.dataset.noteId ?? '',
      value: input?.value ?? null,
      focused: input !== null && input === document.activeElement,
      text: note?.querySelector<HTMLElement>('.tl-note-text')?.innerText ?? '',
      title: document.querySelector<HTMLElement>('[data-testid="lineage-graph-title"]')?.innerText ?? '',
      received: s?.received ?? 0, saveTrusted: s?.saveTrusted ?? 0, saveUntrusted: s?.saveUntrusted ?? 0,
      editorClicks: s?.editorClicks ?? 0, editorBlurs: s?.editorBlurs ?? 0, editorInputs: s?.editorInputs ?? 0
    }
  })
  j.evidence(stage, { ...d })
  return d
}

/**
 * 收口顺序固定：解除闸 → 落迹线 → 反序恢复 → 摘页面监听 → 关应用。
 * 各步出错不阻断后续步；有原失败时只记证据，原失败由调用面重抛。
 */
export async function finishResidue(j: ResidueWorld, failure?: unknown): Promise<void> {
  const errors: unknown[] = []
  const step = async (name: string, f: () => Promise<void>): Promise<void> => {
    try { await f() } catch (e) {
      errors.push(e)
      j.evidence('cleanup-error', { step: name, message: e instanceof Error ? e.message : String(e) })
    }
  }
  await step('free-gate', () => control(j, { do: 'free' }))
  await step('dump-trace', async () => { for (const r of await trace(j)) j.evidence('trace', { ...r }) })
  await step('restore-main', () => restoreResidue(j))
  await step('unwatch-page', () => unwatchPage(j))
  await step('close-app', () => j.app.close())
  if (failure === undefined && errors.length > 0) throw errors[0]
}

// ── 判别函数（纯函数；只吃标量迹线与标量输入） ──
export interface Clicks { trusted: number; untrusted: number }
export interface ExplicitInput {
  rows: TraceRow[]
  /** 返回原图那一刻的迹线游标 */
  since: number
  folderId: string
  newId: string
  oldId: string
  text: string
  clicks: Clicks
}
export interface ExplicitVerdict extends Verdict { leadMs?: number; sincePendingMs?: number }

/**
 * 可信点击先于回图后的第一笔业务写，且该笔就是新笔记的普通 upsert；返回第一处不成立的具名原因。
 * 点击后若先出现另一笔业务写（例如失焦提交的课题链写），它就是第一笔——按 first-write-not-upsert 拒绝。
 * 「同图重读」只看旅程所在图：定稿对其他已加载图的链尾和解读（多图世界）不构成本图不成立。
 */
export function judgeExplicitFirst(x: ExplicitInput): ExplicitVerdict {
  // 具名原因之外，迟到分支同时回传两枚真实序号（标记行与首笔写行），调用面据此核先后。
  const no = (reason: string, seqs: Pick<ExplicitVerdict, 'markerSeq' | 'writeSeq'> = {}): ExplicitVerdict => ({ ok: false, reason, ...seqs })
  const win = after(x.rows, x.since)
  const writes = businessWrites(win)
  const first = writes[0]
  const markers = win.filter((r) => r.phase === 'ask' && r.ch === CH.MARK && r.paperId === MARK_PAPER)
  if (first === undefined) return no('no-ordinary-write-after-return')
  if (x.clicks.trusted === 0) return no(x.clicks.untrusted > 0 ? 'untrusted-click' : 'no-click-before-first-write')
  if (markers.length === 0) return no('no-trusted-click-marker')
  if (markers.length > 1) return no('multiple-trusted-clicks')
  const marker = markers[0]!
  if (marker.seq > first.seq) return no('click-after-first-write', { markerSeq: marker.seq, writeSeq: first.seq })
  if (first.ch !== CH.UP) return no('first-write-not-upsert')
  if (win.some((r) => r.phase === 'ask' && r.ch === CH.GRAPH && r.folderId === x.folderId && r.seq < first.seq)) return no('graph-refetched-before-first-write')
  if (first.noteId !== x.newId || x.newId === x.oldId) return no('held-id-mismatch')
  if (first.folderId !== x.folderId) return no('folder-mismatch')
  if (first.content !== x.text) return no('content-mismatch')
  if (writes.length !== 1) return no('more-than-one-write')
  const sealed = win.find((r) => r.phase === 'ask' && r.ch === CH.SUB && String(r.op).startsWith('finalize-'))
  const done = win.find((r) => r.phase === 'return' && r.ch === CH.UP)
  if (sealed !== undefined && done !== undefined && sealed.seq < done.seq) return no('finalize-before-write-returned')
  const armed = win.find((r) => r.phase === 'result' && r.ch === CH.DIRTY && r.pending === true)
  return { ok: true, markerSeq: marker.seq, writeSeq: first.seq, leadMs: first.ms - marker.ms,
    sincePendingMs: armed === undefined ? undefined : marker.ms - armed.ms }
}
