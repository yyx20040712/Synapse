/** [F-G0RECLAIM-01] 只读本次独立副本，不重跑用例、历史格判读或活凭据验证。 */
import { basename, join, resolve } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import {
  ROUND_ATTACHMENT_CAP_BYTES, caseHash, decodeFromSnapshot, extractErrorText, firstFailureArchiveKey, orderedFirstAttachments
} from './e2e-first-failure.ts'
import { ATTEMPTS_FILE, LAUNCH_ATTEMPT_SCHEMA, LAUNCH_OUTCOME_SCHEMA, ROUND_END_FILE, ROUND_START_FILE } from './e2e-launch-log.mjs'
import { buildRoundSummary, caseKeyOfParts } from './e2e-round-summary.ts'
import { original, readDoc } from './g0-archive.mjs'
import { firstCases } from './g0-capture.mjs'
import { ledgerDirectory } from './g0-evidence.mjs'
import { checkLocks } from './g0-locks.mjs'

function check(value, message) {
  if (!value) throw new Error(message)
}

// UX9：预算略过是原档缺口，不是复制失败。核完后续小件与进程也不能据此删除环境。
function checkFirstAttachments(base, entry, record, used, report) {
  const sources = orderedFirstAttachments(record.attachments)
  const items = entry.attachments.filter(a => a.disposition !== 'skipped-policy')
  const { hash } = entry
  check(items.length === sources.length, `首败附件数量不符：${hash}`)
  let saved = 0
  let omitted = false
  for (const [i, a] of items.entries()) {
    const source = sources[i]
    // path 只证明当时有来源，不从当前路径补读或假定其内容仍与首败相同。
    const matches = source.body != null
      ? a.sourceKind === 'body' && Buffer.isBuffer(source.body) && source.body.length === a.bytes
      : a.sourceKind === 'path' && typeof source.path === 'string' && source.path !== ''
    check(matches && source.name === a.name && source.contentType === a.contentType, `首败附件来源不符：${hash}`)
    const remaining = ROUND_ATTACHMENT_CAP_BYTES - used - saved
    if (a.disposition === 'omitted-round-cap') {
      check(entry.complete === false && a.storedPath === null && a.remainingBytes === remaining &&
        Number.isSafeInteger(a.bytes) && a.bytes > remaining, `首败附件预算不符：${hash}`)
      report.gaps.push(`首败附件超限：${hash} ${a.name} ${a.bytes} B，剩余 ${remaining} B`)
      omitted = true
      continue
    }
    check(a.disposition === 'saved' && /^attachments\/[\w.-]+$/.test(a.storedPath), `首败附件指针异常：${hash}`)
    const bytes = original(join(base, a.storedPath))
    check(bytes.length === a.bytes && bytes.length <= remaining && (a.sourceKind !== 'body' || source.body.equals(bytes)),
      `首败附件内容不符：${hash}`)
    saved += bytes.length
  }
  check(entry.complete === !omitted && entry.attachmentBytes === saved, `首败附件汇总不符：${hash}`)
  return saved
}

function checkFirst({ dir, request }, input, report) {
  const failures = firstCases(input.records)
  const ff = input.firstFailures
  const pointer = failures.length ? join(request.project, 'test-results/first-failure-latest/manifest.json') : null
  check(ff.expected === failures.length && ff.archived === failures.length && !ff.archiveErrors.length &&
    (pointer ? resolve(request.project, ff.archivePath) === pointer : ff.archivePath === null), '首败数量或指针不符')
  if (!failures.length) return
  check(ff.capBytes === ROUND_ATTACHMENT_CAP_BYTES, '首败附件整轮上限不符')
  let used = 0
  for (const record of failures) {
    const key = firstFailureArchiveKey(record)
    const hash = caseHash(key)
    const base = join(dir, 'first', hash)
    const manifest = readDoc(join(base, 'manifest.json'))
    const entry = readDoc(join(base, 'case.json'))
    check(manifest.runId === input.runId && manifest.cases.some((item) => equal(item, entry)) &&
      entry.runId === input.runId && entry.fullKey === key && entry.hash === hash, `首败身份不符：${hash}`)
    const { text, state } = extractErrorText(record)
    check(state !== 'missing-error-evidence' && entry.errorTextState === state, `首败原文缺证：${hash}`)
    if (text !== null) check(original(join(base, 'error.txt')).toString() === `${text}\n`, `首败原文不符：${hash}`)
    used += checkFirstAttachments(base, entry, record, used, report)
  }
  check(ff.attachmentBytes === used, '首败附件整轮字节数不符')
}

function readLedger(dir, runId) {
  const ledger = new Map()
  const lines = original(join(dir, 'ledger', ATTEMPTS_FILE)).toString('utf8')
  for (const line of lines.split('\n').filter(Boolean)) {
    const row = JSON.parse(line)
    const key = `${row.launchId}#${row.attempt}`
    check(row.runId === runId && row.launchId && Number.isInteger(row.attempt) && row.attempt > 0, `错轮或非法启动键：${key}`)
    if (row.schema === LAUNCH_ATTEMPT_SCHEMA) {
      check(!ledger.has(key), `重复启动：${key}`)
      ledger.set(key, { phase: row.groupPhase })
    } else {
      const pair = ledger.get(key)
      check(row.schema === LAUNCH_OUTCOME_SCHEMA && pair?.phase === row.groupPhase, `未登记的启动结果：${key}`)
      const field = row.outcome === 'app-exit' ? 'exit' : 'outcome'
      check(!pair[field] && ['app-exit', 'ok'].includes(row.outcome), `启动结果或退出未确认：${key} ${row.outcome}`)
      pair[field] = row
    }
  }
  return ledger
}

export function attachments(record, name) {
  return record.attachments.filter((a) => a.name === name).map((a) => JSON.parse(a.body.toString('utf8')))
}

function checkKill(record, attempt, pid, events, reg) {
  const file = basename(record.file)
  const expected = (file === 'lineage-quit-restart.spec.ts' && /^T4C-0[5-8] /.test(record.title)) ||
    (file === 'lineage-node-quit-restart.spec.ts' && record.title.startsWith('T4N-01 '))
  const [intent, sent, exit] = events
  check(expected && events.length === 3 && intent.phase === 'intent' && intent.signal === 'SIGKILL' &&
    sent.phase === 'sent' && sent.sent === true && exit.phase === 'exit' && equal(exit.exit, attempt.exit) &&
    attempt.exit.code === null && attempt.exit.signal === 'SIGKILL', `不是指定的强退：${attempt.attemptId}`)
  for (const event of events) {
    check(event.schema === 'g0-expected-kill/1' && event.file === file && event.title === record.title && event.caseId === record.testId &&
      event.retry === record.retry && event.runId === attempt.runId && event.attemptId === attempt.attemptId &&
      event.ledgerRunId === record.runId && event.launchId === attempt.launchId && event.attempt === attempt.attempt &&
      event.attemptDir === reg.attemptDir.path && event.userDataDir === reg.userData.path && event.pid === pid &&
      event.processIdentity?.pid === pid && equal(event.processIdentity, intent.processIdentity), '强退实例不符')
  }
}

function checkDirect(a, base, armed, objects) {
  const precondition = a.terminal === 'armed-unpublished'
  const timeout = a.terminal === 'confirm-timeout'
  check(Number.isInteger(a.pid) && a.pid > 0 && a.signal === null && a.code === (precondition || timeout ? 2 : 1) &&
    equal(a.exit, { code: a.code, signal: null }), `直接启动退出不符：${a.attemptId}`)
  const trap = readDoc(join(base, 'trap-calls.json'))
  check(['open', 'save', 'message', 'errorBox'].every((field) => trap[field] === 0), '直接启动有原生调用')
  if (!precondition) check(armed.pid === a.pid, '直接启动 PID 不符')
  if (timeout) {
    check(readDoc(join(base, 'fixture-terminal.json')).stage === 'confirm-timeout' && !objects.has('terminal.json'), '直接启动超时终态不符')
    return
  }
  const terminal = readDoc(join(base, 'terminal.json'))
  if (precondition) {
    check(terminal.outcome === 'precondition' && terminal.reason === a.terminal && terminal.triple === null &&
      objects.get('armed.json')?.directory && !objects.has('native-calls.json'), '前置拒绝原件不符')
  } else {
    check(['bootstrap-failed', 'uncaught'].includes(a.terminal) && terminal.outcome === a.terminal &&
      equal(terminal.triple, armed), '直接启动终态身份不符')
  }
}

function checkAttempts({ dir }, input, grant, report, ledger) {
  // 历史格的 T2 host 是仍要启动下一格的父进程，不是本格 G0 签发者。
  const pids = new Set([grant.owner.pid])
  const seen = new Map()
  const collected = new Set(input.collectedCaseKeys)
  const ids = new Map(report.attempts.map(({ id, objects }) => [id, new Map(objects.map((o) => [o.name, o]))]))
  let executed = 0
  for (const record of input.records) {
    const key = caseKeyOfParts(record.project, record.testId, record.repeatEachIndex)
    check(record.runId === input.runId && record.project === 'app' && collected.has(key) && record.retry === (seen.get(key) ?? 0), `用例或重试不符：${key}`)
    seen.set(key, record.retry + 1)
    const audits = attachments(record, 't3-case-audit')
    const audit = audits[0]
    check(audits.length === 1 && audit.schema === 't3-case-audit/1' && audit.caseId === record.testId &&
      audit.retry === record.retry, `审计题号或重试号不符：${key}`)
    // 未封账仍记缺口，但不能因此跳过独立的进程对账。关闭返回也不代表实际退出。
    if (audit.sealed !== true || audit.violations.length) report.gaps.push(`审计未封账：${key}`)
    if (Number.isInteger(audit.workerPid) && audit.workerPid > 0) pids.add(audit.workerPid)
    else report.processGap = `缺少工作进程身份：${key}`
    for (const entry of audit.cleanup ?? []) {
      if (entry.exitObserved !== true || !audit.attempts.some((a) => a.attemptId === entry.attemptId && a.launchId === entry.launchId)) {
        report.processGap = `收尾未核实实例退出：${entry.attemptId}`
      }
    }
    if (record.status === 'skipped') check(record.expectedStatus === 'skipped' && audit.attempts.length === 0, '非预期跳过或跳过题含启动')
    else executed++
    const kills = attachments(record, 'g0-expected-kill')
    for (const a of audit.attempts) {
      const id = a.attemptId
      const objects = ids.get(id)
      check(objects && a.runId === grant.runId && a.sealed === true && a.nativeCalls === 0, `无对应尝试、错轮或未封账：${id}`)
      ids.delete(id)
      const base = join(dir, 'attempts', id)
      const reg = readDoc(`${base}.json`)
      check(reg.schema === 'synapse-t3-attempt/1' && reg.runId === grant.runId && reg.attemptId === id &&
        reg.attemptDir.path === join(grant.attempts.path, id), `尝试登记不符：${id}`)
      let armed
      if (a.channel !== 'direct' || a.terminal !== 'armed-unpublished') {
        armed = readDoc(join(base, 'armed.json'))
        check(armed.attemptId === id && armed.runId === grant.runId && Number.isInteger(armed.pid) && armed.pid > 0, `启动确认不符：${id}`)
      }
      if (objects.has('native-calls.json') || a.channel === 't2') {
        const calls = readDoc(join(base, 'native-calls.json'))
        check(calls.schema === 'synapse-t3-native-calls/1' && calls.nativeDelegated === 0, '原生调用证据不符')
      }
      if (a.channel === 'direct') {
        checkDirect(a, base, armed, objects)
        pids.add(a.pid)
        continue
      }
      const launch = `${a.launchId}#${a.attempt}`
      const pair = ledger.get(launch)
      check(a.channel === 't2' && a.ledgerRunId === input.runId && pair?.outcome?.pid === armed.pid &&
        pair.exit?.pid === armed.pid && equal(pair.exit.exit, a.exit), `启动或退出缺证：${launch}`)
      ledger.delete(launch)
      if (a.exit.signal !== null) {
        const events = kills.splice(0, 3)
        checkKill(record, a, armed.pid, events, reg)
        // 同库重开后旧锁可能已消失，只认发信号前同一实例取得的原件身份。
        const { locks, processIdentity } = events[0]
        try {
          check(processIdentity.bootId === grant.owner.bootId && processIdentity.starttime > 0, '强退进程身份不符')
          checkLocks(locks, armed.pid, reg.userData)
          report.locks.push(locks)
        } catch (error) {
          report.processGap = `强退前的锁和套接字身份未核实：${id} ${locks?.error ?? error.message}`
        }
      } else check(a.exit.code === 0, `非正常退出：${launch}`)
      pids.add(armed.pid)
    }
    check(kills.length === 0, '未认领的强退观察')
  }
  check(executed > 0 && seen.size === collected.size && ids.size === 0 && ledger.size === 0, '无执行题、缺题或存在未认领尝试')
  // 仅整轮双向核对结束后才交出全表。中途出错不能用已收集的部分 PID 证明停用。
  if (!report.processGap) report.pids = [...pids]
}

export function audit(state, report, outcome) {
  const { dir, request } = state
  const { history } = request
  const { grant, t2 } = readDoc(join(dir, 'issued.json'))
  const retained = readDoc(join(dir, 'retained.json'))
  const owner = readDoc(join(dir, 'owner/retained.json'))
  const { wrapper } = outcome
  check(retained.retained && retained.callId === request.callId && retained.runId === grant.runId && owner.runId === grant.runId &&
    owner.owner.pid === grant.owner.pid && equal(owner.sigs.root, grant.root), 'owner 留置回执不符')
  check(wrapper && Number.isInteger(wrapper.inner) && Number.isInteger(wrapper.outer) && retained.cliExitCode === wrapper.inner &&
    wrapper.code === (wrapper.inner || wrapper.outer), '内外码或 CLI 码缺失、不符')
  const input = decodeFromSnapshot(readDoc(join(dir, 'reporter/round-summary-input-latest.json')))
  const runId = t2.runId
  const ledger = join(dir, 'ledger')
  const start = readDoc(join(ledger, ROUND_START_FILE))
  const end = readDoc(join(ledger, ROUND_END_FILE))
  const host = history ? request.parent.pid : grant.owner.pid
  check(t2.dir === ledgerDirectory(request, runId) && start.hostPid === host && end.hostPid === host &&
    start.mode === 'execute' && start.runId === runId && end.runId === runId && input.runId === runId && input.launchDir === t2.dir &&
    input.cliExitCode === retained.cliExitCode && input.platform === 'linux' && input.sawTestEnd === true, 'T2 身份或摘要输入不符')
  const summary = readDoc(join(dir, history ? 'history' : 'reporter', 'round-summary-latest.json'))
  const cliExitCode = history ? outcome.childStatus : retained.cliExitCode
  if (history) {
    const code = readDoc(join(dir, 'history/exit-code.json'))
    check(code.cell === history.cell && code.childStatus === cliExitCode && code.signal === outcome.signal && wrapper.code === cliExitCode &&
      input.pwRunStamp === `${history.runId}-${history.cell.replace(':', '-')}`, '历史格身份或子码不符')
  }
  const rebuilt = buildRoundSummary({ ...input, cliExitCode, roundEndExitCode: end.exitCode, launchDir: ledger })
  check(summary.evidence.complete && summary.roundEndExitCodeMatches === true && equal(rebuilt, summary), '摘要与原始账本不符或证据不完整')
  checkFirst(state, input, report)
  checkAttempts(state, input, grant, report, readLedger(dir, runId))
}
