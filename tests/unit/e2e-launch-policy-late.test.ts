/**
 * [F-TESTSYS-01 T2] 启动器迟到兑现整链定向自测（自 e2e-launch-policy.test.ts
 * [W12-E3 批01a] 中性拆件迁驻——锁 561 已顶、样本换 lineage 需增行；测试标题
 * 映射不丢，断言/夹具零语义改动；假钟/受控进程总装仍在 e2e-launch-policy-harness）。
 *
 * - r4 阻断 1（迟到兑现整链收口）：迟到兑现时句柄已失效→late-kill-unconfirmed
 *   终态入账，无未处理拒绝。
 * - r5 阻断 1（迟到兑现按 kill 返回值记账）：kill 返回 false→保留 PID 只记
 *   late-kill-unconfirmed；kill 返回 true→late-kill 行。
 * 全部受控：launch/时钟/事件出口均为注入桩，零真实 Electron、零真实 test-results
 * 写入（本文件经 e2e-launch-test-bootstrap 关闭模块加载期自动成轮）。
 */
import './e2e-launch-test-bootstrap'
import { describe, expect, it, vi } from 'vitest'
import { LAUNCH_BOUND_MS, LaunchHangError, launchSynapse } from '../utils/e2e-launch'
import { captureRejection, makeHarness } from './e2e-launch-policy-harness'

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
