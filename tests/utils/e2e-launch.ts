/**
 * [F-TESTSYS-01 T2·返工 r3] 统一 Electron 启动器——只负责生命周期，不改变产品开窗。
 * 常规与 9 个私有 launch 的生命周期单源（迁自 tests/e2e/e2e-env.ts launch() 与
 * 各档本地 launchIsolation/launchRegular；注释随迁）。
 *
 * 生命周期策略（plan-v3 §4 T2＋§6-4b 按建议裁决，handoff-approved-execution）：
 * - 启动阶段分 launch 无句柄段、firstWindow 有句柄段、首窗 visibility/show、
 *   DOM/动作、close/worker teardown；记录单调耗时、runId/组相/launchId/attempt、
 *   已知 PID 与退出状态（launch_attempt/launch_outcome 事件，落点单源=
 *   tests/utils/e2e-launch-log.mjs）。
 * - launch_attempt 事件在实际调用 _electron.launch 之前写入；写事件失败=不启动。
 * - 超时权威矩阵（r3 阻断 2——审核岗否决裁决回退）：
 *   · launch 段：不传 timeout——平台默认 180s 握手有界后备在位（TimeoutSettings
 *     ._launchTimeout 缺省 DEFAULT_PLAYWRIGHT_LAUNCH_TIMEOUT=180000，coreBundle
 *     .js:4265/57171 实证；r2 的 timeout:0 取消该后备被否决）；T2 策略计时器
 *     30s 先到即挂起签名。
 *   · 无句柄段到界：直抛、不重试（不与迟到实例抢单实例锁，§6-4b）；迟到兑现按
 *     kill 返回值记账（r5 阻断 1）——SIGKILL 返回 true 写 late-kill 行=已发出
 *     信号未确认退出、返回 false 写 late-kill-unconfirmed 行=信号未发出保留已知
 *     PID、句柄查询/发信号同步抛异常同写 late-kill-unconfirmed（pid=null）；迟到
 *     拒绝（平台 180s 到界/进程死）写 late-fail 行——已直抛路径的清理衔接，不留
 *     未处理拒绝、不重试、不再抛。
 *   · firstWindow 段：{timeout:0} 显式禁用平台默认计时器（平台默认同为 30s，
 *     coreBundle.js:4264），唯一 30s 控制方=T2 策略计时器（r2 阻断 1 修正保留）。
 * - firstWindow 有句柄段到界：杀自己的实例（SIGKILL——userData 为一次性测试
 *   目录，无优雅保存诉求）→确认退出→同 userData 恰重试一次（重试打
 *   LAUNCH-HANG-RETRY 标记，可 grep 计数入 flake 台账年度对账）→再次超时走红。
 *   退出确认到界未果=不带着「旧实例可能仍持锁」的不确定性重试→直抛。
 * - 确定性启动失败（非挂起签名异常）清理后直抛——不给第二次「环境已变而碰巧
 *   成功」转绿的机会（[复审 review4 警告1]）；一次确定性启动失败、用例动作、
 *   teardown 都不借此重试。
 * - 挂起签名缓解出处：[e2e-hang-mitigation / 用户裁决 2026-11-24①]，健康启动
 *   本机 3–8s 出窗（hang-probe 实证），30s=4–10 倍余量；CI 慢机由 config 的
 *   retries:1 另行兜底。
 * - 句柄失效模型（r3 阻断 1）：app.process() 在 launch 兑现瞬间至多调用一次，
 *   proc/PID 即刻缓存；杀后/退出确认后/退出观察回写只用缓存——应用进程退出即
 *   销毁 dispatcher，process() 客户端实现 toImpl?.(this)?.process() 在销毁对象
 *   上取 _object 时抛 TypeError（reading '_object'——coreBundle.js:63072 与探针
 *   A/t2-r4-probe6-teardown/probe6-teardown.log 实测，非返回 undefined；审核岗
 *   实测 attempt-1→SIGKILL→retry-note→TypeError、无 attempt-2）。
 * - 应用退出留证（r2 阻断 5＋r3 阻断 6b）：句柄缓存后立即武装退出观察（先于
 *   firstWindow——show/DCL 段崩溃的退出也留证）；app-exit 行带 phase
 *   （killed/close/worker-teardown/unknown——r4 阻断 6：无 close() 调用观测的
 *   优雅退出不可归因即记 unknown；r5 阻断 2：close 已调用但无可归因帧→
 *   unknown；close 起源经原位补丁 app.close 的栈帧归属标注，证据口径非控制流）
 *   与 sinceOkMs 单调耗时；worker
 *   被强杀而退出未确认的启动，轮收口经 markPendingAppExitsUnconfirmed 显式补
 *   app-exit-unconfirmed 行——SIGKILL 下钩子不执行，由父层判缺证
 *   （scanLedgerLaunches→round-end extra）——不留静默。
 * - 逻辑启动标识（r2 阻断 2＋r3 阻断 3）：launchId 由 e2e-launch-log.mjs
 *   nextLaunchId() 铸造——会话前缀跨进程唯一（两个独立进程绑同一父轮不再
 *   同号），重试共用同一 launchId、attempt 区分；（runId, launchId, attempt）
 *   唯一对账。
 *
 * 各档口径（本件不合并、不收紧）：
 * - 常规档：out/main/index.js、context 级默认超时 60s（[ciatimeout-a2]——
 *   _electron.launch 自建 BrowserContext 不吃 playwright.config 的 use.
 *   actionTimeout）、无 DOMContentLoaded 等待。
 * - 私有产物档（隔离与常规负向）：各自产物目录 cwd＋args:['.']、既有
 *   rollout/退出确认覆盖、首窗显式 show 兜底（[w8-e2e-show]——本地 xvfb 下
 *   ready-to-show 可因首帧合成不产出而不触发）＋DOMContentLoaded 等待。
 * - 不改 src/main/windows/main-window.ts:140；不搬 seed/断言（迁移→关→种子→
 *   同库重启次序仍在各调用方）。
 *
 * 模块加载即成轮（r3 阻断 5 收口）：仅 Playwright worker 进程
 * （框架实名 TEST_WORKER_INDEX 在场——r4 阻断 4 修正）加载本模块才自铸兜底轮——CLI 收集进程
 * 不再自铸 0 次轮（修复前 CLI 轮与 worker 轮分裂成两份互不关联的完整记录）；
 * 执行轮由父层成轮（W5/W8 runner 包裹各相、global-setup 包裹 CLI 全程），收集
 * 模式（--list）零轮记录。单测经 e2e-launch-test-bootstrap 设
 * SYNAPSE_LAUNCH_LOG_DISABLE=1 关闭。
 * 依赖注入缝（launch/firstWindow/单调钟/定时器/事件出口/标记出口）仅供
 * tests/unit/e2e-launch-policy.test.ts 假钟＋受控进程定向自测；生产调用不传 deps。
 */
import {
  armAppExitWatch,
  classifyCloseOrigin,
  classifyExitPhase,
  disarmAppExitWatch,
  ensureWorkerRound,
  markPendingAppExitsUnconfirmed,
  nextLaunchId,
  registerRoundExitFinalizer
} from './e2e-launch-log.mjs'
import type { CloseOrigin, LaunchEventSink } from './e2e-launch-log.mjs'
export type { LaunchEventSink }
// 退出未确认标记出口保持本件名（迁移壳——单源在 e2e-launch-log.mjs 证据词表域）
export { markPendingAppExitsUnconfirmed }

/** 启动挂起型失败的有界等待上界（30s——口径与出处见件头注） */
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

/** 真实 ElectronApplication/ChildProcess 的最小消费面（结构视图——迁移壳把返回值
 *  还原成各档既有 Playwright 类型，对象本体未变，只是类型收窄） */
export interface LaunchProcLike {
  readonly killed: boolean
  pid?: number | undefined
  kill(sign: string): boolean
  once(event: string, listener: (...args: unknown[]) => void): unknown
}

export interface LaunchWindowLike {
  waitForLoadState(state: string): Promise<void>
}

export interface LaunchAppLike {
  firstWindow(options?: { timeout?: number }): Promise<LaunchWindowLike>
  process(): LaunchProcLike
  evaluate(pageFunction: (electron: { BrowserWindow: { getAllWindows(): Array<{ show(): void }> } }) => void): Promise<unknown>
  context(): { setDefaultTimeout(timeout: number): void }
  close(): Promise<void>
}

export interface LaunchSynapseOptions {
  /** e2e 一次性 userData（SYNAPSE_USER_DATA） */
  userData: string
  /** 组相标识：launch_attempt/launch_outcome 事件归属（'regular'|'w2-isolation'|…） */
  groupPhase: string
  /** 私有产物档：cwd=产物目录、args 固定 ['.']；缺省=常规档 out/main/index.js */
  buildDir?: string
  /** 隔离/两相档 rollout 覆盖（SYNAPSE_UNDO_ROLLOUT） */
  rollout?: string
  /** 附加 env——在 AUTOCONFIRM 默认之后展开（lineage T3 的 '0' 覆盖先例保持） */
  extraEnv?: Record<string, string>
  /** 私有档 true：首窗 show 兜底后等 DOMContentLoaded（既有口径随迁） */
  waitDomContentLoaded?: boolean
  /** 常规档 60_000：context 级默认超时（[ciatimeout-a2]）；私有档不设（既有口径） */
  contextDefaultTimeoutMs?: number
}

/** 平台启动（裸）：不传 timeout——平台默认 180s 握手计时器在位（r3 阻断 2 回退；
 *  T2 30s 策略计时器仍是先到的控制方，平台后备只在其迟到终局时经清理路径衔接） */
async function platformLaunch(opts: { cwd?: string; args: string[]; env: Record<string, string> }): Promise<LaunchAppLike> {
  const { _electron } = await import('@playwright/test')
  return (await _electron.launch(opts)) as unknown as LaunchAppLike
}

/** 平台首窗等待（裸）：{timeout:0} 显式禁用平台默认计时器——唯一 30s 控制方=策略计时器 */
async function platformFirstWindow(app: LaunchAppLike): Promise<LaunchWindowLike> {
  return app.firstWindow({ timeout: 0 })
}

/** 上界竞速（唯一 30s 控制方）：p 先到即透传；到点未决=reject 挂起签名。透传路
 *  径经 asLaunchHang 兜底转换（只防注入桩/未来平台行为漂移的漏网） */
function withLaunchHangBound<T>(deps: LaunchDeps, p: Promise<T>, what: string): Promise<T> {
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

export interface LaunchDeps {
  /** 平台启动（裸——不带 timeout，控制方在策略层与平台后备，见件头注矩阵） */
  launch(opts: { cwd?: string; args: string[]; env: Record<string, string> }): Promise<LaunchAppLike>
  /** 平台首窗等待（裸——平台默认计时器已由 {timeout:0} 禁用，控制方在策略层） */
  firstWindow(app: LaunchAppLike): Promise<LaunchWindowLike>
  /** 单调毫秒（performance.now 同族；不读墙钟） */
  nowMonoMs(): number
  startTimer(ms: number, onExpire: () => void): unknown
  cancelTimer(handle: unknown): void
  sink: LaunchEventSink
  /** 可 grep 标记出口（LAUNCH-HANG-RETRY）；默认 console.log */
  note(message: string): void
}

function resolveDeps(partial?: Partial<LaunchDeps>): LaunchDeps {
  return {
    launch: partial?.launch ?? (async (o) => platformLaunch(o)),
    firstWindow: partial?.firstWindow ?? (async (app) => platformFirstWindow(app)),
    nowMonoMs: partial?.nowMonoMs ?? (() => performance.now()),
    startTimer: partial?.startTimer ?? ((ms, fn) => setTimeout(fn, ms)),
    cancelTimer: partial?.cancelTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)),
    // 进程单例轮：显式父层 env 优先，无父层时 worker 自铸（T1 observed 不写——
    // r4 阻断 7 移除 T1 槽写入路径；落点裁决见 e2e-launch-log.mjs）
    sink: partial?.sink ?? ensureWorkerRound('e2e-worker-launch'),
    note: partial?.note ?? ((message) => console.log(message))
  }
}

/** 等子进程真实退出（exit 事件）或到确认上界（timedOut=true） */
function waitForExitVia(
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
function procExitOnce(proc: LaunchProcLike): Promise<{ code: number | null; signal: string | null }> {
  return new Promise((resolve) => {
    proc.once('exit', (...args: unknown[]) => {
      const code = typeof args[0] === 'number' ? args[0] : null
      const signal = typeof args[1] === 'string' ? args[1] : null
      resolve({ code, signal })
    })
  })
}

/** 结果事件尽力写：写失败不掩盖启动结果本身——记录不完整由 summarizeRound 呈现 */
function writeOutcomeSafe(deps: LaunchDeps, event: Parameters<LaunchEventSink['writeOutcomeEvent']>[0]): void {
  try {
    deps.sink.writeOutcomeEvent(event)
  } catch {
    // 结果事件写失败不阻塞测试结果（尝试事件才有「写失败不启动」硬性要求）
  }
}

// ── 应用退出留证（r2 阻断 5＋r3 阻断 6b；未确认册单源在 e2e-launch-log.mjs） ──

let exitFinalizerRegistered = false

/**
 * close() 起源标注（r3 阻断 6b＋r5 阻断 2）：原位补丁 app.close——对象本体不
 * 变（迁移壳类型还原不受影响），首次调用记栈帧归属（test=测试体显式关闭；
 * platform=playwright 内核帧栈；unavailable=close 已调用但无可归因帧——落盘经
 * classifyExitPhase 记 unknown）。首次观测之后不再取栈——第二次 close 不得覆盖
 * 第一次「不可归因」的事实。证据口径，非控制流。
 */
function patchCloseOrigin(app: LaunchAppLike): { by: CloseOrigin | null } {
  const origin: { by: CloseOrigin | null } = { by: null }
  const rawClose = app.close.bind(app)
  app.close = (): Promise<void> => {
    if (origin.by === null) origin.by = classifyCloseOrigin(new Error().stack)
    return rawClose()
  }
  return origin
}

/**
 * 统一启动入口：常规档与私有产物档共用同一生命周期策略（见件头注）。泛型 T
 * 供迁移壳还原各档既有 Playwright 类型（真实对象即完整 ElectronApplication）。
 */
export async function launchSynapse<T = LaunchAppLike>(options: LaunchSynapseOptions, depsIn?: Partial<LaunchDeps>): Promise<T> {
  const deps = resolveDeps(depsIn)
  const env: Record<string, string> = {
    ...process.env,
    SYNAPSE_USER_DATA: options.userData,
    ...(options.rollout !== undefined ? { SYNAPSE_UNDO_ROLLOUT: options.rollout } : {}),
    // [64-e2e-hang] e2e 无人值守 seam 默认开：脏态 close 的 C 确认框在 worker
    // teardown（Playwright 自身 app.close()，无测试代码可挂桩）无人点击即挂
    // （CI run 39141915828 实证）——测 cancel/confirm 真路径的用例单点覆盖退出：
    // extraEnv 传 SYNAPSE_E2E_QUIT_AUTOCONFIRM:'0'（lineage T3 先例）。
    SYNAPSE_E2E_QUIT_AUTOCONFIRM: '1',
    ...(options.extraEnv ?? {})
  } as Record<string, string>
  const launchOpts: { cwd?: string; args: string[]; env: Record<string, string> } =
    options.buildDir !== undefined
      ? { cwd: options.buildDir, args: ['.'], env }
      : { args: ['out/main/index.js'], env }
  const runId = deps.sink.runId()
  // r3 阻断 3：会话前缀跨进程唯一；同一逻辑启动的重试共用此身份（attempt 区分）
  const launchId = nextLaunchId()

  for (let attempt = 1; attempt <= 2; attempt++) {
    let app: LaunchAppLike | null = null
    // 句柄失效模型（r3 阻断 1）：launch 兑现瞬间一次性缓存，此后只用缓存
    let proc: LaunchProcLike | undefined = undefined
    let cachedPid: number | null = null
    // [T2] launch_attempt 事件先于 _electron.launch 实际调用；写失败=不启动
    //（事件缺失的尝试不能充当「已尝试」证据——宁可红也不留无账启动）
    deps.sink.writeAttemptEvent({ runId, groupPhase: options.groupPhase, launchId, attempt, tMonoMs: deps.nowMonoMs() })
    const startedMonoMs = deps.nowMonoMs()
    // 裸平台 promise（迟到清理衔接挂它——平台 180s 后备在策略计时器到界直抛后
    // 仍可能迟到落定：兑现→按 kill 返回值记账（true→late-kill 已发出信号／
    // false→late-kill-unconfirmed 信号未发出，见迟到链注释）、拒绝→late-fail）；
    // 策略计时器是唯一 30s 控制方
    const launchRaw = deps.launch(launchOpts)
    const launchPromise = withLaunchHangBound(deps, launchRaw, 'electron.launch')
    // app-exit 行 sinceOkMs 的锚（ok 落盘时刻；未及 ok 即退出的启动记 null）
    let okMonoMs: number | null = null
    try {
      app = await launchPromise
      proc = app.process()
      cachedPid = typeof proc.pid === 'number' ? proc.pid : null
      const closeOrigin = patchCloseOrigin(app)
      // 退出观察兑现即武装（r3：先于 firstWindow——show/DCL 段崩溃的退出也留证；
      // 退出后不再查询框架句柄，回写只用缓存的 proc/pid）
      armAppExitWatch(launchId, { groupPhase: options.groupPhase, attempt, pid: cachedPid }, deps.sink)
      if (!exitFinalizerRegistered) {
        exitFinalizerRegistered = true
        registerRoundExitFinalizer(() => markPendingAppExitsUnconfirmed())
      }
      void procExitOnce(proc)
        .then((exit) => {
          disarmAppExitWatch(launchId)
          writeOutcomeSafe(deps, {
            runId,
            groupPhase: options.groupPhase,
            attempt,
            launchId,
            outcome: 'app-exit',
            pid: cachedPid,
            durationMs: null,
            sinceOkMs: okMonoMs === null ? null : deps.nowMonoMs() - okMonoMs,
            phase: classifyExitPhase(exit.signal, closeOrigin.by),
            exit: { code: exit.code, signal: exit.signal }
          })
        })
        .catch(() => {})
      const launchDone = deps.nowMonoMs()
      const win = await withLaunchHangBound(deps, deps.firstWindow(app), 'firstWindow')
      const firstWindowDone = deps.nowMonoMs()
      // 首窗显式 show 兜底（[w8-e2e-show]——隔离家族先例；本行对齐各档，无行为差异）
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.show()
      })
      const showDone = deps.nowMonoMs()
      let domContentLoadedDone: number | null = null
      if (options.waitDomContentLoaded === true) {
        await win.waitForLoadState('domcontentloaded')
        domContentLoadedDone = deps.nowMonoMs()
      }
      // [ciatimeout-a2] context 级显式设默认超时才对 electron 窗口生效（常规档）
      if (options.contextDefaultTimeoutMs !== undefined) {
        app.context().setDefaultTimeout(options.contextDefaultTimeoutMs)
      }
      okMonoMs = deps.nowMonoMs()
      writeOutcomeSafe(deps, {
        runId,
        groupPhase: options.groupPhase,
        attempt,
        launchId,
        outcome: 'ok',
        pid: cachedPid,
        durationMs: okMonoMs - startedMonoMs,
        stageMs: {
          launch: launchDone - startedMonoMs,
          firstWindow: firstWindowDone - launchDone,
          show: showDone - firstWindowDone,
          domContentLoaded: domContentLoadedDone === null ? null : domContentLoadedDone - showDone
        }
      })
      return app as T
    } catch (e) {
      // 清理只用缓存句柄（app 可能已退出——退出后 app.process() 即失效）
      if (proc !== undefined && !proc.killed) proc.kill('SIGKILL')
      const hang = e instanceof LaunchHangError
      if (hang && app === null) {
        // 无句柄（launch 段）到界：§6-4b 按建议裁决——直抛、不重试（不与迟到实例
        // 抢单实例锁）
        writeOutcomeSafe(deps, {
          runId,
          groupPhase: options.groupPhase,
          attempt,
          launchId,
          outcome: 'launch-timeout-no-handle',
          pid: null,
          durationMs: deps.nowMonoMs() - startedMonoMs,
          detail: 'launch 段 30s 无句柄——直抛不重试（§6-4b 按建议裁决；平台 180s 后备仍在平台侧）'
        })
        // 迟到清理衔接（r3 阻断 2＋r4 阻断 1 整链收口＋r5 阻断 1 返回值记账）：
        // 兑现→一次性取句柄→恰一次 SIGKILL；kill 返回值=信号是否发出（不是退出
        // 确认）——true→late-kill（已发出信号，未确认进程退出）；false→
        // late-kill-unconfirmed（信号未发出，保留已知 PID，不推断退出、不再补发
        // 第二次）；句柄查询/取 PID/发信号同步抛异常（进程可能已退出——探针
        // A/t2-r4-probe6-teardown.log 实测销毁后 process() 抛 TypeError）→保留
        // 既有 catch 分支 late-kill-unconfirmed（pid=null，异常 detail）；拒绝
        // （平台 180s 到界/进程死）→late-fail。全分支不静默、不重试、不再抛。
        void launchRaw.then(
          (late) => {
            try {
              const lateProc = late.process()
              const latePid = typeof lateProc.pid === 'number' ? lateProc.pid : null
              const signaled = lateProc.kill('SIGKILL')
              writeOutcomeSafe(deps, {
                runId,
                groupPhase: options.groupPhase,
                attempt,
                launchId,
                outcome: signaled ? 'late-kill' : 'late-kill-unconfirmed',
                pid: latePid,
                durationMs: null,
                detail: signaled
                  ? '无句柄超时后迟到解析——已补杀（已发出 SIGKILL，未确认进程退出）'
                  : '无句柄超时后迟到解析——SIGKILL 返回 false，信号未发出，补杀无法确认'
              })
            } catch (lateErr) {
              writeOutcomeSafe(deps, {
                runId,
                groupPhase: options.groupPhase,
                attempt,
                launchId,
                outcome: 'late-kill-unconfirmed',
                pid: null,
                durationMs: null,
                detail: `无句柄超时后迟到解析但句柄已失效——补杀无法确认（进程可能已自行退出）：${lateErr instanceof Error ? lateErr.message : String(lateErr)}`
              })
            }
          },
          (lateErr: unknown) => {
            writeOutcomeSafe(deps, {
              runId,
              groupPhase: options.groupPhase,
              attempt,
              launchId,
              outcome: 'late-fail',
              pid: null,
              durationMs: null,
              detail: `无句柄超时直抛后平台握手迟到拒绝（已直抛路径的清理衔接——不重试不再抛）：${lateErr instanceof Error ? lateErr.message : String(lateErr)}`
            })
          }
        )
        throw e
      }
      if (hang && proc !== undefined) {
        // firstWindow 段挂起：杀自己的实例→确认退出→同 userData 恰重试一次（
        // LAUNCH-HANG-RETRY 标记）；确认到界未果=直抛；第二次再挂=走红
        const exit = await waitForExitVia(deps, proc, EXIT_CONFIRM_BOUND_MS)
        if (exit.timedOut) {
          writeOutcomeSafe(deps, {
            runId,
            groupPhase: options.groupPhase,
            attempt,
            launchId,
            outcome: 'firstwindow-timeout-no-exit-confirm',
            pid: cachedPid,
            durationMs: deps.nowMonoMs() - startedMonoMs,
            detail: 'SIGKILL 后退出确认到界未果——不重试（同 userData 重试前提=确认退出）'
          })
          throw e
        }
        if (attempt === 1) {
          deps.note(`LAUNCH-HANG-RETRY attempt=1 → 重试一次：${e instanceof Error ? e.message : String(e)}`)
          writeOutcomeSafe(deps, {
            runId,
            groupPhase: options.groupPhase,
            attempt,
            launchId,
            outcome: 'firstwindow-timeout-retry',
            pid: cachedPid,
            durationMs: deps.nowMonoMs() - startedMonoMs,
            exit: { code: exit.code, signal: exit.signal },
            detail: 'firstWindow 段挂起——杀后确认退出，同 userData 恰重试一次'
          })
          continue
        }
        writeOutcomeSafe(deps, {
          runId,
          groupPhase: options.groupPhase,
          attempt,
          launchId,
          outcome: 'firstwindow-timeout-final',
          pid: cachedPid,
          durationMs: deps.nowMonoMs() - startedMonoMs,
          exit: { code: exit.code, signal: exit.signal },
          detail: '重试后仍挂起——走红（不削弱门）'
        })
        throw e
      }
      // 确定性失败（[复审 review4 警告1]）：清理后直抛——不给第二次「环境已变而
      // 碰巧成功」转绿的机会；用例体/动作/teardown 失败不进本函数，天然不重试
      writeOutcomeSafe(deps, {
        runId,
        groupPhase: options.groupPhase,
        attempt,
        launchId,
        outcome: 'error',
        pid: cachedPid,
        durationMs: deps.nowMonoMs() - startedMonoMs,
        detail: e instanceof Error ? e.message : String(e)
      })
      throw e
    }
  }
  /* unreachable：循环两轮必 return 或 throw */
  throw new Error('[e2e-launch] launch 循环不可达分支')
}

// 模块加载即成轮（r3 阻断 5 收口；r4 阻断 4 门实名修正）：仅 Playwright worker
// 进程自铸兜底轮——框架实名为 TEST_WORKER_INDEX（node_modules/playwright/lib/
// worker/workerProcessEntry.js:1365 实测；PLAYWRIGHT_TEST_WORKER_INDEX 该文件
// 0 次出现，r3 用错实名致真实 worker 门从未生效）。CLI 收集进程不自铸 0 次轮；
// 执行轮由父层成轮（W5/W8 runner 包裹各相、global-setup 包裹 CLI 全程），收集
// 模式（--list）零轮记录。真实导入边界测试=e2e-launch-policy.test.ts（Node 24
// type-strip 导入）；单测经 e2e-launch-test-bootstrap 关闭。
if (process.env.SYNAPSE_LAUNCH_LOG_DISABLE !== '1' && process.env.TEST_WORKER_INDEX !== undefined) {
  ensureWorkerRound('e2e-worker-launch')
}
