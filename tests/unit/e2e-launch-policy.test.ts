/**
 * [F-TESTSYS-01 T2·返工 r4] 统一 Electron 启动器定向自测（假钟＋受控进程）——
 * 启动策略职责件；轮记录/判读/runId 落点/classify 词表在 e2e-launch-log-round.test.ts；
 * 假钟/受控进程总装在 e2e-launch-policy-harness.ts（拆件达成 500 行预算）。
 *
 * 回归面（全部先红后绿；涉及框架行为的断言均有在案探针）：
 * - r2 阻断 1（首窗单一 30s 控制方）：{timeout:0}＋杀后确认退出恰一次重试＋
 *   LAUNCH-HANG-RETRY。
 * - r3 阻断 1（退出即失效句柄）：受控 app 按 Playwright 实测语义建模——进程退出
 *   后 process() 抛 TypeError（探针 A/t2-r4-probe6-teardown.log 实测 THREW
 *   TypeError: Cannot read properties of undefined (reading '_object')）；杀后只用兑现瞬间缓存句柄，真实第二次启动。
 * - r3 阻断 2（否决裁决回退）：launch 不传 timeout（平台 180s 握手后备在位）；
 *   已直抛后平台握手迟到拒绝→late-fail 行。
 * - r4 阻断 1（迟到兑现整链收口）：迟到兑现时句柄已失效→late-kill-unconfirmed
 *   终态入账，无未处理拒绝。
 * - r4 阻断 3（writeSync 短写）：注入短写→appendLine 拒绝并保留损坏证据→launch 零调用（审核岗实测短写发生过）。
 * - r4 阻断 4（worker 门实名）：框架设 TEST_WORKER_INDEX（workerProcessEntry.js
 *   :1365，探针 A/t2-r4-probe4-worker-gate.log 实测；PLAYWRIGHT_ 变体 0 次）——以真实入口
 *   导入边界（Node 24 type-strip 导入启动器 TS）测试：真实 worker env 导入成轮、无 env 不成轮。
 * - r4 阻断 6（phase 归因限界）：探针 A/t2-r4-probe6-teardown.log 实测 worker
 *   teardown（服务端关闭）与显式关闭共用同一客户端事件面（close 事件＋优雅退出
 *   同形）——无 close() 调用观测的优雅退出记 unknown，不冒认 app-self-exit。
 * 全部受控：launch/时钟/事件出口均为注入桩，零真实 Electron、零真实
 * test-results 写入（本文件经 e2e-launch-test-bootstrap 关闭模块加载期自动成轮）。
 */
import './e2e-launch-test-bootstrap'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  EXIT_CONFIRM_BOUND_MS,
  LAUNCH_BOUND_MS,
  LaunchHangError,
  launchSynapse,
  markPendingAppExitsUnconfirmed,
  type LaunchDeps
} from '../utils/e2e-launch'
import {
  captureRejection,
  makeHarness,
  platformTimeoutError,
  PRIVATE_OPTS
} from './e2e-launch-policy-harness'

describe('启动策略：正常路径与事件先序', () => {
  it('常规档：attempt 事件先于受控 launch；env/参数/60s context/show 口径保持；无 DCL 等待；launch 不带 timeout（平台 180s 后备在位——r3 阻断 2 回退）', async () => {
    const h = makeHarness()
    const pending = launchSynapse({ userData: '/u/d1', groupPhase: 'regular', contextDefaultTimeoutMs: 60_000 }, h.deps)
    await h.flush()
    expect(h.order.slice(0, 2)).toEqual(['attempt-1', 'launch-1'])
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]!.opts.cwd).toBeUndefined()
    expect(h.calls[0]!.opts.args).toEqual(['out/main/index.js'])
    expect(h.calls[0]!.opts.env.SYNAPSE_USER_DATA).toBe('/u/d1')
    expect(h.calls[0]!.opts.env.SYNAPSE_E2E_QUIT_AUTOCONFIRM).toBe('1')
    // r3 阻断 2（审核岗否决裁决回退）：不得传 timeout:0——否则平台 180s 握手
    // 有界后备被取消（TimeoutSettings._launchTimeout 对数字 timeout 原样采用）
    expect('timeout' in h.calls[0]!.opts).toBe(false)
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    h.calls[0]!.resolveFirstWindow({ waitForLoadState: async () => {} })
    const app = await pending
    expect(app).toBe(h.calls[0]!.app)
    expect(h.order).toContain('evaluate-1')
    expect(h.order).toContain('ctxTimeout-60000')
    expect(h.order.some((s) => s.startsWith('dcl-'))).toBe(false)
    expect(h.eventKinds()).toEqual(['attempt:', 'outcome:ok'])
    expect(h.events[0]).toMatchObject({ runId: 'lr-unit-test-runid', groupPhase: 'regular', attempt: 1 })
    // launchId：跨进程唯一＝会话前缀＋进程内序号（铸造单源=e2e-launch-log.mjs）
    const normalLaunchId = h.events[0]!.launchId as string
    expect(normalLaunchId).toMatch(/^w.+L\d+$/)
    const ok = h.events[1] as Record<string, unknown>
    expect(ok.pid).toBe(4001)
    expect(ok.launchId).toBe(normalLaunchId)
    expect(typeof ok.durationMs).toBe('number')
    expect((ok.stageMs as Record<string, unknown>).domContentLoaded).toBeNull()
  })

  it('私有产物档：cwd+args["."]＋rollout＋AUTOCONFIRM 默认；extraEnv 后置覆盖 AUTOCONFIRM（lineage T3 先例）', async () => {
    const h = makeHarness()
    const p = launchSynapse(
      {
        userData: '/u/d2',
        groupPhase: 'w5-regular',
        buildDir: '/builds/w5-regular',
        rollout: 'off',
        waitDomContentLoaded: true,
        extraEnv: { SYNAPSE_E2E_QUIT_AUTOCONFIRM: '0', EXTRA_ONE: '1' }
      },
      h.deps
    )
    await h.flush()
    expect(h.calls[0]!.opts.cwd).toBe('/builds/w5-regular')
    expect(h.calls[0]!.opts.args).toEqual(['.'])
    expect(h.calls[0]!.opts.env.SYNAPSE_UNDO_ROLLOUT).toBe('off')
    expect(h.calls[0]!.opts.env.SYNAPSE_E2E_QUIT_AUTOCONFIRM).toBe('0')
    expect(h.calls[0]!.opts.env.EXTRA_ONE).toBe('1')
    const err = await captureRejection((async () => {
      h.calls[0]!.rejectLaunch(new Error('收尾清场'))
      return p
    })())
    expect((err as Error).message).toBe('收尾清场')
  })
})

describe('r2 阻断 1 回归：首窗单一 30s 控制方=策略计时器（平台默认计时器禁用）', () => {
  it('首窗以 {timeout:0} 被调用；挂起→SIGKILL→确认退出→恰一次重试＋LAUNCH-HANG-RETRY', async () => {
    const h = makeHarness()
    const p = launchSynapse({ ...PRIVATE_OPTS }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    await h.flush()
    expect(h.calls[0]!.firstWindowOptionsSeen).toEqual([{ timeout: 0 }])
    await h.clock.advance(LAUNCH_BOUND_MS + 1)
    expect(h.calls[0]!.proc.signals).toEqual(['SIGKILL'])
    expect(h.order).not.toContain('attempt-2')
    h.calls[0]!.proc.emitExit(null, 'SIGKILL')
    await h.flush()
    expect(h.order.indexOf('exit-emit-1')).toBeLessThan(h.order.indexOf('attempt-2'))
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1]!.opts.env.SYNAPSE_USER_DATA).toBe('/u/iso')
    expect(h.notes.filter((n) => n.includes('LAUNCH-HANG-RETRY'))).toHaveLength(1)
    h.calls[1]!.resolveLaunch(h.calls[1]!.app)
    await h.flush()
    expect(h.calls[1]!.firstWindowOptionsSeen).toEqual([{ timeout: 0 }])
    h.calls[1]!.resolveFirstWindow(h.calls[1]!.win)
    const app = await p
    expect(app).toBe(h.calls[1]!.app)
    expect(h.order).toContain('dcl-domcontentloaded')
    expect(h.order.some((s) => s.startsWith('ctxTimeout-'))).toBe(false)
    // r3 起退出观察兑现即武装：attempt-1 被杀的退出先落 app-exit 行，再落重试行
    expect(h.eventKinds()).toEqual(['attempt:', 'outcome:app-exit', 'outcome:firstwindow-timeout-retry', 'attempt:', 'outcome:ok'])
    expect(h.events[1]).toMatchObject({ attempt: 1, pid: 4001, launchId: h.events[0]!.launchId, exit: { code: null, signal: 'SIGKILL' } })
    // 重试＝同一逻辑启动：launchId 不变、attempt=2 区分（events 序含 app-exit）
    expect(h.events[3]).toMatchObject({ attempt: 2, launchId: h.events[0]!.launchId })
    expect(h.events[4]).toMatchObject({ attempt: 2, outcome: 'ok', pid: 4002, launchId: h.events[0]!.launchId })
  })

  it('第二次仍挂起：走红（抛 LaunchHangError）、恰两次受控 launch、无第三次尝试事件、重试标记不叠加', async () => {
    const h = makeHarness()
    const p = launchSynapse({ ...PRIVATE_OPTS }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    await h.flush()
    await h.clock.advance(LAUNCH_BOUND_MS + 1)
    h.calls[0]!.proc.emitExit(null, 'SIGKILL')
    await h.flush()
    expect(h.calls).toHaveLength(2)
    h.calls[1]!.resolveLaunch(h.calls[1]!.app)
    await h.flush()
    expect(h.order).toContain('firstWindow-2')
    const captured = captureRejection(p)
    await h.clock.advance(LAUNCH_BOUND_MS + 1)
    expect(h.calls[1]!.proc.signals).toEqual(['SIGKILL'])
    h.calls[1]!.proc.emitExit(null, 'SIGKILL')
    await h.flush()
    const err = await captured
    expect(err).toBeInstanceOf(LaunchHangError)
    expect(h.calls).toHaveLength(2)
    expect(h.order).not.toContain('attempt-3')
    expect(h.notes.filter((n) => n.includes('LAUNCH-HANG-RETRY'))).toHaveLength(1)
    expect(h.eventKinds()[h.eventKinds().length - 1]).toBe('outcome:firstwindow-timeout-final')
  })

  it('退出确认到界未果：不带着锁不确定性重试——直抛、恰一次 launch；有句柄段确定性错误：原错误直抛不重试', async () => {
    const h = makeHarness()
    const p1 = launchSynapse({ ...PRIVATE_OPTS }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    await h.flush()
    await h.clock.advance(LAUNCH_BOUND_MS + 1)
    expect(h.calls[0]!.proc.signals).toEqual(['SIGKILL'])
    const err1 = await captureRejection((async () => {
      await h.clock.advance(EXIT_CONFIRM_BOUND_MS + 1)
      return p1
    })())
    expect(err1).toBeInstanceOf(LaunchHangError)
    expect(h.calls).toHaveLength(1)
    expect(h.order).not.toContain('attempt-2')
    expect(h.notes).toHaveLength(0)
    expect(h.eventKinds()[h.eventKinds().length - 1]).toBe('outcome:firstwindow-timeout-no-exit-confirm')

    const boom = new Error('首窗确定性失败样例')
    const p2 = launchSynapse({ ...PRIVATE_OPTS }, h.deps)
    await h.flush()
    h.calls[1]!.resolveLaunch(h.calls[1]!.app)
    await h.flush()
    const err2 = await captureRejection((async () => {
      h.calls[1]!.rejectFirstWindow(boom)
      return p2
    })())
    expect(err2).toBe(boom)
    expect(h.calls[1]!.proc.signals).toEqual(['SIGKILL'])
    expect(h.calls).toHaveLength(2)
    expect(h.notes.filter((n) => n.includes('LAUNCH-HANG-RETRY'))).toHaveLength(0)
    expect(h.eventKinds()[h.eventKinds().length - 1]).toBe('outcome:error')
  })
})

describe('r3 阻断 1 回归：退出即失效句柄（杀后只用缓存，真实第二次启动）', () => {
  it('首窗挂起→SIGKILL→确认退出后不再查询框架句柄——TypeError 不再发生、attempt-2 到来、重试行 PID=缓存', async () => {
    const h = makeHarness()
    const p = launchSynapse({ ...PRIVATE_OPTS }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    await h.flush()
    await h.clock.advance(LAUNCH_BOUND_MS + 1)
    expect(h.calls[0]!.proc.signals).toEqual(['SIGKILL'])
    h.calls[0]!.proc.emitExit(null, 'SIGKILL')
    await h.flush()
    expect(h.calls).toHaveLength(2)
    expect(h.order).toContain('attempt-2')
    expect(h.notes.filter((n) => n.includes('LAUNCH-HANG-RETRY'))).toHaveLength(1)
    const retryRow = h.events.find((e) => e.outcome === 'firstwindow-timeout-retry') as Record<string, unknown>
    expect(retryRow).toMatchObject({ attempt: 1, pid: 4001, launchId: h.events[0]!.launchId, exit: { code: null, signal: 'SIGKILL' } })
    h.calls[1]!.resolveLaunch(h.calls[1]!.app)
    h.calls[1]!.resolveFirstWindow(h.calls[1]!.win)
    const app = await p
    expect(app).toBe(h.calls[1]!.app)
    expect(h.eventKinds()).toEqual(['attempt:', 'outcome:app-exit', 'outcome:firstwindow-timeout-retry', 'attempt:', 'outcome:ok'])
  })

  it('无句柄超时直抛后平台握手迟到拒绝：late-fail 行留证（清理衔接，不静默不重试不再抛）', async () => {
    const h = makeHarness()
    const p = launchSynapse({ userData: '/u/lf', groupPhase: 'regular' }, h.deps)
    await h.flush()
    const err = await captureRejection((async () => {
      await h.clock.advance(LAUNCH_BOUND_MS + 1)
      return p
    })())
    expect(err).toBeInstanceOf(LaunchHangError)
    expect(h.calls).toHaveLength(1)
    h.calls[0]!.rejectLaunch(platformTimeoutError('electron.launch'))
    await h.flush()
    const lateFail = h.events.find((e) => e.outcome === 'late-fail') as Record<string, unknown> | undefined
    expect(lateFail).toBeDefined()
    expect(lateFail).toMatchObject({ attempt: 1, launchId: (h.events[0] as Record<string, unknown>).launchId, pid: null })
    expect(String(lateFail?.detail)).toContain('平台')
  })
})

describe('r4 阻断 1 回归：迟到兑现整链收口（句柄已失效→终态入账，无未处理拒绝）', () => {
  it('无句柄超时直抛后迟到兑现（进程已死、句柄失效）——late-kill-unconfirmed 终态行、不再未处理拒绝', async () => {
    const h = makeHarness()
    const p = launchSynapse({ userData: '/u/lf2', groupPhase: 'regular' }, h.deps)
    await h.flush()
    const err = await captureRejection((async () => {
      await h.clock.advance(LAUNCH_BOUND_MS + 1)
      return p
    })())
    expect(err).toBeInstanceOf(LaunchHangError)
    // 迟到兑现发生在进程退出之后（受控模型：exit 已派发→process() 抛 TypeError
    // ——探针 A/t2-r4-probe6-teardown.log 实测销毁后 process() 抛 TypeError）
    h.calls[0]!.proc.emitExit(null, 'SIGKILL')
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    await h.flush()
    const lateTerminal = h.events.find((e) => e.outcome === 'late-kill-unconfirmed') as Record<string, unknown> | undefined
    expect(lateTerminal).toBeDefined()
    expect(lateTerminal).toMatchObject({ attempt: 1, pid: null, launchId: (h.events[0] as Record<string, unknown>).launchId })
    expect(String(lateTerminal?.detail)).toContain('无法确认')
    // 唯一迟到终态（r5 加严：句柄失效例不得混入 kill-true 的 late-kill 行）
    expect(h.events.filter((e) => String(e.outcome).startsWith('late-'))).toHaveLength(1)
    expect(h.events.some((e) => e.outcome === 'late-kill')).toBe(false)
  })
})

describe('r5 阻断 1 回归：迟到兑现按 kill 返回值记账', () => {
  it('迟到句柄 kill 返回 false：保留 PID，只记 late-kill-unconfirmed，不重试', async () => {
    const h = makeHarness()
    const p = launchSynapse({ userData: '/u/lf3', groupPhase: 'regular' }, h.deps)
    await h.flush()
    const err = await captureRejection((async () => {
      await h.clock.advance(LAUNCH_BOUND_MS + 1)
      return p
    })())
    expect(err).toBeInstanceOf(LaunchHangError)
    // 不 emitExit：迟到兑现时 process() 仍返回活句柄（pid=4001）；仅本次 kill
    // 返回 false（信号未发出——P1a 实测真实 ChildProcess kill 返回值语义）
    const killSpy = vi.spyOn(h.calls[0]!.proc, 'kill').mockReturnValueOnce(false)
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    await h.flush()
    expect(killSpy).toHaveBeenCalledTimes(1)
    expect(killSpy).toHaveBeenCalledWith('SIGKILL')
    expect(h.calls[0]!.proc.killed).toBe(false)
    expect(h.eventKinds()).toEqual(['attempt:', 'outcome:launch-timeout-no-handle', 'outcome:late-kill-unconfirmed'])
    const unconfirmed = h.events.find((e) => e.outcome === 'late-kill-unconfirmed') as Record<string, unknown>
    expect(unconfirmed).toMatchObject({ attempt: 1, pid: 4001, runId: h.events[0]!.runId, launchId: h.events[0]!.launchId })
    expect(String(unconfirmed.detail)).toContain('返回 false')
    expect(h.events.some((e) => e.outcome === 'late-kill')).toBe(false)
    expect(h.events.some((e) => e.outcome === 'app-exit')).toBe(false)
    expect(h.calls).toHaveLength(1)
    expect(h.notes).toHaveLength(0)
  })
})

describe('r4 阻断 3 回归：writeSync 短写——拒绝并保留损坏证据，launch 零调用', () => {
  it('注入短写（vi.doMock fs）：appendLine 抛「短写」→受控 launch 零调用（审核岗实测短写发生过）', async () => {
    const fs = await import('node:fs')
    const realWriteSync = fs.writeSync
    let injected = 0
    let launchCalls = 0
    const root = mkdtempSync(join(tmpdir(), 't2r4-shortwrite-'))
    try {
      vi.resetModules()
      // 只缩短 writeSync 的字节数（模拟真实短写）；其余 fs 出口保持原样——
      // beginLaunchRound 的排他建账（writeFileSync）不受影响
      vi.doMock('node:fs', () => ({
        ...fs,
        writeSync: (fd: number, data: string | Uint8Array, ...rest: unknown[]) => {
          injected += 1
          const str = typeof data === 'string' ? data.slice(0, Math.max(1, Math.floor(data.length / 2))) : (data as Uint8Array).slice(0, 1)
          return realWriteSync(fd, str as string, ...(rest as never[]))
        }
      }))
      const log = await import('../utils/e2e-launch-log.mjs')
      const launcher = await import('../utils/e2e-launch')
      const round = log.beginLaunchRound({ label: '短写拒绝轮', rootDir: root })
      const deps: LaunchDeps = {
        launch: async () => {
          launchCalls += 1
          return new Promise<never>(() => {})
        },
        firstWindow: async () => {
          throw new Error('不该到达')
        },
        nowMonoMs: () => 0,
        startTimer: (ms, fn) => setTimeout(fn, ms),
        cancelTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        sink: round,
        note: () => {}
      }
      const err = await captureRejection(launcher.launchSynapse({ userData: '/u/sw', groupPhase: 'regular' }, deps))
      // 注入自证：短写确实到达 writeSync（探针未生效＝本测试无效，如实失败）
      expect(injected).toBeGreaterThan(0)
      expect(launchCalls).toBe(0)
      expect((err as Error).message).toContain('短写')
      // 损坏证据保留：截断的半截行仍在账本（不删除不重写——截断即 summarizeRound 缺证信号）
      const raw = fs.readFileSync(round.attemptsPath, 'utf-8')
      expect(raw.endsWith('\n')).toBe(false)
    } finally {
      vi.doUnmock('node:fs')
      vi.resetModules()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('r4 阻断 4 回归：worker 门实名=TEST_WORKER_INDEX（真实入口导入边界）', () => {
  it('真实 worker env 经 Node 24 type-strip 导入启动器 TS→模块加载轮创建；无 env（CLI/--list 面）零轮', async () => {
    const root = mkdtempSync(join(tmpdir(), 't2r4-gate-'))
    try {
      const driver = join(root, 'gate-driver.mjs')
      writeFileSync(driver, 'const mod = await import(process.argv[2])\nconsole.log("IMPORT-OK")\n', 'utf-8')
      const moduleUrl = pathToFileURL(process.cwd() + '/tests/utils/e2e-launch.ts').href
      const run = (workerEnv: Record<string, string>) =>
        spawnSync(process.execPath, [driver, moduleUrl], {
          cwd: root, // 轮落 tmp/test-results——零仓污染
          env: { ...process.env, SYNAPSE_LAUNCH_LOG_DISABLE: undefined, ...workerEnv },
          encoding: 'utf-8'
        })
      const withWorkerEnv = run({ TEST_WORKER_INDEX: '7' })
      expect(withWorkerEnv.stdout ?? '').toContain('IMPORT-OK')
      const gateDir = join(root, 'test-results')
      const rounds = existsSync(gateDir) ? readdirSync(gateDir).filter((n) => n.startsWith('run-launchlog-')) : []
      expect(rounds.length).toBe(1) // 真实 worker env 导入→模块加载轮创建（修前=0，红）
      rmSync(gateDir, { recursive: true, force: true })
      const noWorkerEnv = run({})
      expect(noWorkerEnv.stdout ?? '').toContain('IMPORT-OK')
      const roundsAfter = existsSync(gateDir) ? readdirSync(gateDir).filter((n) => n.startsWith('run-launchlog-')) : []
      expect(roundsAfter.length).toBe(0) // 无 worker env（CLI 收集/--list 面）→零轮记录
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('r3 阻断 6b／r4 阻断 6：app-exit 行的阶段区分与单调耗时', () => {
  async function launchOk(h: ReturnType<typeof makeHarness>): Promise<void> {
    const p = launchSynapse({ userData: '/u/ex', groupPhase: 'regular' }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    h.calls[0]!.resolveFirstWindow({ waitForLoadState: async () => {} })
    await p
  }

  it('信号退出→phase=killed；sinceOkMs=ok 落盘到退出的单调毫秒', async () => {
    const h = makeHarness()
    await launchOk(h)
    await h.clock.advance(7)
    h.calls[0]!.proc.emitExit(null, 'SIGKILL')
    await h.flush()
    const row = h.events.find((e) => e.outcome === 'app-exit') as Record<string, unknown> | undefined
    expect(row).toBeDefined()
    expect(row).toMatchObject({ pid: 4001, exit: { code: null, signal: 'SIGKILL' }, phase: 'killed', sinceOkMs: 7 })
  })

  it('无 close() 调用观测的优雅退出→phase=unknown（r4 阻断 6——探针实测 worker teardown 与应用自退共用同一客户端事件面，不可归因即如实记未知）', async () => {
    const h = makeHarness()
    await launchOk(h)
    h.calls[0]!.proc.emitExit(0, null)
    await h.flush()
    const row = h.events.find((e) => e.outcome === 'app-exit') as Record<string, unknown> | undefined
    expect(row).toMatchObject({ exit: { code: 0, signal: null }, phase: 'unknown' })
  })

  it('close() 被调用后的退出→phase=close（测试体显式关闭——原位补丁记录栈帧归属）', async () => {
    const h = makeHarness()
    await launchOk(h)
    await h.calls[0]!.app.close()
    h.calls[0]!.proc.emitExit(0, null)
    await h.flush()
    const row = h.events.find((e) => e.outcome === 'app-exit') as Record<string, unknown> | undefined
    expect(row).toMatchObject({ exit: { code: 0, signal: null }, phase: 'close' })
  })

  it('首次显式 close 无栈且再次 close 有栈：优雅退出只写 unknown（首次不可归因不被覆盖——r5 阻断 2）', async () => {
    const h = makeHarness()
    await launchOk(h)
    // P2 口径：close 原位取栈发生在同步调用瞬间——短临界区内 stackTraceLimit=0，
    // finally 恢复后再 await 返回的 promise，不跨无关任务污染全局
    const savedLimit = Error.stackTraceLimit
    const firstClose = (() => {
      Error.stackTraceLimit = 0
      try {
        return h.calls[0]!.app.close()
      } finally {
        Error.stackTraceLimit = savedLimit
      }
    })()
    await firstClose
    await h.calls[0]!.app.close()
    h.calls[0]!.proc.emitExit(0, null)
    await h.flush()
    const rows = h.events.filter((e) => e.outcome === 'app-exit')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ pid: 4001, launchId: h.events[0]!.launchId, phase: 'unknown', exit: { code: 0, signal: null } })
    expect(h.order.filter((s) => s === 'close-1')).toHaveLength(2)
  })
})

describe('启动策略：launch 段无句柄（§6-4b 按建议裁决）', () => {
  it('30s 到界直抛不重试；迟到句柄补杀（防单实例锁滞留）', async () => {
    const h = makeHarness()
    const p = launchSynapse({ userData: '/u/d3', groupPhase: 'regular' }, h.deps)
    await h.flush()
    const err = await captureRejection((async () => {
      await h.clock.advance(LAUNCH_BOUND_MS + 1)
      return p
    })())
    expect(err).toBeInstanceOf(LaunchHangError)
    expect(h.calls).toHaveLength(1)
    expect(h.order).not.toContain('attempt-2')
    expect(h.notes).toHaveLength(0)
    expect(h.eventKinds()).toEqual(['attempt:', 'outcome:launch-timeout-no-handle'])
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    await h.flush()
    expect(h.calls[0]!.proc.signals).toEqual(['SIGKILL'])
    // 有序三行终局（r5 加严：kill 返回 true=已发出信号的唯一迟到终态；未确认
    // 退出——不写 exit/app-exit 行）
    expect(h.eventKinds()).toEqual(['attempt:', 'outcome:launch-timeout-no-handle', 'outcome:late-kill'])
    expect(h.events.some((e) => e.outcome === 'app-exit')).toBe(false)
    const lateKill = h.events.find((e) => e.outcome === 'late-kill') as Record<string, unknown> | undefined
    expect(lateKill).toBeDefined()
    expect(lateKill?.pid).toBe(4001)
    expect(String(lateKill?.detail)).toContain('已发出 SIGKILL')
  })

  it('无句柄确定性拒绝：原错误对象直抛、恰一次调用', async () => {
    const h = makeHarness()
    const p = launchSynapse({ userData: '/u/d4', groupPhase: 'regular' }, h.deps)
    await h.flush()
    const boom = new Error('确定失败样例')
    const err = await captureRejection((async () => {
      h.calls[0]!.rejectLaunch(boom)
      return p
    })())
    expect(err).toBe(boom)
    expect(h.calls).toHaveLength(1)
    expect(h.notes).toHaveLength(0)
    expect(h.eventKinds()).toEqual(['attempt:', 'outcome:error'])
  })
})

describe('启动策略：事件先于启动（写失败不启动）与策略钉子', () => {
  it('launch_attempt 写失败：受控 launch 零调用、错误上抛', async () => {
    const h = makeHarness()
    h.deps.sink = {
      runId: () => 'lr-unit-test-runid',
      writeAttemptEvent: () => {
        throw new Error('事件写盘失败样例')
      },
      writeOutcomeEvent: () => {}
    }
    const err = await captureRejection(launchSynapse({ userData: '/u/d5', groupPhase: 'regular' }, h.deps))
    expect((err as Error).message).toContain('事件写盘失败样例')
    expect(h.calls).toHaveLength(0)
  })

  it('策略上界钉子：launch/firstWindow 30s、退出确认 10s（不放宽）', () => {
    expect(LAUNCH_BOUND_MS).toBe(30_000)
    expect(EXIT_CONFIRM_BOUND_MS).toBe(10_000)
  })
})

describe('启动策略：应用退出观察（r2 阻断 5——close/teardown/退出状态留证）', () => {
  it('应用退出（显式 close/teardown 关闭/崩溃同路径）写 app-exit 结果行（code/signal 在案）', async () => {
    const h = makeHarness()
    const p = launchSynapse({ userData: '/u/d6', groupPhase: 'regular' }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    h.calls[0]!.resolveFirstWindow({ waitForLoadState: async () => {} })
    await p
    h.calls[0]!.proc.emitExit(0, null)
    await h.flush()
    const appExit = h.events.find((e) => e.outcome === 'app-exit') as Record<string, unknown> | undefined
    expect(appExit).toBeDefined()
    expect(appExit).toMatchObject({ launchId: h.events[0]!.launchId, pid: 4001, exit: { code: 0, signal: null } })
  })

  it('退出未确认：markPendingAppExitsUnconfirmed 显式标记（app-exit-unconfirmed），不静默；二次调用零新增', async () => {
    const h = makeHarness()
    const p = launchSynapse({ userData: '/u/d7', groupPhase: 'w8-isolation', buildDir: '/b/w8' }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    h.calls[0]!.resolveFirstWindow(h.calls[0]!.win)
    await p
    const myLaunchId = h.events[0]!.launchId as string
    markPendingAppExitsUnconfirmed()
    const unconfirmed = h.events.filter((e) => e.outcome === 'app-exit-unconfirmed' && e.launchId === myLaunchId)
    expect(unconfirmed).toHaveLength(1)
    expect(unconfirmed[0]).toMatchObject({ launchId: myLaunchId, pid: 4001 })
    markPendingAppExitsUnconfirmed()
    expect(h.events.filter((e) => e.outcome === 'app-exit-unconfirmed' && e.launchId === myLaunchId)).toHaveLength(1)
  })
})

describe('启动策略：launchId 唯一关联（r2 阻断 2；r3 起跨进程唯一）', () => {
  it('同进程多次逻辑启动各得唯一 launchId；attempt/outcome 经 launchId 关联', async () => {
    const h = makeHarness()
    const p1 = launchSynapse({ userData: '/u/a', groupPhase: 'w5-isolation', buildDir: '/b/w5' }, h.deps)
    await h.flush()
    h.calls[0]!.resolveLaunch(h.calls[0]!.app)
    h.calls[0]!.resolveFirstWindow(h.calls[0]!.win)
    await p1
    const p2 = launchSynapse({ userData: '/u/b', groupPhase: 'w5-isolation', buildDir: '/b/w5' }, h.deps)
    await h.flush()
    h.calls[1]!.resolveLaunch(h.calls[1]!.app)
    h.calls[1]!.resolveFirstWindow(h.calls[1]!.win)
    await p2
    const ids = h.events.map((e) => e.launchId)
    expect(ids[0]).toBe(ids[1])
    expect(ids[2]).toBe(ids[3])
    expect(ids[0]).not.toBe(ids[2])
    expect(new Set(ids).size).toBe(2)
    expect(ids[0]).toMatch(/^w.+L\d+$/)
    expect(ids[2]).toMatch(/^w.+L\d+$/)
  })
})
