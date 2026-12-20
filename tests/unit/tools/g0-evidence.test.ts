// [F-G0RECLAIM-01] 真实签发、账本、首败和摘要，目录全部在每题自己的短根下。
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { issueG0Owner } from '../../utils/g0-owner'
import { g0DirSig } from '../../utils/g0-identity'
import { beginLaunchRound } from '../../utils/e2e-launch-log.mjs'
import { createFirstFailureSession, encodeForSnapshot, type ObservedTestEnd } from '../../utils/e2e-first-failure'
import { buildRoundSummary, type RoundSummaryInput } from '../../utils/e2e-round-summary'
import { finishRound } from '../../utils/g0-finish.mjs'
import { runHistoryE2E } from '../../utils/history-e2e-runner-core.mjs'
import { CELL_REG, fakeDeps, freshState, pwSpawns, seedCells } from './g0-runner-fixture'

let root: string
vi.mock('../../utils/g0-locations.mjs', () => ({
  roundLocations: () => ({ project: join(root, 'repo'), archive: join(root, 'archive'), slots: join(root, 'slots') })
}))

const command = ['npm', 'run', 'test:e2e', '--', 'a b']
const wrapper = { inner: 0, outer: 0, code: 0, signal: null, cancelled: false }
const attemptId = '1'.repeat(32)
const file = (name: string, data: unknown) => writeFileSync(name, JSON.stringify(data))
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const reg = (path: string) => {
  const sig = g0DirSig(path)
  if (!sig.ok) throw new Error(sig.reason)
  return sig.value
}

async function example(mode = 'pass') {
  const { beginRound, linkIssued, preserveFirstFailure } = await import('../../utils/g0-evidence.mjs')
  const project = join(root, 'repo')
  const results = join(project, 'test-results')
  const slotBase = join(root, 'slots')
  const retrying = mode === 'retry' || mode === 'retry-no-copy'
  const context = beginRound(command)
  const dir = join(root, 'archive', context.callId, 'evidence')
  vi.stubEnv('SYNAPSE_E2E_CALL_ID', context.callId)
  const issue = issueG0Owner({ baseDir: slotBase, env: {}, statfs: () => ({ type: 0xef53, bsize: 4096, bavail: 8_000_000 }) })
  if (!issue.ok) throw new Error(issue.reason)
  const owner = issue.value
  const round = beginLaunchRound({ label: 'playwright-cli', rootDir: results })
  const runId = round.runId()
  const onExit = linkIssued(owner, { runId, dir: round.dir })
  const grant = owner.grant
  const events = { runId, launchId: 'L1', attempt: 1, groupPhase: 'regular' }
  const pid = 41501
  const direct = mode.startsWith('direct')
  const exit = { code: direct ? 1 : 0, signal: null }
  const aDir = join(grant.attempts.path, attemptId)
  mkdirSync(aDir, { mode: 0o700 })
  const profile = join(grant.tmp.path, 'profile')
  mkdirSync(profile, { mode: 0o700 })
  const key = { runId: grant.runId, attemptId }
  file(`${aDir}.json`, { schema: 'synapse-t3-attempt/1', ...key, attemptDir: reg(aDir), userData: reg(profile) })
  file(join(aDir, 'armed.json'), { ...key, pid: mode === 'wrong-pid' ? pid + 1 : pid })
  file(join(aDir, 'native-calls.json'), { schema: 'synapse-t3-native-calls/1', nativeDelegated: 0 })
  if (direct) {
    file(join(aDir, 'terminal.json'), { schema: 'synapse-t3-terminal/1', outcome: 'uncaught', triple: { ...key, pid: mode === 'direct-bad' ? 0 : pid } })
    file(join(aDir, 'trap-calls.json'), { open: 0, save: 0, message: 0, errorBox: 0 })
  } else {
    round.writeAttemptEvent({ ...events, tMonoMs: 5 })
    round.writeOutcomeEvent({ ...events, outcome: 'ok', pid, durationMs: 3 })
    if (mode !== 'missing') {
      round.writeOutcomeEvent({ ...events, outcome: mode === 'unconfirmed' ? 'app-exit-unconfirmed' : 'app-exit', pid, exit, durationMs: null })
    }
  }
  const channel = direct ? { channel: 'direct', pid, ...exit, terminal: 'uncaught' }
    : { channel: 't2', ledgerRunId: runId, launchId: events.launchId, attempt: 1 }
  const attempt = { ...channel, ...key, exit, sealed: true, nativeCalls: 0 }
  const session = createFirstFailureSession(results)
  const records: ObservedTestEnd[] = []
  for (let retry = 0; retry <= Number(retrying); retry++) {
    const fail = retrying && retry === 0
    const audit = { schema: 't3-case-audit/1', caseId: 'case', retry, sealed: mode !== 'unsealed', violations: [], attempts: fail || mode === 'orphan' ? [] : [attempt] }
    const record: ObservedTestEnd = {
      runId, platform: 'linux', group: 'playwright-cli', project: 'app', testId: 'case', title: '测试用例', titlePath: ['测试用例'],
      file: 'a.spec.ts', repeatEachIndex: 0, retry, expectedStatus: 'passed', status: fail ? 'failed' : 'passed',
      error: fail ? { message: '原始错误' } : null, errors: [], steps: [],
      attachments: [{ name: 't3-case-audit', contentType: 'application/json', body: Buffer.from(JSON.stringify(audit)) }]
    }
    records.push(record)
    if (fail) {
      const archived = session.maybeArchive(record)
      if (mode !== 'retry-no-copy' && archived.archived && archived.caseHash) preserveFirstFailure(archived.caseHash)
    }
  }
  const retained = owner.retain('fixture')
  onExit?.(retained.ok, 0)
  round.endRound('cli-exit', { exitCode: 0 })
  const input: RoundSummaryInput = {
    runId, sawTestEnd: true, platform: 'linux', pwRunStamp: null, groups: ['playwright-cli'], cliStatus: 'passed',
    cliExitCode: 0, roundEndExitCode: 0, records, collectedCaseKeys: ['app|case|0'], launchDir: round.dir,
    firstFailures: { expected: session.unexpectedCount(), archived: session.archivedCount(), attachmentBytes: session.attachmentBytes(),
      capBytes: 262144, archivePath: retrying ? 'test-results/first-failure-latest/manifest.json' : null, archiveErrors: [] }
  }
  file(join(results, 'round-summary-input-latest.json'), encodeForSnapshot(input))
  file(join(results, 'round-summary-latest.json'), buildRoundSummary(input))
  return { context, dir, results, runId, grant, owner, round, input, aDir }
}

describe.skipIf(process.platform !== 'linux')('G0 归档与原始证据对账', () => {
  beforeEach(() => {
    root = mkdtempSync('/tmp/g0ev-')
    mkdirSync(join(root, 'repo/test-results'), { recursive: true })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it('只接受本轮父层对象一次，原码、两种轮号、独立原件和目录权限可复核，不动源槽', async () => {
    const { context, dir, runId, grant, owner } = await example()
    expect(() => finishRound({ ...context }, { wrapper })).toThrow(/父层/)
    const r = finishRound(context, { wrapper })
    expect(r.check).toEqual({ passed: true, complete: true, persisted: true, interrupted: false, bound: false, idle: false })
    expect(r.action).toBe('retain')
    expect(r.unsafeToContinue).toBe(false)
    expect(json(join(dir, 'issued.json')).grant.runId).toBe(grant.runId)
    expect(json(join(dir, 'issued.json')).t2.runId).toBe(runId)
    expect(readFileSync(join(dir, 'issued.json'), 'utf8').includes(owner.envPatch.SYNAPSE_G0_NONCE!)).toBe(false)
    expect(json(join(dir, 'request.json')).command).toEqual(command)
    expect(json(join(dir, 'outcome.json')).wrapper).toEqual(wrapper)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, 'manifest.json')).mode & 0o777).toBe(0o600)
    expect(json(join(dir, `attempts/${attemptId}/armed.json`)).pid).toBe(41501)
    expect(statSync(grant.root.path).ino).toBe(grant.root.ino)
    expect(() => finishRound(context, { wrapper })).toThrow(/父层/)
  })

  it.each(['missing', 'unconfirmed', 'orphan', 'wrong-pid', 'unsealed', 'direct-bad'])('%s：已有原件可保全，缺证不补封', async (mode) => {
    const { context } = await example(mode)
    const r = finishRound(context, { wrapper })
    expect(r.check.complete).toBe(false)
    expect(r.check.persisted).toBe(true)
    expect(r.gaps.length).toBeGreaterThan(0)
    expect(r.unsafeToContinue).toBe(false)
  })

  it('直接启动只按自己的终态、PID 和退出码对账，不要求伪造 T2', async () => {
    const { context } = await example('direct')
    expect(finishRound(context, { wrapper }).check.complete).toBe(true)
  })

  it('直接启动的私有编译目录按目录保留，不当作单个证据文件读取', async () => {
    const { context, aDir, dir } = await example('direct')
    const compiled = 'fixture-out-1797743313133'
    mkdirSync(join(aDir, compiled))
    writeFileSync(join(aDir, compiled, 'entry.js'), 'export {}')
    const r = finishRound(context, { wrapper })
    expect(r.check.persisted).toBe(true)
    expect(readFileSync(join(dir, 'attempts', attemptId, compiled, 'entry.js'), 'utf8')).toBe('export {}')
  })

  it('首败在重试转绿前已有独立原件，旧轮 latest 不得将它替换', async () => {
    const { context, dir, results } = await example('retry')
    const first = join(dir, 'first')
    const hash = readdirSync(first)[0]!
    expect(readFileSync(join(first, hash, 'error.txt'), 'utf8')).toContain('原始错误')
    file(join(results, 'first-failure-latest/manifest.json'), { runId: 'old', cases: [] })
    const r = finishRound(context, { wrapper })
    expect(r.check.complete).toBe(true)
    expect(r.unsafeToContinue).toBe(false)
  })

  it('无首败时不认旧档，错轮摘要或漏题不得算完整', async () => {
    const { context, dir, results, input } = await example()
    mkdirSync(join(results, 'first-failure-latest'))
    file(join(results, 'first-failure-latest/manifest.json'), { runId: 'old', cases: [] })
    file(join(results, 'round-summary-input-latest.json'), encodeForSnapshot({ ...input, runId: 'wrong' }))
    const r = finishRound(context, { wrapper })
    expect(r.check.complete).toBe(false)
    expect(readdirSync(dir)).not.toContain('first')
  })

  it('首败附件独立副本不全时先从本轮原件保全，仍只剩 latest 时禁止再启动', async () => {
    const { context, dir } = await example('retry')
    const first = join(dir, 'first')
    const base = join(first, readdirSync(first)[0]!)
    const target = join(base, 'error.txt')
    expect(readFileSync(target, 'utf8')).toContain('原始错误')
    rmSync(target)
    symlinkSync(root, target)
    const r = finishRound(context, { wrapper })
    expect(r.check.complete).toBe(false)
    expect(r.unsafeToContinue).toBe(true)
    expect(r.check.persisted).toBe(false)
  })

  it.each(['清单损坏', '快照缺席且清单损坏', '清单缺项', '旧轮指针', '快照缺席且清单形状非法', '快照缺席且仅有暂存首案'])('无独立首败且%s：历史下一格不启动，已过格保留', async (mode) => {
    const { context, results, runId } = await example('retry-no-copy')
    const path = join(results, 'first-failure-latest/manifest.json')
    if (mode.includes('快照缺席')) rmSync(join(results, 'round-summary-input-latest.json'))
    if (mode.includes('暂存')) renameSync(join(results, 'first-failure-latest'), join(results, 'first-failure-staging'))
    else if (mode.includes('损坏')) writeFileSync(path, '{')
    else file(path, { runId: mode === '旧轮指针' ? 'old' : runId, cases: mode.includes('形状非法') ? {} : [] })
    const report = finishRound(context, { wrapper })
    const state = freshState()
    seedCells(state)
    const group = await runHistoryE2E({
      groupArg: 'w5', repoRoot: '/repo', env: {}, platform: 'linux',
      deps: { ...fakeDeps(state), beginCellRound: () => ({ callId: context.callId, finish: () => report }) }
    })
    expect(pwSpawns(state).length).toBe(1)
    expect(group.results?.[0]?.ok).toBe(true)
    expect(group.code).toBe(1)
    expect(group.notRun).toEqual([CELL_REG])
    expect(report.errors.length).toBeGreaterThan(0)
    expect(report.unsafeToContinue).toBe(true)
    expect(report.check.persisted).toBe(false)
  })

  it('有完整首败副本和本轮输入时，可变清单损坏不影响已保全的原件', async () => {
    const { context, results } = await example('retry')
    writeFileSync(join(results, 'first-failure-latest/manifest.json'), '{')
    const report = finishRound(context, { wrapper })
    expect(report.check.persisted).toBe(true)
    expect(report.unsafeToContinue).toBe(false)
  })

  it('不能把本轮未按守卫跳过的缺题和已执行题合算完整', async () => {
    const { context, results, input } = await example()
    const other = { ...input.records[0]!, testId: 'missing', status: 'skipped', expectedStatus: 'passed', attachments: [
      { name: 't3-case-audit', contentType: 'application/json', body: Buffer.from(JSON.stringify({
        schema: 't3-case-audit/1', caseId: 'missing', retry: 0, sealed: true, violations: [], attempts: []
      })) }
    ] }
    input.records.push(other)
    input.collectedCaseKeys.push('app|missing|0')
    file(join(results, 'round-summary-input-latest.json'), encodeForSnapshot(input))
    file(join(results, 'round-summary-latest.json'), buildRoundSummary(input))
    expect(finishRound(context, { wrapper }).check.complete).toBe(false)
  })

  it('签发关联只认一次，拒绝复用句柄和伪造调用号', async () => {
    const { owner, round, context } = await example()
    const { linkIssued } = await import('../../utils/g0-evidence.mjs')
    const t2 = { runId: round.runId(), dir: round.dir }
    expect(linkIssued({ ...owner, issued: false }, t2)).toBeUndefined()
    expect(() => linkIssued(owner, t2)).toThrow()
    vi.stubEnv('SYNAPSE_E2E_CALL_ID', `../${context.callId}`)
    expect(() => linkIssued(owner, t2)).toThrow()
  })

  it.each([['volatile', true], ['stable', false]] as const)('复制失败：%s 原件决定是否阻断下一格，留置不等于丢证', async (mode, unsafe) => {
    const { context, dir } = await example()
    symlinkSync(root, join(dir, mode === 'volatile' ? 'reporter' : 'attempts'))
    const r = finishRound(context, { wrapper })
    expect(r.check.persisted).toBe(false)
    expect(r.unsafeToContinue).toBe(unsafe)
    expect(r.action).toBe('retain')
  })

  it.each([[0, 93, 93], [null, 0, 94], [137, 0, 137]] as const)('内码 %s 外码 %s 不改原码 %s，不推断 SIGKILL', async (inner, outer, code) => {
    const { context, dir } = await example()
    const r = finishRound(context, { wrapper: { ...wrapper, inner, outer, code } })
    expect(r.check.passed).toBe(false)
    const original = json(join(dir, 'outcome.json')).wrapper
    expect(original.code).toBe(code)
    expect(original.signal).toBeNull()
  })
})
