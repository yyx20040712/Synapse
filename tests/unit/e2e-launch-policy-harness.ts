/**
 * [F-TESTSYS-01 T2·返工 r3] 启动器定向自测受控件（假钟＋受控进程/等待器总装）。
 * 从 e2e-launch-policy.test.ts 抽出（r3 新增回归使原文件超 500 行预算——拆文件
 * 达成，不删注释；本件同受 ESLint max-lines 500 约束，定向亲测）。
 *
 * 框架建模口径（r3 阻断 1「退出即失效句柄」——平台实证 coreBundle.js:63072-63074：
 * process()=this._connection.toImpl?.(this)?.process()，应用进程退出→连接销毁→
 * toImpl 为 undefined→返回 undefined，再取 .pid 即 TypeError；审核岗实测
 * attempt-1→SIGKILL→retry-note→TypeError、无 attempt-2）：
 * - 受控 app 在其进程 emitExit 之后调用 process() 抛 TypeError（dispatcher 已销毁
 *   建模）。修复前实现杀后确认退出又调 procPid(app) 即触发；修复后实现只用兑现
 *   瞬间缓存的一次性句柄/PID。
 * - 受控首窗等待器按真实 Playwright 语义建模（r2 阻断 1 口径沿用）：未传 timeout
 *   ＝平台默认 30s 计时器（DEFAULT_PLAYWRIGHT_TIMEOUT，coreBundle.js:4264）；
 *   显式 {timeout:0}＝禁用平台计时器（`if (timeout)` 判定——0 不装计时器）。
 * - launch 等待器为裸 deferred（r3 阻断 2：生产不再传 timeout——平台默认 180s
 *   握手计时器在平台侧运行；本桩无计时器，迟到兑现/拒绝由测试显式驱动，与
 *   late-kill/late-fail 清理路径对账）。
 */
import {
  type LaunchAppLike,
  type LaunchDeps,
  type LaunchEventSink,
  type LaunchProcLike,
  type LaunchWindowLike
} from '../utils/e2e-launch'

// ── 假钟（单调、受控推进） ──

export interface FakeClock {
  nowMonoMs(): number
  startTimer(ms: number, onExpire: () => void): unknown
  cancelTimer(handle: unknown): void
  advance(ms: number): Promise<void>
}

export function makeFakeClock(): FakeClock {
  let now = 0
  let seq = 0
  const timers = new Map<number, { due: number; fn: () => void }>()
  return {
    nowMonoMs: () => now,
    startTimer: (ms, fn) => {
      seq += 1
      timers.set(seq, { due: now + ms, fn })
      return seq
    },
    cancelTimer: (handle) => {
      timers.delete(handle as number)
    },
    advance: async (ms) => {
      const target = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.due <= target).sort((a, b) => a[1].due - b[1].due)
        const next = due[0]
        if (next === undefined) break
        timers.delete(next[0])
        now = Math.max(now, next[1].due)
        next[1].fn()
        await Promise.resolve()
      }
      now = target
    }
  }
}

/** 真实 Playwright 等待器到界的错误形状（name=TimeoutError） */
export function platformTimeoutError(what: string): Error {
  return Object.assign(new Error(`平台等待器到界：${what}`), { name: 'TimeoutError' })
}

// ── 受控进程/应用 ──

export interface Deferred<T> {
  promise: Promise<T>
  resolve(v: T): void
  reject(e: unknown): void
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export interface ControlledProc extends LaunchProcLike {
  signals: string[]
  emitExit(code: number | null, signal: string | null): void
}

export interface ControlledCall {
  opts: { cwd?: string; args: string[]; env: Record<string, string> }
  proc: ControlledProc
  app: LaunchAppLike
  win: LaunchWindowLike
  launchDeferred: Deferred<LaunchAppLike>
  firstWindowDeferred: Deferred<LaunchWindowLike>
  /** 首窗等待器收到的 options（r2 阻断 1 断言面：单一控制方={timeout:0}） */
  firstWindowOptionsSeen: Array<{ timeout?: number } | undefined>
  resolveLaunch(app: LaunchAppLike): void
  rejectLaunch(e: unknown): void
  resolveFirstWindow(win: LaunchWindowLike): void
  rejectFirstWindow(e: unknown): void
}

/** 真实 Playwright 首窗等待器默认上界（未传 timeout 时的平台默认 30s） */
export const PLATFORM_DEFAULT_WAIT_MS = 30_000

function makeControlledCall(order: string[], index: number, clock: FakeClock): ControlledCall {
  const exitWaiters: Array<(...args: unknown[]) => void> = []
  let killedFlag = false
  // r3 阻断 1 模型：emitExit 之后框架 dispatcher 已销毁——process() 不可再调
  let exited = false
  const proc: ControlledProc = {
    pid: 4000 + index,
    get killed() {
      return killedFlag
    },
    signals: [],
    kill(sig: string) {
      killedFlag = true
      proc.signals.push(sig)
      order.push(`kill-${index}`)
      return true
    },
    once(_event: string, listener: (...args: unknown[]) => void) {
      exitWaiters.push(listener)
      return proc
    },
    emitExit(code, signal) {
      exited = true
      order.push(`exit-emit-${index}`)
      for (const w of exitWaiters.splice(0)) w(code, signal)
    }
  }
  const launchDeferred = deferred<LaunchAppLike>()
  const firstWindowDeferred = deferred<LaunchWindowLike>()
  let firstWindowTimer: unknown = null
  const firstWindowOptionsSeen: Array<{ timeout?: number } | undefined> = []
  const win: LaunchWindowLike = {
    waitForLoadState: async (state: string) => {
      order.push(`dcl-${state}`)
    }
  }
  const app: LaunchAppLike = {
    firstWindow: (options?: { timeout?: number }) => {
      order.push(`firstWindow-${index}`)
      firstWindowOptionsSeen.push(options)
      // 真实 Playwright 语义建模：未传 timeout=平台默认 30s 计时器；显式 0=禁用
      const bound = options === undefined || options.timeout === undefined ? PLATFORM_DEFAULT_WAIT_MS : options.timeout
      if (bound !== 0) {
        firstWindowTimer = clock.startTimer(bound, () => firstWindowDeferred.reject(platformTimeoutError('firstWindow')))
      }
      return firstWindowDeferred.promise
    },
    // 退出后句柄即失效（P3）：toImpl 销毁→返回 undefined→取 pid 抛 TypeError
    process: () => {
      if (exited) {
        throw new TypeError("Cannot read properties of undefined (reading 'pid')——模型：应用退出后框架 dispatcher 已销毁（r3 阻断 1）")
      }
      return proc
    },
    evaluate: async (fn) => {
      order.push(`evaluate-${index}`)
      fn({ BrowserWindow: { getAllWindows: () => [{ show: () => { order.push('show') } }] } })
      return undefined
    },
    context: () => ({
      setDefaultTimeout: (ms: number) => {
        order.push(`ctxTimeout-${ms}`)
      }
    }),
    close: async () => {
      order.push(`close-${index}`)
    }
  }
  const settle = (d: Deferred<unknown>, timer: unknown, v: unknown) => {
    clock.cancelTimer(timer)
    ;(d.resolve as (v: unknown) => void)(v)
  }
  return {
    opts: { args: [], env: {} },
    proc,
    app,
    win,
    launchDeferred,
    firstWindowDeferred,
    firstWindowOptionsSeen,
    resolveLaunch: (a) => {
      ;(launchDeferred.resolve as (v: unknown) => void)(a)
    },
    rejectLaunch: (e) => {
      launchDeferred.reject(e)
    },
    resolveFirstWindow: (w) => settle(firstWindowDeferred, firstWindowTimer, w),
    rejectFirstWindow: (e) => {
      if (firstWindowTimer !== null) clock.cancelTimer(firstWindowTimer)
      firstWindowDeferred.reject(e)
    }
  }
}

// ── 总装：假钟＋受控 launch/firstWindow（经 asLaunchHang 组合＝生产同一转换）＋内存事件出口 ──

export interface Harness {
  clock: FakeClock
  order: string[]
  events: Array<Record<string, unknown> & { kind: string }>
  notes: string[]
  calls: ControlledCall[]
  deps: LaunchDeps
  flush(): Promise<void>
  eventKinds(): string[]
}

export function makeHarness(): Harness {
  const clock = makeFakeClock()
  const order: string[] = []
  const events: Array<Record<string, unknown> & { kind: string }> = []
  const notes: string[] = []
  const calls: ControlledCall[] = []
  // r3 阻断 2：launch opts 不含 timeout（平台默认 180s 握手有界后备在平台侧；
  // 桩只记录调用面，迟到兑现/拒绝由测试显式驱动）
  const launch = (opts: { cwd?: string; args: string[]; env: Record<string, string> }): Promise<LaunchAppLike> => {
    const index = calls.length + 1
    const call = makeControlledCall(order, index, clock)
    call.opts = opts
    calls.push(call)
    order.push(`launch-${index}`)
    return call.launchDeferred.promise
  }
  const firstWindow = (app: LaunchAppLike): Promise<LaunchWindowLike> => app.firstWindow({ timeout: 0 })
  const sink: LaunchEventSink = {
    runId: () => 'lr-unit-test-runid',
    writeAttemptEvent: (ev) => {
      events.push({ kind: 'attempt', ...ev })
      order.push(`attempt-${ev.attempt}`)
    },
    writeOutcomeEvent: (ev) => {
      events.push({ kind: 'outcome', ...ev })
    }
  }
  const deps: LaunchDeps = {
    launch,
    firstWindow,
    nowMonoMs: clock.nowMonoMs,
    startTimer: clock.startTimer,
    cancelTimer: clock.cancelTimer,
    sink,
    note: (m) => {
      notes.push(m)
      order.push('note')
    }
  }
  const flush = async (): Promise<void> => {
    await new Promise((r) => setTimeout(r, 0))
  }
  const eventKinds = (): string[] => events.map((e) => `${e.kind}:${String(e.outcome ?? '')}`)
  return { clock, order, events, notes, calls, deps, flush, eventKinds }
}

/** 捕获拒绝值（同一 Error 对象身份断言用） */
export async function captureRejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p
  } catch (e) {
    return e
  }
  throw new Error('预期拒绝未发生')
}

export const PRIVATE_OPTS = { userData: '/u/iso', groupPhase: 'w2-isolation', buildDir: '/builds/w2-isolation', rollout: 'lineage', waitDomContentLoaded: true } as const
