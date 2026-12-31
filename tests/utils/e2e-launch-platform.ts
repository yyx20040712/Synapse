/**
 * [F-TESTSYS-01 T2·T3] 平台裸面与挂起签名（迁自 tests/utils/e2e-launch.ts——
 * 返工 r1 F6 行数预算迁移，注释随迁；调用方经 e2e-launch 再导出保持既有导入
 * 路径，对象身份不变）。
 *
 * - platformLaunch：裸平台启动，不传 timeout——平台默认 180s 握手计时器在位
 *   （r3 阻断 2 回退；T2 30s 策略计时器是先到的控制方，平台后备只在其迟到终
 *   局时经清理路径衔接）。
 * - platformFirstWindow：{timeout:0} 显式禁用平台默认计时器（平台默认同为 30s，
 *   coreBundle.js:4264），唯一 30s 控制方=T2 策略计时器（r2 阻断 1 修正保留）。
 * - LaunchHangError/asLaunchHang：平台超时 → 挂起签名（唯一转换口；确定性错误
 *   原样透传——错误对象身份保持）。
 * - withLaunchHangBound：上界竞速（唯一 30s 控制方）：p 先到即透传；到点未决=
 *   reject 挂起签名。透传路径经 asLaunchHang 兜底转换（只防注入桩/未来平台行
 *   为漂移的漏网）。
 * - waitForExitVia/procExitOnce：子进程退出观察裸面（exit 事件一次性包装——
 *   无上界=应用寿命由用例/teardown 决定，观察不构成控制方；有界=杀后确认上
 *   界）。传入的是兑现瞬间缓存的一次性 proc（句柄失效模型）。
 */
import type { LaunchAppLike, LaunchDeps, LaunchProcLike, LaunchWindowLike } from './e2e-launch.js'
// @ts-expect-error Node 24 原生装载启动器需要显式 .ts（TS5097）
import { newCaseDirectory } from './g0-scratch.ts'
// @ts-expect-error Node 24 原生装载启动器需要显式 .ts（TS5097）
import { launchInWriterScope } from './windows-writer-launch.ts'

/** 启动挂起型失败的有界等待上界（30s——口径与出处见 e2e-launch 件头注） */
export const LAUNCH_BOUND_MS = 30_000

/** 杀后退出确认上界（SIGKILL 常态毫秒级退出；10s=数十倍余量）。同 userData 重试
 *  的前提是确认旧实例已退出——确认到界未果即直抛，不带锁不确定性重试 */
export const EXIT_CONFIRM_BOUND_MS = 10_000

/** 启动挂起签名的可识别错误（[复审 review4 警告1] 重试只认它——其他启动异常
 *  清理后直抛，不给确定性失败借道重试转绿的机会） */
export class LaunchHangError extends Error {}

/** 平台等待器到界的错误形状判定（Playwright 统一 name='TimeoutError'） */
function isPlatformTimeout(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: string }).name === 'TimeoutError'
}

/** 平台超时 → 挂起签名（唯一转换口；确定性错误原样透传——错误对象身份保持） */
export function asLaunchHang(e: unknown, what: string, boundMs: number): unknown {
  if (isPlatformTimeout(e)) {
    return new LaunchHangError(`[e2e-launch] 启动挂起签名：${what} 超过 ${boundMs}ms（平台等待器到界）`)
  }
  return e
}

/** 平台启动（裸）：不传 timeout——平台默认 180s 握手计时器在位（r3 阻断 2 回退；
 *  T2 30s 策略计时器仍是先到的控制方，平台后备只在其迟到终局时经清理路径衔接） */
export async function platformLaunch(opts: { cwd?: string; args: string[]; env: Record<string, string> }): Promise<LaunchAppLike> {
  const { _electron, test } = await import('@playwright/test')
  // [F-G0RECLAIM-01] 默认临时目录可能在退出后留存。每次启动前登记新目录，不凭名称追认。
  const options = process.platform === 'linux' && process.env.SYNAPSE_E2E_CALL_ID
    ? { ...opts, artifactsDir: await newCaseDirectory('playwright', test.info()) }
    : opts
  const open = () => _electron.launch(options)
  return (await (process.platform === 'win32' ? launchInWriterScope(open) : open())) as unknown as LaunchAppLike
}

/** 平台首窗等待（裸）：{timeout:0} 显式禁用平台默认计时器——唯一 30s 控制方=策略计时器 */
export async function platformFirstWindow(app: LaunchAppLike): Promise<LaunchWindowLike> {
  return app.firstWindow({ timeout: 0 })
}

/** 上界竞速（唯一 30s 控制方）：p 先到即透传；到点未决=reject 挂起签名。透传路
 *  径经 asLaunchHang 兜底转换（只防注入桩/未来平台行为漂移的漏网） */
export function withLaunchHangBound<T>(deps: LaunchDeps, p: Promise<T>, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = deps.startTimer(LAUNCH_BOUND_MS, () =>
      reject(new LaunchHangError(`[e2e-launch] 启动挂起签名：${what} 超过 ${LAUNCH_BOUND_MS}ms`))
    )
    p.then(
      (v) => {
        deps.cancelTimer(timer)
        resolve(v)
      },
      (e) => {
        deps.cancelTimer(timer)
        reject(asLaunchHang(e, what, LAUNCH_BOUND_MS))
      }
    )
  })
}

/** 等子进程真实退出（exit 事件）或到确认上界（timedOut=true） */
export function waitForExitVia(
  deps: LaunchDeps,
  proc: LaunchProcLike,
  boundMs: number
): Promise<{ code: number | null; signal: string | null; timedOut: boolean }> {
  return new Promise((resolve) => {
    let settled = false
    const timer = deps.startTimer(boundMs, () => {
      if (settled) return
      settled = true
      resolve({ code: null, signal: null, timedOut: true })
    })
    proc.once('exit', (...args: unknown[]) => {
      if (settled) return
      settled = true
      deps.cancelTimer(timer)
      const code = typeof args[0] === 'number' ? args[0] : null
      const signal = typeof args[1] === 'string' ? args[1] : null
      resolve({ code, signal, timedOut: false })
    })
  })
}

/** 应用退出观察（无上界——应用寿命由用例/teardown 决定，观察不构成控制方）。
 *  传入的是兑现瞬间缓存的一次性 proc（句柄失效模型） */
export function procExitOnce(proc: LaunchProcLike): Promise<{ code: number | null; signal: string | null }> {
  return new Promise((resolve) => {
    proc.once('exit', (...args: unknown[]) => {
      const code = typeof args[0] === 'number' ? args[0] : null
      const signal = typeof args[1] === 'string' ? args[1] : null
      resolve({ code, signal })
    })
  })
}
