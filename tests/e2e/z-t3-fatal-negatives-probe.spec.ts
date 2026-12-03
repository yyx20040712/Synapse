/**
 * [F-TESTSYS-01 T3·返工 r2 R4③] fatal 负控探针（probe project——app 门排除，
 * 不入 oracle 标题面）：失效期限（迟到确认不可消费）、确认对象替换（符号链接
 * 对象→invalid-confirm）、零调度独立观测（scheduled/fired 分离）。真实 spawn
 * 真实 fixture；win32 平台前置（非实证）。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { runFatalProbe } from '../utils/fatal-probe-driver'

const LINUX = process.platform === 'linux'

test('R4 负控：失效期限——迟到确认在档但不可消费/排程/回调', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证')
  const r = await runFatalProbe({ variant: 'expired', caseLabel: 'rw4-fatal-expired' })
  expect(r.infraFailure).toBeNull()
  expect(r.armed).toBe('verified')
  expect(r.code).toBe(2)
  expect(r.signal).toBeNull()
  expect(r.fixtureTerminal).toBe('confirm-timeout')
  // 迟到确认在档（期限已过、子进程已按期退出）但未被消费
  expect(r.confirmWritten).toBe(true)
  expect(r.confirmConsumed).toBe(false)
  expect(existsSync(join(r.attemptDir, 'confirm.json'))).toBe(true)
  // 期限语义独立观测：零排程、零回调
  expect(r.scheduledWritten).toBe(false)
  expect(r.firedWritten).toBe(false)
})

test('R4 负控：确认对象替换（符号链接对象）→invalid-confirm 不消费', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证')
  const r = await runFatalProbe({ variant: 'confirm-symlink', caseLabel: 'rw4-fatal-symlink' })
  expect(r.infraFailure).toBeNull()
  expect(r.armed).toBe('verified')
  expect(r.code).toBe(2)
  expect(r.signal).toBeNull()
  expect(r.fixtureTerminal).toBe('invalid-confirm')
  expect(r.confirmWritten).toBe(true)
  expect(r.confirmConsumed).toBe(false)
  expect(r.scheduledWritten).toBe(false)
  expect(r.firedWritten).toBe(false)
})

test('R4 负控：armed 未发布=零调度＋零回调独立观测', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证')
  const { mkdirSync } = await import('node:fs')
  const r = await runFatalProbe({
    variant: 'armed-unpublished',
    caseLabel: 'rw4-fatal-zero-schedule',
    prepareAttempt: (attemptDir) => {
      mkdirSync(join(attemptDir, 'armed.json'), { recursive: false, mode: 0o700 })
    }
  })
  expect(r.infraFailure).toBeNull()
  expect(r.armed).toBe('missing')
  expect(r.code).toBe(2)
  expect(r.signal).toBeNull()
  expect(r.terminal?.outcome).toBe('precondition')
  expect(r.terminal?.reason).toBe('armed-unpublished')
  // 独立零调度观测（返工 r2 R4③）：scheduled 与 fired 分别缺席
  expect(r.scheduledWritten).toBe(false)
  expect(r.firedWritten).toBe(false)
})
