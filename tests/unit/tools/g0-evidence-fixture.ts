// [F-G0RECLAIM-01] 真实签发、账本、首败和摘要，目录全部在每题自己的短根下。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import { issueG0Owner } from '../../utils/g0-owner'
import { g0DirSig } from '../../utils/g0-identity'
import { beginLaunchRound } from '../../utils/e2e-launch-log.mjs'
import { createFirstFailureSession, encodeForSnapshot, type ObservedTestEnd } from '../../utils/e2e-first-failure'
import { buildRoundSummary, type RoundSummaryInput } from '../../utils/e2e-round-summary'

export const command = ['npm', 'run', 'test:e2e', '--', 'a b']
export const wrapper = { inner: 0, outer: 0, code: 0, signal: null, cancelled: false }
export const attemptId = '1'.repeat(32)
export const file = (name: string, data: unknown) => writeFileSync(name, JSON.stringify(data))
export const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const reg = (path: string) => {
  const sig = g0DirSig(path)
  if (!sig.ok) throw new Error(sig.reason)
  return sig.value
}

export async function seedRound(root: string, mode = 'pass', parentPid = process.pid, workers: number[] = [], pid = 41501, automatic = false) {
  const { beginRound, linkIssued, preserveFirstFailure } = await import('../../utils/g0-evidence.mjs')
  const project = join(root, 'repo')
  const results = join(project, 'test-results')
  const slotBase = join(root, 'slots')
  const retrying = mode === 'retry' || mode === 'retry-no-copy'
  const cliExitCode = mode === 'failure' || mode === 'cap' ? 1 : 0
  const context = beginRound(command, { parentPid, automatic })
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
  const direct = mode.startsWith('direct')
  const exit = mode === 'killed' ? { code: null, signal: 'SIGKILL' } : { code: direct ? 1 : 0, signal: null }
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
  function observe(record: ObservedTestEnd) {
    records.push(record)
    const archived = session.maybeArchive(record)
    if (mode !== 'retry-no-copy' && archived.archived && archived.caseHash) preserveFirstFailure(archived.caseHash)
  }
  for (let retry = 0; retry <= Number(retrying); retry++) {
    const retryFailure = retrying && retry === 0
    const fail = retryFailure || cliExitCode === 1
    const audit = { schema: 't3-case-audit/1', caseId: 'case', retry, workerPid: workers[retry],
      // 首败归档时即固定收尾记录，不能到对账前才往附件补字段。
      sealed: mode !== 'unsealed', violations: [], attempts: retryFailure || mode === 'orphan' ? [] : [attempt], cleanup: [] }
    const record: ObservedTestEnd = {
      runId, platform: 'linux', group: 'playwright-cli', project: 'app', testId: 'case', title: '测试用例', titlePath: ['测试用例'],
      file: 'a.spec.ts', repeatEachIndex: 0, retry, expectedStatus: 'passed', status: fail ? 'failed' : 'passed',
      error: fail ? { message: '原始错误' } : null, errors: [], steps: [],
      attachments: [{ name: 't3-case-audit', contentType: 'application/json', body: Buffer.from(JSON.stringify(audit)) }]
    }
    if (mode !== 'cap') {
      observe(record)
      continue
    }
    // UX9：第一题只留 16 B。下一题的上下文和审计附件都放不下，末件仍能存下。
    const remaining = 16
    const fill = 262144 - record.attachments[0]!.body!.length - remaining
    record.attachments.push({ name: 'detail', contentType: 'text/plain', body: Buffer.alloc(fill, 97) })
    observe(record)
    const path = join(results, 'error-context.md')
    writeFileSync(path, '# Page snapshot\nX')
    const next = { ...audit, caseId: 'later', workerPid: workers[1], attempts: [] }
    observe({ ...record, testId: next.caseId, error: { message: '第二题失败' }, attachments: [
      { name: 't3-case-audit', contentType: 'application/json', body: Buffer.from(JSON.stringify(next)) },
      { name: 'error-context', contentType: 'text/markdown', path },
      { name: 'small', contentType: 'text/plain', body: Buffer.from('keep') }
    ] })
    writeFileSync(path, '新') // 父层不能用已变化的路径补证。
  }
  const retained = owner.retain('fixture')
  onExit?.(retained.ok, cliExitCode)
  round.endRound('cli-exit', { exitCode: cliExitCode })
  const input: RoundSummaryInput = {
    runId, sawTestEnd: true, platform: 'linux', pwRunStamp: null, groups: ['playwright-cli'], cliStatus: cliExitCode ? 'failed' : 'passed',
    cliExitCode, roundEndExitCode: cliExitCode, records, launchDir: round.dir,
    collectedCaseKeys: mode === 'cap' ? ['app|case|0', 'app|later|0'] : ['app|case|0'],
    firstFailures: { expected: session.unexpectedCount(), archived: session.archivedCount(), attachmentBytes: session.attachmentBytes(),
      capBytes: 262144, archivePath: session.unexpectedCount() ? 'test-results/first-failure-latest/manifest.json' : null, archiveErrors: [] }
  }
  file(join(results, 'round-summary-input-latest.json'), encodeForSnapshot(input))
  file(join(results, 'round-summary-latest.json'), buildRoundSummary(input))
  return { context, dir, results, runId, grant, owner, round, input, aDir }
}
