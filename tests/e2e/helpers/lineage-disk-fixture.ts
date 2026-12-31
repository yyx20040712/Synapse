/**
 * [Task 4-B / V09-B] 受控 profile 夹具（tests-only；B/C/W 共用的统一出口）——旧脉络图恢复文件
 * 退役后，真窗「启动、课题切换、正常退出、同目录再开」不触碰旧件的取证面。
 *
 * 本件两部分：
 * 1. 再导出 lineage-disk-guard（样本、清单、目录事件监测、灵敏度哨兵、受护 profile）——C/W 只从
 *   本件导入，守卫件的内部拆分不改调用方。
 * 2. 受控 profile 生命周期：经调用方给的启动器（缺省=仓库 e2e-env.launch）开窗；缓存进程句柄；
 *    读受控身份；真实关窗后等真实子进程退出（有界）；启动未完成与失败路径的清理收尾。
 *
 * 边界：
 * - 注册通道与身份都只能在首窗之后读取——这是测试侧最早可观测时点，不称启动前监测；启动全段
 *   的 Node 文件访问由 V09-A（真实 bootstrap＋fs 包装登记）证明。
 * - 退出证据只有一个来源：真实子进程的 exit 事件（上界内到达才算退出）。退出事实在等待结束的
 *   那一刻取定；其后的 Playwright 侧收尾一律走同一条有界清理，不作证据。清理（closeForCleanup、
 *   退出后的收尾、启动未完成的收尾）同样不作退出证据。
 * - closeNormally 的三种「没有走真实关窗」都直接抛错：调用时进程已经退出、本例目标窗已不在、
 *   主进程没有任何窗口。提前的退出（包括退出码 0）不计为正常关窗，也不拿之后的进程退出充数。
 * - 退出等待到界时不做无界等待：交给同一条有界清理收掉本例进程，超时失败照常返回。
 * - 生命周期里被拦下继续走的异常一律落诊断行（T4B-SESSION-DIAG），不无痕吞掉；清理只打诊断、
 *   不抛错，所以不会覆盖用例的第一个业务失败。清理未获退出确认时另打诊断——Linux 当例审计还会
 *   以未封账让该例失败。
 * - 清理只处理本会话自己启动的进程（仍未退出才 SIGKILL）；不清任何文件，Singleton* 只由
 *   Chromium 产生。
 * - 所有上界等待到点即清定时器，不留悬挂 timer。
 * - 行数预算靠语句合并达成（短字段同行），头注与各段约束全文保留。
 */
import type { ChildProcess } from 'node:child_process'
import type { ElectronApplication, Page } from '@playwright/test'
import { launch } from '../e2e-env'
import { lastAttemptRecord } from '../../utils/controlled-attempt'
import type { CheckWriter } from '../../utils/windows-writer-launch'
import { readNativeCalls } from '../../utils/controlled-dialog'

export * from './lineage-disk-guard'

/** 真实关窗后等真实退出的上界（干净态宽限 1s；脏态定时 5s 后才进确认） */
const EXIT_WAIT_MS = 20_000
/** 清理路径杀自己的实例后等退出确认的上界 */
const EXIT_CONFIRM_MS = 10_000
/** 主进程与渲染进程 console 行里指认旧域的词 */
const LEGACY_MENTION_RE = /recovery\/(peek|save|read|release)|恢复副本/

// ── 受控 profile 生命周期 ──

export interface LaunchIdentity {
  attemptId: string
  launchId: string | null
  ledgerRunId: string | null
  runId: string
  userDataDir: string
  attemptDir: string
}
/** Linux 受控 main 的对话框出口计数（进程退出后读终局证据） */
export interface NativeCallsFact { open: number; save: number; message: number; errorBox: number; nativeDelegated: number }
export interface ExitFact {
  /** 真实子进程的 exit 事件在上界内到达 */
  exited: boolean
  timedOut: boolean
  code: number | null
  signal: string | null
  /** Linux：本次启动全程的对话框出口计数；其他平台没有该证据面=null */
  nativeCalls: NativeCallsFact | null
}
/** 退出等待的结果形状（退出码、信号、是否到界）——显式给 bounded 的类型实参，不靠字面量推断 */
type ExitOutcome = Pick<ExitFact, 'code' | 'signal' | 'timedOut'>

/** 干净正常退出的期望值：真实退出、退出码 0、无信号；Linux 另要求全程零对话框调用 */
export function expectedCleanExit(): ExitFact {
  return {
    exited: true, timedOut: false, code: 0, signal: null,
    nativeCalls: process.platform === 'linux' ? { open: 0, save: 0, message: 0, errorBox: 0, nativeDelegated: 0 } : null
  }
}

export interface ProfileSession {
  readonly profile: string
  readonly app: ElectronApplication
  readonly win: Page
  /** Linux 受控身份（启动器登记的 attempt/launch/run）；其他平台=null */
  readonly identity: LaunchIdentity | null
  /** 启动器返回的进程号（启动兑现时缓存——退出后 app.process() 失效；Windows 可能是外壳） */
  readonly pid: number | null
  /** 首窗后最早可观测时点：main 实际注册的 invoke 通道名（排序） */
  channels(): Promise<string[]>
  /** 自启动起，主进程与渲染进程 console 行里指认旧域的条数 */
  legacyConsoleMentions(): number
  /**
   * 真实关窗→等真实退出（有界）→有界收尾。调用时进程已退出、本例目标窗已不在、或主进程没有任何
   * 窗口，都直接抛错（没有走真实关窗）；等待到界返回 timedOut:true（已先做有界清理）
   */
  closeNormally(): Promise<ExitFact>
  /** 清理收尾（不作退出证据）：用例未走完时的会话收尾，只处理本会话自己的进程 */
  closeForCleanup(): Promise<void>
}

/** 诊断出口：被拦下继续走的异常都落一行，不无痕吞掉；诊断不参与任何判定 */
const diag = (pid: number | null, what: string, detail: unknown): void => {
  const text = detail instanceof Error ? detail.message : String(detail)
  console.error(`T4B-SESSION-DIAG ${JSON.stringify({ pid, what, detail: text })}`)
}

/** 上界等待：任一侧落定即清定时器（不留悬挂 timer）；到点返回 onTimeout 的值，不抛错 */
function bounded<T>(pending: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<T>((resolveTimeout) => {
    timer = setTimeout(() => resolveTimeout(onTimeout()), ms)
  })
  return Promise.race([pending, timeout]).finally(() => clearTimeout(timer))
}

interface ExitFactRaw { code: number | null; signal: string | null }
interface ExitWatch {
  /** 真实子进程的 exit 事实；建立时进程已退则立即给事实 */
  promise: Promise<ExitFactRaw>
  /** exit 是否已被观察到（已观察到时清理不再发信号） */
  seen(): boolean
}

/** 退出观察（句柄是启动兑现时缓存的那个——进程退出后 app.process() 失效，不再调用） */
function armExit(proc: ChildProcess): ExitWatch {
  let seen = proc.exitCode !== null || proc.signalCode !== null
  let resolveExit: (fact: ExitFactRaw) => void = () => undefined
  const promise = new Promise<ExitFactRaw>((resolve) => {
    resolveExit = resolve
  })
  if (seen) resolveExit({ code: proc.exitCode, signal: proc.signalCode })
  else {
    proc.once('exit', (code, signal) => {
      seen = true
      resolveExit({ code, signal })
    })
  }
  return { promise, seen: () => seen }
}

function linuxIdentity(): LaunchIdentity | null {
  if (process.platform !== 'linux') return null
  const record = lastAttemptRecord()
  if (record === null || record.channel !== 't2') throw new Error('T4B：Linux 启动后本例没有已登记的受控 attempt——身份缺证，不继续')
  return {
    attemptId: record.attemptId, launchId: record.launchId ?? null, ledgerRunId: record.ledgerRunId ?? null,
    runId: record.runId, userDataDir: record.userDataDir, attemptDir: record.attemptDir
  }
}

type Launcher = (userData: string) => Promise<ElectronApplication>

/**
 * 收掉本会话自己启动且仍未退出的进程——只用于清理，不作退出证据。本件里 Playwright 的 app.close()
 * 只在这里调用，且有上界。只打诊断、不抛错，所以调用它的路径仍把最初的真实失败原样交给用例。
 */
async function collectOwnProcess(app: ElectronApplication, proc: ChildProcess, exitWatch: ExitWatch, state: { collected: boolean }): Promise<void> {
  const pid = proc.pid ?? null
  try {
    if (!state.collected) {
      await bounded(
        app.close().then(
          () => undefined,
          (e: unknown) => diag(pid, '清理关窗被拒', e)
        ),
        EXIT_WAIT_MS,
        () => undefined
      )
      state.collected = true
    }
    if (!exitWatch.seen()) {
      diag(pid, '清理：关窗未使进程退出，已对本会话自己启动的实例发 SIGKILL', '')
      proc.kill('SIGKILL')
    }
    const confirmed = await bounded(
      exitWatch.promise.then(() => true),
      EXIT_CONFIRM_MS,
      () => false
    )
    if (!confirmed) diag(pid, '清理：退出未获确认（进程可能仍在）——清理不作退出证据', '')
  } catch (e) {
    diag(pid, '清理本身抛错', e)
  }
}

/**
 * 打开一个受控 profile 会话：启动→缓存进程句柄与退出观察→首窗→读身份。启动器缺省=仓库
 * e2e-env.launch（常规档）；历史组等私有产物档调用方可传自己的 launchSynapse 包装。
 * 取得句柄之后的任何一步抛错，都先收掉本例自己启动的进程再把原错抛回。
 * 会话用完必须走 closeNormally（作退出证据）或 closeForCleanup（仅清理）之一。
 */
export async function openProfile(profile: string, launchProfile: Launcher = launch, checkWriter?: CheckWriter): Promise<ProfileSession> {
  const app = await launchProfile(profile)
  let proc: ChildProcess
  try {
    proc = app.process()
  } catch (e) {
    // 取不到句柄=进程此刻已经退出，没有活进程可遗留；只收掉 Playwright 侧的连接（有界）
    diag(null, '启动后取不到进程句柄（进程已退出？）', e)
    await bounded(
      app.close().catch((closeError: unknown) => diag(null, '取不到句柄后的 Playwright 连接收尾被拒', closeError)),
      EXIT_WAIT_MS,
      () => undefined
    )
    throw e
  }
  const pid = proc.pid ?? null
  const exitWatch = armExit(proc)
  const state = { collected: false }
  try {
    const win = await app.firstWindow()
    if (process.platform === 'win32') {
      // 首窗时取身份，避免在未交付正文和强退之间添加异步操作。只观察，不按诊断 PID 结束进程。
      const main = await app.evaluate(({ app }, dir) => ({
        pid: process.pid, parent: process.ppid, profileMatches: app.getPath('userData') === dir
      }), profile)
      proc.once('exit', () => {
        let state = 'alive'
        try {
          process.kill(main.pid, 0)
        } catch (error) {
          state = (error as NodeJS.ErrnoException).code === 'ESRCH' ? 'gone' : 'unknown'
        }
        console.log('T4-WINDOWS-EXIT', JSON.stringify({ launcher: pid, main, state }))
      })
      checkWriter?.(proc, main)
    }
    let mentions = 0
    const note = (text: string): void => {
      if (LEGACY_MENTION_RE.test(text)) mentions += 1
    }
    app.on('console', (message) => note(message.text()))
    win.on('console', (message) => note(message.text()))
    // 身份在启动兑现时缓存（同例再启动会覆盖「最近一次登记」）
    const identity = linuxIdentity()
    return {
      profile, app, win, identity, pid,
      channels: () =>
        app.evaluate((electronMod) => {
          const ipcMain = (electronMod as unknown as { ipcMain: { _invokeHandlers: Map<string, unknown> } }).ipcMain
          return [...ipcMain._invokeHandlers.keys()].sort()
        }),
      legacyConsoleMentions: () => mentions,
      closeNormally: async () => {
        // 调用时进程已经退出：没有走真实关窗。提前的退出（哪怕退出码是 0）不计为正常关窗——直接失败
        if (exitWatch.seen()) {
          throw new Error('T4B：closeNormally 调用时进程已经退出——没有走真实关窗，提前的退出不计为正常退出')
        }
        // 本例目标窗=本会话拿到的首窗。它已不在，或主进程一个窗口都没有，就没有可关的目标：直接抛错，
        // 不拿之后的进程退出充数。往返途中进程退出会让 evaluate 被拒——是否真退出只看 exit 事实
        if (win.isClosed()) throw new Error('T4B：本例目标窗（首窗）已关闭——没有可关的目标，未走真实关窗')
        const issued = await app
          .evaluate((electronMod) => {
            const windows = (electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ close(): void }> } }).BrowserWindow.getAllWindows()
            const count = windows.length
            for (const window of windows) window.close()
            return count
          })
          .then(
            (count) => ({ ok: true as const, count }),
            (e: unknown) => ({ ok: false as const, error: e })
          )
        if (!issued.ok) diag(pid, '关窗命令未返回（多为主进程在往返中退出）', issued.error)
        else if (issued.count < 1) {
          throw new Error('T4B：关窗命令发现主进程没有任何窗口——没有本例目标窗，未走真实关窗')
        }
        // 退出事实在这里取定：真实子进程的 exit 事件，上界内到达才算退出。其后的收尾不参与证据
        const outcome = await bounded<ExitOutcome>(
          exitWatch.promise.then((fact): ExitOutcome => ({ code: fact.code, signal: fact.signal, timedOut: false })),
          EXIT_WAIT_MS,
          (): ExitOutcome => ({ code: null, signal: null, timedOut: true })
        )
        // 真实退出后只做有界收尾；等待到界时由同一条清理收掉本例进程，超时失败照常返回
        await collectOwnProcess(app, proc, exitWatch, state)
        if (outcome.timedOut) return { exited: false, timedOut: true, code: null, signal: null, nativeCalls: null }
        // native-calls.json 属本次启动的 attempt 目录：进程退出后读终局证据；文件缺席=null（不当零）。
        // 只取五个计数——文档另有 schema 字段，不进退出事实
        const calls = identity === null ? null : readNativeCalls(identity.attemptDir)
        const nativeCalls = calls === null ? null : { open: calls.open, save: calls.save, message: calls.message, errorBox: calls.errorBox, nativeDelegated: calls.nativeDelegated }
        return { exited: true, timedOut: false, code: outcome.code, signal: outcome.signal, nativeCalls }
      },
      closeForCleanup: () => collectOwnProcess(app, proc, exitWatch, state)
    }
  } catch (e) {
    await collectOwnProcess(app, proc, exitWatch, state)
    throw e
  }
}
