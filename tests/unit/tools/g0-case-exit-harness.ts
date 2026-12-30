/**
 * [F-G0RECLAIM-01 G0.2] 当例退出生命周期定向自测受控件（g0-case-exit.test.ts 专用）。
 *
 * - 受控 Linux 启动走真实 launchSynapse（注入假 launch/首窗，总装复用
 *   e2e-launch-policy-harness 的受控进程模型——退出后 process() 抛 TypeError）。只替代
 *   三个必须触达真实 G0 槽的出口（排他建 attempt、spawn 前复核、费用采样，mock 在
 *   测试件内）；当例登记表、实例登记、退出观察、收尾与审计读面全部走真实实现。
 *   attempt 目录与零原生调用证据落本测试的临时根：真实槽零触达。
 * - 关闭计数：launch 调用后、兑现前把受控 app.close 换成计数包装（缺省仍调原桩记
 *   close-N）；启动器原位补丁在其外层且透传每次调用，计数=真实 close 调用次数。
 * - 退出由测试显式 emitExit 驱动（真实子进程 exit 事件建模）；收尾计时用 Vitest
 *   假钟（Date＋setTimeout），预算经 finishCase 注入缝缩小。
 */
import '../e2e-launch-test-bootstrap'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import { T3_ENV_ATTEMPT_ID, T3_ENV_USER_DATA } from '../../../src/main/controlled-fatal'
import type { AttemptRegistration } from '../../utils/controlled-attempt'
import { type CaseFinishBounds, type CaseFinishInput, finishCase } from '../../utils/controlled-case-finish'
import { launchSynapse } from '../../utils/e2e-launch'
import { type ControlledCall, type Harness } from '../e2e-launch-policy-harness'

/** classifyG0Env 判 complete 所需的全部字段（三个 G0 字段＋四个重定向字段） */
const ENV_KEYS = ['SYNAPSE_G0_ROOT', 'SYNAPSE_G0_RUN_ID', 'SYNAPSE_G0_NONCE', 'TMPDIR', 'TEMP', 'TMP', 'XDG_CONFIG_HOME']

/** 受控 env：三个 G0 字段给合法形态；重定向字段缺省补齐（只补空缺，结束原样恢复） */
export function withControlledEnv(): () => void {
  const saved: Record<string, string | undefined> = {}
  const patch: Record<string, string> = {
    SYNAPSE_G0_ROOT: '/var/tmp/sg0-1000/r07',
    SYNAPSE_G0_RUN_ID: 'a'.repeat(32),
    SYNAPSE_G0_NONCE: 'c'.repeat(32)
  }
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k]
    if (patch[k] !== undefined) process.env[k] = patch[k]
    else if (process.env[k] === undefined || process.env[k] === '') process.env[k] = k === 'XDG_CONFIG_HOME' ? '/tmp/g0-case-exit-xdg' : '/tmp'
  }
  return () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  }
}

let registrationSeq = 0

/** 假受控登记（替代排他建目录）：attempt 目录落临时根并预置零原生调用证据 */
export function fakeRegistration(base: string, opts: { userDataDir?: string }): AttemptRegistration {
  const attemptId = String(++registrationSeq).padStart(32, '0')
  const attemptDir = join(base, `attempt-${attemptId.slice(-3)}`)
  const userDataDir = opts.userDataDir ?? join(base, 'profile')
  mkdirSync(attemptDir, { mode: 0o700 })
  writeFileSync(
    join(attemptDir, 'native-calls.json'),
    JSON.stringify({ schema: 'synapse-t3-native-calls/1', open: 0, save: 0, message: 0, errorBox: 0, nativeDelegated: 0 })
  )
  const env: Record<string, string> = { [T3_ENV_ATTEMPT_ID]: attemptId, [T3_ENV_USER_DATA]: userDataDir }
  for (const k of ENV_KEYS) env[k] = process.env[k] ?? ''
  return {
    attemptId, attemptDir, userDataDir,
    grant: { runId: 'g0-case-exit-run' }, attemptSig: { ino: 1 }, userDataSig: { ino: 2 }, env
  } as unknown as AttemptRegistration
}

export interface StartedLaunch extends ControlledCall {
  /** launchSynapse 的原 promise（兑现后即启动结果） */
  pending: Promise<unknown>
}

const closeCounts = new WeakMap<ControlledCall, { calls: number }>()

/** 真实 close 调用次数（含用例体与收尾夹具发起的每一次） */
export function closeCount(call: ControlledCall): number {
  return closeCounts.get(call)?.calls ?? -1
}

/** 发起一次受控启动：launch 已调用、尚未兑现——此刻替换受控 app.close（兑现后即被原位补丁包住） */
export function startLaunch(h: Harness, opts: { userData?: string; close?: () => Promise<void> } = {}): StartedLaunch {
  const pending = launchSynapse(
    { userData: opts.userData ?? '/u/g0-case-exit', groupPhase: 'g0-case-exit' },
    { ...h.deps, platform: () => 'linux' }
  )
  const call = h.calls[h.calls.length - 1] as StartedLaunch
  call.pending = pending
  pending.catch(() => {})
  const raw = call.app.close.bind(call.app)
  const counter = { calls: 0 }
  closeCounts.set(call, counter)
  vi.spyOn(call.app, 'close').mockImplementation(() => {
    counter.calls += 1
    return opts.close === undefined ? raw() : opts.close()
  })
  return call
}

/** 兑现到首窗成功的受控启动（正常起窗） */
export async function launchOk(h: Harness, opts: { userData?: string; close?: () => Promise<void> } = {}): Promise<StartedLaunch> {
  const started = startLaunch(h, opts)
  started.resolveLaunch(started.app)
  started.resolveFirstWindow(started.win)
  await started.pending
  return started
}

export interface Audit {
  schema: string
  caseId: string
  retry: number
  sealed: boolean
  violations: Array<{ attemptId: string; at: string; what: string; detail: string }>
  attempts: Array<{ channel: string; attemptId: string; attempt: number; exit: unknown; sealed: boolean }>
  cleanup: Array<{ attemptId: string; launchId: string; by: string; close: string; exitObserved: boolean; detail?: string }>
}

export interface FinishOptions {
  status?: string
  bodyError?: unknown
  retry?: number
}

export interface FinishResult {
  /** 夹具应抛出的错误：业务首败原对象，或业务未失败时的审计新错；无=undefined */
  failure: unknown
  attached: string[]
  audits: Audit[]
}

/** 发起当例收尾（等价于 auto fixture 的 finally 段）；返回时可同步观察已发生的关闭 */
export function startFinish(testId: string, opts: FinishOptions, bounds: CaseFinishBounds): { pending: Promise<FinishResult>; attached: string[]; audits: Audit[] } {
  const attached: string[] = []
  const audits: Audit[] = []
  const input: CaseFinishInput = {
    testId,
    retry: opts.retry ?? 0,
    bodyPassed: (opts.status ?? 'passed') === 'passed',
    bodyError: opts.bodyError,
    attach: async (name, attachment) => {
      attached.push(name)
      if (name === 't3-case-audit') audits.push(JSON.parse(attachment.body.toString('utf-8')) as Audit)
    }
  }
  const pending = finishCase(input, bounds).then((failure) => ({ failure, attached, audits }))
  return { pending, attached, audits }
}
