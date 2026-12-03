/**
 * 类型垫片（tests/utils/e2e-launch-log.mjs 同目录——T1 utils 同型）。
 * plain ESM 件的 TS 消费面声明；运行时行为以 .mjs 件头注为准。
 */

/** 尝试事件字段（落盘时由本模块附 schema 与 writtenAt） */
export interface LaunchAttemptEvent {
  runId: string
  groupPhase: string
  /** 逻辑启动标识（跨进程唯一＝会话前缀＋进程内序号；重试共用同一 launchId） */
  launchId: string
  attempt: number
  /** 单调毫秒（启动器时钟） */
  tMonoMs: number
}

/** app-exit 行的阶段词表（classifyExitPhase——证据标注，非控制流；r4 阻断 6：
 *  teardown 与自退同面不可归因→unknown，不再有 app-self-exit；r5 阻断 2：
 *  close 已调用但无可归因帧→unknown） */
export type AppExitPhase = 'close' | 'worker-teardown' | 'killed' | 'unknown'

/** close() 调用起源的栈帧归属（r5 阻断 2：只认可归因调用帧；unavailable 不是
 *  落盘 phase——落盘经 classifyExitPhase 映射为 unknown） */
export type CloseOrigin = 'test' | 'platform' | 'unavailable'

/** 尝试结果事件字段（落盘时由本模块附 schema 与 writtenAt） */
export interface LaunchOutcomeEvent {
  runId: string
  groupPhase: string
  launchId: string
  attempt: number
  outcome:
    | 'ok'
    | 'launch-timeout-no-handle'
    /** 无句柄超时后迟到兑现且 SIGKILL 返回 true——已发出信号（未确认进程退
     *  出，r5 阻断 1：不写 exit/app-exit 行） */
    | 'late-kill'
    /** 迟到兑现但句柄已失效（r4 阻断 1）或 SIGKILL 返回 false 信号未发出
     *  （r5 阻断 1：保留已知 PID）——补杀无法确认，终态入账 */
    | 'late-kill-unconfirmed'
    /** 无句柄超时直抛后平台握手迟到拒绝（r3 阻断 2——已直抛路径的清理衔接） */
    | 'late-fail'
    | 'firstwindow-timeout-retry'
    | 'firstwindow-timeout-final'
    | 'firstwindow-timeout-no-exit-confirm'
    | 'app-exit'
    | 'app-exit-unconfirmed'
    | 'error'
  pid: number | null
  durationMs: number | null
  /** ok 落盘到应用退出的单调毫秒（未及 ok 即退出=null）——r3 阻断 6b */
  sinceOkMs?: number | null
  /** 退出阶段（见 classifyExitPhase） */
  phase?: AppExitPhase
  stageMs?: { launch: number; firstWindow: number; show: number; domContentLoaded: number | null }
  exit?: { code: number | null; signal: string | null } | null
  detail?: string
}

/** 启动器消费的事件出口（进程单例或测试注入） */
export interface LaunchEventSink {
  runId(): string
  writeAttemptEvent(event: LaunchAttemptEvent): void
  writeOutcomeEvent(event: LaunchOutcomeEvent): void
}

export interface LaunchRoundHandle extends LaunchEventSink {
  kind: 'self' | 'external-parent'
  dir: string
  attemptsPath: string
  endRound(status: string, extra?: Record<string, unknown>): { ok: boolean }
}

export const LAUNCH_ROUND_SCHEMA: string
export const LAUNCH_ATTEMPT_SCHEMA: string
export const LAUNCH_OUTCOME_SCHEMA: string
export const ROUND_START_FILE: string
export const ROUND_END_FILE: string
export const ATTEMPTS_FILE: string
export const LAUNCH_LOG_DIR_ENV: string
export const LAUNCH_RUN_ID_ENV: string

export function beginLaunchRound(options: { label: string; rootDir?: string; now?: () => Date }): LaunchRoundHandle
export function resolveExternalRound(): LaunchRoundHandle | null
export function ensureWorkerRound(label?: string, rootDir?: string): LaunchEventSink & { kind: 'self' | 'external-parent' }
/** 注册轮收口（进程 exit 钩子）前的同步收尾（退出未确认标记等） */
export function registerRoundExitFinalizer(fn: () => void): void
export function resetWorkerRoundForTest(): void
/** 兑现即武装：记录待确认退出的逻辑启动（组相/attempt/缓存 PID）并绑定回写 sink */
export function armAppExitWatch(
  launchId: string,
  meta: { groupPhase: string; attempt: number; pid: number | null },
  sink: LaunchEventSink
): void
/** 应用退出已确认（启动器退出观察兑现时调用——清册防误标） */
export function disarmAppExitWatch(launchId: string): void
/** 退出未确认的显式标记（轮收口终结器与定向自测共用；重复调用幂等——标记后清册） */
export function markPendingAppExitsUnconfirmed(): void
/**
 * 逻辑启动身份（r3 阻断 3）：会话前缀跨进程唯一＋进程内序号；同一逻辑启动的
 * 重试共用同一 launchId（attempt 区分）。
 */
export function nextLaunchId(): string
/** dir=轮目录；expectedRunId=判读锚（与首尾三者一致才可判读）；不完整永不报 attempts 数 */
export function summarizeRound(dir: string, expectedRunId?: string | null): {
  complete: boolean
  attempts: number | null
  reasons: string[]
  runId: string | null
  status: string | null
  mode: string | null
  missingOutcome: Array<{ launchId: string; attempt: number }> | null
  /** r4 阻断 5：按 (launchId, attempt) 组合关联的成功缺退出证据清单 */
  missingExitEvidence: Array<{ launchId: string; attempt: number }> | null
}
/**
 * 父层账本证据扫描（写 round-end 之前取数——worker 被 SIGKILL 等缺证场景由
 * 仍存活的父层显式判定，不冒充已交付）。
 */
export function scanLedgerLaunches(
  attemptsPath: string,
  expectedRunId: string
): {
  judgeable: boolean
  reasons: string[]
  attemptsCount: number | null
  missingOutcome: Array<{ launchId: string; attempt: number }> | null
  missingExitEvidence: Array<{ launchId: string; attempt: number }> | null
}
/** close() 起源栈帧归属（r5 阻断 2：test=有可信非平台调用帧；platform=有正面
 *  Playwright 内核帧且无测试帧；unavailable=无可归因帧——栈缺失/只有标题/空白/
 *  非帧行/仅 wrapper 或 node:internal。允许直测非字符串，不靠 as any） */
export function classifyCloseOrigin(stack: unknown): CloseOrigin
/** app-exit 行 phase 词表（killed/close/worker-teardown/unknown——信号优先；
 *  closeOrigin 为 null（无 close 调用观测）或 'unavailable'（close 已调用但无
 *  可归因帧）一律 unknown——r4 阻断 6＋r5 阻断 2） */
export function classifyExitPhase(signal: string | null, closeOrigin: CloseOrigin | null): AppExitPhase
