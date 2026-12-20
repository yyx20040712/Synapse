/**
 * [F-G0RECLAIM-01 G0.2] 当例实例的句柄登记、退出观察与有界结束（自 e2e-launch.ts 拆出）。
 * 迁移动因：「审计前先结束本例应用」需要启动器之外的收尾夹具按实例取句柄；启动器
 * 500 行预算同步达成。T2 证据语义不变，原保护与注释随迁。
 *
 * - 句柄失效模型（r3 阻断 1）：app.process() 在 launch 兑现瞬间至多调用一次（调用
 *   留在启动器），proc/PID 即刻缓存并交本件；杀后/退出确认后/退出观察回写只用
 *   缓存——应用进程退出即销毁 dispatcher，process() 客户端实现 toImpl?.(this)
 *   ?.process() 在销毁对象上取 _object 时抛 TypeError（reading '_object'——
 *   coreBundle.js:63072 与探针 A/t2-r4-probe6-teardown/probe6-teardown.log
 *   实测，非返回 undefined；审核岗实测 attempt-1→SIGKILL→retry-note→TypeError、
 *   无 attempt-2）。
 * - 应用退出留证（r2 阻断 5＋r3 阻断 6b）：句柄缓存后立即武装退出观察（先于
 *   firstWindow——show/DCL 段崩溃的退出也留证）；app-exit 行带 phase（killed/close/
 *   worker-teardown/unknown——r4 阻断 6：无 close() 调用观测的优雅退出不可归因即记
 *   unknown；r5 阻断 2：close 已调用但无可归因帧→unknown；close 起源经原位补丁
 *   app.close 的栈帧归属标注，证据口径非控制流）与 sinceOkMs 单调耗时；worker 被强杀
 *   而退出未确认的启动，轮收口经 markPendingAppExitsUnconfirmed 显式补
 *   app-exit-unconfirmed 行——SIGKILL 下钩子不执行，由父层判缺证
 *   （scanLedgerLaunches→round-end extra）——不留静默。
 * - 当例实例登记（G0.2）：受控 Linux 启动在登记 attempt 时有活动用例即登记（懒
 *   登记，与 attempt 记录同口径），归属取**登记时**的用例——兑现可能晚于该例收尾。
 *   按用例 ID、框架重试号、attemptId 定位（表键=attemptId，随机 128 位不复用）——
 *   迁移、同库重启、同库多开与首窗重试逐次登记，不只记最后一次启动。未取得句柄的
 *   超时、迟到、补杀和重试仍归启动器（e2e-launch.ts）：本件只管已兑现的真实句柄
 *   与已有退出观察。
 * - 有界结束（G0.2）：endCaseInstances 只结束本例本次重试仍持有且未观察到退出的
 *   实例。已退出不再调用、不查框架句柄；关闭已由用例体发起（在途/已返回/被拒）
 *   时只等原操作，不重复关闭；关闭返回不等于进程退出——退出事实只取进程 exit
 *   事件的观察。结束只走 app.close()（经启动器原位补丁记 close 起源），本件不对
 *   实例发信号、退出未确认不升级杀；结束未确认由收尾夹具另记，不覆盖业务错误。
 */
import {
  armAppExitWatch,
  classifyExitPhase,
  disarmAppExitWatch,
  markPendingAppExitsUnconfirmed,
  registerRoundExitFinalizer
} from './e2e-launch-log.mjs'
import type { CloseOrigin, LaunchEventSink } from './e2e-launch-log.mjs'
// @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
import { type CaseRef, updateAttemptRecord } from './controlled-attempt.ts'
// @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
import { procExitOnce } from './e2e-launch-platform.ts'
import type { LaunchAppLike, LaunchProcLike } from './e2e-launch.js'

/** 结果事件尽力写（启动器与本件的 app-exit 行共用）：写失败不掩盖启动结果本身——
 *  记录不完整由 summarizeRound 呈现 */
export function writeOutcomeSafe(sink: LaunchEventSink, event: Parameters<LaunchEventSink['writeOutcomeEvent']>[0]): void {
  try {
    sink.writeOutcomeEvent(event)
  } catch {
    // 结果事件写失败不阻塞测试结果（尝试事件才有「写失败不启动」硬性要求）
  }
}

/** 真实退出事实（子进程 exit 事件的 code/signal；null=该侧无值） */
interface ExitFact { code: number | null; signal: string | null }

export interface CaseExitInput {
  /** launch 兑现的应用对象（关闭入口取自它） */
  app: LaunchAppLike
  /** 兑现瞬间缓存的一次性进程句柄（句柄失效模型） */
  proc: LaunchProcLike
  pid: number | null
  runId: string
  launchId: string
  attempt: number
  groupPhase: string
  /** 受控登记的 attempt 身份；非受控启动/单测注入=null——不进当例实例表 */
  attemptId: string | null
  /** 登记 attempt 时的活动用例（启动器在 recordAttempt 同一拍取）——实例归属以它
   *  为准：兑现可能晚于该例收尾，不取兑现时的活动用例，否则上一例的晚到启动会
   *  被下一例的收尾结束、违规记进下一例审计 */
  caseRef: CaseRef | null
  /** close() 起源观测（启动器原位补丁） */
  closeOrigin: { by: CloseOrigin | null }
  sink: LaunchEventSink
  nowMonoMs(): number
  /** ok 落盘时刻读面（app-exit 行 sinceOkMs 锚；未及 ok 即退出的启动记 null） */
  okMonoMs(): number | null
}

/** 关闭操作状态：none=未调用；pending=在途（原操作的 promise）；returned=已返回；
 *  rejected=被拒。只记首次调用——关闭只等原操作。 */
type CloseState =
  | { state: 'none' }
  | { state: 'pending'; promise: Promise<void> }
  | { state: 'returned' }
  | { state: 'rejected'; error: unknown }

interface CaseInstance {
  readonly caseId: string
  readonly retry: number
  readonly attemptId: string
  readonly launchId: string
  /** 关闭入口——兑现时的应用对象当前的 close（经启动器原位补丁） */
  readonly close: () => Promise<void>
  /** 真实退出观察兑现的事实；undefined=尚未观察到 */
  exit: ExitFact | undefined
  closeState: CloseState
}

/** 在册实例表：键=attemptId；收尾按（用例 ID、重试号）整体取出，取出即离册 */
const instances = new Map<string, CaseInstance>()

let exitFinalizerRegistered = false

/** 兑现即武装退出观察，并把受控启动登记到当例实例表 */
export function armCaseExit(input: CaseExitInput): void {
  const { proc, pid, launchId } = input
  // 当例实例登记（G0.2 懒登记）：本次启动有受控身份且登记 attempt 时有活动用例才
  // 登记——与 attempt 记录同一口径（无活动用例不登记）；归属取登记时的用例
  let instance: CaseInstance | null = null
  if (input.attemptId !== null && input.caseRef !== null) {
    instance = {
      caseId: input.caseRef.caseId,
      retry: input.caseRef.retry,
      attemptId: input.attemptId,
      launchId,
      close: () => input.app.close(),
      exit: undefined,
      closeState: { state: 'none' }
    }
    instances.set(input.attemptId, instance)
  }
  // 退出观察兑现即武装（r3：先于 firstWindow——show/DCL 段崩溃的退出也留证；
  // 退出后不再查询框架句柄，回写只用缓存的 proc/pid）
  armAppExitWatch(launchId, { groupPhase: input.groupPhase, attempt: input.attempt, pid }, input.sink)
  if (!exitFinalizerRegistered) {
    exitFinalizerRegistered = true
    registerRoundExitFinalizer(() => markPendingAppExitsUnconfirmed())
  }
  void procExitOnce(proc)
    .then((exit) => {
      disarmAppExitWatch(launchId)
      // [T3·返工 r1 F2] 真实退出观察事实回填当例审计（封账依据=已缓存退出
      // 事实；collectCaseAttempts 置空后补录自然丢弃=晚写/worker teardown
      // 缺证留置，不伪造封账）
      if (instance !== null) {
        instance.exit = exit
        updateAttemptRecord(instance.attemptId, { exit: { code: exit.code, signal: exit.signal } })
      }
      const okMonoMs = input.okMonoMs()
      writeOutcomeSafe(input.sink, {
        runId: input.runId,
        groupPhase: input.groupPhase,
        attempt: input.attempt,
        launchId,
        outcome: 'app-exit',
        pid,
        durationMs: null,
        sinceOkMs: okMonoMs === null ? null : input.nowMonoMs() - okMonoMs,
        phase: classifyExitPhase(exit.signal, input.closeOrigin.by),
        exit: { code: exit.code, signal: exit.signal }
      })
    })
    .catch(() => {})
}

/** 关闭调用观测（启动器原位补丁逐次通知）：首次调用即记为在途的原操作，之后的
 *  调用不改写——收尾只等原操作、不重复关闭。补丁本身仍透传每一次调用。 */
export function noteCaseClose(attemptId: string | null, pending: Promise<void>): void {
  if (attemptId === null) return
  const instance = instances.get(attemptId)
  if (instance !== undefined && instance.closeState.state === 'none') instance.closeState = { state: 'pending', promise: pending }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 原操作落定时回写结局；此刻才给 promise 挂处理——此前用例体不等待的拒绝仍按
 *  原样成为未处理拒绝，不被收尾提前吞掉 */
function watchClose(inst: CaseInstance): Promise<void> {
  const state = inst.closeState
  if (state.state !== 'pending') return Promise.resolve()
  return state.promise.then(
    () => {
      inst.closeState = { state: 'returned' }
    },
    (error: unknown) => {
      inst.closeState = { state: 'rejected', error }
    }
  )
}

/** 有界等待在途关闭落定：到界即返回，未落定的保持在途（结局在报告时点如实取当前
 *  态）。到界只表示「继续等实际退出」，本身不是退出事实，也不是违规。 */
function awaitCloses(insts: CaseInstance[], boundMs: number): Promise<void> {
  const settled = Promise.all(insts.map(watchClose))
  if (insts.every((inst) => inst.closeState.state !== 'pending')) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, boundMs)
    void settled.then(finish)
  })
}

export interface CaseCleanupEntry {
  attemptId: string
  launchId: string
  /** 发起方：case-finish=收尾夹具发起的关闭；original=用例体已发起的关闭（收尾只等原操作） */
  by: 'case-finish' | 'original'
  /** 关闭操作在报告时点的结局：returned=已返回；rejected=被拒；pending=仍未返回
   *  （关闭段到界后继续等实际退出——pending 不是失败判定） */
  close: 'returned' | 'rejected' | 'pending'
  /** 报告时点是否已观察到真实退出（关闭返回不算退出）；只有它决定实例是否结束 */
  exitObserved: boolean
  /** 关闭被拒时的错误原文 */
  detail?: string
}

export interface CaseCleanup {
  /** 收尾经手的实例（结束时仍未退出、关闭被调用的那些；已退出未被触碰的不列）。
   *  取报告时点的状态——须在退出观察段结束后取。 */
  entries(): CaseCleanupEntry[]
}

/**
 * 有界结束本例本次重试仍持有的实例（收尾夹具在审计前调用；不抛——结束未确认由
 * 调用方另记）。取出即离册：重复调用取不到实例，不会重复关闭。
 */
export async function endCaseInstances(caseId: string, retry: number, closeBoundMs: number): Promise<CaseCleanup> {
  const taken: CaseInstance[] = []
  for (const [key, inst] of instances) {
    if (inst.caseId === caseId && inst.retry === retry) {
      taken.push(inst)
      instances.delete(key)
    }
  }
  // 收尾经手的对象=此刻仍未退出的实例；到此刻已退出的（含用例体已关且进程已退）
  // 不触碰、不等待、不列入收尾记录
  const handled = taken.filter((inst) => inst.exit === undefined)
  const initiated = new Set<string>()
  for (const inst of handled) {
    // 关闭已被用例体发起（在途/已返回/被拒）只等原操作
    if (inst.closeState.state !== 'none') continue
    initiated.add(inst.attemptId)
    try {
      // 不在此等待：各实例的关闭全部先发出，再统一有界等待。实例此刻已离册，补丁的
      // noteCaseClose 查不到它——收尾自己发起的关闭由本处记为在途原操作（用例体
      // 发起的关闭发生在离册之前，仍由补丁记录）
      inst.closeState = { state: 'pending', promise: inst.close() }
    } catch (error) {
      inst.closeState = { state: 'rejected', error }
    }
  }
  await awaitCloses(handled, closeBoundMs)
  return {
    entries: () => handled.map((inst) => {
      const state = inst.closeState
      return {
        attemptId: inst.attemptId,
        launchId: inst.launchId,
        by: initiated.has(inst.attemptId) ? 'case-finish' : 'original',
        close: state.state === 'pending' ? 'pending' : state.state === 'rejected' ? 'rejected' : 'returned',
        exitObserved: inst.exit !== undefined,
        ...(state.state === 'rejected' ? { detail: errorText(state.error) } : {})
      }
    })
  }
}
