/**
 * 历史 e2e 单格判读（t4a-replan §B 第 5 条「判结果，不写第二本账」/ ③-B）。
 *
 * 输入全部由调用方传入（纯函数，不读文件系统、不写任何账）：PW JSON 报告对象、
 * 本格 T2 账本原文、轮判读摘要（summarizeRound）与父层扫描（scanLedgerLaunches）。
 * 判据（replan §B.5，全枚举）：
 * - T2 轮完整（start/end/账本三者一致、mode=execute）且父层账本扫描可判读；
 * - PW JSON 的 app project outputDir 与本格请求叶目录一致（事后核实际路径）；
 * - 所选清单文件均出现在报告中；每个收集到的 app 标题恰一 test 条目、恰一
 *   result（retry=0，多 result/flaky 属偏离需单独分诊）且有真实 status/retry
 *   （不看 spec.ok、不看总数）；
 * - 本档启用题按原业务断言通过（PW 1.62.1 真实双层形状=聚合 tests[].status
 *   'expected'＋终态 results[].status 'passed'，t3-rw smoke.json 实证；flaky/
 *   unexpected 一律红）；反档题由守卫 skipped（聚合＋终态双层同为 skipped）；
 * - 本格账本存在真实 outcome=ok 行（launch-attempts.jsonl，首窗成功判据）；
 * - Linux 逐题（caseAudit=true）：每题 t3-case-audit 附件——skipped 题 attempts
 *   为空；passed 题 sealed、caseId/retry 与本例一致、至少一条属于自己的账本
 *   ok 行（允许迁移/种子重启），t2 尝试键与本轮账本 attempt 双向一致；
 *   Windows 不伪造 T3 附件，逐题判据不启用（caseAudit=false）。
 *
 * 类型垫片=同名 .d.mts；seam 仅供 tests/unit/tools/history-e2e-runner.test.ts。
 */
import { basename } from 'node:path'
import { historyDecision } from './history-e2e-case.ts'
import { HISTORY_E2E_SPECS } from './history-e2e-manifest.ts'

// 清单 basename → 相对路径（PW JSON 的 file 是相对 rootDir 的短路径；W5 同
// 文件入两格属设计重复——仅当不同路径撞同名才报错）。
const PATH_BY_BASENAME = new Map()
for (const entry of HISTORY_E2E_SPECS) {
  const name = basename(entry.spec)
  const existing = PATH_BY_BASENAME.get(name)
  if (existing !== undefined && existing !== entry.spec) {
    throw new Error(`历史 e2e 清单 spec basename 冲突：${name}`)
  }
  PATH_BY_BASENAME.set(name, entry.spec)
}

/** suite.file（相对短路径或 basename）→ 清单相对路径；非清单文件返回 null。 */
function matchManifestFile(suiteFile) {
  if (typeof suiteFile !== 'string' || suiteFile === '') return null
  const direct = PATH_BY_BASENAME.get(suiteFile)
  if (direct !== undefined) return direct
  const name = basename(suiteFile)
  return PATH_BY_BASENAME.get(name) ?? null
}

/** 深收集 suite 树内全部 spec（describe 嵌套含在内）。 */
function collectSpecs(suite, onSpec) {
  for (const spec of Array.isArray(suite.specs) ? suite.specs : []) onSpec(spec)
  for (const child of Array.isArray(suite.suites) ? suite.suites : []) collectSpecs(child, onSpec)
}

/** 账本原文解析：尝试键集合＋ok 键集合＋行级问题（缺证如实记原因）。 */
function parseLedger(raw, roundRunId) {
  const attemptKeys = new Set()
  const okKeys = new Set()
  const reasons = []
  if (typeof raw !== 'string' || raw === '') {
    reasons.push('launch-attempts.jsonl 缺失或为空（缺证不能当 0）')
    return { okKeys, attemptKeys, reasons }
  }
  const lines = raw.replace(/\n$/, '').split('\n')
  for (const line of lines) {
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      reasons.push('账本行不可解析（缺证不能当 0）')
      continue
    }
    if (ev === null || typeof ev !== 'object' || ev.runId !== roundRunId) {
      reasons.push(`账本行轮号与本轮不符：${JSON.stringify(ev?.runId ?? null)}`)
      continue
    }
    const key = `${ev.launchId}#${ev.attempt}`
    if (ev.schema === 'synapse-launch-attempt/1') attemptKeys.add(key)
    else if (ev.schema === 'synapse-launch-outcome/1' && ev.outcome === 'ok') okKeys.add(key)
  }
  return { okKeys, attemptKeys, reasons }
}

/** t3-case-audit 读取三态：null=附件缺席（缺证）；undefined=在档但不可解析；对象=实值。 */
function readAudit(result) {
  const att = (Array.isArray(result.attachments) ? result.attachments : []).find((a) => a && a.name === 't3-case-audit')
  if (!att) return null
  if (typeof att.body !== 'string') return undefined
  try {
    return JSON.parse(Buffer.from(att.body, 'base64').toString('utf-8'))
  } catch {
    return undefined
  }
}

/**
 * 审计附件共同校验（passed/skipped 两分支共用；t4a-replan §B.5）：
 * schema/caseId 与本例一致/retry 与 result.retry 一致/sealed===true。附件缺席
 * 或不可解析返回 null（原因已记）；身份字段不匹配仍返回对象（下游分支继续核，
 * 一次收集齐全部缺陷）。
 */
function validateAuditCommon({ spec, result, reasons, failingTitles }) {
  const label = `标题「${spec.title}」retry=${String(result.retry)}`
  const audit = readAudit(result)
  if (audit === null) {
    reasons.push(`${label} 缺 t3-case-audit 附件（逐题起窗证据缺证）`)
    failingTitles.push(spec.title)
    return null
  }
  if (audit === undefined) {
    reasons.push(`${label} t3-case-audit 不可解析（证据缺陷，不当作合规）`)
    failingTitles.push(spec.title)
    return null
  }
  if (audit.schema !== 't3-case-audit/1') reasons.push(`${label} 审计 schema 非法：${String(audit.schema)}`)
  if (audit.caseId !== spec.id) reasons.push(`${label} 审计 caseId 与本例不符：${String(audit.caseId)} ≠ ${String(spec.id)}`)
  if (audit.retry !== result.retry) reasons.push(`${label} 审计 retry 与结果不一致：${String(audit.retry)} ≠ ${String(result.retry)}`)
  if (audit.sealed !== true) reasons.push(`${label} 审计未封账（sealed=${String(audit.sealed)}）`)
  return audit
}

/** passed 题逐题审计核（共同校验＋自有 ok 行＋t2 尝试键登记）。 */
function judgePassedAudits({ spec, result, ledger, auditT2Keys, roundRunId, reasons, failingTitles }) {
  const audit = validateAuditCommon({ spec, result, reasons, failingTitles })
  if (audit === null) return
  const label = `标题「${spec.title}」retry=${String(result.retry)}`
  const ownKeys = []
  for (const a of Array.isArray(audit.attempts) ? audit.attempts : []) {
    if (a === null || typeof a !== 'object' || a.channel !== 't2') continue
    if (a.ledgerRunId !== roundRunId) {
      reasons.push(`${label} 审计尝试跨轮（ledgerRunId=${String(a.ledgerRunId)} ≠ 本轮 ${roundRunId}）`)
      continue
    }
    const key = `${String(a.launchId)}#${String(a.attempt)}`
    ownKeys.push(key)
    auditT2Keys.add(key)
  }
  if (!ownKeys.some((key) => ledger.okKeys.has(key))) {
    reasons.push(`${label} 无属于自己的账本 ok 行（首窗成功缺证；尝试键 ${ownKeys.join(',') || '无'}；允许迁移/种子重启，但至少一条 ok）`)
    failingTitles.push(spec.title)
  }
}

/**
 * 单格判读主入口（输入=全部已读数据；返回 { ok, reasons, failingTitles, titles,
 * ledgerOkCount, ledgerAttemptCount }）。reasons 非空即红——缺报告、启用题全跳、
 * 缺证一律红，不用任何单一总数替代。
 */
export function judgeHistoryCell({
  activeCell,
  specFiles,
  report,
  ledgerRaw,
  roundRunId,
  roundSummary,
  scan,
  expectedLeafAbs,
  caseAudit,
  extraReasons
}) {
  const reasons = []
  const failingTitles = []
  const runTitles = []
  const skipTitles = []
  // 父层收口缺证（外部父轮摘要快照缺失/形状非法/轮号不符）——缺账如实追加，
  // 不改变后续 passed/skipped 等既有判据
  if (Array.isArray(extraReasons)) reasons.push(...extraReasons)

  // T2 轮判读（结构）与父层账本扫描
  if (roundSummary === null || roundSummary === undefined || roundSummary.complete !== true) {
    reasons.push('T2 轮记录不完整（start/end/账本任一缺席或锚不一致——缺证不能当 0）')
  } else if (roundSummary.mode !== 'execute') {
    reasons.push(`T2 轮非执行模式：mode=${String(roundSummary.mode)}（收集模式不产生启动证据）`)
  }
  if (scan === null || scan === undefined || scan.judgeable !== true) {
    reasons.push('T2 父层账本扫描不可判读（缺账/行级校验失败——缺账不能当零）')
  }
  const ledger = parseLedger(ledgerRaw, roundRunId)
  reasons.push(...ledger.reasons)

  // PW 报告与实际 outputDir 核对。形态归一化后比较（④批规划已预判、PR #6 CI
  // 二跑实测：Windows 上 Playwright 把 config 的 outputDir 报告为正斜杠，本侧
  // win32 join 请求路径为反斜杠——同叶被原字符串比较误判「不符」；归一化仍
  // 是同一目录比对，不同盘/不同叶照红，判别力不变）
  if (report === null || report === undefined || typeof report !== 'object') {
    reasons.push('pw.json 缺失或不可解析（本格无报告，不判绿）')
    return { ok: false, reasons, failingTitles, titles: { run: runTitles, skip: skipTitles }, ledgerOkCount: ledger.okKeys.size, ledgerAttemptCount: ledger.attemptKeys.size }
  }
  const projects = Array.isArray(report.config?.projects) ? report.config.projects : []
  const appProject = projects.find((p) => p !== null && typeof p === 'object' && p.name === 'app')
  const normDirForm = (p) => String(p).split('\\').join('/')
  if (appProject === undefined) {
    reasons.push('pw.json 缺 app project 配置（无法核对实际 outputDir）')
  } else if (normDirForm(appProject.outputDir) !== normDirForm(expectedLeafAbs)) {
    reasons.push(`PW 实际 outputDir 与本格请求不符：${String(appProject.outputDir)} ≠ ${expectedLeafAbs}`)
  }

  // 收集本格文件的 specs（suite 树深收集）
  const suites = Array.isArray(report.suites) ? report.suites : []
  const specEntries = []
  for (const suite of suites) {
    const manifestPath = matchManifestFile(suite?.file)
    if (manifestPath === null) continue
    collectSpecs(suite, (spec) => specEntries.push({ manifestPath, spec }))
  }
  for (const file of specFiles) {
    if (!specEntries.some((e) => e.manifestPath === file)) {
      reasons.push(`所选文件未出现在 PW 报告：${file}`)
    }
  }

  // 逐题判定
  const auditT2Keys = new Set()
  for (const { manifestPath, spec } of specEntries) {
    if (spec === null || typeof spec !== 'object') {
      reasons.push(`报告内出现非对象 spec（${manifestPath}）`)
      continue
    }
    const tags = (Array.isArray(spec.tags) ? spec.tags : []).map((tag) => `@${String(tag)}`)
    let decision
    try {
      decision = historyDecision(manifestPath, tags, activeCell)
    } catch (err) {
      reasons.push(`标题「${String(spec.title)}」选择判定失败：${err instanceof Error ? err.message : String(err)}`)
      failingTitles.push(String(spec.title))
      continue
    }
    const tests = Array.isArray(spec.tests) ? spec.tests : []
    const first = tests[0]
    if (tests.length !== 1 || first === null || typeof first !== 'object' || first.projectName !== 'app') {
      reasons.push(`标题「${String(spec.title)}」tests 结构非恰一 app 条目（${String(tests.length)}）`)
      failingTitles.push(String(spec.title))
      continue
    }
    const results = Array.isArray(first.results) ? first.results : []
    // 共同结构核（独立审查 finding 1 口径）：恰一 result 且 status/retry 真实、
    // retry=0——本入口子环境无 CI 变量、retries=0，flaky/unexpected/多 result
    // 属偏离需单独分诊，一律红。
    const resultsShapeOk =
      results.length === 1 &&
      results.every((r) => r !== null && typeof r === 'object' && typeof r.status === 'string' && typeof r.retry === 'number')
    if (!resultsShapeOk) {
      reasons.push(
        `标题「${String(spec.title)}」results 形状非法（须恰一 result 且 status/retry 真实；多 result/flaky 属偏离需单独分诊）：${String(results.length)} 条`
      )
      failingTitles.push(String(spec.title))
      continue
    }
    const result = results[0]
    if (result.retry !== 0) {
      reasons.push(
        `标题「${String(spec.title)}」出现真实重试（results[0].retry=${String(result.retry)}；本入口子环境无 CI 变量、retries=0——flaky/重试属偏离需单独分诊）`
      )
      failingTitles.push(String(spec.title))
      continue
    }
    if (decision === 'run') {
      runTitles.push(String(spec.title))
      // PW 1.62.1 真实形状（t3-rw smoke.json 实证）：通过=聚合 tests[].status
      // ='expected'＋终态 results[].status='passed' 双层。
      if (first.status !== 'expected') {
        reasons.push(`启用题聚合态非 expected：「${String(spec.title)}」status=${String(first.status)}（真实通过=expected＋passed 双层；flaky/unexpected 一律红）`)
        failingTitles.push(String(spec.title))
        continue
      }
      if (result.status !== 'passed') {
        reasons.push(`启用题终态非 passed：「${String(spec.title)}」results[0].status=${String(result.status)}`)
        failingTitles.push(String(spec.title))
        continue
      }
      if (caseAudit) judgePassedAudits({ spec, result, ledger, auditT2Keys, roundRunId, reasons, failingTitles })
    } else {
      skipTitles.push(String(spec.title))
      if (first.status !== 'skipped') {
        reasons.push(`反档题未被守卫跳过：「${String(spec.title)}」status=${String(first.status)}`)
        failingTitles.push(String(spec.title))
        continue
      }
      if (result.status !== 'skipped') {
        reasons.push(`反档题终态非 skipped：「${String(spec.title)}」results[0].status=${String(result.status)}`)
        failingTitles.push(String(spec.title))
        continue
      }
      if (caseAudit) {
        // 共同校验（schema/caseId/retry/sealed——独立审查 finding 2）后核空账
        const audit = validateAuditCommon({ spec, result, reasons, failingTitles })
        if (audit !== null && (!Array.isArray(audit.attempts) || audit.attempts.length !== 0)) {
          reasons.push(`跳过题「${String(spec.title)}」审计 attempts 非空（守卫跳过应为 0 attempt）`)
          failingTitles.push(String(spec.title))
        }
      }
    }
  }

  // 本格首窗成功判据：账本存在真实 ok 行
  if (ledger.okKeys.size === 0) {
    reasons.push('launch-attempts.jsonl 无真实 outcome=ok 行（本格首窗成功缺证——摘要 attempts 数不充当证据）')
  }
  // 尝试键双向一致（仅 caseAudit 面：t2 审计键 ↔ 本轮账本 attempt 行）
  if (caseAudit) {
    for (const key of auditT2Keys) {
      if (!ledger.attemptKeys.has(key)) reasons.push(`用例审计尝试键 ${key} 在账本无对应 attempt 行`)
    }
    for (const key of ledger.attemptKeys) {
      if (!auditT2Keys.has(key)) reasons.push(`账本尝试键 ${key} 无对应用例审计认领（孤儿尝试）`)
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
    failingTitles,
    titles: { run: runTitles, skip: skipTitles },
    ledgerOkCount: ledger.okKeys.size,
    ledgerAttemptCount: ledger.attemptKeys.size
  }
}
