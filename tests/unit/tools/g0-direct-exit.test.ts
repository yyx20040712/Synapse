import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ControlledAttempt from '../../utils/controlled-attempt'
import { beginCase, collectCaseAttempts, lastAttemptRecord } from '../../utils/controlled-attempt'
import { runFatalProbe } from '../../utils/fatal-probe-driver'

// 只替代外部编译、进程和签发。登记、确认文件、退出观察和审计读面走真实驱动。
const stubs = vi.hoisted(() => ({ spawn: vi.fn(), issue: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: stubs.spawn }))
vi.mock('../../utils/controlled-attempt.js', async (load) => ({
  ...await load<typeof ControlledAttempt>(), createAttemptRegistration: stubs.issue
}))

class Probe extends EventEmitter {
  readonly pid = 731
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kill = vi.fn(() => true)
}

const caseId = 'fatal-direct'
const triple = { runId: 'one', attemptId: 'direct', pid: 731 }
let dir: string
let probe: Probe

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  dir = mkdtempSync(join(tmpdir(), 'direct-'))
  probe = new Probe()
  beginCase(caseId)
  stubs.issue.mockReturnValue({ grant: { runId: triple.runId }, attemptId: triple.attemptId, attemptDir: dir, userDataDir: dir, env: {} })
  writeFileSync(join(dir, 'armed.json'), JSON.stringify(triple))
  stubs.spawn.mockImplementation((_cmd: string, args: string[]) => {
    const out = args.indexOf('--outDir')
    if (out === -1) return probe
    const compiler = new Probe()
    writeFileSync(join(args[out + 1]!, 'entry.js'), 'export {}')
    queueMicrotask(() => compiler.emit('exit', 0, null))
    return compiler
  })
})

afterEach(() => {
  vi.useRealTimers()
  collectCaseAttempts(caseId)
  rmSync(dir, { recursive: true })
})

describe('直接启动：取得子进程后即登记，有界等待真正退出', () => {
  it('退出前已知 PID，子进程报错不能代替 exit，也不能捏造 T2', async () => {
    const pending = runFatalProbe({ variant: 'bootstrap-catch', caseLabel: caseId })
    await vi.advanceTimersByTimeAsync(1)
    const pid = lastAttemptRecord()?.pid
    probe.emit('error', new Error('child error'))
    await vi.advanceTimersByTimeAsync(1)
    probe.emit('exit', 1, null)
    const result = await pending
    expect(pid).toBe(probe.pid)
    expect(result.infraFailure).toContain('child error')
    expect(lastAttemptRecord()?.exit).toEqual({ code: 1, signal: null })
    expect(lastAttemptRecord()?.launchId).toBeUndefined()
  })

  it('确认文件换名失败：保留原异常，等所启实例实际退出后再返回', async () => {
    mkdirSync(join(dir, 'confirm.json'))
    let settled = false
    const pending = runFatalProbe({ variant: 'uncaught', caseLabel: caseId })
      .catch((error: unknown) => String(error)).finally(() => { settled = true })
    await vi.advanceTimersByTimeAsync(1)
    const premature = settled
    probe.emit('exit', 2, null)
    const error = await pending
    expect(premature).toBe(false)
    expect(String(error)).toContain('confirm.json')
    expect(lastAttemptRecord()?.exit).toEqual({ code: 2, signal: null })
  })

  it('watchdog 发出信号后仍等不到退出：有界返回，记录故障但不能封账', async () => {
    let settled = false
    const pending = runFatalProbe({ variant: 'confirm-timeout', caseLabel: caseId, deadlines: { totalMs: 100 } })
      .finally(() => { settled = true })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(probe.kill).toHaveBeenCalledTimes(1)
    expect(probe.kill).toHaveBeenCalledWith('SIGKILL')
    expect(settled).toBe(true)
    expect((await pending).infraFailure).toContain('未退出')
    expect(lastAttemptRecord()?.exit).toBeUndefined()
  })
})
