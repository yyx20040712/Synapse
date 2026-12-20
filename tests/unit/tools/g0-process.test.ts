// [F-G0RECLAIM-01 G0.4] 隔离短根，真实签发与扫描。进程视图只在夹具中替换。
import type * as ChildProcess from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginCase } from '../../utils/controlled-attempt'
import { finishCase } from '../../utils/controlled-case-finish'
import { encodeForSnapshot } from '../../utils/e2e-first-failure'
import { buildRoundSummary } from '../../utils/e2e-round-summary'
import { finishRound } from '../../utils/g0-finish.mjs'
import { attemptId, file, json, seedRound, wrapper } from './g0-evidence-fixture'

let root: string
let proc: string
let realProc: boolean
let pids: number[]
const worker = 32017
const app = 41501
vi.mock('../../utils/g0-locations.mjs', () => ({
  roundLocations: () => ({ project: join(root, 'repo'), archive: join(root, 'archive'), slots: join(root, 'slots') })
}))
vi.mock('node:child_process', async (load) => {
  const native = await load<typeof ChildProcess>()
  return { ...native, spawnSync(cmd: string, args: string[], options: ChildProcess.SpawnSyncOptions) {
    if (cmd === 'python3' && args[1]?.endsWith('/g0-storage.py')) {
      pids = JSON.parse(String(options.input)).pids ?? []
      if (!realProc && pids.length) args = ['-I', 'tests/unit/tools/g0-idle-fixture.py', 'round', proc]
    }
    return native.spawnSync(cmd, args, options)
  } }
})

async function fixture(mode = 'pass') {
  const f = await seedRound(root, mode, process.ppid, [worker])
  const attachment = f.input.records[0]!.attachments[0]!
  const audit = JSON.parse(attachment.body!.toString('utf8'))
  audit.cleanup = []
  const finish = (outer = 0) => {
    attachment.body = Buffer.from(JSON.stringify(audit))
    file(join(f.results, 'round-summary-input-latest.json'), encodeForSnapshot(f.input))
    file(join(f.results, 'round-summary-latest.json'), buildRoundSummary(f.input))
    const report = finishRound(f.context, { wrapper: { ...wrapper, outer, code: outer } })
    expect(report.action).toBe('retain')
    expect(report.unsafeToContinue).toBe(false)
    expect(json(join(f.grant.root.path, 'retained.json')).runId).toBe(f.grant.runId)
    return report
  }
  return { ...f, audit, finish }
}

describe.skipIf(process.platform !== 'linux')('G0 父层核验本轮进程与占用', () => {
  beforeEach(() => {
    root = mkdtempSync('/tmp/g0pr-')
    proc = join(root, 'proc')
    realProc = false
    pids = []
    mkdirSync(join(root, 'repo/test-results'), { recursive: true })
    mkdirSync(join(proc, 'net'), { recursive: true })
    mkdirSync(join(proc, 'self'))
    writeFileSync(join(proc, 'net/unix'), 'Num RefCount Protocol Flags Type St Inode Path\n')
    writeFileSync(join(proc, 'self/mountinfo'), '1 0 0:1 / / rw - tmpfs tmpfs rw\n')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it('受控用例从实际工作进程报 PID，不依赖逻辑启动号', async () => {
    vi.stubEnv('SYNAPSE_E2E_CALL_ID', 'fixture')
    beginCase('worker')
    let pid
    await finishCase({ testId: 'worker', retry: 0, bodyPassed: true, bodyError: undefined, attach: async (name, { body }) => {
      if (name === 't3-case-audit') pid = JSON.parse(body.toString('utf8')).workerPid
    } })
    expect(pid).toBe(process.pid)
  })

  it.each([
    ['pass', 0, true, 'reclaim'], ['direct', 0, true, 'reclaim'],
    ['unsealed', 0, false, 'quarantine'], ['pass', 2, true, 'quarantine']
  ] as const)('%s 外码 %i：有独立停用证明才给出建议，实际仍留置', async (mode, outer, complete, suggestion) => {
    const f = await fixture(mode)
    const result = f.finish(outer)
    expect(result.check).toEqual({ passed: outer === 0, complete, persisted: true, interrupted: false, bound: true, idle: true })
    expect(new Set(pids)).toEqual(new Set([process.pid, worker, app]))
    expect(json(join(f.dir, 'decision.json'))).toMatchObject({ action: 'retain', recommendation: suggestion })
    expect(json(join(f.dir, 'outcome.json')).wrapper.code).toBe(outer)
  })

  it('重试转绿仍核首败工作进程，不只检查最后一次启动', async () => {
    const f = await seedRound(root, 'retry', process.ppid, [worker, worker + 1])
    mkdirSync(join(proc, String(worker)))
    const result = finishRound(f.context, { wrapper })
    expect(result.check.complete).toBe(true)
    expect(new Set(pids)).toEqual(new Set([process.pid, worker, worker + 1, app]))
    expect(result.check.idle).toBe(false)
    expect(result.storage.reason).toContain(`登记进程 ${worker}`)
  })

  it('走正式只读入口时仍活着的签发者阻断停用，不以留置回执代替退出', async () => {
    realProc = true
    const r = (await fixture()).finish()
    expect(r.check.bound).toBe(true)
    expect(r.check.idle).toBe(false)
    expect(r.storage.reason).toContain(`登记进程 ${process.pid}`)
  })

  it.each([['pass', worker], ['pass', app], ['direct', app]] as const)('%s：进程 %i 仍在，即使报告了退出也留置', async (mode, pid) => {
    const f = await fixture(mode)
    mkdirSync(join(proc, String(pid)))
    const result = f.finish()
    expect(result.check.idle).toBe(false)
    expect(result.storage.reason).toContain(`登记进程 ${pid}`)
  })

  it('登记进程都已离开，另一个进程仍持有 profile 内文件，归属通过但停用未证实', async () => {
    const f = await fixture()
    const holder = join(proc, '31001')
    mkdirSync(join(holder, 'fd'), { recursive: true })
    writeFileSync(join(holder, 'status'), `State:\tS\nUid:\t${Array(4).fill(process.getuid!()).join(' ')}\n`)
    const path = join(f.grant.tmp.path, 'profile/db')
    writeFileSync(path, '本轮数据')
    symlinkSync(path, join(holder, 'fd/7'))
    const result = f.finish()
    expect(result.check.bound).toBe(true)
    expect(result.check.idle).toBe(false)
    expect(result.storage.reason).toContain('进程 31001 的描述符 7')
  })

  it.each(['missing', 'unconfirmed', 'wrong-pid', 'direct-bad', 'no-worker', 'cleanup', 'kill'])('%s：缺证或相互矛盾不能拿空闲的进程表放行', async (mode) => {
    const f = await fixture(mode)
    if (mode === 'no-worker') delete f.audit.workerPid
    if (mode === 'cleanup') f.audit.cleanup.push({ attemptId, launchId: 'L1', close: 'returned', exitObserved: false })
    if (mode === 'kill') f.audit.attempts[0].exit = { code: null, signal: 'SIGKILL' }
    const result = f.finish()
    expect(result.check.bound).toBe(true)
    expect(result.check.idle).toBe(false)
    expect(json(join(f.dir, 'decision.json')).recommendation).toBe('retain')
    expect(result.storage.reason).toMatch(/退出|进程|终态|启动/)
  })

  it('预期强退退出事实齐全，但缺强退前的锁与套接字身份，不建议回收', async () => {
    const f = await fixture('killed')
    const record = f.input.records[0]!
    record.file = 'lineage-quit-restart.spec.ts'
    record.title = 'T4C-05 强退后同库重开'
    const attempt = f.audit.attempts[0]
    const key = {
      schema: 'g0-expected-kill/1', file: record.file, title: record.title, caseId: record.testId, retry: record.retry,
      runId: attempt.runId, attemptId, ledgerRunId: f.runId, launchId: attempt.launchId, attempt: attempt.attempt,
      attemptDir: f.aDir, userDataDir: join(f.grant.tmp.path, 'profile'), pid: app,
      processIdentity: { pid: app, starttime: 100, bootId: f.grant.owner.bootId }
    }
    for (const event of [{ phase: 'intent', signal: 'SIGKILL' }, { phase: 'sent', sent: true }, { phase: 'exit', exit: attempt.exit }]) {
      record.attachments.push({ name: 'g0-expected-kill', contentType: 'application/json', body: Buffer.from(JSON.stringify({ ...key, ...event })) })
    }
    const result = f.finish()
    expect(result.check.complete).toBe(true)
    expect(result.recommendation).toBe('retain')
    expect(result.storage.reason).toMatch(/强退/)
  })

  it('处置记录写失败时撤回建议，不覆盖原件或改变测试结论', async () => {
    const f = await fixture()
    const path = join(f.dir, 'decision.json')
    file(path, { original: true })
    const result = f.finish()
    expect(result.check).toMatchObject({ persisted: false, passed: true, bound: true, idle: true })
    expect(result).toMatchObject({ recommendation: 'retain', action: 'retain' })
    expect(result.errors.join(' ')).toContain('处置记录')
    expect(readFileSync(path, 'utf8')).toBe('{"original":true}')
  })
})
