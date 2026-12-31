/**
 * [F-TESTSYS-01 T3] fatal 探针父驱动（worker 内；只服务 e2e-fatal-paths.spec）。
 * 编译（spawn 真实 tsc → 已验 attempt 轮内全新 privateOut＋局部 type:module，stage
 * typescript 退出 0 与输出非空后才启动；不向 out/ 复制、不用 ts-node）、从 spawn
 * 观察（同一同步调用栈安装 error/exit/close；drain 双流；只发一次、无 T2 hang
 * retry）、协议文件读取（armed/terminal/fixture-terminal/trap/native-calls）与
 * 有界善后（总界内失联仅终止自己的 ChildProcess 再等 exit；watchdog/手杀只算
 * 基础设施失败）。身份三字段全等本次 run/attempt/实际 PID 才算 armed-verified；
 * 错 run/attempt/pid/旧文件=identity-mismatch 红。attempt 记账经 controlled-
 * attempt（channel:'direct'——四个 raw-spawn 不能伪造 T2 账目）。
 */
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createAttemptRegistration,
  updateAttemptRecord,
  recordAttempt,
  type AttemptRegistration,
  type AttemptRecord
} from './controlled-attempt.js'

export interface FatalTriple { runId: string; attemptId: string; pid: number }

export interface TerminalDoc { outcome: string; reason?: string; error: { name: string; message: string; stack?: string }; triple: FatalTriple | null }

export interface FatalCaseResult {
  attemptId: string
  attemptDir: string
  pid: number | null
  code: number | null
  signal: string | null
  armed: 'verified' | 'missing' | 'identity-mismatch'
  armedTriple: FatalTriple | null
  terminal: TerminalDoc | null
  fixtureTerminal: string | null
  trapCalls: { open: number; save: number; message: number; errorBox: number } | null
  nativeCalls: { open: number; save: number; message: number; errorBox: number; nativeDelegated: number } | null
  confirmWritten: boolean
  confirmConsumed: boolean
  /** 调度观测（返工 r2 R4③）：scheduled.json 在场=固定异常已排程（与回调
   * 执行证据 fired.json 分离——零调度须两者独立缺席） */
  scheduledWritten: boolean
  firedWritten: boolean
  stderrTail: string[]
  infraFailure: string | null
}

const FIXTURE_ENTRY_TS = 'tests/fixtures/electron/fatal-probe/entry.ts'
const ARMED_POLL_MS = 20
let compiledEntry: string | null = null

/** 编译 fixture 到已验 attempt 轮内全新 privateOut（每 worker 一次；负控共享产物） */
export async function compileFatalFixture(reg: AttemptRegistration): Promise<string> {
  if (compiledEntry !== null) return compiledEntry
  const privateOut = join(reg.attemptDir, `fixture-out-${Date.now()}`)
  mkdirSync(privateOut, { recursive: false, mode: 0o700 })
  const w = process.cwd()
  const r = spawn(process.execPath, [join(w, 'node_modules', 'typescript', 'bin', 'tsc'), '--target', 'ES2022', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--types', 'node', '--skipLibCheck', '--rootDir', join(w, 'tests/fixtures/electron/fatal-probe'), '--outDir', privateOut, join(w, FIXTURE_ENTRY_TS)], { cwd: w, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  r.stdout.on('data', (c: Buffer) => { out += String(c) })
  r.stderr.on('data', (c: Buffer) => { out += String(c) })
  const code = await new Promise<number>((resolve, reject) => {
    r.once('error', reject)
    r.once('exit', (c) => resolve(c ?? -1))
  })
  if (code !== 0) throw new Error(`[fatal-driver] fixture 编译失败（基础设施红）：exit=${code}\n${out}`)
  writeFileSync(join(privateOut, 'package.json'), '{"type":"module"}', { flag: 'wx', mode: 0o600 })
  const entry = join(privateOut, 'entry.js')
  if (!existsSync(entry) || lstatSync(entry).size === 0) throw new Error('[fatal-driver] fixture 编译产物为空（基础设施红）')
  compiledEntry = entry
  return entry
}

function readJson<T>(p: string): T | null {
  try {
    return JSON.parse(readFileSync(p, 'utf-8')) as T
  } catch {
    return null
  }
}

/** 单例协议读取（六格审计的文件事实面——不能以「暂未看见」当 0） */
export function readProtocol(attemptDir: string): { terminal: TerminalDoc | null; fixtureTerminal: string | null; trapCalls: FatalCaseResult['trapCalls']; nativeCalls: FatalCaseResult['nativeCalls']; confirmConsumed: boolean; scheduledWritten: boolean; firedWritten: boolean } {
  const terminal = readJson<TerminalDoc>(join(attemptDir, 'terminal.json'))
  const fixtureTerminal = readJson<{ stage: string }>(join(attemptDir, 'fixture-terminal.json'))?.stage ?? null
  const trapCalls = readJson<FatalCaseResult['trapCalls']>(join(attemptDir, 'trap-calls.json'))
  const nativeCalls = readJson<FatalCaseResult['nativeCalls']>(join(attemptDir, 'native-calls.json'))
  let confirmConsumed = false
  try {
    const st = lstatSync(join(attemptDir, 'confirm.consumed.json'))
    confirmConsumed = st.isFile() && !st.isSymbolicLink()
  } catch { /* 未消费 */ }
  // 调度与回调分别观测（返工 r2 R4③）：scheduled.json=排程证据、fired.json=
  // 回调体内落盘的执行证据——零调度断言须两者独立缺席
  let scheduledWritten = false
  try {
    const st = lstatSync(join(attemptDir, 'scheduled.json'))
    scheduledWritten = st.isFile() && !st.isSymbolicLink()
  } catch { /* 未排程 */ }
  const firedWritten = readJson<unknown>(join(attemptDir, 'fired.json')) !== null
  return { terminal, fixtureTerminal, trapCalls, nativeCalls, confirmConsumed, scheduledWritten, firedWritten }
}

const POLL = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface FatalProbeOptions {
  variant: 'bootstrap-catch' | 'uncaught' | 'armed-unpublished' | 'confirm-timeout' | 'expired' | 'confirm-symlink'
  /** 复用已存在 userData（bootstrap-catch 预写 workspaces 普通文件用） */
  userData?: string
  /** 负控占位：在 attempt 内固定目的地放同名目录（armed-unpublished） */
  prepareAttempt?: (attemptDir: string) => void
  /** 期望动作：uncaught=父唯一 confirm；其余=主动不写（withheld） */
  deadlines?: { armedMs?: number; totalMs?: number }
  caseLabel: string
}

/** 六格直驱协议的受控 spawn：attempt 创建→编译→spawn→armed 观察→确认/ withheld→收集 */
export async function runFatalProbe(opts: FatalProbeOptions): Promise<FatalCaseResult> {
  const reg = createAttemptRegistration({ env: process.env, caseLabel: opts.caseLabel, userDataDir: opts.userData })
  recordAttempt({ channel: 'direct', runId: reg.grant.runId, attemptId: reg.attemptId, attemptDir: reg.attemptDir, userDataDir: reg.userDataDir })
  const result: FatalCaseResult = {
    attemptId: reg.attemptId, attemptDir: reg.attemptDir, pid: null, code: null, signal: null,
    armed: 'missing', armedTriple: null, terminal: null, fixtureTerminal: null, trapCalls: null,
    nativeCalls: null, confirmWritten: false, confirmConsumed: false, scheduledWritten: false, firedWritten: false, stderrTail: [], infraFailure: null
  }
  opts.prepareAttempt?.(reg.attemptDir)
  const entryPath = await compileFatalFixture(reg)
  const w = process.cwd()
  const child = spawn(join(w, 'node_modules', 'electron', 'dist', 'electron'), [entryPath], {
    cwd: w, env: reg.env as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe']
  })
  let stderr = ''
  child.stdout.resume()
  child.stderr.on('data', (c: Buffer) => { stderr += String(c) })
  result.pid = child.pid ?? null
  if (child.pid !== undefined) updateAttemptRecord(reg.attemptId, { pid: child.pid })
  else result.infraFailure = 'spawn 未产生 PID（基础设施红）'
  const exitPromise = new Promise<void>((resolve) => {
    // 真实退出事实（返工 r1 F2 封账依据）：仅 exit 可回填，发出 SIGKILL 本身不是退出。
    child.once('exit', (code, signal) => {
      result.code = code
      result.signal = signal
      updateAttemptRecord(reg.attemptId, { code, signal, exit: { code, signal } })
      resolve()
    })
    child.on('error', (e) => {
      result.infraFailure ??= `spawn error: ${String(e)}`
      if (child.pid === undefined) resolve()
    })
  })
  const totalMs = opts.deadlines?.totalMs ?? 20000
  const deadline = performance.now() + totalMs
  try {
    await confirmProbe(reg, opts, result, exitPromise, deadline)
  } finally {
    // [F-G0RECLAIM-01] 确认文件发布失败也走同一收尾，原异常由调用方保留。
    if (!await waitForExit(exitPromise, deadline - performance.now())) {
      result.infraFailure ??= `总界 ${totalMs}ms 未退出（watchdog——基础设施失败，不算用例红）`
      try { child.kill('SIGKILL') } catch (error) { result.infraFailure += `；终止失败：${String(error)}` }
      if (!await waitForExit(exitPromise, 2000)) result.infraFailure += '；终止后仍未确认退出'
    }
    collectProtocol(reg, result, stderr)
  }
  return result
}

async function waitForExit(exit: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), Math.max(0, ms)) })
    return await Promise.race([exit.then(() => true), timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function confirmProbe(reg: AttemptRegistration, opts: FatalProbeOptions, result: FatalCaseResult, exitPromise: Promise<void>, deadline: number): Promise<void> {
  // await-armed：有界 poll 与真实退出并观；三字段全等本次 run/attempt/实际 PID。
  // 单调绝对期限（返工 r2 R4①：performance.now 非 Date.now 墙钟）
  const armedDeadline = Math.min(deadline, performance.now() + (opts.deadlines?.armedMs ?? 10000))
  const armedPath = join(reg.attemptDir, 'armed.json')
  while (performance.now() < armedDeadline) {
    const doc = readJson<Partial<FatalTriple>>(armedPath)
    if (doc !== null) {
      const triple: FatalTriple = { runId: reg.grant.runId, attemptId: reg.attemptId, pid: result.pid ?? -1 }
      if (doc.runId === triple.runId && doc.attemptId === triple.attemptId && doc.pid === triple.pid) {
        result.armed = 'verified'
        result.armedTriple = triple
      } else {
        result.armed = 'identity-mismatch'
      }
      break
    }
    if (await waitForExit(exitPromise, ARMED_POLL_MS)) break
  }
  // armed-verified 后的动作面：uncaught=父唯一 confirm（相同三字段只写一次）；
  // expired=等待超过子侧确认期限后补写（负控：迟到确认→expired 前置终态）；
  // confirm-symlink=对象替换负控（符号链接对象→invalid-confirm）；负控主动不写
  if (result.armed === 'verified' && (opts.variant === 'uncaught' || opts.variant === 'expired' || opts.variant === 'confirm-symlink')) {
    const tmp = join(reg.attemptDir, `.confirm-${Date.now()}.tmp`)
    writeFileSync(tmp, JSON.stringify(result.armedTriple), { flag: 'wx', mode: 0o600 })
    if (opts.variant === 'expired') {
      // 失效期限负控：子侧确认期限 5s（到点以 confirm-timeout 退出）——父侧
      // 5.3s 补写迟到确认（子进程已退出）：断言「迟到确认在档但绝不被消费/
      // 排程/回调」的期限语义（确定性形态——deadline 后的竞态窗不可外部命中）
      const until = performance.now() + 5300
      while (performance.now() < until) await POLL(ARMED_POLL_MS)
    }
    if (opts.variant === 'confirm-symlink') {
      renameSync(tmp, join(reg.attemptDir, 'confirm-target.json'))
      symlinkSync(join(reg.attemptDir, 'confirm-target.json'), join(reg.attemptDir, 'confirm.json'))
    } else {
      renameSync(tmp, join(reg.attemptDir, 'confirm.json'))
    }
    result.confirmWritten = true
  }
}

function collectProtocol(reg: AttemptRegistration, result: FatalCaseResult, stderr: string): void {
  const protocol = readProtocol(reg.attemptDir)
  result.terminal = protocol.terminal
  result.fixtureTerminal = protocol.fixtureTerminal
  result.trapCalls = protocol.trapCalls
  result.nativeCalls = protocol.nativeCalls
  result.confirmConsumed = protocol.confirmConsumed
  result.scheduledWritten = protocol.scheduledWritten
  result.firedWritten = protocol.firedWritten
  result.stderrTail = stderr.split('\n').filter(Boolean).slice(-8)
  // 独立前置终态（返工 r1 F3）：outcome=precondition 且 reason=armed-unpublished
  // → attempt 记账面 terminal=armed-unpublished（区别于其它 precondition）
  const terminalStage: AttemptRecord['terminal'] = result.terminal?.outcome === 'uncaught' ? 'uncaught'
    : result.terminal?.outcome === 'bootstrap-failed' ? 'bootstrap-failed'
    : result.terminal?.outcome === 'precondition' && result.terminal.reason === 'armed-unpublished' ? 'armed-unpublished'
    : result.fixtureTerminal !== null ? (result.fixtureTerminal as AttemptRecord['terminal'])
    : result.armed === 'verified' ? null
    : 'precondition'
  updateAttemptRecord(reg.attemptId, { terminal: terminalStage })
}

/** 常规入口正例（六格之五）：真实 launchSynapse 起窗后由本驱动写同款合法 confirm */
export function writeRegularConfirm(attemptDir: string, triple: FatalTriple): void {
  const tmp = join(attemptDir, `.confirm-${Date.now()}.tmp`)
  writeFileSync(tmp, JSON.stringify(triple), { flag: 'wx', mode: 0o600 })
  renameSync(tmp, join(attemptDir, 'confirm.json'))
}

/** bootstrap-catch 前置：合法 userData 内写 workspaces 普通文件（readdir 到非目录=ENOTDIR） */
export function prepareBootstrapCatchUserData(): string {
  const ud = mkdtempSync(join(tmpdir(), 't3-fatal-ud-'))
  writeFileSync(join(ud, 'workspaces'), 'NOT-A-DIRECTORY', { flag: 'wx', mode: 0o600 })
  return ud
}

/** 静态负证（六格之六的数据面）：递归扫当前 out/main 可执行 js，拒 fixture 引用/
 * 固定 throw 字面量/confirm 读取/fixture 协议文件名（armed.json 是受控 main 的
 * 合法发布名——不在拒面；生产也无 fixture 的 trap/终态文件）。 */
export function scanProdOutForForbidden(): string[] {
  const out = join(process.cwd(), 'out', 'main')
  const forbidden: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 16) return
    const entries = readdirSync(dir)
    for (const name of entries) {
      const p = join(dir, name)
      let st
      try {
        st = lstatSync(p)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        walk(p, depth + 1)
        continue
      }
      if (!/\.(js|cjs|mjs)$/.test(name) || name.endsWith('.map')) continue
      let text = ''
      try {
        text = readFileSync(p, 'utf-8')
      } catch {
        continue
      }
      if (/fatal-probe|E2E_STAGE_UNCAUGHT|fixture-terminal|trap-calls/.test(text)) forbidden.push(`${p}: FORBIDDEN_FIXTURE_REFERENCE`)
      if (/confirm\.json|confirm\.consumed/.test(text)) forbidden.push(`${p}: confirm read`)
    }
  }
  walk(out, 0)
  return forbidden
}
