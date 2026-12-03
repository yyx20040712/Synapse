/**
 * [F-TESTSYS-01 T3] 受控主进程的原生对话框出口策略（仅受控 Linux main 装配；
 * 普通用户/打包/Windows legacy 直传原生 dialog——不装本件、零行为变化）。
 *
 * 对话框机（t3-impl-plan.md §4·返工 r1 后口径）：受控 main **零原生下探**——
 * open/save 与非 quit message 不再委托原生出口，改为消费当前 attempt 的有界
 * FIFO（dialog-script.jsonl：worker 在已绑定 attempt 私有文件投递固定结构行
 * {kind,response,count}，main 调用时验证/消费/记录；计数在**到达边界**时自增，
 * 另计委托原生出口次数 nativeDelegated——受控路径恒 0，只作审计对账面）。
 * 状态机 controlled-empty→queued(kind,response,count>0)→consuming→remaining|spent。
 * quit 确认仅两档：旧 auto 档（SYNAPSE_E2E_QUIT_AUTOCONFIRM='1'）视为显式安排的
 * 默认 quit 确认（唯一默认分支，不得收 open/save/errorBox，脏态 teardown 依赖）；
 * 覆盖 '0' 时严格消费 cancel/confirm FIFO（消费后原子回写剩余、逐笔记录
 * dialog-consumed.jsonl）。
 *
 * violation（未安排/错 kind/重复消费/非法脚本/脚本余量未用/写证失败）：持久写
 * violation.json，**禁止下探**（不弹原生框）、不默认取消、不默认成功；绑定
 * attempt——哪怕调用者 catch 也使当例 failed（当例审计读取本文件；「脚本余量
 * 未用」由当例审计封账时检查剩余 FIFO 行承载）。受控 quit 的 violation 调用
 * 返回取消响应（response≠0）仅为安全止步，不构成「默认取消」语义（事实已落
 * 盘）；open/save/message 的 violation 抛 T3_DIALOG_VIOLATION 错——调用者不得
 * 得到伪造的文件路径或成功回执。
 *
 * 边界：本件不 import tests/**、不读 confirm.json、无固定 throw（violation 抛
 * 错为运行时事实非预埋标记）、无动态代码或 IPC；不做任何放宽校验的运行时分
 * 支。FIFO 行上限固定 16、单行 count 上限 16，超界即 violation。
 */
import { closeSync, lstatSync, openSync, readFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import type { BaseWindow, MessageBoxOptions, MessageBoxReturnValue, OpenDialogOptions, OpenDialogReturnValue, SaveDialogOptions, SaveDialogReturnValue } from 'electron'
import { publishFixed } from './controlled-fatal'

/** main 侧唯一对话框出口的结构视图（dialogs.ts 与受控策略共用同一形状） */
export interface DialogOutlet {
  showOpenDialog(options: OpenDialogOptions): Promise<OpenDialogReturnValue>
  showOpenDialog(window: BaseWindow, options: OpenDialogOptions): Promise<OpenDialogReturnValue>
  showSaveDialog(options: SaveDialogOptions): Promise<SaveDialogReturnValue>
  showSaveDialog(window: BaseWindow, options: SaveDialogOptions): Promise<SaveDialogReturnValue>
  showMessageBox(options: MessageBoxOptions): Promise<MessageBoxReturnValue>
  showMessageBox(window: BaseWindow, options: MessageBoxOptions): Promise<MessageBoxReturnValue>
  showErrorBox(title: string, message: string): void
}

export const DIALOG_SCRIPT_FILE = 'dialog-script.jsonl'
export const DIALOG_CONSUMED_FILE = 'dialog-consumed.jsonl'
export const NATIVE_CALLS_FILE = 'native-calls.json'
export const VIOLATION_FILE = 'violation.json'
export const NATIVE_CALLS_SCHEMA = 'synapse-t3-native-calls/1'
export const VIOLATION_SCHEMA = 'synapse-t3-violation/1'
export const DIALOG_SCRIPT_KINDS = ['open', 'save', 'message', 'quit'] as const
export type DialogScriptKind = (typeof DIALOG_SCRIPT_KINDS)[number]
const SCRIPT_LINES_MAX = 16
// 单文件上限 16KiB：须容纳合法批量安排（如 S2 批量导入单行 80 个路径≈6KiB）——
// 与 attempt 登记文档上限同量级；超界仍=非法脚本（有界输入约束不变）
const SCRIPT_BYTES_MAX = 16384

/** 受控策略装配参数（attemptDir 已验；native 出口=同一原生 dialog 模块——仅作
 * 结构依赖保留，受控路径零调用，注入面仅供单测正对照观测误用） */
export interface ControlledPolicyOptions {
  attemptDir: string
  /** 原生出口实例（普通 dialogs.ts 同款默认=electron dialog；注入仅供单测） */
  native: DialogOutlet
  /** auto 档判定（默认读 SYNAPSE_E2E_QUIT_AUTOCONFIRM；注入仅供单测） */
  autoConfirmQuit?: () => boolean
  now?: () => Date
}

/** 计数文档形状（nativeDelegated=委托原生出口次数——受控路径恒 0；其余=受控
 * 到达边界分类计数，成功与 violation 均计） */
export interface NativeCallsDoc {
  schema: typeof NATIVE_CALLS_SCHEMA
  open: number
  save: number
  message: number
  errorBox: number
  nativeDelegated: number
}

interface ViolationsDoc { schema: typeof VIOLATION_SCHEMA; violations: Array<{ at: string; what: string; detail: string }> }

/** FIFO 行形状（固定结构：kind∈4 类；response 按 kind 定型；count≥1 缺省 1） */
export interface DialogScriptRow { kind: DialogScriptKind; response: unknown; count?: number }

interface ParsedRow { kind: DialogScriptKind; response: unknown; count: number }

/** 常规单链 0600 ≤4KiB 私有文件读取（链接/权限/超限/坏读=非法脚本，不是「暂时没看见」） */
function readPrivateFile(dir: string, name: string): string | null | 'illegal' {
  const p = join(dir, name)
  let st: ReturnType<typeof lstatSync>
  try {
    st = lstatSync(p)
  } catch {
    return null
  }
  if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1 || (st.mode & 0o777) !== 0o600 || st.size > SCRIPT_BYTES_MAX) return 'illegal'
  try {
    return readFileSync(p, 'utf-8')
  } catch {
    return 'illegal'
  }
}

function validResponse(kind: DialogScriptKind, response: unknown): boolean {
  if (kind === 'open') {
    if (typeof response !== 'object' || response === null || typeof (response as { canceled?: unknown }).canceled !== 'boolean') return false
    const paths = (response as { filePaths?: unknown }).filePaths
    // 返工 r2 R2①：成功（canceled=false）必须有非空全字符串 filePaths——缺字段/
    // 非字符串成员的「成功」不得被消费伪造（取消态允许缺省/空数组）
    if ((response as { canceled: boolean }).canceled === false) {
      return Array.isArray(paths) && paths.length > 0 && paths.every((x) => typeof x === 'string' && x !== '')
    }
    return paths === undefined || (Array.isArray(paths) && paths.every((x) => typeof x === 'string'))
  }
  if (kind === 'save') {
    if (typeof response !== 'object' || response === null || typeof (response as { canceled?: unknown }).canceled !== 'boolean') return false
    const filePath = (response as { filePath?: unknown }).filePath
    // 返工 r2 R2①：成功必须有非空字符串 filePath
    if ((response as { canceled: boolean }).canceled === false) {
      return typeof filePath === 'string' && filePath !== ''
    }
    return filePath === undefined || typeof filePath === 'string'
  }
  if (kind === 'message') return typeof response === 'number' && Number.isInteger(response)
  return response === 0 || response === 1
}

/** FIFO 全行结构校验（行数/JSON/kind/response/count 有界；任一违规=非法脚本） */
function parseRows(text: string): { ok: true; rows: ParsedRow[] } | { ok: false; reason: string } {
  const lines = text.split('\n').filter((l) => l.trim() !== '')
  if (lines.length > SCRIPT_LINES_MAX) return { ok: false, reason: `FIFO 行数超界 ${lines.length}>${SCRIPT_LINES_MAX}` }
  const rows: ParsedRow[] = []
  for (const line of lines) {
    let row: DialogScriptRow | null = null
    try {
      row = JSON.parse(line) as DialogScriptRow
    } catch {
      return { ok: false, reason: `FIFO 行非 JSON：${line.slice(0, 64)}` }
    }
    if (!row || !DIALOG_SCRIPT_KINDS.includes(row.kind)) return { ok: false, reason: `FIFO 行 kind 非法：${line.slice(0, 64)}` }
    const count = row.count === undefined ? 1 : row.count
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > SCRIPT_LINES_MAX) return { ok: false, reason: `FIFO 行 count 非法：${line.slice(0, 64)}` }
    if (!validResponse(row.kind, row.response)) return { ok: false, reason: `FIFO 行 response 形态与 kind 不符：${line.slice(0, 64)}` }
    rows.push({ kind: row.kind, response: row.response, count })
  }
  return { ok: true, rows }
}

function serializeRows(rows: ParsedRow[]): string {
  return rows.map((r) => JSON.stringify({ kind: r.kind, response: r.response, ...(r.count !== 1 ? { count: r.count } : {}) })).join('\n') + (rows.length > 0 ? '\n' : '')
}

/** 受控策略出口：零下探 + FIFO 消费 + 计数落盘 + quit 两档（auto/FIFO） */
export function createControlledDialogOutlet(opts: ControlledPolicyOptions): DialogOutlet {
  const autoConfirm = opts.autoConfirmQuit ?? (() => process.env.SYNAPSE_E2E_QUIT_AUTOCONFIRM === '1')
  const now = opts.now ?? (() => new Date())
  const calls: NativeCallsDoc = { schema: NATIVE_CALLS_SCHEMA, open: 0, save: 0, message: 0, errorBox: 0, nativeDelegated: 0 }
  const flushCalls = (): void => { publishFixed(opts.attemptDir, NATIVE_CALLS_FILE, JSON.stringify(calls)) }
  // 装配即发布初始零计数（可审计性）：已装配进程必有 native-calls.json——无
  // 对话框调用的用例（如 smoke）也能被当例审计读到真实 0，不以「暂未看见文件」
  // 判缺证；此后到达边界自增覆盖（原子整写）。
  flushCalls()
  const recordViolation = (what: string, detail: string): void => {
    const doc: ViolationsDoc = { schema: VIOLATION_SCHEMA, violations: [{ at: now().toISOString(), what, detail }] }
    let prior: ViolationsDoc | null = null
    const prev = readPrivateFile(opts.attemptDir, VIOLATION_FILE)
    if (typeof prev === 'string') {
      try { prior = JSON.parse(prev) as ViolationsDoc } catch { prior = null }
    }
    const merged = prior && Array.isArray(prior.violations) ? { schema: VIOLATION_SCHEMA, violations: [...prior.violations, ...doc.violations] } : doc
    try {
      publishFixed(opts.attemptDir, VIOLATION_FILE, JSON.stringify(merged))
    } catch { /* 违规写证尽力持久（写证失败本身已是 violation 事实） */ }
  }
  /** 到达边界计数（成功与 violation 均计）+写证失败即 violation */
  const bump = (kind: keyof Omit<NativeCallsDoc, 'schema' | 'nativeDelegated'>): void => {
    calls[kind] += 1
    try {
      flushCalls()
    } catch (e) {
      recordViolation('write-evidence-failed', `native-calls.json 写证失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const appendConsumed = (line: string): boolean => {
    try {
      const fd = openSync(join(opts.attemptDir, DIALOG_CONSUMED_FILE), 'a', 0o600)
      try {
        const buf = Buffer.from(line, 'utf-8')
        let off = 0
        while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off)
      } finally {
        try { closeSync(fd) } catch { /* 已关闭 */ }
      }
      return true
    } catch (e) {
      recordViolation('write-evidence-failed', `dialog-consumed.jsonl 写证失败：${e instanceof Error ? e.message : String(e)}`)
      return false
    }
  }
  /** FIFO 消费：首行须同 kind；空/缺/错 kind/非法/写证失败=violation（事实独立持久） */
  const consumeScript = (kind: DialogScriptKind): { ok: true; response: unknown } | { ok: false } => {
    const text = readPrivateFile(opts.attemptDir, DIALOG_SCRIPT_FILE)
    if (text === 'illegal') {
      recordViolation('illegal-script', `${DIALOG_SCRIPT_FILE} 形态非法（链接/权限/超限/坏读）`)
      return { ok: false }
    }
    if (text === null) {
      recordViolation(kind === 'quit' ? 'unscheduled-quit' : 'unscheduled-call', `无 ${kind} 安排而到达 ${kind} 边界`)
      return { ok: false }
    }
    const parsed = parseRows(text)
    if (!parsed.ok) {
      recordViolation('illegal-script', parsed.reason)
      return { ok: false }
    }
    if (parsed.rows.length === 0) {
      recordViolation('repeat-consume', 'FIFO 已空（重复消费或余量已用尽）')
      return { ok: false }
    }
    const head = parsed.rows[0]!
    if (head.kind !== kind) {
      recordViolation('kind-mismatch', `安排 ${head.kind} 而到达 ${kind} 边界（该行不消费、留给真实 ${head.kind}）`)
      return { ok: false }
    }
    const rest: ParsedRow[] = head.count > 1 ? [{ kind: head.kind, response: head.response, count: head.count - 1 }, ...parsed.rows.slice(1)] : parsed.rows.slice(1)
    try {
      publishFixed(opts.attemptDir, DIALOG_SCRIPT_FILE, serializeRows(rest))
    } catch (e) {
      recordViolation('write-evidence-failed', `FIFO 余量回写失败：${e instanceof Error ? e.message : String(e)}`)
      return { ok: false }
    }
    if (!appendConsumed(`${JSON.stringify({ kind, response: head.response, at: now().toISOString() })}\n`)) return { ok: false }
    return { ok: true, response: head.response }
  }
  return {
    showOpenDialog: (async (..._args: unknown[]) => {
      const r = consumeScript('open')
      bump('open')
      if (!r.ok) throw new Error('T3_DIALOG_VIOLATION: open 到达边界但无可消费安排（violation 已独立落盘）')
      return r.response as OpenDialogReturnValue
    }) as DialogOutlet['showOpenDialog'],
    showSaveDialog: (async (..._args: unknown[]) => {
      const r = consumeScript('save')
      bump('save')
      if (!r.ok) throw new Error('T3_DIALOG_VIOLATION: save 到达边界但无可消费安排（violation 已独立落盘）')
      return r.response as SaveDialogReturnValue
    }) as DialogOutlet['showSaveDialog'],
    showMessageBox: (async (...args: unknown[]) => {
      const isQuitConfirm = args.length >= 2
      if (isQuitConfirm && autoConfirm()) {
        // 旧 auto 档=显式安排的默认 quit 确认（唯一默认分支；worker teardown 依赖）
        bump('message')
        appendConsumed(`${JSON.stringify({ kind: 'quit', response: 0, at: now().toISOString(), note: 'auto-confirm' })}\n`)
        return { response: 0, checkboxChecked: false } as MessageBoxReturnValue
      }
      if (isQuitConfirm) {
        const scripted = consumeScript('quit')
        bump('message')
        if (scripted.ok) return { response: scripted.response as number, checkboxChecked: false } as MessageBoxReturnValue
        // violation 已落盘：返回取消响应仅安全止步（不默认成功；事实已独立持久化）
        return { response: 1, checkboxChecked: false } as MessageBoxReturnValue
      }
      const r = consumeScript('message')
      bump('message')
      if (!r.ok) throw new Error('T3_DIALOG_VIOLATION: message 到达边界但无可消费安排（violation 已独立落盘）')
      return { response: r.response as number, checkboxChecked: false } as MessageBoxReturnValue
    }) as DialogOutlet['showMessageBox'],
    showErrorBox: (title: string, _message: string): void => {
      // 受控 main 禁原生框：不下探、不默认成功；violation 独立持久（当例审计必红）
      bump('errorBox')
      recordViolation('native-errorbox-probe', `受控 main 禁止原生错误框下探：${title}`)
    }
  }
}
