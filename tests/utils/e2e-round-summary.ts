/**
 * [F-TESTSYS-01 ②批 2026-12-04] e2e 轮小摘要纯逻辑件（schema=
 * synapse-e2e-round-summary/1；消费方=tests/e2e/first-failure-reporter.ts
 * 薄壳＋tests/unit/e2e-result-archive.test.ts）。职责：
 * 1. PW onTestEnd 记录聚合：同 case/retry 完全相同输入幂等（计数不翻倍）；
 *    同键不同状态/正文=冲突，该例归 notRunOrMissingEvidence 并记录原因，
 *    不以先到者掩盖。
 * 2. 完整四分类 firstPass/retryPass/failed/notRunOrMissingEvidence，expected
 *    与 skipped 独立计数（首败不限定 retry=0；skip 后的非预期按后续结局归类；
 *    expectedStatus=failed 的意外通过归 failed）。
 * 3. T2 读取复用 tests/utils/e2e-launch-log.mjs 的 summarizeRound 完整性与
 *    attempts 判读：仅 complete=true 才读账本统计 outcome=
 *    firstwindow-timeout-retry（(runId,launchId,attempt) Set 去重，与 attempt
 *    行关联语义由既有 validateLedger 保证）；launch.complete=false 时四项数值
 *    一律 null 且 reasons 非空——缺账=null 不是 0，不把损坏账本洗成合法零。
 *    framework.retryAttempts 来自 PW result.retry>0 的记录数，与 T2 首窗重试
 *    永不相加。
 * 4. 确定性输出：不写采集时间（时间沿用 round start/end——同一输入重建结果
 *    逐字节一致）；writeRoundSummaryFileSync 同步落盘。
 * 5. 无 onTestEnd 的收集轮（--list）不发布执行摘要：buildRoundSummary 返回
 *    null——只有见过真实 onTestEnd 才形成执行积累。
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ATTEMPTS_FILE, LAUNCH_OUTCOME_SCHEMA, summarizeRound
} from './e2e-launch-log.mjs'
import {
  ROUND_ATTACHMENT_CAP_BYTES, isUnexpectedResult, pickErrorFields,
  type ObservedTestEnd
  // @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
} from './e2e-first-failure.ts'

/** 摘要四分类＋显式补充（expected/skipped 防止把预期失败或跳过冒称首过） */
export type CaseClassification = 'firstPass' | 'retryPass' | 'failed' | 'notRunOrMissingEvidence' | 'expected' | 'skipped'

export interface RoundSummaryInput {
  /** 是否见过真实 onTestEnd（--list=false——不发布执行摘要） */
  sawTestEnd: boolean
  runId: string | null
  platform: string
  pwRunStamp: string | null
  /** 组档（round-start.json 的 label；读不到=空数组并计缺证） */
  groups: string[]
  /** Playwright onEnd 的最终状态 */
  cliStatus: string | null
  /** 真实 CLI 退出码（exit 钩子入参；null=缺证） */
  cliExitCode: number | null
  /** round-end.json 的 exitCode（与 cliExitCode 核对一致性；null=缺证） */
  roundEndExitCode: number | null
  records: ObservedTestEnd[]
  /** onBegin 收集到的用例键（与 caseKeyOfParts 同构）——零 result 即缺证 */
  collectedCaseKeys: string[]
  /** launch 轮目录（外部父轮子 CLI 也有 env——summarizeRound 自判不完整） */
  launchDir: string | null
  firstFailures: {
    expected: number
    archived: number
    attachmentBytes: number
    capBytes: number
    archivePath: string | null
    archiveErrors: readonly string[]
  }
}

export interface RoundSummary {
  schema: 'synapse-e2e-round-summary/1'
  runId: string | null
  platform: string
  pwRunStamp: string | null
  groups: string[]
  cliStatus: string | null
  cliExitCode: number | null
  roundEndExitCodeMatches: boolean | null
  cases: Record<CaseClassification, number>
  framework: { resultRecords: number; retryAttempts: number }
  launch: {
    complete: boolean
    attempts: number | null
    firstWindowRetries: number | null
    missingOutcomeCount: number | null
    missingExitEvidenceCount: number | null
    reasons: string[]
  }
  firstFailures: RoundSummaryInput['firstFailures']
  evidence: { complete: boolean; reasons: string[] }
}

/** 用例聚合键（project|testId|repeatEachIndex——reporter 收集面同构） */
export function caseKeyOfParts(project: string, testId: string, repeatEachIndex: number): string {
  return `${project}|${testId}|${String(repeatEachIndex)}`
}

function caseKeyOf(record: ObservedTestEnd): string {
  return caseKeyOfParts(record.project, record.testId, record.repeatEachIndex)
}

/** 记录内容摘要（同键两次输入是否完全相同的判据——不含顺序与时间） */
function recordDigest(record: ObservedTestEnd): string {
  const att = record.attachments.map((a) => ({
    name: a.name,
    contentType: a.contentType,
    bodyHash: a.body !== null && a.body !== undefined ? hashOf(a.body) : null,
    path: typeof a.path === 'string' ? a.path : null
  }))
  return hashOf(JSON.stringify({
    retry: record.retry,
    expectedStatus: record.expectedStatus,
    status: record.status,
    error: record.error === null ? null : pickErrorFields(record.error),
    errors: record.errors.map((e) => pickErrorFields(e)),
    attachments: att
  }))
}

function hashOf(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

/** 同 case 内按 retry 折叠：完全相同输入幂等复用；不同正文=冲突（不掩盖） */
function collapseCaseRecords(records: ObservedTestEnd[]): { unique: ObservedTestEnd[]; conflictReasons: string[] } {
  const byRetry = new Map<number, ObservedTestEnd[]>()
  for (const record of records) {
    const list = byRetry.get(record.retry) ?? []
    list.push(record)
    byRetry.set(record.retry, list)
  }
  const unique: ObservedTestEnd[] = []
  const conflictReasons: string[] = []
  for (const [retry, list] of [...byRetry.entries()].sort((a, b) => a[0] - b[0])) {
    const first = list[0]
    if (first === undefined) continue
    unique.push(first)
    for (const other of list.slice(1)) {
      if (recordDigest(first) !== recordDigest(other)) {
        conflictReasons.push(`用例 ${caseKeyOf(first)} 同 case/retry(${String(retry)}) 出现不同状态或正文——不以先到者掩盖`)
      }
    }
  }
  return { unique, conflictReasons }
}

/** 用例级分类（四分类＋expected/skipped；输入=已折叠去重的 retry 连续记录） */
function classifyCase(unique: ObservedTestEnd[]): CaseClassification {
  if (unique.every((r) => r.status === 'skipped')) return 'skipped'
  const unexpectedPass = unique.find((r) => isUnexpectedResult(r) && r.status === 'passed')
  if (unexpectedPass !== undefined) return 'failed'
  const firstUnexpected = unique.find((r) => isUnexpectedResult(r))
  if (firstUnexpected !== undefined) {
    const laterPass = unique.some((r) => r.status === 'passed' && r.retry > firstUnexpected.retry)
    return laterPass ? 'retryPass' : 'failed'
  }
  if (unique.some((r) => r.expectedStatus === 'failed' && r.status === 'failed')) return 'expected'
  return 'firstPass'
}

/** T2 首窗重试计数：仅判读完整后调用；(runId,launchId,attempt) 去重 */
function countFirstWindowRetries(launchDir: string, runId: string): { count: number; reason: string | null } {
  let raw: string
  try {
    raw = readFileSync(join(launchDir, ATTEMPTS_FILE), 'utf-8')
  } catch (err) {
    return { count: 0, reason: `账本读取失败（判读后竞态）：${err instanceof Error ? err.message : String(err)}` }
  }
  const seen = new Set<string>()
  for (const line of raw.split('\n')) {
    if (line === '') continue
    let event: unknown
    try {
      event = JSON.parse(line)
    } catch {
      return { count: 0, reason: '事件行不可解析（判读后竞态——不猜 0）' }
    }
    if (typeof event !== 'object' || event === null) continue
    const row = event as Record<string, unknown>
    if (row.schema !== LAUNCH_OUTCOME_SCHEMA || row.outcome !== 'firstwindow-timeout-retry' || row.runId !== runId) continue
    seen.add(`${String(row.launchId)}#${String(row.attempt)}`)
  }
  return { count: seen.size, reason: null }
}

function launchVerdict(input: RoundSummaryInput): RoundSummary['launch'] {
  const incomplete = (reasons: string[]): RoundSummary['launch'] => ({
    complete: false, attempts: null, firstWindowRetries: null,
    missingOutcomeCount: null, missingExitEvidenceCount: null, reasons
  })
  if (input.launchDir === null || input.runId === null) {
    return incomplete(['launch 轮目录缺失（未成轮或 env 未贯穿——缺证为 null 不是 0）'])
  }
  const verdict = summarizeRound(input.launchDir, input.runId)
  if (!verdict.complete) {
    return incomplete(verdict.reasons.length > 0 ? [...verdict.reasons] : ['launch 轮判读不完整（无原因明细）'])
  }
  const fw = countFirstWindowRetries(input.launchDir, input.runId)
  if (fw.reason !== null) return incomplete([fw.reason])
  return {
    complete: true,
    attempts: verdict.attempts,
    firstWindowRetries: fw.count,
    missingOutcomeCount: verdict.missingOutcome === null ? null : verdict.missingOutcome.length,
    missingExitEvidenceCount: verdict.missingExitEvidence === null ? null : verdict.missingExitEvidence.length,
    reasons: []
  }
}

/** 构建轮小摘要（纯函数——同一输入重建结果一致）；--list 输入返回 null */
export function buildRoundSummary(input: RoundSummaryInput): RoundSummary | null {
  if (!input.sawTestEnd) return null
  const evidenceReasons: string[] = []
  if (input.groups.length === 0) evidenceReasons.push('组档缺失（round-start label 不可读）')
  const byCase = new Map<string, ObservedTestEnd[]>()
  const caseOrder: string[] = []
  for (const record of input.records) {
    if (record.project === '' || record.testId === '') {
      evidenceReasons.push('记录项目/用例身份不全')
      continue
    }
    const key = caseKeyOf(record)
    if (!byCase.has(key)) {
      byCase.set(key, [])
      caseOrder.push(key)
    }
    byCase.get(key)?.push(record)
  }
  const cases: Record<CaseClassification, number> = {
    firstPass: 0, retryPass: 0, failed: 0, notRunOrMissingEvidence: 0, expected: 0, skipped: 0
  }
  let resultRecords = 0
  let retryAttempts = 0
  for (const key of caseOrder) {
    const list = byCase.get(key) ?? []
    const { unique, conflictReasons } = collapseCaseRecords(list)
    resultRecords += unique.length
    retryAttempts += unique.filter((r) => r.retry > 0).length
    if (conflictReasons.length > 0) {
      cases.notRunOrMissingEvidence += 1
      evidenceReasons.push(...conflictReasons)
      continue
    }
    const retries = unique.map((r) => r.retry).sort((a, b) => a - b)
    if (retries.some((value, index) => value !== index)) {
      cases.notRunOrMissingEvidence += 1
      evidenceReasons.push(`用例 ${key} retry 序号缺口或项目/repeat 身份不全——拒绝推测最终结局`)
      continue
    }
    cases[classifyCase(unique)] += 1
  }
  for (const collected of input.collectedCaseKeys) {
    if (!byCase.has(collected)) {
      cases.notRunOrMissingEvidence += 1
      evidenceReasons.push(`收集到用例但没有任何 result（缺证）：${collected}`)
    }
  }
  const launch = launchVerdict(input)
  if (!launch.complete) evidenceReasons.push(...launch.reasons)
  const ff = input.firstFailures
  if (ff.archived !== ff.expected) {
    evidenceReasons.push(`首败应存 ${String(ff.expected)} 实存 ${String(ff.archived)}——存档面缺证`)
  }
  if (ff.archiveErrors.length > 0) evidenceReasons.push(`归档错误 ${String(ff.archiveErrors.length)} 项：${ff.archiveErrors.join('；')}`)
  return {
    schema: 'synapse-e2e-round-summary/1',
    runId: input.runId,
    platform: input.platform,
    pwRunStamp: input.pwRunStamp,
    groups: input.groups,
    cliStatus: input.cliStatus,
    cliExitCode: input.cliExitCode,
    roundEndExitCodeMatches: input.roundEndExitCode === null || input.cliExitCode === null ? null : input.roundEndExitCode === input.cliExitCode,
    cases,
    framework: { resultRecords, retryAttempts },
    launch,
    firstFailures: { expected: ff.expected, archived: ff.archived, attachmentBytes: ff.attachmentBytes, capBytes: ff.capBytes || ROUND_ATTACHMENT_CAP_BYTES, archivePath: ff.archivePath, archiveErrors: [...ff.archiveErrors] },
    evidence: { complete: evidenceReasons.length === 0, reasons: evidenceReasons }
  }
}

/** 同步落盘（父目录不存在即建；摘要缺失本身=验收失败，不能生成假摘要） */
export function writeRoundSummaryFileSync(filePath: string, summary: RoundSummary): void {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, `${JSON.stringify(summary, null, 2)}\n`)
}
