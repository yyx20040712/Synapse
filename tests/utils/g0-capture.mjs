/** [F-G0RECLAIM-01] 现存原件与缺证分开。只有仍可能被下一格覆盖的唯一原件才阻止下一次启动。 */
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { caseHash, firstFailureArchiveKey, firstFailureBaseKey, isUnexpectedResult } from './e2e-first-failure.ts'
import { ATTEMPTS_FILE, ROUND_END_FILE, ROUND_START_FILE } from './e2e-launch-log.mjs'
import { dirIdentity, entries, original, readDoc, store } from './g0-archive.mjs'
import { copyFirst, ledgerDirectory } from './g0-evidence.mjs'

const inputFile = 'round-summary-input-latest.json'
const summaryFile = 'round-summary-latest.json'

export function firstCases(records) {
  const first = new Map()
  for (const record of records) {
    const key = firstFailureBaseKey(record)
    if (isUnexpectedResult(record) && !first.has(key)) first.set(key, record)
  }
  return [...first.values()]
}

function expectedFirst(results, input, runId) {
  // 本次快照可以枚举全部首案时，独立副本不再依赖会被下一轮替换的清单。
  const expected = new Set()
  if (input?.runId === runId && Array.isArray(input.records)) {
    for (const record of firstCases(input.records)) expected.add(caseHash(firstFailureArchiveKey(record)))
    if (expected.size === input.firstFailures?.expected) return expected
  }
  // 没有可用的输入快照时，两处都可能是唯一来源：下一次首败发布会先清 staging，
  // 再整体替换 latest。目录不存在与目录在但清单不可读不是同一种缺证。
  for (const { name } of entries(results)) {
    if (name !== 'first-failure-latest' && name !== 'first-failure-staging') continue
    const index = readDoc(join(results, name, 'manifest.json'))
    if (!index?.runId || !Array.isArray(index.cases) || !index.cases.length) throw new Error(`首败清单不完整：${name}`)
    if (index.runId !== runId) continue
    for (const entry of index.cases) {
      if (entry.runId !== runId || !/^[a-f0-9]{64}$/.test(entry.hash)) throw new Error(`首败键不符：${name}`)
      expected.add(entry.hash)
    }
  }
  return expected
}

function captureFirst(state, input, runId, report) {
  const { dir, request } = state
  const results = join(request.project, 'test-results')
  for (const hash of expectedFirst(results, input, runId)) {
    try {
      const base = join(dir, 'first', hash)
      const saved = readDoc(join(base, 'manifest.json'))
      const entry = readDoc(join(base, 'case.json'))
      if (saved.runId !== runId || entry.hash !== hash || !saved.cases.some((c) => isDeepStrictEqual(entry, c))) throw new Error('首败身份错误')
      original(join(base, 'errors.json'))
      if (entry.errorTextState === 'ok') original(join(base, 'error.txt'))
      for (const attachment of entry.attachments) {
        if (attachment.disposition !== 'saved') continue
        if (!/^attachments\/[\w.-]+$/.test(attachment.storedPath) || original(join(base, attachment.storedPath)).length !== attachment.bytes) {
          throw new Error('首败附件缺失或不符')
        }
      }
    } catch {
      try {
        copyFirst(state, hash, runId)
      } catch (error) {
        if (error.code === 'ENOENT' && !entries(results).some(({ name }) => name === 'first-failure-latest' || name === 'first-failure-staging')) {
          report.gaps.push(`首败原件缺失：${hash}`)
          continue
        }
        report.errors.push(`首败未独立保全 ${hash}：${error.message}`)
        report.unsafeToContinue = true
      }
    }
  }
}

function captureAttempts(state, issued, copy, report) {
  const { grant, slot } = issued
  const { locations, request } = state
  const base = join(locations.slots, slot)
  if (!/^r(?:0\d|1[0-5])$/.test(slot) || request.sideSlots[slot] || grant.root.path !== base ||
      !isDeepStrictEqual(dirIdentity(base), { dev: grant.root.dev, ino: grant.root.ino })) throw new Error('签发槽身份变化')
  const attempts = join(base, 'attempts')
  if (!isDeepStrictEqual(dirIdentity(attempts), { dev: grant.attempts.dev, ino: grant.attempts.ino })) throw new Error('尝试目录身份变化（attempts）')
  copy(join(base, 'retained.json'), 'owner/retained.json')
  const registered = new Set()
  const dirs = new Set()
  for (const item of entries(attempts)) {
    const path = join(attempts, item.name)
    if (/^[a-f0-9]{32}\.json$/.test(item.name)) {
      registered.add(item.name.slice(0, -5))
      copy(path, `attempts/${item.name}`)
    } else if (/^[a-f0-9]{32}$/.test(item.name) && item.isDirectory()) {
      dirs.add(item.name)
      // armed-unpublished 在固定文件名上预放空目录；如实记形态，不把它读成授权。
      const objects = entries(path)
      for (const child of objects) {
        if (child.name === 'armed.json' && child.isDirectory() && entries(join(path, child.name)).length === 0) continue
        // fatal-probe-driver 每 worker 编译一次，输出在首次尝试的独立目录内。
        if (child.isDirectory() && /^fixture-out-\d+$/.test(child.name)) {
          for (const file of entries(join(path, child.name))) {
            copy(join(path, child.name, file.name), `attempts/${item.name}/${child.name}/${file.name}`)
          }
        } else copy(join(path, child.name), `attempts/${item.name}/${child.name}`)
      }
      report.attempts.push({ id: item.name, objects: objects.map((o) => ({ name: o.name, directory: o.isDirectory() })) })
    } else report.gaps.push(`未知尝试登记：${item.name}`)
  }
  for (const id of new Set([...registered, ...dirs])) {
    if (!registered.has(id) || !dirs.has(id)) report.gaps.push(`尝试目录与登记不匹配：${id}`)
  }
}

export function capture(state, report) {
  const { dir, request } = state
  const { history, project } = request
  const results = join(project, 'test-results')
  function copy(path, name, volatile = false, expectedRunId) {
    let data
    try {
      data = original(path)
    } catch (error) {
      if (error.code === 'ENOENT') report.gaps.push(`原件缺失：${name}`)
      else {
        report.errors.push(`读取 ${name}：${error.message}`)
        if (volatile) report.unsafeToContinue = true
      }
      return
    }
    let parsed
    if (expectedRunId !== undefined) {
      try {
        parsed = JSON.parse(data)
      } catch {
        report.gaps.push(`原件格式错误：${name}`)
      }
      if (parsed && parsed.runId !== expectedRunId) {
        report.gaps.push(`非本轮：${name}`)
        return
      }
    }
    try {
      store(join(dir, name), data)
    } catch (error) {
      report.errors.push(`复制 ${name}：${error.message}`)
      if (volatile) report.unsafeToContinue = true
    }
    return parsed
  }

  let issued
  try {
    issued = readDoc(join(dir, 'issued.json'))
    if (issued.callId !== request.callId) throw new Error('签发关联号不符')
  } catch (error) {
    report.gaps.push(`无本次签发关联：${error.message}`)
    issued = null
  }
  const runId = history?.t2RunId ?? issued?.t2?.runId
  if (runId) {
    const input = copy(join(results, inputFile), `reporter/${inputFile}`, true, runId)
    copy(join(results, summaryFile), `reporter/${summaryFile}`, true, runId)
    try {
      captureFirst(state, input, runId, report)
    } catch (error) {
      report.unsafeToContinue = true
      report.errors.push(`保全首败：${error.message}`)
    }
    const ledger = ledgerDirectory(request, runId)
    for (const name of [ROUND_START_FILE, ROUND_END_FILE, ATTEMPTS_FILE]) copy(join(ledger, name), `ledger/${name}`)
    if (history) {
      for (const name of ['pw.json', 'exit-code.json', summaryFile]) copy(join(history.evidenceDir, name), `history/${name}`)
    }
  } else report.gaps.push('缺 T2 轮号')
  if (issued) captureAttempts(state, issued, copy, report)
}
