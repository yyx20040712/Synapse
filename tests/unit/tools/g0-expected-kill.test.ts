import { EventEmitter } from 'node:events'
import { mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginCase, collectCaseAttempts, recordAttempt } from '../../utils/controlled-attempt'
import { killOwnedProcess } from '../../e2e/helpers/lineage-quit-restart-observe'
import type { ProfileSession } from '../../e2e/helpers/lineage-disk-fixture'

const info = vi.hoisted(() => ({
  file: 'tests/e2e/lineage-quit-restart.spec.ts', title: 'T4C-07 异常·事务成功后回执丢失',
  testId: 'case-seven', retry: 1, attachments: [] as Array<{ name: string; body: Buffer }>
}))
vi.mock('@playwright/test', async () => ({ test: { info: () => info }, expect: (await import('vitest')).expect }))

let dir: string
const pid = process.pid
function facts(): Array<Record<string, unknown>> {
  return info.attachments.filter(a => a.name === 'g0-expected-kill').map(a => JSON.parse(a.body.toString()) as Record<string, unknown>)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kill-observer-'))
  info.attachments.length = 0
  beginCase(info.testId)
})

afterEach(() => {
  vi.restoreAllMocks()
  collectCaseAttempts(info.testId)
  rmSync(dir, { recursive: true })
})

// 替代子进程和 signal 0 的存活结果，不发送任何系统信号。
function session(observed: NodeJS.Signals, attemptId = 'target') {
  const identity = { runId: 'slot', ledgerRunId: 'round', launchId: 'launch', attemptId, userDataDir: dir, attemptDir: dir }
  recordAttempt({ channel: 't2', ...identity, attempt: 2 })
  writeFileSync(join(dir, 'armed.json'), JSON.stringify({ runId: 'slot', attemptId, pid }))
  let alive = true
  vi.spyOn(process, 'kill').mockImplementation(() => {
    if (!alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' })
    return true
  })
  let before: unknown
  const proc = Object.assign(new EventEmitter(), {
    pid, exitCode: null, signalCode: null,
    kill: vi.fn(() => {
      before = facts()[0]
      alive = false
      proc.emit('exit', null, observed)
      return true
    })
  })
  return { owned: { pid, identity, app: { process: () => proc } } as unknown as ProfileSession, before: () => before }
}

describe.skipIf(process.platform !== 'linux')('指定实例强退的独立证据', () => {
  it('先记意图再记录发送和真实退出，关联框架重试与当次物理启动', async () => {
    const target = session('SIGKILL')
    await killOwnedProcess(target.owned)
    expect(target.before()).toMatchObject({ phase: 'intent', caseId: info.testId, retry: 1, pid, attemptId: 'target', attempt: 2,
      launchId: 'launch', ledgerRunId: 'round', runId: 'slot', signal: 'SIGKILL' })
    expect(facts().map(row => row.phase)).toEqual(['intent', 'sent', 'exit'])
    expect(facts()[1]).toMatchObject({ sent: true, attemptId: 'target' })
    expect(facts()[2]).toMatchObject({ exit: { code: null, signal: 'SIGKILL' } })
  })

  it('同库已切到新实例，不能把先前的启动当作此次预期强退', async () => {
    const target = session('SIGKILL')
    recordAttempt({ channel: 't2', runId: 'slot', attemptId: 'reopened', attemptDir: dir, userDataDir: dir })
    await expect(killOwnedProcess(target.owned)).rejects.toThrow('强退实例')
    expect(target.before()).toBeUndefined()
    expect(facts()).toEqual([])
  })

  it('启动确认被换成链接，即使内容匹配也不能用于强退', async () => {
    const target = session('SIGKILL')
    const armed = join(dir, 'armed.json')
    renameSync(armed, join(dir, 'copied.json'))
    symlinkSync('copied.json', armed)
    await expect(killOwnedProcess(target.owned)).rejects.toThrow()
    expect(facts()).toEqual([])
  })

  it('记录真实的其他信号，不得用意图覆盖原来的强退断言', async () => {
    const target = session('SIGTERM')
    await expect(killOwnedProcess(target.owned)).rejects.toThrow('Linux 实际退出信号')
    expect(facts()[2]).toMatchObject({ exit: { code: null, signal: 'SIGTERM' } })
  })
})
