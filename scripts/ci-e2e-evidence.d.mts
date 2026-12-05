/**
 * 类型垫片（scripts/ci-e2e-evidence.mjs 同目录——e2e-launch-log 同型）。
 * plain ESM 件的 TS 消费面声明；运行时行为以 .mjs 件头注为准。
 * [F-TESTSYS-01 ④B] 供 tests/unit/tools/ci-e2e-evidence.test.ts 与 ④C 历史父
 * 层回调（wave4-impl-plan §4.4「.d.mts 随实际接口」）消费。
 */

export const RESULT_SCHEMA: string

/** 取件结果中 firstFailures 段的核验面（机器可读，供完整性检查消费） */
export interface EvidenceFirstFailuresChecks {
  /** 计数非法时为 null（与实现 countsOk=false 的缺证表达一致） */
  expected?: number | null
  archived?: number | null
  capBytesOk?: boolean
  pointerPresent?: boolean
  manifestVerified?: boolean
  caseCountMatchesArchived?: boolean
  caseDefectCount?: number
  savedAttachmentBytes?: number
  budgetBytesMatch?: boolean
  copiedCases?: number
}

/** 单轮取件核验面（身份＋摘要质量＋首败档；缺证为 null） */
export interface EvidenceChecks {
  summaryPresent?: boolean
  summarySchemaOk?: boolean
  stampMatches?: boolean | null
  platformMatches?: boolean | null
  labelMatches?: boolean | null
  roundIdKnown?: boolean
  t2RoundComplete?: boolean | null
  t2Mode?: string | null
  /** 本工具直接读本轮 round-start.label（不经摘要 groups 中转）；缺证 null */
  t2StartLabel?: string | null
  /** 本工具直接读本轮 round-end.exitCode；缺证 null */
  t2EndExitCode?: number | null
  /** T2 账本有尝试无 outcome（complete 时须为 0；缺证 null） */
  t2MissingOutcomeCount?: number | null
  /** T2 账本 ok 后缺退出证据（complete 时须为 0；缺证 null） */
  t2MissingExitEvidenceCount?: number | null
  cliExitCode?: number | null
  roundEndExitCodeMatches?: boolean | null
  evidenceComplete?: boolean | null
  launchComplete?: boolean | null
  firstFailures?: EvidenceFirstFailuresChecks | null
}

export interface EvidenceResult {
  schema: string
  slot: string
  /** T2 轮号（摘要 runId 或显式传入；not_run 时为 null） */
  roundNo: string | null
  status: 'collected' | 'failed' | 'not_run'
  publishable: boolean
  hasPublishable: boolean
  reasons: string[]
  /** 暂存根相对 posix 路径（publish/<slot>/<轮号>/<仓根相对布局>） */
  publishedFiles: string[]
  checks: EvidenceChecks
}

export interface CollectRoundEvidenceOptions {
  /** 仓库/工作区根（被取件方 cwd 契约：相对 test-results 由此解析） */
  repoRoot: string
  /** 排他暂存根（调用方按作业排他创建；publish/ 由本工具在其下创建） */
  stagingRoot: string
  /** publish 路径段：步骤名或历史格名（须安全名字符集，不含分隔符） */
  slot: string
  expectedStamp: string
  expectedPlatform: string
  expectedLabel: string
  /** 仓根相对或绝对；缺省 test-results/round-summary-latest.json */
  summaryPath?: string
  /** T2 轮目录；缺省按 beginLaunchRound 同名约定 run-launchlog-<runId> */
  roundDir?: string
  /** 目的目录轮号；缺省=摘要 runId */
  roundNo?: string
}

export function collectRoundEvidence(options: CollectRoundEvidenceOptions): EvidenceResult

export function notRunEvidenceResult(options: { slot: string; reason?: string }): EvidenceResult

export interface EvidenceAggregate {
  schema: string
  hasPublishable: boolean
  total: number
  collected: number
  failed: number
  notRun: number
  publishableRounds: number
}

export function aggregateEvidenceResults(results: EvidenceResult[]): EvidenceAggregate
