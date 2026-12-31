/**
 * [F-G0RECLAIM-01 G0.2] 当例退出生命周期定向自测（假钟＋受控进程；零真实 Electron/
 * Playwright、零真实 G0 槽——受控件与替代边界见 g0-case-exit-harness 件注）。
 *
 * 回归面（行为项先红后绿；迁移等价守卫与负例守卫另注）：
 * - 复现：业务先失败、应用仍在且审计缺退出——修前夹具 finally 直接审计（exit=null、
 *   未封账），应用留到 worker teardown 才关。
 * - 登记面：兑现即登记；迁移/同库重启/同库多开/首窗重试逐次登记，不只记最后一次启动。
 * - 收尾面：未主动关闭、已关闭、在途关闭、关闭返回早于退出、拒绝、超时、重试不串账、
 *   迟到退出不补封；核用例状态与首败原文、收尾失败另记。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closeCount, fakeRegistration, launchOk, startFinish, startLaunch, withControlledEnv
} from './g0-case-exit-harness'
import {
  activeCase, beginCase, collectCaseAttempts, lastAttemptRecord, type AttemptRegistration
} from '../../utils/controlled-attempt'
import { LAUNCH_BOUND_MS, markPendingAppExitsUnconfirmed } from '../../utils/e2e-launch'
import { type ControlledCall, type Harness, makeHarness } from '../e2e-launch-policy-harness'

// 只替代必须触达真实 G0 槽的三个出口（排他建 attempt、spawn 前复核、费用采样）；
// 当例登记表、实例登记、退出观察、收尾与审计读面全走真实实现
const stubs = vi.hoisted(() => ({ issue: vi.fn(), cost: vi.fn() }))
vi.mock('../../utils/controlled-attempt.js', async (load) => ({
  ...await load<Record<string, unknown>>(),
  createAttemptRegistration: stubs.issue,
  verifyAttempt: () => undefined,
  sampleG0Cost: (...args: unknown[]) => stubs.cost(...args)
}))

const BOUNDS = { totalMs: 1000, closeMs: 300 }
let root: string
let h: Harness
let restoreEnv: () => void
let issued: AttemptRegistration[]
let seq = 0

/** 开例（等价于 auto fixture 进入用例）：返回本次用例 ID */
function openCase(retry = 0): string {
  const id = `g0-case-exit-${++seq}`
  beginCase(id, retry)
  return id
}

/** 进程在该假钟时刻真实退出（子进程 exit 事件建模） */
function exitAt(call: ControlledCall, ms: number, code: number | null = 0, signal: string | null = null): void {
  setTimeout(() => call.proc.emitExit(code, signal), ms)
}

/** 收尾是否已返回（不吞其拒绝：原 promise 仍由用例 await 观察失败） */
function track(pending: Promise<unknown>): { done(): boolean; at(): number | null } {
  const state = { done: false, at: null as number | null }
  const mark = (): void => {
    state.done = true
    state.at = Date.now()
  }
  pending.then(mark, mark)
  return { done: () => state.done, at: () => state.at }
}

beforeEach(() => {
  vi.useFakeTimers()
  root = mkdtempSync(join(tmpdir(), 'g0-case-exit-'))
  h = makeHarness()
  issued = []
  stubs.issue.mockReset()
  stubs.issue.mockImplementation((opts: { userDataDir?: string }) => {
    const reg = fakeRegistration(root, opts)
    issued.push(reg)
    return reg
  })
  stubs.cost.mockReset()
  stubs.cost.mockReturnValue(null)
  restoreEnv = withControlledEnv()
})

afterEach(() => {
  vi.useRealTimers()
  restoreEnv()
  rmSync(root, { recursive: true, force: true })
})

describe('实例登记：兑现即缓存进程与 PID，按用例/重试/attemptId 登记', () => {
  it('受控启动兑现即登记：退出观察回填 attempt 记录并写 app-exit 行（迁移等价守卫）', async () => {
    const id = openCase()
    const call = await launchOk(h)
    expect(activeCase()).toEqual({ caseId: id, retry: 0 })
    expect(lastAttemptRecord()).toMatchObject({ channel: 't2', attemptId: issued[0]!.attemptId, launchId: h.events[0]!.launchId, attempt: 1 })
    expect(lastAttemptRecord()?.exit).toBeUndefined()
    call.proc.emitExit(0, null)
    await vi.advanceTimersByTimeAsync(0)
    expect(lastAttemptRecord()?.exit).toEqual({ code: 0, signal: null })
    expect(h.events.find((e) => e.outcome === 'app-exit')).toMatchObject({ attempt: 1, pid: 4001, launchId: h.events[0]!.launchId, exit: { code: 0, signal: null } })
    markPendingAppExitsUnconfirmed()
    expect(h.events.filter((e) => e.outcome === 'app-exit-unconfirmed' && e.launchId === h.events[0]!.launchId)).toHaveLength(0)
  })

  it('同库重启与同库多开：逐次登记，收尾只结束仍持有的实例——不只记最后一次启动', async () => {
    const id = openCase()
    const migrated = await launchOk(h, { userData: '/u/same-db' })
    await migrated.app.close()
    migrated.proc.emitExit(0, null)
    const second = await launchOk(h, { userData: '/u/same-db' })
    const third = await launchOk(h, { userData: '/u/same-db' })
    exitAt(second, 60)
    exitAt(third, 120)
    const f = startFinish(id, {}, BOUNDS)
    expect([closeCount(migrated), closeCount(second), closeCount(third)]).toEqual([1, 1, 1])
    await vi.advanceTimersByTimeAsync(200)
    const result = await f.pending
    expect(result.failure).toBeUndefined()
    expect(result.audits[0]).toMatchObject({ sealed: true, violations: [] })
    expect(result.audits[0]!.attempts.map((a) => [a.attemptId, a.exit])).toEqual(issued.map((r) => [r.attemptId, { code: 0, signal: null }]))
    expect(result.audits[0]!.cleanup).toEqual(issued.slice(1).map((r) => expect.objectContaining({ attemptId: r.attemptId, by: 'case-finish', close: 'returned', exitObserved: true })))
  })

  it('首窗重试（确认退出后同库恰一次）：两次启动都登记——尝试 ID 独立、同逻辑启动号同库、原退出均记账', async () => {
    const id = openCase()
    const first = startLaunch(h, { userData: '/u/retry' })
    first.resolveLaunch(first.app)
    await vi.advanceTimersByTimeAsync(0)
    await h.clock.advance(LAUNCH_BOUND_MS + 1)
    expect(first.proc.signals).toEqual(['SIGKILL'])
    first.proc.emitExit(null, 'SIGKILL')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1]!.opts.env.SYNAPSE_USER_DATA).toBe('/u/retry')
    const second = h.calls[1]!
    second.resolveLaunch(second.app)
    second.resolveFirstWindow(second.win)
    await first.pending
    expect(h.notes.filter((n) => n.includes('LAUNCH-HANG-RETRY'))).toHaveLength(1)
    expect(new Set(h.events.filter((e) => e.kind === 'attempt').map((e) => e.launchId)).size).toBe(1)
    expect(issued[0]!.attemptId).not.toBe(issued[1]!.attemptId)
    const f = startFinish(id, {}, BOUNDS)
    expect(h.order.filter((s) => s.startsWith('close-'))).toEqual(['close-2'])
    second.proc.emitExit(0, null)
    await vi.advanceTimersByTimeAsync(100)
    const result = await f.pending
    expect(result.audits[0]).toMatchObject({ sealed: true })
    expect(result.audits[0]!.attempts.map((a) => [a.attemptId, a.attempt, a.exit])).toEqual([
      [issued[0]!.attemptId, 1, { code: null, signal: 'SIGKILL' }],
      [issued[1]!.attemptId, 2, { code: 0, signal: null }]
    ])
  })

  it('实例归属以登记时为准：上一例的晚到启动不并入下一例——下一例的收尾不触碰它、审计不列它', async () => {
    const firstId = openCase()
    // 上一例：launch 尚未兑现即超时进入收尾（框架不取消在途启动）
    const late = startLaunch(h)
    const stale = startFinish(firstId, {}, { totalMs: 100, closeMs: 50 })
    await vi.advanceTimersByTimeAsync(150)
    expect((await stale.pending).audits[0]).toMatchObject({ caseId: firstId, sealed: false })
    const nextId = openCase()
    await launchOk(h)
    // 上一例的启动此时才兑现
    late.resolveLaunch(late.app)
    late.resolveFirstWindow(late.win)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls).toHaveLength(2)
    const f = startFinish(nextId, {}, BOUNDS)
    h.calls[1]!.proc.emitExit(0, null)
    await vi.advanceTimersByTimeAsync(50)
    const result = await f.pending
    expect(closeCount(late)).toBe(0)
    expect(result.audits[0]).toMatchObject({ caseId: nextId, sealed: true, cleanup: [{ attemptId: issued[1]!.attemptId }] })
    expect(result.audits[0]!.attempts.map((a) => a.attemptId)).toEqual([issued[1]!.attemptId])
  })

  it('反篡改保留：两次尝试之间 worker 受控字段漂移——attempt-2 在启动前拒绝，零第二次 launch', async () => {
    const id = openCase()
    const first = startLaunch(h)
    const outcome = first.pending.then(() => 'resolved', (e: unknown) => e as Error)
    first.resolveLaunch(first.app)
    await vi.advanceTimersByTimeAsync(0)
    await h.clock.advance(LAUNCH_BOUND_MS + 1)
    first.proc.emitExit(null, 'SIGKILL')
    process.env.TMPDIR = '/u/worker-env-drift'
    await vi.advanceTimersByTimeAsync(0)
    expect(String(await outcome)).toContain('拒绝篡改')
    expect(h.calls).toHaveLength(1)
    expect(h.events.filter((e) => e.kind === 'attempt')).toHaveLength(1)
    expect(activeCase()).toEqual({ caseId: id, retry: 0 })
  })
})

describe('收尾：先有界结束在册未退实例，再观察退出，再采样，最后收集封账', () => {
  it('业务先失败、应用仍在：收尾主动关闭并等到真实退出——审计有退出且封账，首败原对象重抛', async () => {
    const id = openCase()
    let exited = false
    const call = startLaunch(h, {
      close: () => {
        setTimeout(() => {
          exited = true
          call.proc.emitExit(0, null)
        }, 100)
        return Promise.resolve()
      }
    })
    call.resolveLaunch(call.app)
    call.resolveFirstWindow(call.win)
    await call.pending
    const bodyError = new Error('业务断言样例：首败原文')
    const f = startFinish(id, { status: 'failed', bodyError }, BOUNDS)
    expect(closeCount(call)).toBe(1)
    expect(exited).toBe(false)
    await vi.advanceTimersByTimeAsync(150)
    expect(exited).toBe(true)
    const result = await f.pending
    expect(result.failure).toBe(bodyError)
    expect(result.attached).toEqual(['t3-case-audit'])
    expect(result.audits[0]).toMatchObject({
      caseId: id, retry: 0, sealed: true, violations: [],
      cleanup: [{ attemptId: issued[0]!.attemptId, by: 'case-finish', close: 'returned', exitObserved: true }]
    })
    expect(result.audits[0]!.attempts).toEqual([expect.objectContaining({ channel: 't2', attemptId: issued[0]!.attemptId, attempt: 1, exit: { code: 0, signal: null }, sealed: true })])
  })

  it('业务通过而未主动关闭：收尾关闭并观察到退出后封账，不另抛', async () => {
    const id = openCase()
    const call = await launchOk(h)
    exitAt(call, 40)
    const f = startFinish(id, {}, BOUNDS)
    expect(closeCount(call)).toBe(1)
    await vi.advanceTimersByTimeAsync(100)
    const result = await f.pending
    expect(result.failure).toBeUndefined()
    expect(result.audits[0]).toMatchObject({ sealed: true, violations: [], attempts: [{ exit: { code: 0, signal: null }, sealed: true }] })
  })

  it('已关闭：用例体已关且进程已退——收尾不再调用关闭、不查框架句柄，收尾记录为空', async () => {
    const id = openCase()
    const call = await launchOk(h)
    const processSpy = vi.spyOn(call.app, 'process')
    await call.app.close()
    call.proc.emitExit(0, null)
    await vi.advanceTimersByTimeAsync(0)
    const f = startFinish(id, {}, BOUNDS)
    const result = await f.pending
    expect(closeCount(call)).toBe(1)
    expect(processSpy).not.toHaveBeenCalled()
    expect(result.audits[0]).toMatchObject({ sealed: true, cleanup: [] })
  })

  it('在途关闭：用例体已发起关闭未返回——收尾不重复关闭，只等原操作；原操作返回且退出被观察后封账', async () => {
    const id = openCase()
    let resolveClose: () => void = () => { throw new Error('未排程的原关闭') }
    const closing = new Promise<void>((resolve) => { resolveClose = resolve })
    const call = await launchOk(h, { close: () => closing })
    void call.app.close()
    expect(closeCount(call)).toBe(1)
    setTimeout(() => resolveClose(), 100)
    exitAt(call, 150)
    const f = startFinish(id, {}, BOUNDS)
    expect(closeCount(call)).toBe(1)
    await vi.advanceTimersByTimeAsync(200)
    const result = await f.pending
    expect(closeCount(call)).toBe(1)
    expect(result.audits[0]).toMatchObject({ sealed: true, cleanup: [{ by: 'original', close: 'returned', exitObserved: true }] })
  })

  it('关闭返回早于退出：close 已返回不等于进程退出——继续等真实退出观察，预算内退出才封账', async () => {
    const id = openCase()
    let returned = false
    const call = await launchOk(h, { close: () => Promise.resolve().then(() => { returned = true }) })
    exitAt(call, 400)
    const f = startFinish(id, {}, BOUNDS)
    const state = track(f.pending)
    await vi.advanceTimersByTimeAsync(300)
    expect(returned).toBe(true)
    expect(state.done()).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(state.done()).toBe(true)
    expect((await f.pending).audits[0]).toMatchObject({ sealed: true, cleanup: [{ by: 'case-finish', close: 'returned', exitObserved: true }] })
  })

  it('关闭返回早于退出且退出始终未到：不以 close 返回封账——未封账并另记收尾违规', async () => {
    const id = openCase()
    await launchOk(h)
    const f = startFinish(id, {}, BOUNDS)
    await vi.advanceTimersByTimeAsync(1100)
    const result = await f.pending
    expect(String((result.failure as Error).message)).toContain('T3_CASE_AUDIT')
    expect(result.audits[0]).toMatchObject({ sealed: false, attempts: [{ exit: null, sealed: false }], cleanup: [{ by: 'case-finish', close: 'returned', exitObserved: false }] })
    expect(result.audits[0]!.violations).toEqual([{ attemptId: issued[0]!.attemptId, at: '', what: 'case-exit-unconfirmed', detail: expect.stringContaining('关闭=returned') }])
  })

  it('拒绝：关闭被拒且退出未观察、业务已失败——首败原对象重抛，收尾失败另记违规', async () => {
    const id = openCase()
    await launchOk(h, { close: async () => { throw new Error('关闭被拒样例') } })
    const bodyError = new Error('业务断言样例')
    const f = startFinish(id, { status: 'failed', bodyError }, BOUNDS)
    await vi.advanceTimersByTimeAsync(1100)
    const result = await f.pending
    expect(result.failure).toBe(bodyError)
    expect(result.audits[0]).toMatchObject({ sealed: false, cleanup: [{ by: 'case-finish', close: 'rejected', exitObserved: false, detail: '关闭被拒样例' }] })
    expect(result.audits[0]!.violations).toEqual([{ attemptId: issued[0]!.attemptId, at: '', what: 'case-exit-unconfirmed', detail: expect.stringContaining('关闭被拒样例') }])
  })

  it('拒绝：关闭被拒且退出未观察、业务通过——由收尾抛出新的真实失败（不吞）', async () => {
    const id = openCase()
    await launchOk(h, { close: async () => { throw new Error('关闭被拒样例') } })
    const f = startFinish(id, {}, BOUNDS)
    await vi.advanceTimersByTimeAsync(1100)
    const result = await f.pending
    const message = String((result.failure as Error).message)
    expect(message).toContain('T3_CASE_AUDIT')
    expect(message).toContain('case-exit-unconfirmed')
    expect(message).toContain('关闭被拒样例')
  })

  it('拒绝但退出已观察：实例确已结束——封账不判违规，收尾记录保留被拒原文', async () => {
    const id = openCase()
    const call = await launchOk(h, { close: async () => { throw new Error('关闭被拒样例') } })
    exitAt(call, 50)
    const f = startFinish(id, {}, BOUNDS)
    await vi.advanceTimersByTimeAsync(150)
    const result = await f.pending
    expect(result.failure).toBeUndefined()
    expect(result.audits[0]).toMatchObject({ sealed: true, violations: [], cleanup: [{ close: 'rejected', exitObserved: true, detail: '关闭被拒样例' }] })
  })

  it('关闭到界仍在途（握手可长于关闭段）：关闭段按界让出、不算失败——退出观察段接住总预算内的退出后照常封账', async () => {
    const id = openCase()
    const call = await launchOk(h, { close: () => new Promise<void>(() => {}) })
    exitAt(call, 800)
    const f = startFinish(id, {}, BOUNDS)
    const state = track(f.pending)
    await vi.advanceTimersByTimeAsync(700)
    expect(state.done()).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(state.done()).toBe(true)
    expect((await f.pending).audits[0]).toMatchObject({ sealed: true, violations: [], cleanup: [{ by: 'case-finish', close: 'pending', exitObserved: true }] })
  })

  it('关闭到界仍在途且退出始终未到：总预算到界即返回（关闭段不耗尽审计）——未封账、另记违规、附件照常落', async () => {
    const id = openCase()
    await launchOk(h, { close: () => new Promise<void>(() => {}) })
    const startedAt = Date.now()
    const f = startFinish(id, {}, BOUNDS)
    const state = track(f.pending)
    await vi.advanceTimersByTimeAsync(299)
    expect(state.done()).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(state.done()).toBe(true)
    expect(state.at()! - startedAt).toBeGreaterThanOrEqual(1000)
    expect(state.at()! - startedAt).toBeLessThanOrEqual(1050)
    const result = await f.pending
    expect(result.attached).toEqual(['t3-case-audit'])
    expect(result.audits[0]).toMatchObject({ sealed: false, cleanup: [{ close: 'pending', exitObserved: false }] })
    expect(result.audits[0]!.violations.map((v) => v.what)).toEqual(['case-exit-unconfirmed'])
  })

  it('采样次序：after-close 在退出观察之后、收集之前采样（本例仍有效）', async () => {
    const id = openCase()
    const order: string[] = []
    const call = startLaunch(h, {
      close: () => {
        order.push('close')
        setTimeout(() => {
          order.push('exit')
          call.proc.emitExit(0, null)
        }, 100)
        return Promise.resolve()
      }
    })
    call.resolveLaunch(call.app)
    call.resolveFirstWindow(call.win)
    await call.pending
    stubs.cost.mockImplementation((_env: unknown, stage: string) => {
      order.push(`sample:${stage}:${activeCase()?.caseId ?? 'none'}`)
      return null
    })
    const f = startFinish(id, {}, BOUNDS)
    await vi.advanceTimersByTimeAsync(1100)
    await f.pending
    expect(order).toEqual(['close', 'exit', `sample:after-close:${id}`])
    expect(activeCase()).toBeNull()
  })

  it('重试不串账：同题 retry=0 未收集的记录与实例不并入 retry=1——本次收尾只结束本次重试的实例', async () => {
    const id = openCase(0)
    const stale = await launchOk(h)
    // 模拟 retry=0 收尾中断：未收集即进入框架重试
    beginCase(id, 1)
    const current = await launchOk(h)
    const f = startFinish(id, { retry: 1 }, BOUNDS)
    current.proc.emitExit(0, null)
    await vi.advanceTimersByTimeAsync(1100)
    const result = await f.pending
    expect(closeCount(stale)).toBe(0)
    expect(closeCount(current)).toBe(1)
    expect(result.audits[0]).toMatchObject({ caseId: id, retry: 1, sealed: true })
    expect(result.audits[0]!.attempts.map((a) => a.attemptId)).toEqual([issued[1]!.attemptId])
    expect(result.audits[0]!.cleanup.map((c) => c.attemptId)).toEqual([issued[1]!.attemptId])
  })

  it('迟到退出不补封：收集后才到的退出不改已附审计、不二次封账；T2 账本行照写（晚写留证）', async () => {
    const id = openCase()
    const call = await launchOk(h)
    const f = startFinish(id, {}, { totalMs: 200, closeMs: 100 })
    await vi.advanceTimersByTimeAsync(250)
    const result = await f.pending
    expect(result.audits[0]).toMatchObject({ sealed: false, attempts: [{ exit: null }] })
    expect(h.events.filter((e) => e.outcome === 'app-exit')).toHaveLength(0)
    call.proc.emitExit(0, null)
    await vi.advanceTimersByTimeAsync(50)
    expect(result.audits).toHaveLength(1)
    expect(result.audits[0]).toMatchObject({ sealed: false, attempts: [{ exit: null, sealed: false }] })
    expect(h.events.filter((e) => e.outcome === 'app-exit')).toHaveLength(1)
    // 本例账目已随收集离册：迟到退出无可补录之处——再收集为空，不存在二次封账的入口
    expect(collectCaseAttempts(id)).toEqual([])
    expect(activeCase()).toBeNull()
  })

  it('封账文案与整例结论一致：尝试均已封账但有违规（未用应答）——整例未封账，文案报整例结论并单列尝试封账', async () => {
    const id = openCase()
    const call = await launchOk(h)
    writeFileSync(join(issued[0]!.attemptDir, 'dialog-script.jsonl'), '{"kind":"message"}\n')
    exitAt(call, 20)
    const f = startFinish(id, {}, BOUNDS)
    await vi.advanceTimersByTimeAsync(100)
    const result = await f.pending
    expect(result.audits[0]).toMatchObject({ sealed: false, attempts: [{ sealed: true }], violations: [{ what: 'script-remaining-unused' }] })
    const message = String((result.failure as Error).message)
    expect(message).toContain('script-remaining-unused')
    expect(message).toContain('attemptsSealed=true')
    expect(message).toMatch(/\ssealed=false(\s|$)/)
    expect(message).not.toMatch(/\ssealed=true(\s|$)/)
  })

  it('软失败：业务未抛但框架状态已失败且审计不合格——不另抛新错（首败仍是框架已记的软断言）', async () => {
    const id = openCase()
    await launchOk(h)
    const f = startFinish(id, { status: 'failed' }, { totalMs: 100, closeMs: 50 })
    await vi.advanceTimersByTimeAsync(150)
    const result = await f.pending
    expect(result.failure).toBeUndefined()
    expect(result.audits[0]).toMatchObject({ sealed: false })
  })
})
