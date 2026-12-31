// [F-G0RECLAIM-01 G0.4] 隔离短根，真实签发与扫描。进程视图只在夹具中替换。
import type * as ChildProcess from 'node:child_process'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import type { TestInfo } from '@playwright/test'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginKillEvidence } from '../../e2e/helpers/lineage-kill-evidence'
import { beginCase, collectCaseAttempts, recordAttempt } from '../../utils/controlled-attempt'
import { finishCase } from '../../utils/controlled-case-finish'
import { encodeForSnapshot } from '../../utils/e2e-first-failure'
import { buildRoundSummary } from '../../utils/e2e-round-summary'
import { finishRound } from '../../utils/g0-finish.mjs'
import { attemptId, file, json, seedRound, wrapper } from './g0-evidence-fixture'

let root: string
let proc: string
let realProc: boolean
let pids: number[]
let scanInput: string
const worker = 32017
const app = 41501
vi.mock('../../utils/g0-locations.mjs', () => ({
  roundLocations: () => ({ project: join(root, 'repo'), archive: join(root, 'archive'), slots: join(root, 'slots') })
}))
vi.mock('node:child_process', async (load) => {
  const native = await load<typeof ChildProcess>()
  return { ...native, spawnSync(cmd: string, args: string[], options: ChildProcess.SpawnSyncOptions) {
    if (cmd === 'python3' && args[1]?.endsWith('/g0_idle.py') && args[2] === '--baseline') {
      return { status: 0, stdout: '{}' }
    }
    if (cmd === 'python3' && args[1]?.endsWith('/g0-storage.py')) {
      scanInput = String(options.input)
      pids = JSON.parse(scanInput).pids ?? []
      if (!realProc && pids.length) args = ['-I', 'tests/unit/tools/g0-idle-fixture.py', 'round', proc]
    }
    return native.spawnSync(cmd, args, options)
  } }
})

async function fixture(mode = 'pass', pid = app) {
  const f = await seedRound(root, mode, process.ppid, mode === 'cap' ? [worker, worker + 1] : [worker], pid)
  const attachment = f.input.records[0]!.attachments[0]!
  const audit = JSON.parse(attachment.body!.toString('utf8'))
  const finish = (outer = 0) => {
    attachment.body = Buffer.from(JSON.stringify(audit))
    file(join(f.results, 'round-summary-input-latest.json'), encodeForSnapshot(f.input))
    file(join(f.results, 'round-summary-latest.json'), buildRoundSummary(f.input))
    const inner = f.input.cliExitCode!
    const report = finishRound(f.context, { wrapper: { ...wrapper, inner, outer, code: inner || outer } })
    expect(report.action).toBe('retain')
    expect(report.unsafeToContinue).toBe(false)
    expect(json(join(f.grant.root.path, 'retained.json')).runId).toBe(f.grant.runId)
    return report
  }
  return { ...f, audit, finish }
}

// 真实 Unix 监听者由本题创建，EOF 后退出。仅模拟业务层的强退观测，不向任何进程发信号。
async function lockedRound(fault = '') {
  const child = spawn('python3', ['-I', 'tests/unit/tools/g0-idle-fixture.py', 'hold', 'listen'])
  const pid = child.pid!
  const ended = once(child, 'exit')
  try {
    const f = await fixture('killed', pid)
    const profile = join(f.grant.tmp.path, 'profile')
    const scope = join(f.grant.tmp.path, 'scoped_dirabc123')
    const socket = join(scope, 'SingletonSocket')
    mkdirSync(scope, { mode: 0o700 })
    symlinkSync('123456', join(scope, 'SingletonCookie'))
    symlinkSync(`${hostname()}-${fault === '错进程' ? pid + 1 : pid}`, join(profile, 'SingletonLock'))
    symlinkSync(fault === '错配' ? '9876' : '123456', join(profile, 'SingletonCookie'))
    symlinkSync(fault === '越界' ? join(root, 'SingletonSocket') : socket, join(profile, 'SingletonSocket'))
    const ready = once(child.stdout, 'data')
    child.stdin.write(`${['无来源', '无监听者'].includes(fault) ? join(root, 'other') : socket}\n`)
    expect(String((await Promise.race([ready, ended]))[0]).trim()).toBe('READY')
    if (fault === '无来源') writeFileSync(socket, '不是套接字')
    if (fault === '无监听者') expect(spawnSync('python3', ['-I', 'tests/unit/tools/g0-idle-fixture.py', 'bind', socket]).status).toBe(0)
    const record = f.input.records[0]!
    record.file = 'lineage-quit-restart.spec.ts'
    record.title = 'T4C-05 强退后同库重开'
    const info = { file: record.file, title: record.title, testId: record.testId, retry: 0, attachments: record.attachments } as TestInfo
    const identity = { runId: f.grant.runId, attemptId, ledgerRunId: f.runId, launchId: 'L1', userDataDir: profile, attemptDir: f.aDir }
    beginCase(record.testId)
    recordAttempt({ ...identity, channel: 't2', attempt: 1 })
    const append = beginKillEvidence(info, identity, pid)
    const intent = JSON.parse(record.attachments[1]!.body!.toString('utf8'))
    append({ phase: 'sent', sent: true })
    child.stdin.end()
    expect((await ended)[0]).toBe(0)
    append({ phase: 'exit', exit: f.audit.attempts[0].exit })
    return { ...f, profile, scope, socket, intent, pid }
  } finally {
    collectCaseAttempts('case')
    if (!child.stdin.writableEnded) child.stdin.end()
    await ended
  }
}

function laterFailure(dir: string) {
  const first = join(dir, 'first')
  const hash = readdirSync(first).find(id => json(join(first, id, 'case.json')).testId === 'later')!
  return join(first, hash)
}

function prepare(directory: string) {
  root = directory
  proc = join(root, 'proc')
  realProc = false
  pids = []
  scanInput = ''
  mkdirSync(join(root, 'repo/test-results'), { recursive: true })
  mkdirSync(join(proc, 'net'), { recursive: true })
  mkdirSync(join(proc, 'self'))
  writeFileSync(join(proc, 'net/unix'), 'Num RefCount Protocol Flags Type St Inode Path\n')
  writeFileSync(join(proc, 'self/mountinfo'), '1 0 0:1 / / rw - tmpfs tmpfs rw\n')
}

describe.skipIf(process.platform !== 'linux')('G0 父层核验本轮进程与占用', () => {
  beforeEach(() => prepare(mkdtempSync('/tmp/g0pr-')))
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it('只标记本次已核实的槽，不把旁槽、建议或退出码当成清理授权', async () => {
    mkdirSync(join(root, 'slots/r00'), { recursive: true, mode: 0o700 })
    const f = await fixture()
    const report = f.finish(7)
    const identity = { callId: f.context.callId, slot: 'r01', action: 'retain', recommendation: 'reclaim' }
    expect(report).toMatchObject(identity)
    expect(json(join(f.dir, 'decision.json'))).toMatchObject(identity)
    expect(json(join(f.dir, 'outcome.json')).wrapper.code).toBe(7)
    expect(JSON.stringify(report).includes(f.owner.envPatch.SYNAPSE_G0_NONCE!)).toBe(false)
    expect(() => f.finish()).toThrow(/父层/)
  })

  it('本轮归属已核实但登记进程未退出，报告仍能区分占槽与已停用', async () => {
    const f = await fixture()
    mkdirSync(join(proc, String(worker)))
    const report = f.finish()
    expect(report).toMatchObject({ callId: f.context.callId, slot: 'r00', check: { bound: true, idle: false }, action: 'retain' })
    expect(report.storage.reason).toMatch(/登记进程/)
  })

  it.each(['错轮', '取消'])('%s：保留父层调用号，不从签发记录猜槽名', async (mode) => {
    const f = await fixture()
    if (mode === '错轮') {
      const path = join(f.dir, 'issued.json')
      file(path, { ...json(path), callId: 'other' })
    }
    const report = finishRound(f.context, { wrapper: { ...wrapper, cancelled: mode === '取消' } })
    expect(report).toMatchObject({ callId: f.context.callId, slot: null, check: { bound: false }, action: 'retain' })
    expect(json(join(f.dir, 'decision.json')).slot).toBeNull()
  })

  it('自动收尾不接受任意来源目录：隔离短根即使已封账且可移存也保留原物与原码', async () => {
    const f = await seedRound(root, 'failure', process.ppid, [worker], app, true)
    const result = finishRound(f.context, { wrapper: { ...wrapper, inner: 1, code: 1 } })
    expect(result.check).toMatchObject({ passed: false, complete: true, idle: true })
    expect(result.recommendation).toBe('reclaim')
    expect(result.action).toBe('retain')
    expect(result.errors.join(' ')).toMatch(/固定槽根/)
    expect(json(join(f.dir, 'outcome.json')).wrapper.code).toBe(1)
    expect(json(join(f.grant.root.path, 'retained.json')).runId).toBe(f.grant.runId)
    expect(() => finishRound(f.context, { wrapper })).toThrow(/父层/)
  })

  it('中断时自动入口也不提交处置，原槽仍可核对', async () => {
    const f = await seedRound(root, 'pass', process.ppid, [worker], app, true)
    const result = finishRound(f.context, { wrapper: { ...wrapper, code: 143, inner: 143, cancelled: true } })
    expect(result).toMatchObject({ action: 'retain', slot: null, check: { interrupted: true } })
    expect(result.storage.reason).toContain('中断')
    expect(json(join(f.dir, 'request.json')).controller?.pid).toBe(process.pid)
    expect(json(join(f.grant.root.path, 'retained.json')).runId).toBe(f.grant.runId)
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
    ['unsealed', 0, false, 'quarantine'], ['pass', 2, true, 'reclaim']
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

  it('首败附件超限仍核两题的工作进程，第二题仍占用时不得移存', async () => {
    const f = await fixture('cap')
    mkdirSync(join(proc, String(worker + 1)))
    const r = f.finish()
    expect(new Set(pids)).toEqual(new Set([process.pid, worker, worker + 1, app]))
    expect(r.storage.reason).toContain(`登记进程 ${worker + 1}`)
    expect(r.check).toMatchObject({ complete: false, bound: true, idle: false })
    expect(r.recommendation).toBe('retain')
  })

  it('首败附件超限后仍核已存小附件，同长错件不能按预算缺口放行', async () => {
    const f = await fixture('cap')
    const base = laterFailure(f.dir)
    const small = json(join(base, 'case.json')).attachments[2]
    writeFileSync(join(base, small.storedPath), 'drop')
    const r = f.finish()
    expect(r.gaps.join(' ')).toContain('首败附件内容不符')
    expect(pids).toEqual([])
    expect(r.recommendation).toBe('retain')
  })

  it.each([['余额错误', { remainingBytes: 15 }], ['本可容纳', { bytes: 16 }], ['仍有指针', { storedPath: 'attachments/x' }]] as const)(
    '首败附件超限记录%s：不把相互矛盾的凭据认作预算缺口', async (_, change) => {
      const f = await fixture('cap')
      const base = laterFailure(f.dir)
      const index = json(join(base, 'manifest.json'))
      const entry = index.cases[1]
      Object.assign(entry.attachments[0], change)
      file(join(base, 'case.json'), entry)
      file(join(base, 'manifest.json'), index)
      const r = f.finish()
      expect(r.gaps.join(' ')).toContain('首败附件预算不符')
      expect(pids).toEqual([])
      expect(r.recommendation).toBe('retain')
    })

  it('首败附件超限不能掩盖错误正文缺证', async () => {
    const f = await fixture('cap')
    f.input.records[1]!.error = null
    const r = f.finish()
    expect(r.gaps.join(' ')).toContain('首败原文')
    expect(pids).toEqual([])
    expect(r.recommendation).toBe('retain')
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

  it.each(['保留原锁', '重开后旧锁已清'])('强退：%s，核发信号前的监听者与签名，保留退出原结论', async (mode) => {
    const f = await lockedRound()
    expect(f.intent.locks).toMatchObject({ pid: f.pid, scope: { name: 'scoped_dirabc123' },
      links: { SingletonSocket: { target: f.socket }, SingletonCookie: { target: '123456' } } })
    if (mode === '重开后旧锁已清') {
      for (const name of ['SingletonSocket', 'SingletonCookie', 'SingletonLock']) unlinkSync(join(f.profile, name))
    }
    const result = f.finish()
    expect(result.check, result.storage.reason).toMatchObject({ complete: true, bound: true, idle: true })
    expect(result.recommendation).toBe('reclaim')
    expect(pids).toContain(f.pid)
  })

  it.each(['错进程', '错配', '越界', '无来源', '无监听者'])('强退：%s 不采信特殊对象，不影响原测试退出', async (fault) => {
    const f = await lockedRound(fault)
    expect(f.intent.locks?.error).toBeTruthy()
    const result = f.finish()
    expect(result.check.complete).toBe(true)
    expect(result.recommendation).toBe('retain')
  })

  it.each(['替换链接', '丢失套接字', '冒用目录', '部分旧锁', '篡改配对'])('强退后%s：只承认仍匹配的整套原件', async (fault) => {
    const f = await lockedRound()
    expect(f.intent.locks?.socket?.ino).toBeGreaterThan(0)
    if (fault === '替换链接') {
      const link = join(f.scope, 'SingletonCookie')
      renameSync(link, join(root, 'first'))
      symlinkSync('123456', link)
    } else if (fault === '丢失套接字') unlinkSync(f.socket)
    else if (fault === '冒用目录') renameSync(f.scope, join(f.grant.tmp.path, 'scoped_dirABC123'))
    else if (fault === '部分旧锁') unlinkSync(join(f.profile, 'SingletonCookie'))
    else {
      f.intent.locks.cookie.target = '4321'
      f.input.records[0]!.attachments[1]!.body = Buffer.from(JSON.stringify(f.intent))
    }
    const result = f.finish()
    expect(result.check.idle).toBe(false)
    expect(result.recommendation).toBe('retain')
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

// 此夹具自己创建并持有空根。不给测试脚本传入真实槽、目标路径或可复用的处置开关。
async function transaction(scenario: string) {
  const child = spawn('python3', ['-I', 'tests/unit/tools/g0-transaction-fixture.py', scenario], { stdio: ['pipe', 'pipe', 'inherit'] })
  const ended = once(child, 'exit')
  const replies = createInterface(child.stdout)[Symbol.asyncIterator]()
  try {
    const directory = (await replies.next()).value
    expect(directory).toMatch(/^\/tmp\/g0tx-[\w-]+$/)
    prepare(directory)
    const peer = join(root, 'slots/r01')
    mkdirSync(peer, { mode: 0o700, recursive: true })
    writeFileSync(join(peer, 'side'), '旁槽')
    const mode = scenario === '未封账' ? 'unsealed' : scenario === '业务首败' ? 'failure' : 'pass'
    const capped = scenario === '首败附件超限'
    const f = scenario === '强退' ? await lockedRound() : await fixture(capped ? 'cap' : mode)
    for (const name of ['a', 'b']) writeFileSync(join(f.grant.tmp.path, 'profile', name), Buffer.alloc(1024 * 1024, 7))
    const report = f.finish(scenario === '包装失败' ? 1 : 0)
    if (scenario === '业务首败') expect(report.gaps).toEqual([])
    expect(report.recommendation, report.storage.reason).toBe(scenario === '未封账' || capped ? 'quarantine' : 'reclaim')
    const decisionHash = createHash('sha256').update(readFileSync(join(f.dir, 'decision.json'))).digest('hex')
    child.stdin.write(`${JSON.stringify({ callId: f.context.callId, plan: JSON.parse(scanInput), decisionHash })}\n`)
    const response = JSON.parse((await replies.next()).value)
    expect(response.side).toBe('旁槽')
    expect(response.receipts).toBe(true)
    expect(response.evidence).toBe(true)
    if (capped) {
      expect(report.check).toMatchObject({ passed: false, complete: false, persisted: true, bound: true, idle: true })
      expect(json(join(f.dir, 'outcome.json')).wrapper.code).toBe(1)
      const base = laterFailure(f.dir)
      const entry = json(join(base, 'case.json'))
      expect(entry.pageSnapshot).toBe('unknown')
      expect(readFileSync(join(base, 'error.txt'), 'utf8')).toBe('第二题失败\n')
      expect(readFileSync(join(base, entry.attachments[2].storedPath), 'utf8')).toBe('keep')
      const gaps: string[] = json(join(f.dir, 'checks.json')).gaps
      expect(gaps).toHaveLength(2)
      expect(gaps.every(gap => gap.includes(entry.hash))).toBe(true)
      expect(gaps[0]).toMatch(/error-context.*17.*16/)
      expect(gaps[1]).toContain('t3-case-audit')
    }
    if (scenario === '包装失败') {
      expect(report.check).toMatchObject({ passed: false, complete: true })
      expect(json(join(f.dir, 'outcome.json')).wrapper).toMatchObject({ inner: 0, outer: 1, code: 1 })
    }
    if (scenario === '业务首败') {
      expect(report.check).toMatchObject({ passed: false, complete: true, bound: true, idle: true, persisted: true })
      expect(json(join(f.dir, 'outcome.json')).wrapper).toMatchObject({ inner: 1, code: 1 })
      const first = join(f.dir, 'first')
      const hashes = readdirSync(first)
      expect(hashes.length).toBe(1)
      expect(readFileSync(join(first, hashes[0]!, 'error.txt'), 'utf8')).toBe('原始错误\n')
      expect(json(join(f.dir, 'ledger/round-end.json')).runId).toBe(f.runId)
    }
    return response
  } finally {
    if (!child.stdin.writableEnded) child.stdin.end()
    vi.unstubAllEnvs()
    expect((await ended)[0]).toBe(0)
  }
}

describe.skipIf(process.platform !== 'linux')('G0 本轮整槽处置（独占隔离根）', () => {
  it.each(['成功', '强退', '包装失败'])('%s：释放原槽并按清单回收环境，凭据、登记原件和证据仍可读', async mode => {
    const result = await transaction(mode)
    expect(result).toMatchObject({ source: false, target: true, tmp: false, xdg: false, reusable: true, intent: true, verified: true,
      progress: { action: 'reclaim', slotReleased: true, error: null } })
    expect(result.progress.bytesUnlinked).toBeGreaterThanOrEqual(2 * 1024 * 1024)
    expect(result.progress.freeDelta).toBeGreaterThan(0)
    expect(result.recorded).toBe(true)
  })

  it('业务首败已完整封账：清理本轮临时内容并复用槽名，保留失败原码、原文和账本', async () => {
    const result = await transaction('业务首败')
    expect(result).toMatchObject({
      source: false, target: true, reusable: true, files: 0, tmp: false, xdg: false,
      intent: true, verified: true, recorded: true,
      progress: { action: 'reclaim', slotReleased: true, error: null }
    })
    expect(result.progress.bytesUnlinked).toBeGreaterThanOrEqual(2 * 1024 * 1024)
  })

  it('首败附件超限：逐件留证后仅隔离，不删除失败现场', async () => {
    const result = await transaction('首败附件超限')
    expect(result).toMatchObject({ source: false, target: true, reusable: true, files: 2, tmp: true, xdg: true, recorded: true,
      progress: { action: 'quarantine', slotReleased: true, removed: 0, bytesUnlinked: 0, error: null } })
  })

  it('未封账：完整隔离故障现场，释放槽名而不报磁盘回收', async () => {
    const result = await transaction('未封账')
    expect(result).toMatchObject({ source: false, target: true, reusable: true, files: 2, tmp: true, xdg: true, recorded: true,
      progress: { action: 'quarantine', slotReleased: true, removed: 0, bytesUnlinked: 0, error: null } })
  })

  it.each(['证据变化', '目标已存在', '意向写失败', '临移前占用', '临移前旁槽变化', '临移前原件变化', '移前中断', '错调用号'])('%s：保留源和原证据，不删除', async mode => {
    const result = await transaction(mode)
    expect(result).toMatchObject({ source: true, files: 2, verified: false, progress: { action: 'retain', removed: 0, slotReleased: false } })
    expect(result.progress.error).toBeTruthy()
    expect(result.target).toBe(mode === '目标已存在')
  })

  it.each(['换名后占用', '换名后证据变化', '移后中断', '复核回执失败', '换名后替换文件'])('%s：不回滚、不开始删除，保留目标', async mode => {
    const result = await transaction(mode)
    expect(result).toMatchObject({ source: false, target: true, tmp: true, files: 2, intent: true, recorded: true,
      progress: { action: 'moved', slotReleased: true, removed: 0 } })
    expect(result.progress.error).toBeTruthy()
  })

  it.each(['删除中断', '删除时同名换新'])('%s：保留已移目标和真实进度，二次处置不重放', async mode => {
    const result = await transaction(mode)
    expect(result).toMatchObject({ source: false, target: true, files: 1, verified: true, recorded: true, replayRejected: true,
      progress: { action: 'partial', slotReleased: true, removed: 1, bytesUnlinked: 1024 * 1024 } })
    expect(result.progress.error).toBeTruthy()
  })
})
