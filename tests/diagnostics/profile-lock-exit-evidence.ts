/**
 * [F-TESTSYS-01 T1-lock handoff·证据/退出纪律单源] 从专项 spec 的 finally 面抽出的
 * 纯逻辑＋进程/文件纪律件（launch-free 可锁定——定向 Vitest=
 * tests/diagnostics/profile-lock-exit-evidence.test.ts，零 Xvfb/零 Electron）。
 *
 * 消费方=tests/diagnostics/profile-lock-boundary.probe.ts（finally 面与受控 spawn）
 * ＋本模块定向测试。本件不含任何 @playwright/test 导入（回执轮询件仍在
 * profile-lock-probe-lib.ts）。
 *
 * 合约（r3.1 起如实变红）：
 * - 每次启动以 LaunchExitState 四态表示：not-started / initiated-no-handle /
 *   handle-obtained / exit-proven；judgeAllProvenExited 对 initiated-no-handle、
 *   handle-obtained（=关闭失败或未知）一律 false——joint-manifest 的
 *   allProvenExited 由此计算，不许「已发起无句柄/关闭失败/未知」记为全证实。
 * - archiveReceipts 逐份独立复制（一份失败不阻断其余，原件保留在 source），任何
 *   一份失败即 AggregateError（首败保序）——必需件归档失败=本专项不通过。
 * - ensureRealExit：信号发送后仍等真实 exit 事件；不以 proc.killed 当退出；超时/
 *   失败=不视为结束（调用方保留证据并记入失败，不吞）。
 * - AggregateError 组装恒以用例体原始失败为首（收尾失败追加其后，最后失败不得抹
 *   第一）。
 */
import { mkdir, copyFile } from 'node:fs/promises'
import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'

/** 固定夹具与固定产物/二进制（cwd=工作树根——playwright 运行口径） */
export const FIXTURE = join(process.cwd(), 'tests', 'fixtures', 'electron', 'profile-lock-probe', 'entry.cjs')
export const MAIN_ENTRY = join(process.cwd(), 'out', 'main', 'index.js')
export const ELECTRON_BIN = join(
  process.cwd(),
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
)
/** 裸脚本 Electron 的应用名/userData 目录名（本机实测锚定：$XDG_CONFIG_HOME/Electron） */
export const BARE_APP_NAME = 'Electron'
/** posix 短路径预算：TMPDIR 字节+scoped 套接字结构+NUL ≤ sun_path 108（同 core 口径，
 *  实测 114 bytes 即 FATAL——见仓外 t1-w7c-navigation-probe.log） */
export const POSIX_TMPDIR_BYTES_MAX = 67

/** 单个启动目标的退出证据四态 */
export type LaunchExitState = 'not-started' | 'initiated-no-handle' | 'handle-obtained' | 'exit-proven'

/** [T1-lock handoff] 全证实判定：仅当没有任何「已发起未得句柄」「已得句柄未证实
 *  退出」目标时为 true；not-started（本用例未尝试启动）与 exit-proven 均不算未证
 *  ——已发起无句柄/关闭失败/未知一律不许 allProvenExited=true。 */
export function judgeAllProvenExited(states: LaunchExitState[]): boolean {
  return !states.some((s) => s === 'initiated-no-handle' || s === 'handle-obtained')
}

/** 由子进程当前状态读退出证据：真实退出事件已见（exitCode/signalCode 非空）=
 *  exit-proven；否则=initiated-no-handle（发起后尚无退出证据——不猜）。 */
export function stateOfExitedChild(c: { exitCode: number | null; signalCode: string | null }): LaunchExitState {
  return c.exitCode !== null || c.signalCode !== null ? 'exit-proven' : 'initiated-no-handle'
}

export function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e))
}

export interface SpawnedProbe {
  child: ChildProcess
  exited: Promise<{ code: number | null; signal: string | null }>
}

/** 退出证据纪律：等真实 exit 事件；信号发送后仍有界等待；不以 proc.killed 当退出。
 *  超时/信号失败=不视为结束（调用方保留本轮目录与证据并记入失败）。 */
export async function ensureRealExit(c: ChildProcess, label: string, timeoutMs: number): Promise<{ code: number | null; signal: string | null }> {
  if (c.exitCode !== null || c.signalCode !== null) return { code: c.exitCode, signal: c.signalCode }
  return Promise.race([
    new Promise<{ code: number | null; signal: string | null }>((res) => c.once('exit', (code, signal) => res({ code, signal }))),
    new Promise<never>((_, rej) =>
      setTimeout(() => rej(new Error(`${label} 在 ${timeoutMs}ms 内未真实退出（终止信号已发送）——不视为结束，本轮目录与证据保留`)), timeoutMs)
    )
  ])
}

/** 本轮自有 ChildProcess 直启（不经 _electron.launch 握手/重试）；超时→仅对本已知
 *  实例发终止信号→等真实 exit 事件→以可区分「超时被杀」消息判负；信号发送失败/
 *  杀后仍未退出=不视为结束（可区分消息判负，保留目录与证据）。正常退出=原样透传
 *  code/signal（非零与超时杀可区分）。 */
export function spawnProbe(opts: { argv: string[]; env: Record<string, string>; executable?: string; timeoutMs?: number }): SpawnedProbe {
  const executable = opts.executable ?? ELECTRON_BIN
  const timeoutMs = opts.timeoutMs ?? 30_000
  const child = spawn(executable, opts.argv, { env: opts.env, stdio: ['ignore', 'pipe', 'pipe'], shell: false })
  const exited = new Promise<{ code: number | null; signal: string | null }>((res, rej) => {
    let killInitiated = false
    const timer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return
      killInitiated = true
      try {
        child.kill('SIGKILL')
      } catch (e) {
        console.error(`[profile-lock-boundary] 终止信号发送失败 pid=${child.pid}`, e)
        rej(new Error(`探针终止信号发送失败（不视为结束） pid=${child.pid}：${e instanceof Error ? e.message : String(e)}`))
        return
      }
      // 杀信号后仍等真实退出事件（本已知实例），再以可区分消息判负
      child.once('exit', () => {
        rej(new Error(`探针 ${timeoutMs}ms 未退出，终止信号后已真实退出（超时被杀——不是「未得锁」） pid=${child.pid}`))
      })
      // 杀后二次有界：仍无真实退出=不视为结束（可区分消息）
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          rej(new Error(`探针终止信号后 ${10_000}ms 仍无真实退出事件（不视为结束） pid=${child.pid}`))
        }
      }, 10_000)
    }, timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      rej(new Error(`spawn 失败（不是「未得锁」）：${e.message}`))
    })
    child.on('exit', (code, signal) => {
      if (killInitiated) {
        rej(new Error(`探针 ${timeoutMs}ms 未退出，终止信号后已真实退出（超时被杀——不是「未得锁」） pid=${child.pid}`))
        return
      }
      clearTimeout(timer)
      res({ code, signal })
    })
  })
  return { child, exited }
}

export interface ArchiveEntry {
  role: string
  source: string
  copied: boolean
  archived: string | null
  error: string | null
}

/** 归档失败时仍向联合清单交付逐份结果，不能把已复制的回执记为未复制。 */
export class ReceiptArchiveError extends AggregateError {
  constructor(readonly entries: ArchiveEntry[], message: string) {
    super(entries.filter((entry) => !entry.copied).map((entry) =>
      new Error(`${entry.role} 归档失败——原件保留在 ${entry.source}：${entry.error}`)
    ), message)
    this.name = 'ReceiptArchiveError'
  }
}

/** [T1-lock handoff] 必需件归档：逐份独立复制到 outputDir（nameFor 定名——runId 级
 *  隔离命名由调用方注入）。一份失败不阻断其余（原件保留在 source，错误逐份记录）；
 *  全部尝试后若存在任何失败即抛 AggregateError（首败保序）——调用方须把它记入
 *  收尾失败并判负，不得吞。 */
export async function archiveReceipts(
  outputDir: string,
  receipts: Array<{ role: string; source: string }>,
  nameFor: (role: string) => string
): Promise<ArchiveEntry[]> {
  const entries: ArchiveEntry[] = receipts.map(({ role, source }) => ({ role, source, copied: false, archived: null, error: null }))
  try {
    await mkdir(outputDir, { recursive: true })
  } catch (e) {
    const msg = `输出目录建立失败：${e instanceof Error ? e.message : String(e)}`
    for (const entry of entries) entry.error = msg
    throw new ReceiptArchiveError(entries, `必需件归档未完成——首败=${entries[0]?.role ?? '?'}（${msg}）`)
  }
  for (const entry of entries) {
    const name = nameFor(entry.role)
    try {
      await copyFile(entry.source, join(outputDir, name))
      entry.copied = true
      entry.archived = name
    } catch (e) {
      entry.error = e instanceof Error ? e.message : String(e)
    }
  }
  const failed = entries.filter((entry) => !entry.copied)
  if (failed.length > 0) {
    throw new ReceiptArchiveError(
      entries,
      `必需件归档未完成——首败=${failed[0]?.role ?? '?'}（${failed[0]?.error ?? ''}）；共 ${failed.length} 份未归档`
    )
  }
  return entries
}
