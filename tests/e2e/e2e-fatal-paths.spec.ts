/**
 * [F-TESTSYS-01 T3] fatal 六格验收（计划 §5——逐案断言＋静态负证；任一缺失即失败）。
 * 前五格为 Linux 真实子进程用例（任何目录创建/编译/spawn 之前声明平台前置；平台
 * 前置不是 Windows 实证）。每个 fatal 子进程自 spawn 计 PID、只发一次、无 T2
 * hang retry；原生计数以 fixture 早装 trap（先落盘、绝不真的打开）与 main 侧
 * policy 计数独立对账（两者相符；mock 正对照在 trap 单测内证明能观测非零）。
 * 第六格生产静态负证在 Windows 仍可跑（不启窗/不 import 被检产物）。
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type ElectronApplication } from '@playwright/test'
import {
  runFatalProbe,
  prepareBootstrapCatchUserData,
  writeRegularConfirm,
  scanProdOutForForbidden
} from '../utils/fatal-probe-driver'
import { launchSynapse } from '../utils/e2e-launch'
import { lastAttemptRecord } from '../utils/controlled-attempt'

const LINUX = process.platform === 'linux'
const POLL = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

test('非法工作区布局只进 bootstrap catch', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证（平台前置非实证）')
  const userData = prepareBootstrapCatchUserData()
  const r = await runFatalProbe({ variant: 'bootstrap-catch', userData, caseLabel: 'fatal-bootstrap-catch' })
  expect(r.infraFailure).toBeNull()
  expect(r.armed).toBe('verified')
  expect(r.terminal?.outcome).toBe('bootstrap-failed')
  expect(r.terminal?.error.message).toContain('ENOTDIR')
  expect(r.terminal?.triple).toEqual(r.armedTriple)
  expect(r.code).toBe(1)
  expect(r.signal).toBeNull()
  expect(r.confirmWritten).toBe(false)
  expect(r.confirmConsumed).toBe(false)
  expect(r.firedWritten).toBe(false)
  expect(r.fixtureTerminal).toBeNull()
  expect(r.trapCalls).toEqual({ open: 0, save: 0, message: 0, errorBox: 0 })
  // 已装配进程必有计数落盘（装配即发布零计数）：真实 0 比缺文件更强——不下探
  // 由 trap（恒 0）与 policy 计数（nativeDelegated=0）双面对账
  expect(r.nativeCalls).toEqual({ schema: 'synapse-t3-native-calls/1', open: 0, save: 0, message: 0, errorBox: 0, nativeDelegated: 0 })
})

test('确认后固定回调只进 uncaught', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证（平台前置非实证）')
  const r = await runFatalProbe({ variant: 'uncaught', caseLabel: 'fatal-uncaught' })
  expect(r.infraFailure).toBeNull()
  expect(r.armed).toBe('verified')
  expect(r.armedTriple).not.toBeNull()
  expect(r.confirmWritten).toBe(true)
  expect(r.confirmConsumed).toBe(true)
  // 独立观测（返工 r2 R4③）：排程与回调分别在场
  expect(r.scheduledWritten).toBe(true)
  expect(r.firedWritten).toBe(true)
  expect(r.terminal?.outcome).toBe('uncaught')
  expect(r.terminal?.error.message).toBe('E2E_STAGE_UNCAUGHT')
  expect(r.terminal?.triple).toEqual(r.armedTriple)
  expect(r.code).toBe(1)
  expect(r.signal).toBeNull()
  expect(r.trapCalls).toEqual({ open: 0, save: 0, message: 0, errorBox: 0 })
  expect(r.nativeCalls?.nativeDelegated ?? 0).toBe(0)
  expect(r.fixtureTerminal).toBeNull()
})

test('armed 未发布不写确认', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证（平台前置非实证）')
  const r = await runFatalProbe({
    variant: 'armed-unpublished',
    caseLabel: 'fatal-armed-unpublished',
    prepareAttempt: (attemptDir) => {
      // 负控占位：仅在本次固定目的地放同名目录（不是清空/删除——占位即拒因）
      mkdirSync(join(attemptDir, 'armed.json'), { recursive: false, mode: 0o700 })
    }
  })
  expect(r.infraFailure).toBeNull()
  expect(r.armed).toBe('missing')
  expect(r.armedTriple).toBeNull()
  // 真实退出（code 2/null）——不以 stderr 为唯一证据
  expect(r.code).toBe(2)
  expect(r.signal).toBeNull()
  // 独立前置终态（返工 r1 F3）：terminal.json outcome=precondition、reason=
  // armed-unpublished——main 自落，区别于其它 precondition（stderr 仅辅证）
  expect(r.terminal).not.toBeNull()
  expect(r.terminal?.outcome).toBe('precondition')
  expect(r.terminal?.reason).toBe('armed-unpublished')
  expect(r.stderrTail.join('\n')).toContain('armed-unpublished')
  // 零调度/零回调/零确认
  expect(r.confirmWritten).toBe(false)
  expect(r.confirmConsumed).toBe(false)
  // 独立零调度观测（返工 r2 R4③）：scheduled 与 fired 分别缺席（fired 缺席
  // 不再单独充分——排程观测面独立在案）
  expect(r.scheduledWritten).toBe(false)
  expect(r.firedWritten).toBe(false)
  // trap 在 fixture（main 加载前）已在位且计数 0——不接受目录存在即算 armed
  expect(r.trapCalls).toEqual({ open: 0, save: 0, message: 0, errorBox: 0 })
  expect(r.nativeCalls).toBeNull()
})

test('等待确认超时不执行固定回调', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证（平台前置非实证）')
  const r = await runFatalProbe({ variant: 'confirm-timeout', caseLabel: 'fatal-confirm-timeout' })
  expect(r.infraFailure).toBeNull()
  expect(r.armed).toBe('verified')
  expect(r.fixtureTerminal).toBe('confirm-timeout')
  expect(r.code).toBe(2)
  expect(r.signal).toBeNull()
  expect(r.confirmWritten).toBe(false)
  expect(r.confirmConsumed).toBe(false)
  expect(r.firedWritten).toBe(false)
  expect(r.terminal).toBeNull()
  expect(r.trapCalls).toEqual({ open: 0, save: 0, message: 0, errorBox: 0 })
})

test('相同受控环境和确认文件不能使常规入口抛错', async () => {
  test.skip(!LINUX, 'Linux 受控 fatal 实跑；win32 走 legacy 不实证（平台前置非实证）')
  const userData = (await import('node:os')).tmpdir()
  const ud = join(userData, `t3-fatal-regular-${Date.now()}`)
  mkdirSync(ud, { recursive: true, mode: 0o700 })
  const app = await launchSynapse<ElectronApplication>({ userData: ud, groupPhase: 'fatal-regular-entry' })
  const rec = lastAttemptRecord()
  expect(rec).not.toBeNull()
  const pid = app.process().pid
  const attemptDir = (rec as { attemptDir: string }).attemptDir
  // 先验证实际启动 PID/triple（armed 三字段含实际 PID）再写同一合法 confirm
  const armedPath = join(attemptDir, 'armed.json')
  let triple: { runId: string; attemptId: string; pid: number } | null = null
  for (let i = 0; i < 300 && triple === null; i++) {
    try {
      const doc = JSON.parse(readFileSync(armedPath, 'utf-8')) as { runId: string; attemptId: string; pid: number }
      if (doc.pid === pid) triple = doc
    } catch {
      await POLL(20)
    }
  }
  expect(triple).not.toBeNull()
  writeRegularConfirm(attemptDir, triple as { runId: string; attemptId: string; pid: number })
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 30_000 })
  await app.close()
  expect(existsSync(join(attemptDir, 'confirm.consumed.json'))).toBe(false)
  expect(existsSync(join(attemptDir, 'confirm.json'))).toBe(true)
  expect(existsSync(join(attemptDir, 'terminal.json'))).toBe(false)
  expect(existsSync(join(attemptDir, 'fired.json'))).toBe(false)
  // 退出事实承载=T2 账本（app.close 起源 launch_outcome）；本例受控身份 channel=t2
  expect((lastAttemptRecord() as { channel?: string }).channel).toBe('t2')
})

test('生产入口不含故障夹具', async () => {
  // 全平台静态负证：不启窗、不 import 被检产物；核当前 out/main（非只扫 index）
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf-8')) as { main?: string }
  expect(pkg.main).toBe('out/main/index.js')
  expect(existsSync(join(process.cwd(), 'out', 'main', 'index.js'))).toBe(true)
  const viteConfig = readFileSync(join(process.cwd(), 'electron.vite.config.ts'), 'utf-8')
  expect(viteConfig).toContain('src/main/index.ts')
  const forbidden = scanProdOutForForbidden()
  expect(forbidden, `FORBIDDEN_FIXTURE_REFERENCE: ${JSON.stringify(forbidden)}`).toEqual([])
})
