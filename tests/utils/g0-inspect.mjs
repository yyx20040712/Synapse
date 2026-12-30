/** [F-G0RECLAIM-01 G0.4] 只读。用本轮签发和收口时的实物身份核对独立副本，不重新验活。 */
import { spawnSync } from 'node:child_process'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual as equal } from 'node:util'
import { T3_ATTEMPT_SCHEMA } from '../../src/main/controlled-fatal.ts'
import { ROUND_START_FILE } from './e2e-launch-log.mjs'
import { decodeFromSnapshot } from './e2e-first-failure.ts'
import { digest, original, readDoc, withDirectory } from './g0-archive.mjs'
import { attachments } from './g0-audit.mjs'
import { G0_SCAN_DEPTH_MAX, G0_SCAN_ITEMS_MAX } from './g0-budget.ts'
import { ledgerDirectory, snapshot } from './g0-evidence.mjs'
import { G0_GRANT_FILE, G0_GRANT_SCHEMA, G0_RETAINED_FILE, G0_RETAINED_SCHEMA } from './g0-identity.ts'

const storage = fileURLToPath(new URL('../../scripts/g0-storage.py', import.meta.url))
const attemptFiles = new Set([
  'armed.json', 'native-calls.json', 'dialog-script.jsonl', 'dialog-consumed.jsonl', 'violation.json',
  'terminal.json', 'fixture-terminal.json', 'trap-calls.json', 'confirm.json', 'confirm.consumed.json', 'scheduled.json', 'fired.json'
])

function requireMatch(condition, reason) {
  if (!condition) throw new Error(reason)
}

function checkReceipts(dir, issued) {
  const { callId, grant, stamp } = issued
  const { root, tmp, xdg, attempts, owner, receiptId, runId } = grant
  const sigs = { root, tmp, xdg, attempts }
  const { pid, starttime, bootId } = owner
  const exit = readDoc(join(dir, 'retained.json'))
  requireMatch(exit.callId === callId && exit.runId === runId && exit.retained === true && exit.stamp, '留置未确认')
  const bytes = original(join(root.path, G0_GRANT_FILE))
  // 先对签发时的摘要，避免把变更过的私有凭据片段写进解析错误。
  requireMatch(stamp?.dev === receiptId.dev && stamp?.ino === receiptId.ino && stamp.sha256 === digest(bytes), 'grant.json 与签发时不符')
  const doc = JSON.parse(bytes)
  requireMatch(doc.schema === G0_GRANT_SCHEMA && doc.runId === runId && equal(doc.sigs, sigs) && equal(doc.owner, owner), 'grant.json 签名不符')
  const copy = original(join(dir, 'owner', G0_RETAINED_FILE))
  requireMatch(exit.stamp.sha256 === digest(copy), 'retained.json 与收口时不符')
  const retained = JSON.parse(copy)
  requireMatch(retained.schema === G0_RETAINED_SCHEMA && retained.rootPath === root.path && retained.runId === runId &&
    equal(retained.owner, { pid, starttime, bootId }) && equal(retained.sigs, sigs), 'retained.json 归属不符')
  return { [G0_GRANT_FILE]: stamp, [G0_RETAINED_FILE]: exit.stamp }
}

// 允许同题同次执行中的重启、同库多开与首窗重试；不跨题或跨框架重试认领 profile。
function attemptCases(dir, issued) {
  const input = decodeFromSnapshot(readDoc(join(dir, 'reporter/round-summary-input-latest.json')))
  requireMatch(input.runId === issued.t2.runId, 'T2 轮号不符')
  const cases = new Map()
  const scratch = new Map()
  for (const record of input.records) {
    for (const entry of attachments(record, 'g0-case-directory')) {
      requireMatch(entry.callId === issued.callId && entry.runId === issued.grant.runId && record.runId === input.runId &&
        entry.caseId === record.testId && entry.retry === record.retry && entry.dir && !entry.error, '独立目录登记与本轮用例不符')
      const name = basename(entry.dir.path)
      const path = `tmp/${name}`
      requireMatch(entry.dir.path === join(issued.grant.tmp.path, name) && !scratch.has(path), '独立目录越界或重复登记')
      scratch.set(path, entry.dir)
    }
    for (const audit of attachments(record, 't3-case-audit')) {
      requireMatch(audit.caseId === record.testId && audit.retry === record.retry, '用例登记不符')
      for (const a of audit.attempts) {
        requireMatch(a.runId === issued.grant.runId && !cases.has(a.attemptId), '尝试登记错轮或重复')
        cases.set(a.attemptId, record)
      }
    }
  }
  return { cases, scratch }
}

function expectedTree(dir, issued, attempts, files) {
  const { grant } = issued
  const { root, tmp, xdg } = grant
  const dirs = { '': root, tmp, xdg, attempts: grant.attempts }
  requireMatch(files.some(({ path }) => path === `owner/${G0_RETAINED_FILE}`), '未取得 retained.json 原件')
  const receipts = checkReceipts(dir, issued)
  const { cases, scratch } = attemptCases(dir, issued)
  const profiles = new Map()
  requireMatch(attempts.length && cases.size === attempts.length, '尝试登记与用例不能对应')
  for (const { id, objects } of attempts) {
    const base = `attempts/${id}`
    const reg = readDoc(join(dir, `${base}.json`))
    const record = cases.get(id)
    requireMatch(record && reg.schema === T3_ATTEMPT_SCHEMA && reg.runId === grant.runId && reg.attemptId === id && reg.attemptDir,
      '尝试登记不符')
    const profile = `tmp/${basename(reg.userData.path)}`
    requireMatch(reg.userData.path === join(root.path, profile), 'profile 不在本轮 tmp 内')
    requireMatch(!profiles.has(profile) || profiles.get(profile) === record, 'profile 跨用例共用')
    profiles.set(profile, record)
    dirs[base] = reg.attemptDir
    if (dirs[profile]) requireMatch(equal(dirs[profile], reg.userData), 'profile 签名不一致')
    dirs[profile] = reg.userData
    for (const item of objects) {
      if (item.directory) {
        requireMatch(item.name === 'armed.json' || /^fixture-out-\d+$/.test(item.name), `未知尝试目录：${item.name}`)
        dirs[`${base}/${item.name}`] = null
      } else requireMatch(attemptFiles.has(item.name), `未知尝试原件：${item.name}`)
    }
  }
  for (const [name, sig] of scratch) {
    requireMatch(!profiles.has(name), '独立目录与 profile 冲突')
    dirs[name] = sig
  }
  for (const [name, sig] of Object.entries(dirs)) {
    if (sig === null) continue
    const path = join(root.path, name)
    requireMatch(sig.path === path && sig.real === path && sig.uid === process.getuid() && sig.mode === 0o40700,
      `登记目录签名不符：${name || '根'}`)
  }
  for (const { path, sha256 } of files) {
    if (!path.startsWith('attempts/')) continue
    const parts = path.split('/')
    if (parts.length === 2) requireMatch(cases.has(basename(path, '.json')), `无对应尝试目录：${path}`)
    if (parts.length === 4) requireMatch(/\/fixture-out-\d+\/(?:entry\.js|confirm-verify\.js|package\.json)$/.test(path), `未知编译原件：${path}`)
    receipts[path] = { sha256 }
  }
  return { dirs, receipts, profiles: [...profiles.keys()], scratch: [...scratch.keys()], depth: G0_SCAN_DEPTH_MAX, items: G0_SCAN_ITEMS_MAX }
}

export function inspectRound({ request, locations, dir, control }, report, files) {
  const issued = readDoc(join(dir, 'issued.json'))
  const { slot, grant, t2 } = issued
  requireMatch(issued.callId === request.callId && grant.owner.pid !== request.parent.pid && !request.sideSlots[slot], '非本次独立签发')
  const current = snapshot(locations.slots)
  requireMatch(Object.hasOwn(current, slot) && grant.root.path === join(locations.slots, slot) &&
    equal(current[slot], { dev: grant.root.dev, ino: grant.root.ino }), '签发槽根身份变化')
  delete current[slot]
  requireMatch(equal(current, request.sideSlots), '旁槽身份变化')
  requireMatch(t2 && t2.dir === ledgerDirectory(request, t2.runId), 'T2 轮目录不符')
  const start = readDoc(join(dir, 'ledger', ROUND_START_FILE))
  requireMatch(start.runId === t2.runId && start.hostPid === (request.history ? request.parent.pid : grant.owner.pid), 'T2 身份不符')
  const plan = expectedTree(dir, issued, report.attempts, files)
  const { pids, processGap = '启动与退出证据不完整，详见 checks.json' } = report
  return withDirectory(locations.slots, (fd, slots) => {
    const { callId, archiveId, evidenceId, sideSlots } = request
    const binding = { callId, archiveId, evidenceId, sideSlots, slotsId: { dev: slots.dev, ino: slots.ino },
      runId: grant.runId, ledgerId: t2.runId, manifest: digest(original(join(dir, 'manifest.json'))) }
    const verified = { slot, ...plan, binding, locks: report.locks, pids, processGap, baseline: control?.baseline }
    const result = spawnSync('python3', ['-I', storage], {
      input: JSON.stringify(verified), stdio: ['pipe', 'pipe', 'pipe', fd], encoding: 'utf8'
    })
    if (result.error) throw result.error
    requireMatch(result.status === 0, result.stderr.trim() || `目录检查未完成：${result.signal ?? result.status}`)
    // 只有回执、槽根与整槽清单均已核实时才向父层标记本轮槽名，停用结论另报。
    const { tree, idle, reason } = JSON.parse(result.stdout)
    return { slot, tree, idle, reason, plan: verified }
  })
}
